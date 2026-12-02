import {spawn, spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {closeSync, copyFileSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {basename,dirname,extname,isAbsolute,relative,resolve,sep} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {cacheRoot,dataRoot,defaultProject,desktop,inside,projectIdFor,projectLibraryRoot,root} from './runtime.mjs';
import {frameAt,renderLayers} from '../src/project.ts';
import {addressedLayer,lyricExportIssue,projectImageFiles,wantsVisualData} from '../src/canvas-model.ts';
import {validVisualCache} from './audio-visual-cache.mjs';
import {assertProjectWritable,probeMedia, projectState, readJson, validateProject, writeJson} from './project-state.mjs';
import {engineSpec} from './render-engine.mjs';
import {planExport} from '../src/export-plan.ts';
import {listExportFiles} from './export-files.mjs';
import {readPreferences} from './preferences.mjs';

const work = resolve(cacheRoot, 'export-jobs');
const historyDirectory=desktop?resolve(dataRoot,'settings'):work;
function pathKey(absolute) {
  const child=relative(dataRoot,absolute);
  return desktop&&child&&!isAbsolute(child)&&child!=='..'&&!child.startsWith('..'+sep)
    ?'@data/'+child.split(sep).join('/') : absolute;
}
const storedPath=value=>value?.startsWith('@data/')?inside(dataRoot,value.slice(6)):value;
const jobJson=job=>JSON.stringify({...job,target:job.target?pathKey(job.target):job.target});
const readJob=job=>({...job,target:storedPath(job.target)});
const guardPath = resolve(root, 'scripts/export-guard.ps1');
const idPattern = /^[a-f0-9-]{36}$/;
const activeError = '已有导出任务正在运行。请等待任务结束，或先取消当前任务。';
let connection;
let cleanupAfterCommit;

export function conflict(message = activeError) {
  return Object.assign(new Error(message), {status:409});
}

function database() {
  if (connection) return connection;
  mkdirSync(work, {recursive:true});
  connection = new DatabaseSync(resolve(historyDirectory, 'history.sqlite'));
  connection.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, project TEXT, created INTEGER, active INTEGER, record TEXT); CREATE UNIQUE INDEX IF NOT EXISTS one_active ON jobs(active) WHERE active=1;');
  return connection;
}

function transaction(callback) {
  const db = database();
  db.exec('BEGIN IMMEDIATE');
  cleanupAfterCommit = [];
  try {
    const value = callback(db);
    db.exec('COMMIT');
    for (const folder of cleanupAfterCommit) {
      try { rmSync(folder,{recursive:true,force:true,maxRetries:3}); }
      catch (error) { console.error('导出暂存清理失败', folder, error.message); }
    }
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally { cleanupAfterCommit = undefined; }
}

function directory(id) {
  if (!idPattern.test(id)) throw new Error('任务标识无效。');
  return resolve(work, id);
}
const record = (row) => row ? readJob(JSON.parse(row.record)) : null;
function getActive(db) {
  return record(db.prepare('SELECT record FROM jobs WHERE active=1').get());
}
const readOptional = (file) => existsSync(file) ? readJson(file) : null;

function liveInference(db) {
  db.exec('CREATE TABLE IF NOT EXISTS lyric_inference (slot INTEGER PRIMARY KEY, id TEXT, project TEXT, parent INTEGER, child INTEGER)');
  const job=db.prepare('SELECT id, project, parent, child FROM lyric_inference WHERE slot=1').get();
  if(!job) return null;
  const alive=(pid)=>{
    if(!pid) return false;
    try {process.kill(pid,0);return true;} catch(error){return error.code==='EPERM';}
  };
  if(alive(job.parent)||alive(job.child)) return job;
  db.prepare('DELETE FROM lyric_inference WHERE id=?').run(job.id);
  return null;
}
export function currentInference() {
  return transaction(db=>{const job=liveInference(db);return job?{id:job.id,projectId:job.project}:null;});
}
export function reserveInference(id,projectId) {
  return transaction(db=>{
    if(reconcile(db)) throw conflict('正在导出视频，完成后即可启动歌词识别。');
    if(liveInference(db)) throw conflict('已有歌词识别或自动对齐任务。');
    db.prepare('INSERT INTO lyric_inference(slot,id,project,parent) VALUES (1,?,?,?)').run(id,projectId,process.pid);
  });
}
export function assignInferenceProcess(id,pid) {
  transaction(db=>db.prepare('UPDATE lyric_inference SET child=? WHERE id=?').run(pid,id));
}
export function releaseInference(id) {
  transaction(db=>db.prepare('DELETE FROM lyric_inference WHERE id=?').run(id));
}
function publicData(job, live = false) {
  if (!job) return null;
  const {guardPid, launchedAt, target, ...value} = job;
  const stage = live ? readOptional(resolve(directory(job.id), 'progress.json')) : null;
  const timing = Math.max(0, ((value.finishedAt ?? Date.now()) - value.createdAt) / 1000);
  return {...value,outputDirectory:target?dirname(target):null,projectId:value.projectId??(target?projectIdFor(dirname(dirname(target))):null),...stage,elapsed:timing,busy:live,
    ...(value.status === 'cancelling' ? {stage:'cancelling', eta:null} : {})};
}

function guardArguments(mode, id, args = []) {
  return ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',guardPath,
    '-Mode',mode,'-Workspace',directory(id),'-JobId',id,...args];
}
function probedExit(job) {
  const result = spawnSync('powershell.exe', guardArguments('Probe',job.id, [
    '-GuardPid',String(job.guardPid),'-LaunchedAt',String(job.launchedAt),
  ]), {encoding:'utf8', windowsHide:true, timeout:10000});
  return result.status === 0 && result.stdout.trim() === 'exited';
}

function publish(source, dest, temp) {
  mkdirSync(resolve(dest,'..'), {recursive:true});
  try {
    linkSync(source,dest);
  } catch (error) {
    if (error.code === 'EEXIST') {
      const left = statSync(source);
      const right = statSync(dest);
      if (left.dev === right.dev && left.ino === right.ino && left.ino) return;
      throw new Error('目标文件已存在。请重新导出以生成新的文件名。');
    }
    if (error.code !== 'EXDEV') throw error;
    try {
      if (!existsSync(dest)) copyFileSync(source,temp);
      if (existsSync(dest)) {
        const left = statSync(temp);
        const right = statSync(dest);
        if (left.dev === right.dev && left.ino === right.ino && left.ino) return;
        throw new Error('目标文件已存在。请重新导出以生成新的文件名。');
      }
      linkSync(temp,dest);
    } finally { rmSync(temp,{force:true}); }
  }
}

function reconcile(db) {
  const job = getActive(db);
  if (!job) return null;
  const folder = directory(job.id);
  const guardResult = readOptional(resolve(folder,'exit.json'));
  if (!guardResult) {
    const heartbeat = resolve(folder,'heartbeat');
    const last = existsSync(heartbeat) ? statSync(heartbeat).mtimeMs : job.launchedAt;
    if (Date.now() - last < 20000 || !probedExit(job)) return job;
  } else if (guardResult.verify && !probedExit(job)) {
    return job;
  }
  const result = readOptional(resolve(folder, 'result.json'));
  const captured = publicData(job,true);
  Object.assign(job, {
    progress:captured.progress, renderedFrames:captured.renderedFrames, encodedFrames:captured.encodedFrames,
    speed:captured.speed, eta:null, finishedAt:Date.now(), filename:null,
    engine:result?.engine ?? captured.engine, telemetry:captured.telemetry, timings:result?.timings,
  });
  const temp = resolve(job.target,'..','.'+job.id+'.part');
  if (job.status === 'cancelling' || guardResult?.code === 2) {
    job.status = job.stage = 'cancelled';
  } else if (guardResult?.code === 0 && result?.success) {
    try {
      const incoming = resolve(folder, 'result.' + job.format.toLowerCase());
      if (statSync(incoming).size < 1) throw new Error('导出文件为空。');
      publish(incoming,job.target,temp);
      job.size = statSync(job.target).size;
      job.filename = job.name;
      job.status = job.stage = 'complete';
      job.progress = 100;
      job.renderedFrames = job.encodedFrames = job.totalFrames;
      job.duration = result.duration ?? job.duration;
    } catch (error) {
      job.status = job.stage = 'failed';
      job.error = error.message;
    }
  } else {
    job.status = job.stage = 'failed';
    const diagnostics = ['guard.log','render.log'].map((name)=>resolve(folder,name)).filter(existsSync)
      .map((file)=>readFileSync(file,'utf8').trim().slice(-3600)).join('\n').trim();
    job.error = result?.error || guardResult?.error || diagnostics || '渲染进程意外退出（' + (guardResult?.code ?? '状态未返回') + '）。';
  }
  db.prepare('UPDATE jobs SET active=0, record=? WHERE id=?').run(jobJson(job),job.id);
  cleanupAfterCommit.push(folder);
  return null;
}

// Coordinate asset writes, job creation and snapshotting across service processes and the CLI.
export function withProjectWrite(fn, {blockExport = true, blockInference = false} = {}) {
  return transaction((db) => {
    const active = reconcile(db);
    if (active && blockExport) throw conflict();
    if(blockInference&&liveInference(db)) throw conflict('歌词识别正在运行。请等待任务结束。');
    return fn(active);
  });
}

function deletionTable(db) {
  db.exec('CREATE TABLE IF NOT EXISTS deleted_projects (id TEXT PRIMARY KEY, library TEXT, original TEXT, name TEXT, removedAt INTEGER, records TEXT)');
}
export function withProjectDeletion(ctx,operation) {
  return transaction(db=>{
    const job=reconcile(db);
    if(job&&db.prepare('SELECT 1 FROM jobs WHERE id=? AND project=?').get(job.id,pathKey(ctx.projectDir))) {
      throw conflict('此项目正在导出，请等待或取消任务后再删除。');
    }
    if(liveInference(db)?.project===ctx.id) throw conflict('此项目正在识别歌词，请等待或取消任务后再删除。');
    deletionTable(db);
    const history=db.prepare('SELECT record FROM jobs WHERE project=? AND active=0').all(pathKey(ctx.projectDir)).map(record);
    const save=(name,records)=>db.prepare('INSERT INTO deleted_projects VALUES (?,?,?,?,?,?)')
      .run(randomUUID(),pathKey(projectLibraryRoot),pathKey(ctx.projectDir),name,Date.now(),'['+records.map(jobJson).join(',')+']');
    return operation(history,save);
  });
}
export function deletedProjectExports() {
  return transaction(db=>{
    deletionTable(db);
    const rows=db.prepare('SELECT * FROM deleted_projects WHERE library=? ORDER BY removedAt DESC').all(pathKey(projectLibraryRoot));
    return rows.filter(row=>!existsSync(storedPath(row.original))).flatMap(row=>JSON.parse(row.records).map(readJob).map(({target,guardPid,launchedAt,...job})=>{
      const file=publishedFile({...job,target});
      return {...job,removedProject:row.id,projectId:null,projectName:row.name,
        ...(job.status==='complete'&&!file?{status:'deleted',filename:null}:{}),
      };
    }));
  });
}
export function deletedProjectExportFile(project,jobId) {
  return transaction(db=>{
    deletionTable(db);
    const row=db.prepare('SELECT records FROM deleted_projects WHERE id=? AND library=?').get(project,pathKey(projectLibraryRoot));
    const job=row&&JSON.parse(row.records).find(job=>job.id===jobId);
    return job?publishedFile(readJob(job)):null;
  });
}

function safeTitle(title) {
  const readable = title.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g,'-').trim();
  return Array.from(readable).slice(0,65).join('').replace(/^[. ]+|[. ]+$/g,'') || 'Visualizer';
}

