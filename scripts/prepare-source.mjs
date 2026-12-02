import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync,createReadStream,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,statSync,writeFileSync} from 'node:fs';
import {dirname,extname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const version=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version;
const release=resolve(root,'release');
mkdirSync(release,{recursive:true});
const cache=resolve(root,'.work','desktop');
mkdirSync(cache,{recursive:true});
const staging=mkdtempSync(join(cache,'source-'));
const folder='Music-Visualizer-Studio';
const target=join(staging,folder);
const text=new Set(['.md','.mjs','.cjs','.ts','.tsx','.css','.json','.html','.svg','.txt','.bat','.ps1','.py','.cs','.yml']);
const privateContent=/github_pat_[a-z\d_]+|gh[pousr]_[a-z\d]{36}|-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|[a-z]:[\\/]\p{Script=Han}|[a-z]:[\\/]Users[\\/][^\\/'"<>]+[\\/]/iu;
const shell=new Set(['main.cjs','preload.cjs','render-window.cjs','icon.png','icon.ico']);
const images=new Set(['logo.svg','logo.png','desktop-home.jpg','desktop-canvas.jpg','desktop-templates.jpg',
  'desktop-lyrics.jpg','desktop-export.jpg','desktop-spectrum.jpg','desktop-singers.jpg']);
const builtins=new Set(['cinematic-japanese.jpg','circular-spectrum.jpg','lyric-focus.jpg',
  'minimal-waveform.jpg','retro-vinyl.jpg','vintage-hifi.jpg']);
const files=[
  '.gitignore','README.md','README.zh-CN.md','CHANGELOG.md','THIRD-PARTY-NOTICES.md','WINDOWS-PORTABLE.txt','WINDOWS-START.txt',
  'start.bat','index.html','package.json','package-lock.json','tsconfig.json','vite.config.mjs',
  'docs/LOCAL-AI.md','docs/RELEASE.md','docs/RELEASE-VALIDATION.md','docs/DISTRIBUTION.md','docs/FFMPEG-BUILDS.json',
  ...[...shell].map(name=>'electron/'+name),
  ...[...images].filter(name=>lstatSync(join(root,'docs/images',name),{throwIfNoEntry:false})?.isFile()).map(name=>'docs/images/'+name),
  ...[...builtins].map(name=>'templates/builtin/'+name),
  ...readdirSync(join(root,'scripts'),{withFileTypes:true}).filter(entry=>entry.isFile()&&text.has(extname(entry.name))).map(entry=>'scripts/'+entry.name),
];
function sourceFiles(dir) {
  return readdirSync(join(root,dir),{withFileTypes:true}).flatMap(entry=>{
    const path=dir+'/'+entry.name;
    if(entry.isDirectory()) return sourceFiles(path);
    if(entry.isFile()&&(text.has(extname(path))||path==='src/assets/grain.png')) return [path];
    throw new Error('Source entry needs a release review: '+path);
  });
}
files.push(...sourceFiles('src'));
for(const name of files) {
  const source=join(root,name);
  const stat=lstatSync(source);
  if(!stat.isFile()||stat.size>2*1024*1024) throw new Error('Unexpected release input: '+name);
  if((text.has(extname(name))||name==='.gitignore')&&privateContent.test(readFileSync(source,'utf8'))) {
    throw new Error('Private content needs manual review in '+name);
  }
  const output=join(target,name);
  mkdirSync(dirname(output),{recursive:true});
  copyFileSync(source,output);
}
writeFileSync(join(target,'studio.config.json'),'{}\n');
const zip=join(release,'Music-Visualizer-Studio-v'+version+'-Clean-Source.zip');
const result=spawnSync('tar.exe',['-a','-cf',zip,'-C',staging,folder],{stdio:'inherit',windowsHide:true});
if(result.error||result.status!==0) throw result.error??new Error('Could not create source ZIP.');
const hash=createHash('sha256');
for await(const chunk of createReadStream(zip)) hash.update(chunk);
const checksum=hash.digest('hex');
writeFileSync(join(release,'SHA256SUMS-Source.txt'),checksum+'  '+zip.split(/[\\/]/).at(-1)+'\n');
console.log(JSON.stringify({source:target,zip,bytes:statSync(zip).size,sha256:checksum,files:files.length+1}));
