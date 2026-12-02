import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {createReadStream,createWriteStream,existsSync,mkdirSync,rmSync,statSync} from 'node:fs';
import {copyFile} from 'node:fs/promises';
import {basename,extname,resolve} from 'node:path';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {promisify} from 'node:util';
import {crc32} from 'node:zlib';
import yauzl from 'yauzl';
import {makeZip} from 'client-zip';
import {isImageFileName,isMediaFileName,normalizeProject} from '../src/project.ts';
import {projectImageFiles} from '../src/canvas-model.ts';
import {checkImageFile} from './image-format.mjs';
import {isExportPath} from './export-files.mjs';
import {projectExportFiles} from './export-jobs.mjs';
import {cacheRoot,inside,root} from './runtime.mjs';
import {displayName,installProject,projectMetadata} from './project-library.mjs';
import {installTemplate,templateThumbnail} from './templates.mjs';
import {probeMedia,projectState,readJson,saveProject,validateProject} from './project-state.mjs';

const run=promisify(execFile);
const maxPackage=2*1024**3;
const maxEntries=400;
const originalName=/^[a-f0-9]{64}\.(wav|mp3|flac|m4a|aac)$/i;
const analysisName=/^(analysis(?:-[a-f0-9]{64})?\.(?:json|bin)|visual-v2-[a-f0-9]{64}\.bin)$/;
function entryLimit(path) {
  if(path==='manifest.json'||path==='project.json'||path==='template.json') return 1024**2;
  if(path==='thumbnail.jpg') return 4*1024**2;
  const parts=path.split('/');
  const name=parts.at(-1);
  if(!isMediaFileName(name)) return 0;
  if(parts.length===3&&parts[0]==='public'&&parts[1]==='media') {
    if(isImageFileName(name)) return 30*1024**2;
    if(/\.wav$/i.test(name)) return 768*1024**2;
    if(analysisName.test(name)) return 32*1024**2;
  }
  if(parts.length===2&&parts[0]==='audio-sources'&&originalName.test(name)) return 256*1024**2;
  if(parts[0]==='exports'&&isExportPath(parts.slice(1).join('/'))) return maxPackage;
  return 0;
}

function packageAsset(entries,path,file) {
  const stat=statSync(file);
  if(!stat.isFile()||stat.size>entryLimit(path)) throw new Error('工程包中的文件类型或大小不受支持。');
  entries.set(path,{file,size:stat.size});
}
function projectContents(ctx,{cache=true,exports=false}={}) {
  const {project,pointer,audio}=projectState(ctx);
  const meta=projectMetadata(ctx);
  const entries=new Map();
  for(const file of projectImageFiles(project)) packageAsset(entries,'public/media/'+file,ctx.media(file));
  let track=null;
  if(audio) {
    const info=audio.info;
    const playback=info.audioFile;
    packageAsset(entries,'public/media/'+playback,ctx.audioPath(playback));
    const original=info.sourceHash&&info.originalExtension?info.sourceHash+info.originalExtension:'';
    if(originalName.test(original)&&existsSync(ctx.at('audio-sources',original))) {
      packageAsset(entries,'audio-sources/'+original,ctx.at('audio-sources',original));
    }
    if(cache) for(const file of [audio.metadataFile,audio.dataFile,info.visualFile]) {
      const target=ctx.media(file);
      if(existsSync(target)) packageAsset(entries,'public/media/'+file,target);
    }
    track={pointer:pointer??null,legacy:pointer===undefined,playback,label:pointer?.name??info.audioLabel??playback,
      original:originalName.test(original)?original:null,cache:cache===true,visualFile:info.visualFile};
  }
  if(exports) for(const [name,file] of projectExportFiles(ctx)) packageAsset(entries,'exports/'+name,file);
  const thumbnail=ctx.at('thumbnail.jpg');
  if(existsSync(thumbnail)) packageAsset(entries,'thumbnail.jpg',thumbnail);
  return {manifest:{version:1,kind:'music-visualizer-project',name:meta.name,audio:track},project,entries};
}
function checkSize(count,bytes) {
  if(count>maxEntries||bytes>maxPackage) throw new Error('工程包上限为 2 GiB 和 400 个文件。');
}
function zipStream(manifest,path,config,entries) {
  checkSize(entries.size+2,[...entries.values()].reduce((size,entry)=>size+entry.size,0));
  async function* files() {
    yield {name:'manifest.json',input:JSON.stringify(manifest)};
    yield {name:path,input:JSON.stringify(config)};
    for(const [name,{file,size}] of entries) yield {name,size,input:createReadStream(file)};
  }
  return Readable.fromWeb(makeZip(files()));
}
export function backupProject(ctx,options) {
  const data=projectContents(ctx,options);
  return {name:data.manifest.name,stream:zipStream(data.manifest,'project.json',data.project,data.entries)};
}
export function backupTemplate(template) {
  const entries=new Map();
  for(const file of projectImageFiles(template.project)) packageAsset(entries,'public/media/'+file,template.ctx.media(file));
  const thumbnail=templateThumbnail(template);
  if(thumbnail) packageAsset(entries,'thumbnail.jpg',thumbnail);
  const manifest={version:1,kind:'music-visualizer-template',name:template.name,description:template.description};
  return {name:template.name,stream:zipStream(manifest,'template.json',template.project,entries)};
}