function renderSpec(raw,state,ctx) {
  if (!state.audio) throw new Error('请先导入音频。');
  if (raw.audioKey !== undefined && raw.audioKey !== state.audio.key) {
    throw conflict('音频已在另一个页面更换，请刷新项目后再导出。');
  }
  const info = state.audio.info;
  const project = validateProject(raw.project ?? state.project,info.duration,ctx);
  const layer = raw.layer ?? 'full';
  if (typeof layer!=='string' || (!renderLayers.includes(layer) && !addressedLayer(project,layer))) throw new Error('未知导出图层。');
  const lyricIssue=lyricExportIssue(project,layer);
  if(lyricIssue) throw new Error(lyricIssue);
  const defaults=readPreferences();
  const fps=raw.fps??defaults.fps;
  if (fps !== 30 && fps !== 60) throw new Error('帧率支持 30 或 60 FPS。');
  project.fps = fps;
  const height=raw.height??defaults.height;
  if (![540,720,1080,2160].includes(height)) throw new Error('分辨率无效。');
  const range = raw.range ?? 'full';
  if (!['full','preview'].includes(range)) throw new Error('导出范围无效。');
  const engine=engineSpec({pipeline:defaults.pipeline,quality:defaults.quality,
    ...Object.fromEntries(Object.entries(raw.engine??{}).filter(([,value])=>value!==undefined))},raw.concurrency);
  if(raw.name!==undefined&&(typeof raw.name!=='string'||raw.name.length>80)) throw new Error('导出名称应为 1–80 个字符。');
  const start = raw.start ?? (range === 'preview' ? info.previewStart : 0);
  const seconds = raw.seconds ?? (range === 'preview' ? 15 : info.duration);
  if (!Number.isFinite(start) || start < 0 || start >= info.duration ||
      !Number.isFinite(seconds) || seconds <= 0) throw new Error('选段范围无效。');
  const total = Math.ceil(info.duration * fps);
  const startFrame = Math.min(total - 1, frameAt(start,fps));
  const frames = Math.min(total - startFrame, frameAt(seconds,fps));
  if (frames < 1) throw new Error('选段内没有可导出的帧。');
  const still = raw.still === true && layer !== 'srt';
  const format = layer === 'srt' ? 'SRT' : still ? 'PNG' : ['full','background'].includes(layer) ? 'MP4' : 'MOV';
  const width = height * 16 / 9;
  const spec={project, layer, fps, height, width, range, startFrame, frames, engine, format, still,
    customName:raw.name};
  const plan=planExport(spec);
  if (plan.blocked) throw new Error(plan.reason);
  return {...spec,plan};
}

