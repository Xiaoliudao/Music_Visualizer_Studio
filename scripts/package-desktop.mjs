import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync,createReadStream,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,statSync,writeFileSync} from 'node:fs';
import {basename,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'electron-builder';
import {nodeBuild,ffmpegBuild} from './desktop-runtime.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
if(process.platform!=='win32'||process.arch!=='x64') throw new Error('Run the desktop build on Windows x64.');
if(!process.env.npm_execpath) throw new Error('Run npm run package:win.');
const dir=resolve(root,'.work','desktop');
const vendor=join(dir,'downloads');
const release=resolve(root,'release');
mkdirSync(vendor,{recursive:true});
mkdirSync(release,{recursive:true});
const scratch=mkdtempSync(join(dir,'build-'));
const manifest=JSON.parse(readFileSync(resolve(root,'package.json'),'utf8'));
const exe='Music Visualizer Studio';
const output=join(scratch,'out');
const app=join(scratch,'shell');
const studio=join(scratch,'studio');
const node=join(scratch,'node');
const media=join(scratch,'media');
const run=(bin,args,options={})=>{
  const result=spawnSync(bin,args,{cwd:root,stdio:'inherit',windowsHide:true,...options});
  if(result.error||result.status!==0) throw result.error??new Error(bin+' failed with exit code '+result.status);
};
const npm=(args,options)=>run(process.execPath,[process.env.npm_execpath,...args],options);
async function sha256(path) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
async function archive(spec,filename,dest,marker) {
  const zip=join(vendor,filename);
  if(!existsSync(zip)) {
    const pending=zip+'.download';
    run('curl.exe',['--fail','--silent','--show-error','--location','--retry','2',spec.url,'-o',pending]);
    if(await sha256(pending)!==spec.sha256) throw new Error('Checksum mismatch: '+spec.name);
    renameSync(pending,zip);
  }
  if(await sha256(zip)!==spec.sha256) throw new Error('Checksum mismatch: '+spec.name);
  if(!existsSync(marker)) {
    mkdirSync(dest,{recursive:true});
    run('tar.exe',['-xf',zip,'-C',dest]);
  }
}
const nodeDist=join(vendor,nodeBuild.name);
const ffmpegRoot=join(vendor,'ffmpeg');
const ffmpegDist=join(ffmpegRoot,ffmpegBuild.name);
await archive(nodeBuild,'node.zip',vendor,join(nodeDist,'node.exe'));
await archive(ffmpegBuild,'ffmpeg.zip',ffmpegRoot,join(ffmpegDist,'bin','ffmpeg.exe'));
npm(['run','build']);
for(const folder of [app,studio,node,media]) mkdirSync(folder,{recursive:true});
function copy(from,to) {
  if(statSync(from).isDirectory()) {
    mkdirSync(to,{recursive:true});
    for(const name of readdirSync(from)) copy(join(from,name),join(to,name));
  } else {
    mkdirSync(resolve(to,'..'),{recursive:true});
    copyFileSync(from,to,1);
  }
}
for(const path of ['dist','src','tsconfig.json','package.json','package-lock.json','templates/builtin']) {
  copy(resolve(root,path),join(studio,path));
}
const runtimeScripts=[
  'audio-analysis.mjs','audio-import.mjs','audio-visual-cache.mjs','audio-worker.mjs','browser-render.mjs',
  'builtin-templates.mjs','delete-project.mjs','desktop-server.mjs','export-files.mjs','export-guard.ps1','export-jobs.mjs',
  'export-progress.mjs','image-format.mjs','lyrics-ai.mjs','media-process.mjs','packages.mjs','preferences.mjs',
  'project-library.mjs','project-state.mjs','recycle-project.cs','recycle-project.ps1','render-engine.mjs','render-worker.mjs',
  'restore-audio.mjs','runtime.mjs','studio-browser.mjs','studio-maintenance.mjs','studio.mjs','templates.mjs','thumbnails.mjs',
];
for(const name of runtimeScripts) copy(resolve(root,'scripts',name),join(studio,'scripts',name));
npm(['ci','--omit=dev','--ignore-scripts','--no-fund','--no-audit'],{cwd:studio});
for(const name of ['node.exe','LICENSE']) copy(join(nodeDist,name),join(node,name));
for(const name of readdirSync(join(ffmpegDist,'bin'))) {
  if(/\.dll$/i.test(name)||['ffmpeg.exe','ffprobe.exe'].includes(name)) copy(join(ffmpegDist,'bin',name),join(media,name));
}
copy(join(ffmpegDist,'LICENSE.txt'),join(media,'LICENSE.txt'));
writeFileSync(join(media,'build-origin.json'),JSON.stringify(ffmpegBuild,null,2));
writeFileSync(join(node,'build-origin.json'),JSON.stringify(nodeBuild,null,2));
for(const name of ['main.cjs','preload.cjs','render-window.cjs','icon.png']) copy(resolve(root,'electron',name),join(app,name));
writeFileSync(join(app,'package.json'),JSON.stringify({name:manifest.name,version:manifest.version,main:'main.cjs',
  description:'A local music visualizer and lyric video editor for Windows.',author:'Music Visualizer Studio'}));
const electronDist=resolve(root,'node_modules','electron','dist');
if(!existsSync(join(electronDist,'electron.exe'))) run(process.execPath,[resolve(root,'node_modules','electron','install.js')]);
await build({
  win:['dir'],x64:true,projectDir:root,
  config:{appId:'studio.musicvisualizer.windows',productName:exe,electronVersion:manifest.devDependencies.electron,
    electronDist,beforeBuild:()=>false,asar:true,compression:'normal',
    directories:{app,output},
    files:['*.cjs','icon.png','package.json'],
    win:{icon:resolve(root,'electron','icon.ico'),signExecutable:false,requestedExecutionLevel:'asInvoker'},
    extraResources:[{from:node,to:'node'},{from:media,to:'media'}]},
});
const product=join(output,exe);
renameSync(join(output,'win-unpacked'),product);
// The shell has no npm dependencies. Preserve the standalone server tree verbatim.
renameSync(studio,join(product,'resources','studio'));
const runtime=join(product,'resources','studio');
for(const path of ['node_modules/yauzl/package.json','node_modules/@remotion/renderer/package.json',
  'node_modules/@remotion/compositor-win32-x64-msvc/ffmpeg.exe','node_modules/@esbuild/win32-x64/esbuild.exe','dist/.vite/license.md']) {
  if(!existsSync(join(runtime,path))) throw new Error('Missing embedded dependency: '+path);
}
for(const [from,to] of [['WINDOWS-PORTABLE.txt','Quick Start.txt'],['THIRD-PARTY-NOTICES.md','THIRD-PARTY-NOTICES.txt']]) {
  copy(resolve(root,from),join(product,to));
}
const filename='Music-Visualizer-Studio-v'+manifest.version+'-Windows-x64.zip';
const zip=join(output,filename);
run('tar.exe',['-a','-cf',zip,'-C',output,exe]);
const bytes=statSync(zip).size;
if(bytes>=2**31) throw new Error('The Windows ZIP exceeds GitHub’s release attachment size limit.');
const checksum=await sha256(zip);
const releaseZip=join(release,filename);
mkdirSync(join(release,'windows'),{recursive:true});
const portable=join(release,'windows',exe);
if(!existsSync(releaseZip)&&!existsSync(portable)) {
  renameSync(product,portable);
  renameSync(zip,releaseZip);
  writeFileSync(join(release,'SHA256SUMS.txt'),checksum+'  '+filename+'\n');
  console.log(JSON.stringify({exe:join(portable,exe+'.exe'),zip:releaseZip,bytes,sha256:checksum}));
} else {
  console.log(JSON.stringify({exe:join(product,exe+'.exe'),zip,bytes,sha256:checksum,
    note:'An existing build was preserved. This build is in a separate staging directory.'}));
}
