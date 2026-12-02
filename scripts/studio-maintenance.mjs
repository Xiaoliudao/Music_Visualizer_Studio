import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {lstatSync,mkdirSync,statfsSync,unlinkSync} from 'node:fs';
import {resolve} from 'node:path';
import {promisify} from 'node:util';
import {audioBusy,currentAudioWork} from './audio-import.mjs';
import {validVisualCache} from './audio-visual-cache.mjs';
import {activeJob,conflict,currentInference,withProjectWrite} from './export-jobs.mjs';
import {lyricAiOptions} from './lyrics-ai.mjs';
import {libraryProjects} from './project-library.mjs';
import {projectState} from './project-state.mjs';
import {browserExecutable,cacheRoot,dataRoot,desktop,findFfmpeg,projectLibraryRoot,root,templateLibraryRoot} from './runtime.mjs';
import {readPreferences,version} from './preferences.mjs';

export const logDirectory=desktop?resolve(dataRoot,'logs'):resolve(cacheRoot,'logs');
const run=promisify(execFile);
export const instance=createHash('sha256').update(root.toLowerCase()).digest('hex');
export const managed=process.env.VISUALIZER_MANAGED==='1';
export const mode=process.env.VISUALIZER_MODE??'development';

function volume(directory) {
  try {
    const stats=statfsSync(directory);
    return {availableBytes:stats.bavail*stats.bsize,totalBytes:stats.blocks*stats.bsize};
  } catch {return null;}
}
function cacheEntries(projects) {
  return projects.flatMap(({ctx})=>{
    try {
      const {audio}=projectState(ctx);
      if(!audio||!/^visual-v2-[a-f0-9]{64}\.bin$/.test(audio.info.visualFile)) return [];
      const file=ctx.media(audio.info.visualFile);
      const stat=lstatSync(file,{throwIfNoEntry:false});
      return stat?.isFile()&&validVisualCache(file)?[{file,size:stat.size}]:[];
    } catch {return [];}
  });
}
function cacheSummary(entries) {
  return {count:entries.length,bytes:entries.reduce((sum,{size})=>sum+size,0)};
}
export function settingsState() {
  return {preferences:readPreferences(),version,mode,managed,projectDirectory:projectLibraryRoot,
    defaultProjectDirectory:resolve(dataRoot,'projects'),defaultExportDirectory:desktop?resolve(dataRoot,'exports'):null,templateDirectory:templateLibraryRoot,logDirectory,libraryOverride:Boolean(process.env.VISUALIZER_LIBRARY_ROOT)};
}
export function maintenanceInfo() {
  let ffmpeg=null;
  try {ffmpeg=findFfmpeg();} catch {}
  const preferences=readPreferences();
  return {cache:cacheSummary(cacheEntries(libraryProjects())),ai:lyricAiOptions(),
    ffmpeg,browser:browserExecutable(),node:process.versions.node,
    projectSpace:volume(projectLibraryRoot),exportSpace:preferences.exportDirectory?volume(preferences.exportDirectory):null};
}
export function clearGeneratedWaveforms(hasVisualWork) {
  return withProjectWrite(()=>{
    const projects=libraryProjects();
    if(hasVisualWork||currentAudioWork()||projects.some(({ctx})=>audioBusy(ctx))) throw conflict('音频或波形正在处理，请稍后再清理。');
    const deleted=[];
    let skipped=0;
    for(const entry of cacheEntries(projects)) {
      try {unlinkSync(entry.file);deleted.push(entry);}
      catch {skipped++;}
    }
    return {cleared:cacheSummary(deleted),skipped};
  },{blockInference:true});
}
export function shutdownBlocker(hasVisualWork,pendingRequests) {
  if(activeJob()?.busy) return '正在导出视频。请等待完成，或取消后再退出。';
  if(currentInference()) return '正在识别歌词。请等待完成，或取消后再退出。';
  if(hasVisualWork||currentAudioWork()||pendingRequests>0) return '工作台正在处理上传、分析或其他请求，请稍后再退出。';
  return null;
}
export async function openPublishedFile(file) {
  if(process.platform!=='win32') throw new Error('打开本机文件需要 Windows。');
  await run('powershell.exe',['-NoProfile','-NonInteractive','-Command','Invoke-Item -LiteralPath $env:VISUALIZER_OPEN_FILE'],
    {windowsHide:true,env:{...process.env,VISUALIZER_OPEN_FILE:file},timeout:10000});
}
export function ensureLogDirectory() {mkdirSync(logDirectory,{recursive:true});}