function snapshot(folder,spec,track,ctx) {
  const publicDir = resolve(folder,'public');
  const media = resolve(publicDir,'media');
  mkdirSync(media,{recursive:true});
  const entries = new Map([
    [track.info.audioFile, ctx.audioPath(track.info.audioFile)],
    ...projectImageFiles(spec.project).map((file) => [file,ctx.media(file)]),
  ]);
  for (const [name,file] of entries) copyFileSync(file,resolve(media,name));
  copyFileSync(ctx.media(track.dataFile),resolve(media,'analysis.bin'));
  if(wantsVisualData(spec.project,spec.layer)) {
    const cache=ctx.media(track.info.visualFile);
    if(validVisualCache(cache)) copyFileSync(cache,resolve(media,track.info.visualFile));
  }
  writeJson(resolve(media,'analysis.json'),track.info);
  writeJson(resolve(folder,'snapshot.json'),spec);
}

export function publicationDirectory(ctx) {
  const directory=readPreferences().exportDirectory||(desktop?resolve(dataRoot,'exports'):null);
  if(!directory) return ctx.outputDir;
  const bucket=ctx.id??createHash('sha256').update(ctx.projectDir).digest('hex').slice(0,16);
  return inside(directory,bucket);
}

export function startExport(raw,{prototype=null,ctx=defaultProject}={}) {
  if (process.platform !== 'win32') throw new Error('当前版本的安全导出任务需要 Windows。');
  const id = randomUUID();
  const folder = directory(id);
  let job;
  try {
    job = transaction((db) => {
      if (reconcile(db)) throw conflict();
      if(liveInference(db)) throw conflict('歌词识别或自动对齐正在运行。请等待任务完成，或在歌词工作台取消。');
      assertProjectWritable(ctx);
      const state=projectState(ctx);
      const spec=renderSpec(raw,state,ctx);
      if (prototype && ['client','canvas'].includes(prototype)) spec.prototype = prototype;
      const title = safeTitle(spec.customName ?? spec.project.title);
      const rangeName=spec.range==='preview'?'预览':spec.layer==='full'?'全曲':
        safeTitle(addressedLayer(spec.project,spec.layer)?.name??spec.layer);
      const name = title + '-' + rangeName + '-' + spec.height + 'p-' + spec.fps + 'fps-' + id.slice(0,8) + '.' + spec.format.toLowerCase();
      const target=inside(publicationDirectory(ctx),name);
      snapshot(folder,spec,state.audio,ctx);
      const temp = resolve(folder,'temp');
      mkdirSync(temp,{recursive:true});
      const launchedAt = Date.now();
      const log = openSync(resolve(folder,'guard.log'),'a');
      let child;
      try {
        child = spawn('powershell.exe',guardArguments('Run',id,[
          '-NodePath',process.execPath,'-WorkerPath',resolve(root,'scripts/render-worker.mjs'),
        ]), {cwd:root, windowsHide:true, stdio:['ignore',log,log],
          env:{...process.env,VISUALIZER_PROJECT:ctx.projectDir,TMP:temp,TEMP:temp,TMPDIR:temp}});
      } finally { closeSync(log); }
      child.on('error', () => {});
      if (!child.pid) throw new Error('无法启动 Windows 导出保护进程。');
      child.unref();
      const item = {id,name,filename:null,createdAt:launchedAt,launchedAt,guardPid:child.pid,target,projectId:ctx.id,
        status:'running',stage:'prepare',progress:0,renderedFrames:0,encodedFrames:0,totalFrames:spec.still || spec.format === 'SRT' ? 0 : spec.frames,
        speed:null,eta:null,error:null,size:null,format:spec.format,duration:spec.frames/spec.fps,width:spec.width,height:spec.height,fps:spec.fps};
      db.prepare('INSERT INTO jobs(id,project,created,active,record) VALUES (?,?,?,?,?)')
        .run(id,pathKey(ctx.projectDir),item.createdAt,1,jobJson(item));
      return item;
    });
  } catch (error) {
    rmSync(folder,{recursive:true,force:true});
    throw error;
  }
  // A guard cannot spawn rendering before the durable reservation commits.
  writeFileSync(resolve(folder,'launch'),'');
  return publicData(job,true);
}