function checkManifest(raw,kind) {
  if(raw?.version!==1||raw.kind!=='music-visualizer-'+kind) throw new Error('工程包类型或版本不受支持。');
  displayName(raw.name);
  return raw;
}

function restoreTrackSpec(audio,ctx) {
  if(!audio||!isMediaFileName(audio.playback)||!/\.wav$/i.test(audio.playback)||
      typeof audio.label!=='string'||audio.label.length>240||
      (audio.original!==null&&!originalName.test(audio.original))||
      (audio.legacy!==true&&!/^[a-f0-9]{64}$/.test(audio.pointer?.key??''))) throw new Error('工程包的音频信息无效。');
  const playback=ctx.audioPath(audio.playback);
  if(!existsSync(playback)) throw new Error('工程包缺少播放 WAV。');
  const media=probeMedia(playback);
  const channel=media.streams.find(stream=>stream.codec_type==='audio');
  const duration=Number(channel?.duration??media.format.duration);
  if(!channel||!Number.isFinite(duration)||duration<=0) throw new Error('工程包的音频无法读取。');
  const pointer=audio.legacy===true?undefined:{key:audio.pointer.key,name:audio.label};
  const suffix=pointer?'-'+pointer.key:'';
  return {pointer,suffix,playback,duration,sampleRate:Number(channel.sample_rate),channels:channel.channels};
}
async function installContents(ctx,manifest,raw) {
  const audio=manifest.audio;
  if(audio===null) {
    saveProject(validateProject(raw,undefined,ctx),null,ctx);
    return;
  }
  const details=restoreTrackSpec(audio,ctx);
  const metadata=ctx.media('analysis'+details.suffix+'.json');
  const binary=ctx.media('analysis'+details.suffix+'.bin');
  if(audio.cache===true&&existsSync(metadata)&&existsSync(binary)) {
    const info=readJson(metadata);
    if(info.audioFile!==audio.playback||!Number.isFinite(info.duration)||Math.abs(info.duration-details.duration)>.25||
       info.bandCount!==96||info.analysisRate!==60||!Number.isSafeInteger(info.frameCount)||info.frameCount<1||
       info.frameCount!==Math.ceil(info.duration*60-1e-7)||info.channels?.join?.(',')!=='rms,bass,mid,treble,onset') {
      throw new Error('工程包中的分析缓存与音频不一致。');
    }
  } else {
    const meta={...audio,media:{sampleRate:details.sampleRate,channels:details.channels},key:details.pointer?.key??null};
    try {await run(process.execPath,[resolve(root,'scripts/restore-audio.mjs'),ctx.projectDir,JSON.stringify(meta)],{windowsHide:true});}
    catch(error) {throw new Error('无法重建工程包的音频缓存。'+(error.stderr?.trim()??error.message));}
  }
  saveProject(validateProject(raw,details.duration+.001,ctx),details.pointer,ctx);
  if(audio.legacy&&/^visual-v2-[a-f0-9]{64}\.bin$/.test(audio.visualFile??'')) {
    const prior=ctx.media(audio.visualFile);
    const expected=ctx.media(projectState(ctx).audio.info.visualFile);
    if(prior!==expected&&existsSync(prior)) {
      await copyFile(prior,expected);
      rmSync(prior,{force:true});
    }
  }
}

export function duplicateProject(ctx,options) {
  const data=projectContents(ctx,{cache:options.cache===true});
  checkSize(data.entries.size+2,[...data.entries.values()].reduce((n,e)=>n+e.size,0));
  return installProject(options.name,async target=>{
    for(const [path,{file}] of data.entries) {
      const destination=target.at(path);
      mkdirSync(resolve(destination,'..'),{recursive:true});
      await copyFile(file,destination);
    }
    await installContents(target,data.manifest,data.project);
  });
}

