import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {copyFileSync, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync} from 'node:fs';
import {basename, extname, resolve} from 'node:path';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {cacheRoot,defaultProject,root} from './runtime.mjs';
import {defaults, normalizeProject, songTextKeys} from '../src/project.ts';
import {invalidateLyrics} from '../src/lyrics.ts';
import {assertProjectRevision,assertProjectWritable,projectState, readJson, saveProject, trackFor, validateProject, writeJson} from './project-state.mjs';
import {conflict, withProjectWrite} from './export-jobs.mjs';
import {visualFileName} from './audio-visual-cache.mjs';

const operationRoot=resolve(cacheRoot,'audio-uploads');
const maxBytes=256*1024*1024;
const extensions=new Set(['.wav','.mp3','.flac','.m4a','.aac']);
const operations=new Map();
const uploads=new Map();
export function currentAudioWork() {
  return uploads.size>0||[...operations.values()].some(entry=>entry.job.status==='running');
}
export function audioBusy(ctx) {
  const directory=ctx.projectDir;
  if([...uploads.values()].includes(directory)||[...operations.values()].some(entry=>entry.ctx.projectDir===directory&&entry.job.status==='running')) return true;
  if(!existsSync(operationRoot)) return false;
  return readdirSync(operationRoot,{withFileTypes:true}).some(entry=>{
    if(!entry.isDirectory()||!/^[a-f0-9-]{36}$/.test(entry.name)) return false;
    try {
      const lease=readJson(resolve(operationRoot,entry.name,'processing.json'));
      if(lease.projectDir!==directory||!Number.isSafeInteger(lease.pid)||lease.pid<=0) return false;
      process.kill(lease.pid,0);
      return true;
    } catch(error) {return error.code==='EPERM';}
  });
}

function fileName(value) {
  if (typeof value!=='string' || !value.trim() || value.length>240 || /[/\\\u0000-\u001f]/.test(value)) {
    throw new Error('音频文件名无效。');
  }
  if (!extensions.has(extname(value).toLowerCase())) throw new Error('请选择 WAV、MP3、FLAC、M4A 或 AAC 文件。');
  return value;
}
function folderFor(id) {
  if (!/^[a-f0-9-]{36}$/.test(id ?? '')) throw new Error('上传标识无效。');
  return resolve(operationRoot,id);
}
function discard(folder) { rmSync(folder,{recursive:true,force:true,maxRetries:3}); }

export async function stageAudio(request,name,ctx=defaultProject) {
  name=fileName(name);
  withProjectWrite(()=>assertProjectWritable(ctx));
  if (Number(request.headers['content-length'])>maxBytes) throw new Error('音频超过 256 MiB 上限。');
  const id=randomUUID();
  const folder=folderFor(id);
  mkdirSync(folder,{recursive:true});
  const file=resolve(folder,'upload'+extname(name).toLowerCase());
  let seen=0;
  uploads.set(id,ctx.projectDir);
  try {
    await pipeline(request,new Transform({transform(chunk,encoding,next){
      seen+=chunk.length;
      if (seen>maxBytes) next(new Error('音频超过 256 MiB 上限。'));
      else next(null,chunk);
    }}),createWriteStream(file,{flags:'wx'}));
    if (!seen) throw new Error('音频文件为空。');
    writeJson(resolve(folder,'source.json'),{name,file,projectDir:ctx.projectDir});
    return {id};
  } catch (error) { discard(folder); throw error; }
  finally { uploads.delete(id); }
}

function copyAsset(source,target,replace=false) {
  if (!replace && existsSync(target)) return;
  const temp=target+'.'+randomUUID()+'.tmp';
  try { copyFileSync(source,temp); renameSync(temp,target); }
  finally { rmSync(temp,{force:true}); }
}

