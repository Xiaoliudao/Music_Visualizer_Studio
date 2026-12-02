import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createWriteStream,existsSync,mkdirSync,readdirSync,rmSync,statSync} from 'node:fs';
import {relative,resolve} from 'node:path';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {cacheRoot,dataRoot,desktop,findFfmpeg,inside,root} from './runtime.mjs';
import {assertProjectRevision,assertProjectWritable,probeMedia,projectState,readJson,writeJson} from './project-state.mjs';
import {assignInferenceProcess,conflict,currentInference,releaseInference,reserveInference} from './export-jobs.mjs';
import {cueTime,parseCues,languageTag} from '../src/lyrics.ts';
import {alignTranscript} from '../src/lyric-alignment.ts';

const folder=inside(cacheRoot,'lyrics-ai');
const aiRoot=desktop?inside(dataRoot,'ai'):inside(root,'tools','lyrics-ai');
const aiCwd=desktop?dataRoot:root;
const modelDirectory=inside(aiRoot,'models');
const modelPattern=/^ggml-[a-z0-9._-]{1,65}\.bin$/i;
const idPattern=/^[a-f0-9-]{36}$/;
const running=new Map();
const binary=device=>inside(aiRoot,device,'Release','whisper-cli.exe');
const taskFile=id=>inside(folder,id+'.json');
const workFile=id=>inside(folder,id);
const keyOf=(cues)=>createHash('sha256').update(JSON.stringify(cues)).digest('hex');
const positive=value=>typeof value==='number'&&Number.isFinite(value);
const publicJob=({directory:_dir,cancel:_cancel,...job})=>job;

export function lyricAiOptions() {
  const models=existsSync(modelDirectory)?readdirSync(modelDirectory,{withFileTypes:true}).filter(entry=>
    entry.isFile()&&modelPattern.test(entry.name)).map(entry=>entry.name).sort():[];
  return {models,devices:['cpu','gpu'].filter(device=>existsSync(binary(device))),busy:currentInference()};
}

function assertScope(current,input) {
  assertProjectRevision(input.revision,current);
  if(!current.audio||input.audioKey!==current.audio.key) throw conflict('当前音频已变化，请重新打开任务。');
}
function currentDraft(ctx,input) {
  assertProjectWritable(ctx);
  const current=projectState(ctx);
  assertScope(current,input);
  return current;
}

export async function uploadVocal(request,ctx,{revision,audioKey}) {
  const current=currentDraft(ctx,{revision,audioKey});
  if(Number(request.headers['content-length'])>256*1024**2) throw new Error('人声音轨超过 256 MiB。');
  mkdirSync(folder,{recursive:true});
  const id=randomUUID();
  const target=inside(folder,id+'.vocal');
  let bytes=0;
  try {
    await pipeline(request,new Transform({transform(chunk,_encoding,done) {
      bytes+=chunk.length;
      if(bytes>256*1024**2) done(new Error('人声音轨超过 256 MiB。'));else done(null,chunk);
    }}),createWriteStream(target,{flags:'wx'}));
    const probe=probeMedia(target);
    const stream=probe.streams.find(item=>item.codec_type==='audio');
    const duration=Number(stream?.duration??probe.format.duration);
    if(!stream||!positive(duration)||Math.abs(duration-current.audio.info.duration)>.5) {
      throw new Error('请导入与歌曲从零对齐、时长相同的人声音轨（容差 0.5 秒）。');
    }
    currentDraft(ctx,{revision,audioKey});
    writeJson(inside(folder,id+'.vocal.json'),{projectId:ctx.id,audioKey,revision});
    return {id,duration};
  } catch(error) {rmSync(target,{force:true});throw error;}
}

