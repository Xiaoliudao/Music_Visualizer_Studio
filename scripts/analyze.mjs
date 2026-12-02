import {basename,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {audioPath,projectDir,requireSelectedProject} from './runtime.mjs';
import {projectState} from './project-state.mjs';
import {stageLocalAudio,startAudioImport} from './audio-import.mjs';

requireSelectedProject();
const current=projectState();
const argument=process.argv[2];
const info=current.audio?.info;
if (!argument && !info) throw new Error('请指定待分析的音频路径。');
const file=argument ? resolve(argument)
  : info.sourceHash ? resolve(projectDir,'audio-sources',info.sourceHash+info.originalExtension)
    : audioPath(info.audioFile);
const id=stageLocalAudio(file,argument ? basename(file) : info.audioLabel ?? basename(file));
const job=startAudioImport({id,keep:true,keepSong:!argument});
while (job.status==='running') await sleep(200);
if (job.status!=='complete') throw new Error(job.error);
console.log(JSON.stringify(job.audio.info));