let importing=false;
async function extract(file,target) {
  const zip=await yauzl.openPromise(file,{lazyEntries:true,autoClose:false,validateEntrySizes:true,strictFileNames:true});
  const seen=new Map();
  let total=0;
  try {
    checkSize(zip.entryCount,0);
    for await(const entry of zip.eachEntry()) {
      const name=entry.fileName;
      const key=name.normalize('NFC').toLowerCase();
      const mode=(entry.externalFileAttributes>>>16)&0xf000;
      const cap=entryLimit(name);
      if(!cap||seen.has(key)||(mode!==0&&mode!==0x8000)||(entry.externalFileAttributes&0x10)||
          entry.uncompressedSize>cap||(entry.generalPurposeBitFlag&1)) throw new Error('工程包包含无效、重复或过大的文件。');
      seen.set(key,name);
      total+=entry.uncompressedSize;
      checkSize(seen.size,total);
      const path=inside(target,name);
      mkdirSync(resolve(path,'..'),{recursive:true});
      let crc=0;
      let bytes=0;
      await pipeline(await zip.openReadStreamPromise(entry),new Transform({
        transform(chunk,_encoding,done) {
          bytes+=chunk.length;
          crc=crc32(chunk,crc);
          if(bytes>entry.uncompressedSize||bytes>cap) done(new Error('解压后的文件超出声明大小。'));
          else done(null,chunk);
        },
        flush(done) {
          if(bytes!==entry.uncompressedSize||crc!==entry.crc32) done(new Error('工程包文件校验失败。'));
          else done();
        },
      }),createWriteStream(path,{flags:'wx'}));
      if((name.startsWith('public/media/')&&isImageFileName(basename(name)))||name==='thumbnail.jpg') checkImageFile(path);
    }
    return [...seen.values()];
  } finally {zip.close();}
}

export async function importPackage(request,kind) {
  if(importing) throw Object.assign(new Error('已有工程包正在导入。'),{status:409});
  if(Number(request.headers['content-length'])>maxPackage) checkSize(0,maxPackage+1);
  const parent=inside(cacheRoot,'package-imports');
  mkdirSync(parent,{recursive:true});
  const pending=inside(parent,randomUUID());
  mkdirSync(pending);
  const upload=inside(pending,'upload.zip');
  const staging=inside(pending,'payload');
  importing=true;
  try {
    let total=0;
    await pipeline(request,new Transform({transform(chunk,_encoding,done) {
      total+=chunk.length;
      if(total>maxPackage) done(new Error('工程包超过 2 GiB。'));else done(null,chunk);
    }}),createWriteStream(upload,{flags:'wx'}));
    mkdirSync(staging);
    const paths=await extract(upload,staging);
    const manifest=checkManifest(readJson(inside(staging,'manifest.json')),kind);
    const config=kind==='project'?'project.json':'template.json';
    const raw=readJson(inside(staging,config));
    if(!raw||typeof raw!=='object'||Array.isArray(raw)) throw new Error('工程包视觉配置无效。');
    if(kind==='template'&&[...paths].some(name=>name.startsWith('exports/')||name.startsWith('audio-sources/')||
      (name.startsWith('public/media/')&&!isImageFileName(basename(name))))) throw new Error('视觉模板只能包含图片和模板配置。');
    const copy=async ctx=>{
      for(const directory of ['public','audio-sources','exports']) {
        const source=inside(staging,directory);
        if(!existsSync(source)) continue;
        const files=[...paths].filter(name=>name.startsWith(directory+'/'));
        for(const name of files) {
          const result=ctx.at(name);
          mkdirSync(resolve(result,'..'),{recursive:true});
          await copyFile(inside(staging,name),result);
        }
      }
      const thumb=inside(staging,'thumbnail.jpg');
      if(existsSync(thumb)) await copyFile(thumb,ctx.at('thumbnail.jpg'));
    };
    return kind==='project'?
      await installProject(manifest.name,async ctx=>{await copy(ctx);await installContents(ctx,manifest,raw);}):
      await installTemplate(manifest.name,manifest.description,async ctx=>{await copy(ctx);return normalizeProject(raw);});
  } finally {
    importing=false;
    rmSync(pending,{recursive:true,force:true,maxRetries:3});
  }
}