function persist(job) {
  try {writeJson(taskFile(job.id),publicJob(job));}
  catch(error) {if(!['EPERM','EBUSY','EACCES'].includes(error.code))throw error;}
}
function run(job,program,args,onLog) {
  return new Promise((resolvePromise,reject)=>{
    if(job.status==='cancelling') {reject(new Error('任务已取消。'));return;}
    const child=spawn(program,args,{cwd:aiCwd,windowsHide:true,stdio:['ignore','pipe','pipe']});
    job.cancel=()=>{if(child.exitCode===null)child.kill();};
    if(child.pid)assignInferenceProcess(job.id,child.pid);
    let issue;
    const receive=text=>{
      job.log=(job.log+text).slice(-12000);
      onLog?.(text);
    };
    for(const stream of [child.stdout,child.stderr]) stream.setEncoding('utf8').on('data',receive);
    child.once('error',error=>{issue=error;});
    child.once('close',code=>{
      job.cancel=undefined;
      assignInferenceProcess(job.id,null);
      if(code===0&&!issue)resolvePromise();else reject(issue??new Error('推理进程退出，代码 '+code+'。'));
    });
  });
}

export function readWhisperSegments(json,offset,limit) {
  const language=languageTag(json.result?.language);
  const items=Array.isArray(json.transcription)?json.transcription:[];
  return items.flatMap(item=>{
    if(!positive(item.offsets?.from)||!positive(item.offsets?.to)||typeof item.text!=='string'||!item.text.trim()) return [];
    const start=cueTime(Math.max(offset,offset+item.offsets.from/1000));
    const end=cueTime(Math.min(limit,offset+item.offsets.to/1000));
    if(end<=start) return [];
    const scores=(Array.isArray(item.tokens)?item.tokens:[]).filter(token=>typeof token.text==='string'&&!token.text.startsWith('[_')&&positive(token.p))
      .map(token=>token.p);
    return [{id:randomUUID(),text:item.text.trim().slice(0,1500),start,end,language,confirmed:false,source:'ai',
      ...(scores.length?{confidence:Math.max(0,Math.min(1,scores.reduce((a,b)=>a+b,0)/scores.length))}:{})}];
  });
}

async function processJob(job,request,cues,source) {
  const temp=job.directory;
  try {
    const short=inside(temp,'audio.wav'),target=inside(temp,'text');
    await run(job,findFfmpeg(),['-v','error','-ss',String(job.from),'-t',String(job.to-job.from),'-i',source,
      '-ac','1','-ar','16000','-c:a','pcm_s16le',short]);
    job.stage='inference';job.progress=null;persist(job);
    const fileArgs=['-m',relative(aiCwd,inside(modelDirectory,job.model)),'-f',relative(aiCwd,short),
      '-l',request.language,'-pp','-ojf','-of',relative(aiCwd,target)];
    if(job.device==='cpu')fileArgs.push('--no-gpu');
    let lastRate=0;
    await run(job,binary(job.device),fileArgs,()=>{
      const rate=[...job.log.matchAll(/progress\s*=\s*(\d+)\s*%/gi)].at(-1);
      if(rate) {
        const percent=Math.min(99,Number(rate[1]));
        if(percent>lastRate){job.progress=percent;lastRate=percent;persist(job);}
      }
    });
    if(job.status==='cancelling') throw new Error('任务已取消。');
    const cuda=/using CUDA\d+ backend/i.test(job.log);
    if(job.device==='gpu'&&!cuda) throw new Error('该任务未启用 CUDA，已停止提交 GPU 识别结果。');
    job.actualDevice=cuda?job.log.match(/Device \d+:\s*(NVIDIA[^,\r\n]*)/i)?.[1]??'NVIDIA CUDA':'CPU';
    job.stage=job.mode==='alignment'?'alignment':'review';job.progress=null;persist(job);
    const raw=readJson(target+'.json');
    const recognized=readWhisperSegments(raw,job.from,job.to);
    job.result=job.mode==='alignment'?alignTranscript(cues,recognized):recognized;
    job.language=languageTag(raw.result?.language);
    job.status='complete';job.stage='review';job.progress=100;
  } catch(error) {
    const aborted=job.status==='cancelling';
    job.status=aborted?'cancelled':'failed';job.stage=job.status;
    job.error=aborted?null:error.message;
  } finally {
    job.finishedAt=Date.now();
    releaseInference(job.id);
    try {persist(job);}
    finally {
      running.delete(job.id);
      rmSync(temp,{recursive:true,force:true,maxRetries:2});
      if(request.vocal) {
        rmSync(inside(folder,request.vocal+'.vocal'),{force:true});
        rmSync(inside(folder,request.vocal+'.vocal.json'),{force:true});
      }
    }
  }
}

