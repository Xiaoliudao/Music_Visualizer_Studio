import {existsSync,readdirSync} from 'node:fs';
import {isMediaFileName} from '../src/project.ts';

const outputExt=/\.(?:mp4|mov|srt|png)$/i;
export const isExportFile=name=>isMediaFileName(name)&&outputExt.test(name);
export function isExportPath(path) {
  if(typeof path!=='string'||path.length>600) return false;
  const parts=path.split('/');
  return parts.length<=4&&parts.every(isMediaFileName)&&isExportFile(parts.at(-1));
}
export function listExportFiles(ctx) {
  const result=[];
  function collect(parts) {
    if(parts.length>=4) return;
    const dir=ctx.at('exports',...parts);
    if(!existsSync(dir)) return;
    for(const entry of readdirSync(dir,{withFileTypes:true})) {
      if(!isMediaFileName(entry.name)) continue;
      if(entry.isDirectory()) collect([...parts,entry.name]);
      else if(entry.isFile()&&isExportFile(entry.name)) {
        const name=[...parts,entry.name].join('/');
        if(name.length<=600) result.push(name);
      }
    }
  }
  collect([]);
  return result;
}