function commit(folder,result,draft,keep,expected,keepSong,ctx) {
  return withProjectWrite(()=>{
    assertProjectWritable(ctx);
    const current=projectState(ctx);
    assertProjectRevision(expected,current);
    const info=result.info;
    const source=readJson(resolve(folder,'source.json'));
    const seed=keep ? normalizeProject(draft ?? current.project) : structuredClone(defaults);
    const keepTimeline=keepSong||(keep&&current.audio?.key===info.key);
    if(!keepTimeline) Object.assign(seed,{
      ...Object.fromEntries(songTextKeys.map((key)=>[key,defaults[key]])),
      title:basename(source.name,extname(source.name)).trim().slice(0,80) || defaults.title,
      textVisible:{...seed.textVisible},
      lyrics:{...seed.lyrics,cues:invalidateLyrics(seed.lyrics.cues),confirmed:false},
      sceneLayers:seed.sceneLayers.map(node=>node.slot==='lyrics'&&node.settings?
        {...node,settings:{...node.settings,cues:invalidateLyrics(node.settings.cues),confirmed:false}}:node),
    });
    const project=keepSong ? normalizeProject(seed,info.duration) : validateProject(seed,info.duration,ctx);
    mkdirSync(ctx.mediaDir,{recursive:true});
    const originals=ctx.at('audio-sources');
    mkdirSync(originals,{recursive:true});
    copyAsset(source.file,ctx.at('audio-sources',info.sourceHash+info.originalExtension));
    if (!result.reused) {
      copyAsset(resolve(folder,'playback.wav'),ctx.audioPath(info.audioFile),true);
      copyAsset(resolve(folder,'data.bin'),ctx.media('analysis-'+info.key+'.bin'),true);
      copyAsset(resolve(folder,'visual.bin'),ctx.media(visualFileName(info.key)));
      writeJson(ctx.media('analysis-'+info.key+'.json'),info);
    }
    const pointer={key:info.key,name:source.name};
    const audio=trackFor(pointer,ctx);
    const revision=saveProject(project,pointer,ctx);
    return {project,audio,revision};
  });
}

export function startAudioImport({id,project,keep,keepSong=false,revision},ctx=defaultProject) {
  const folder=folderFor(id);
  if (operations.get(id)) throw conflict('这个上传正在处理。');
  if (!existsSync(resolve(folder,'source.json'))) throw new Error('找不到上传文件，请重新选择。');
  if(readJson(resolve(folder,'source.json')).projectDir!==ctx.projectDir) throw conflict('此音频上传属于其他项目。');
  let expected;
  try { expected=withProjectWrite(()=>{
    assertProjectWritable(ctx);
    const current=projectState(ctx);
    if(revision!==undefined) assertProjectRevision(revision,current);
    writeJson(resolve(folder,'processing.json'),{projectDir:ctx.projectDir,pid:process.pid});
    return current.revision;
  }); }
  catch (error) { discard(folder); throw error; }
  const job={id,status:'running',stage:'metadata',progress:0,error:null};
  operations.set(id,{ctx,job});
  const child=spawn(process.execPath,[resolve(root,'scripts/audio-worker.mjs'),folder],
    {cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,VISUALIZER_PROJECT:ctx.projectDir}});
  let rest='', diagnostics='';
  child.stdout.setEncoding('utf8').on('data',(chunk)=>{
    const rows=(rest+chunk).split(/\r?\n/);
    rest=rows.pop() ?? '';
    for (const row of rows) {
      try { Object.assign(job,JSON.parse(row)); } catch {}
    }
  });
  child.stderr.setEncoding('utf8').on('data',(chunk)=>{diagnostics=(diagnostics+chunk).slice(-5000);});
  child.on('error',(error)=>{diagnostics=error.message;});
  child.on('close',(code)=>{
    try {
      const result=existsSync(resolve(folder,'result.json')) ? readJson(resolve(folder,'result.json')) : null;
      if (code!==0 || !result?.info) throw new Error(result?.error || diagnostics.trim() || '音频分析进程意外退出。');
      Object.assign(job,commit(folder,result,project,keep!==false,expected,keepSong,ctx),{status:'complete',stage:'complete',progress:100});
    } catch (error) { Object.assign(job,{status:'failed',stage:'failed',error:error.message}); }
    finally {
      try { discard(folder); } catch (error) { console.error(error.message); }
      for (const [key,value] of operations) if (operations.size>30 && value.job.status!=='running') operations.delete(key);
    }
  });
  return job;
}

export function audioJob(id,ctx=defaultProject) {
  const entry=operations.get(id);
  return entry?.ctx.projectDir===ctx.projectDir?entry.job:null;
}

export function detachAudio(draft,expected,revision,ctx=defaultProject) {
  return withProjectWrite(()=>{
    assertProjectWritable(ctx);
    const current=projectState(ctx);
    if(revision!==undefined) assertProjectRevision(revision,current);
    if (expected!==undefined && expected!==(current.audio?.key ?? null)) throw conflict('音频已更换，请刷新后重试。');
    const project=validateProject(draft ?? current.project,current.audio?.info.duration,ctx);
    return {project,audio:null,revision:saveProject(project,null,ctx)};
  });
}

export function stageLocalAudio(file,name,ctx=defaultProject) {
  name=fileName(name);
  const id=randomUUID();
  const folder=folderFor(id);
  mkdirSync(folder,{recursive:true});
  try { writeJson(resolve(folder,'source.json'),{name,file,projectDir:ctx.projectDir}); return id; }
  catch (error) { discard(folder); throw error; }
}