export function activeJob() {
  return transaction((db) => publicData(reconcile(db),true));
}

export function getJob(id,ctx=defaultProject) {
  return transaction((db) => {
    const active = reconcile(db);
    const stored=record(db.prepare('SELECT record FROM jobs WHERE id=? AND project=?').get(id,pathKey(ctx.projectDir)));
    return stored?publicData(active?.id===id?active:stored,active?.id===id):null;
  });
}

export function cancelExport(id,ctx=null) {
  return transaction((db) => {
    const active = reconcile(db);
    const owner=ctx&&db.prepare('SELECT 1 FROM jobs WHERE id=? AND project=?').get(id,pathKey(ctx.projectDir));
    if (active?.id!==id||(ctx&&!owner)) throw conflict('任务已结束或任务标识不匹配。');
    writeFileSync(resolve(directory(id),'cancel'),'');
    active.status = 'cancelling';
    db.prepare('UPDATE jobs SET record=? WHERE id=?').run(jobJson(active),id);
    return publicData(active,true);
  });
}

const fileMetadata = new Map();
function legacyFile(name,ctx) {
  const file=ctx.output(name);
  const stat = statSync(file);
  if (!stat.isFile()) return null;
  const key=file+':'+stat.mtimeMs+':'+stat.size;
  if (!fileMetadata.has(key)) {
    let video, duration;
    if (/\.(mov|mp4)$/i.test(name)) {
      try {
        const probe = probeMedia(file);
        video = probe.streams.find((stream) => stream.codec_type === 'video');
        duration = Number(probe.format.duration);
      } catch {}
    }
    const parts = video?.r_frame_rate?.split('/').map(Number);
    fileMetadata.set(key, {id:name,name:basename(name),filename:name,projectId:ctx.id,createdAt:stat.mtimeMs,outputDirectory:dirname(file),status:'complete',size:stat.size,
      width:video?.width,height:video?.height,fps:parts?.[1] ? parts[0]/parts[1] : null,
      duration:Number.isFinite(duration) ? duration : null,format:extname(name).slice(1).toUpperCase()});
  }
  return fileMetadata.get(key);
}

