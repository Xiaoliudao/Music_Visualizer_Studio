import {parseArgs} from 'node:util';
import {setTimeout as sleep} from 'node:timers/promises';
import {cancelExport, getJob, startExport} from './export-jobs.mjs';
import {readJson} from './project-state.mjs';
import {requireSelectedProject} from './runtime.mjs';

requireSelectedProject();
const {values} = parseArgs({options:{
  layer:{type:'string'}, preview:{type:'boolean'}, still:{type:'boolean'},
  start:{type:'string'}, seconds:{type:'string'}, fps:{type:'string'}, size:{type:'string'},
  name:{type:'string'}, config:{type:'string'}, concurrency:{type:'string'},
  pipeline:{type:'string'}, engine:{type:'string'}, graphics:{type:'string'}, quality:{type:'string'},
}});
const number = (key) => values[key] === undefined ? undefined : Number(values[key]);
const job = startExport({project:values.config ? readJson(values.config) : undefined,layer:values.layer,
  range:values.preview ? 'preview' : 'full',still:values.still,start:number('start'),seconds:number('seconds'),
  fps:number('fps'),height:number('size'),name:values.name,concurrency:number('concurrency'),
  engine:{pipeline:values.pipeline,mode:values.engine,graphics:values.graphics,quality:values.quality}});
process.on('SIGINT',() => { try { cancelExport(job.id); } catch {} });
let previous;
for (;;) {
  const current=getJob(job.id);
  const line=current.stage+' '+current.progress+'% '+current.renderedFrames+'/'+current.totalFrames;
  if (line!==previous) console.log(line);
  if (!current.busy) {
    if (current.status!=='complete') throw new Error(current.error ?? '导出已取消。');
    console.log(current.filename);
    break;
  }
  previous=line;
  await sleep(850);
}

