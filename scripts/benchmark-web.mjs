import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {activeJob,cancelExport,getJob,startExport} from './export-jobs.mjs';
import {probeMedia,writeJson} from './project-state.mjs';
import {outputDir,root} from './runtime.mjs';

const [prototype='client',seconds='3',name='phase4-'+prototype+'-'+seconds,height='2160',fps='60']=process.argv.slice(2);
if (!['client','canvas','auto'].includes(prototype) || !Number.isFinite(Number(seconds)) ||
    Number(seconds)<1 || Number(seconds)>15 || !/^[a-zA-Z0-9-]+$/.test(name) ||
    !['1080','2160'].includes(height) || !['30','60'].includes(fps)) throw new Error('Invalid benchmark options.');
if (activeJob()) throw new Error('The global export lock is occupied.');
const start=performance.now();
const job=startExport({range:'preview',layer:'full',height:Number(height),fps:Number(fps),start:71,seconds:Number(seconds),name},
  prototype==='auto'?undefined:{prototype});
process.on('SIGINT',()=>{try {cancelExport(job.id);} catch {}});
let previous='';
for (;;) {
  const current=getJob(job.id);
  const progress=current.stage+' '+current.renderedFrames+'/'+current.totalFrames;
  if (progress!==previous) console.log(progress);
  previous=progress;
  if (!current.busy) {
    const file=current.filename ? resolve(outputDir,current.filename) : null;
    const elapsed=(performance.now()-start)/1000;
    const summary={job:current,elapsed,fps:current.status==='complete'?current.totalFrames/elapsed:null,file,
      ...(file ? {media:probeMedia(file)} : {})};
    const reports=resolve(root,'.work','gpu-qa');
    mkdirSync(reports,{recursive:true});
    writeJson(resolve(reports,name+'.json'),summary);
    const {media,...brief}=summary;
    console.log(JSON.stringify(brief));
    if(current.status!=='complete')process.exitCode=1;
    break;
  }
  await sleep(400);
}