function finishedJobs(ctx) {
  return transaction(db=>{
    reconcile(db);
    return db.prepare('SELECT record FROM jobs WHERE project=? AND active=0 ORDER BY created DESC').all(pathKey(ctx.projectDir)).map(record);
  });
}
function publishedFile(job) {
  if(job.status!=='complete'||!job.filename||typeof job.target!=='string'||basename(job.target)!==job.filename) return null;
  try {
    const file=inside(dirname(job.target),job.filename);
    return statSync(file,{throwIfNoEntry:false})?.isFile()?file:null;
  } catch {return null;}
}
export function projectExportFiles(ctx) {
  const files=new Map(listExportFiles(ctx).map(name=>[name,ctx.output(name)]));
  for(const job of finishedJobs(ctx)) {
    const file=publishedFile(job);
    if(file) files.set(job.filename,file);
  }
  return files;
}
export function exportFilePath(ctx,name) {
  for(const job of finishedJobs(ctx)) {
    if(job.filename!==name) continue;
    const file=publishedFile(job);
    if(file) return file;
  }
  const local=ctx.output(name);
  return statSync(local,{throwIfNoEntry:false})?.isFile()?local:null;
}
export function exportHistory(ctx=defaultProject) {
  const jobs=finishedJobs(ctx);
  const tracked=new Set(jobs.map(job=>job.filename).filter(Boolean));
  const files=listExportFiles(ctx).filter(name=>!tracked.has(name)).map(name=>legacyFile(name,ctx)).filter(Boolean);
  return [...jobs.map(job=>publicData(job.filename&&!publishedFile(job)?{...job,filename:null}:job)),...files]
    .sort((a,b)=>b.createdAt-a.createdAt);
}