export function startLyricAi(ctx,request) {
  const current=currentDraft(ctx,request);
  const allowed=lyricAiOptions();
  const {mode,model,device}=request;
  if(!['ai','alignment'].includes(mode)||!allowed.models.includes(model)||!allowed.devices.includes(device)) {
    throw new Error('请选择已安装的识别模型与推理设备。');
  }
  const requested=languageTag(request.language,'');
  const language=request.language==='auto'||requested==='und'?'auto':requested.split('-')[0];
  if(!language) throw new Error('识别语言无效。');
  const {from,to}=request;
  if(!positive(from)||!positive(to)||from<0||to>current.audio.info.duration+.001||to-from<.25||to-from>180) {
    throw new Error('请选择歌曲中 0.25–180 秒的识别区间。');
  }
  const cues=parseCues(request.cues??[],current.audio.info.duration);
  if(request.trackId!=='project'&&!/^node:[a-zA-Z0-9_-]{1,90}$/.test(request.trackId)) {
    throw new Error('歌词轨道无效。');
  }
  let source=ctx.audioPath(current.audio.info.audioFile);
  if(request.vocal) {
    if(!idPattern.test(request.vocal))throw new Error('人声音轨标识无效。');
    const meta=readJson(inside(folder,request.vocal+'.vocal.json'));
    if(meta.projectId!==ctx.id||meta.audioKey!==request.audioKey||meta.revision!==request.revision) throw conflict('人声音轨已过期。');
    source=inside(folder,request.vocal+'.vocal');
  }
  const id=randomUUID(),directory=workFile(id);
  reserveInference(id,ctx.id);
  try {mkdirSync(directory,{recursive:true});}
  catch(error){releaseInference(id);throw error;}
  const selected=Array.isArray(request.selected)?new Set(request.selected):null;
  const chosen=cues.filter(cue=>selected?selected.has(cue.id):cue.start===null||cue.start<to&&(cue.end??cue.start)>=from);
  const job={id,directory,projectId:ctx.id,revision:current.revision,audioKey:request.audioKey,
    trackId:request.trackId,cueKey:keyOf(cues),mode,model,device,from,to,status:'running',stage:'decode',
    progress:null,log:'',createdAt:Date.now(),result:[]};
  running.set(id,job);persist(job);
  void processJob(job,{language,vocal:request.vocal},chosen,source).catch(error=>console.error(error.message));
  return publicJob(job);
}

export function lyricAiJob(ctx,id) {
  if(!idPattern.test(id)) return null;
  const path=taskFile(id);
  const active=running.get(id);
  const job=active?publicJob(active):existsSync(path)?readJson(path):null;
  if(!job||job.projectId!==ctx.id) return null;
  const current=projectState(ctx);
  if(job.audioKey!==current.audio?.key||job.revision!==current.revision) {
    return {...job,status:'stale',result:[],error:'音频或已保存的项目版本已变化，请重新运行。'};
  }
  if(!active&&['running','cancelling'].includes(job.status)&&currentInference()?.id!==id) {
    return {...job,status:'failed',error:'识别服务已重新启动。可以重新运行任务。'};
  }
  return job;
}
export function cancelLyricAi(ctx,id) {
  const job=running.get(id);
  if(!job||job.projectId!==ctx.id) throw conflict('此项目没有可取消的识别任务。');
  job.status='cancelling';job.stage='cancelling';job.cancel?.();persist(job);
  return publicJob(job);
}

