import {createHash,randomUUID} from 'node:crypto';
import {closeSync,mkdirSync,openSync,readSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {cacheRoot,root} from './runtime.mjs';
import {decodeAnalysisSamples} from './audio-analysis.mjs';
import {visualAnalysisVersion,visualAnalysisRate,visualBlockSize,visualHeaderSize,visualMagic,visualSampleRate} from '../src/audio-visual-format.ts';

export function visualFileName(key) {
  const identity=[key,visualAnalysisVersion,visualAnalysisRate,visualSampleRate,visualBlockSize].join('/');
  return 'visual-v'+visualAnalysisVersion+'-'+createHash('sha256').update(identity).digest('hex')+'.bin';
}

export function analyzeVisualData(samples) {
  const count=samples.length/2;
  const step=visualSampleRate/visualAnalysisRate;
  const frames=Math.ceil(count/step),blocks=Math.ceil(count/visualBlockSize);
  const waveOffset=visualHeaderSize+frames*4;
  const output=Buffer.alloc(waveOffset+blocks*3);
  output.write(visualMagic,0,'ascii');
  output.writeUInt32LE(frames,4);
  output.writeUInt32LE(count,8);
  output.writeUInt32LE(visualSampleRate,12);
  output.writeUInt32LE(visualBlockSize,16);
  for(let n=0;n<frames;n++) {
    const from=Math.max(0,n*step-step/2);
    const to=Math.min(count,n*step+step/2);
    let left=0,right=0;
    for(let s=from;s<to;s++) {
      left+=samples[s*2]**2;
      right+=samples[s*2+1]**2;
    }
    output.writeUInt16LE(Math.round(65535*Math.min(1,Math.sqrt(left/(to-from)))),visualHeaderSize+n*4);
    output.writeUInt16LE(Math.round(65535*Math.min(1,Math.sqrt(right/(to-from)))),visualHeaderSize+n*4+2);
  }
  const quantize=(n)=>Math.max(-127,Math.min(127,Math.round(n*127)));
  for(let n=0;n<blocks;n++) {
    const from=n*visualBlockSize,to=Math.min(count,from+visualBlockSize);
    let low=Infinity,high=-Infinity,sum=0;
    for(let s=from;s<to;s++) {
      const mixed=(samples[s*2]+samples[s*2+1])/2;
      low=Math.min(low,mixed);high=Math.max(high,mixed);sum+=mixed;
    }
    const offset=waveOffset+n*3;
    output.writeInt8(quantize(low),offset);
    output.writeInt8(quantize(high),offset+1);
    output.writeInt8(quantize(sum/(to-from)),offset+2);
  }
  return output;
}

export function validVisualCache(file) {
  let fd;
  try {
    fd=openSync(file,'r');
    const header=Buffer.alloc(visualHeaderSize);
    if(readSync(fd,header)!==header.length||header.toString('ascii',0,4)!==visualMagic) return false;
    const frames=header.readUInt32LE(4),samples=header.readUInt32LE(8);
    return samples>0&&header.readUInt32LE(12)===visualSampleRate&&header.readUInt32LE(16)===visualBlockSize&&
      frames===Math.ceil(samples*visualAnalysisRate/visualSampleRate)&&
      statSync(file).size===visualHeaderSize+frames*4+Math.ceil(samples/visualBlockSize)*3;
  } catch(error) {
    if(error.code==='ENOENT') return false;
    throw error;
  } finally {if(fd!==undefined) closeSync(fd);}
}

function processExists(pid) {
  try {process.kill(pid,0);return true;}
  catch(error) {return error.code==='EPERM';}
}

export async function ensureVisualCache(source,target) {
  if(validVisualCache(target)) return;
  const work=cacheRoot;
  mkdirSync(work,{recursive:true});
  const db=new DatabaseSync(resolve(work,'visual-analysis.sqlite'));
  const pid=process.pid;
  const id=randomUUID();
  let acquired=false;
  const temp=target+'.'+id+'.tmp';
  try {
    db.exec('PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS builders (target TEXT PRIMARY KEY, id TEXT, pid INTEGER)');
    while(!acquired) {
      if(validVisualCache(target)) return;
      db.exec('BEGIN IMMEDIATE');
      try {
        const owner=db.prepare('SELECT pid FROM builders WHERE target=?').get(target);
        if(!owner||!processExists(owner.pid)) {
          db.prepare('INSERT OR REPLACE INTO builders(target,id,pid) VALUES (?,?,?)').run(target,id,pid);
          acquired=true;
        }
        db.exec('COMMIT');
      } catch(error) {db.exec('ROLLBACK');throw error;}
      if(!acquired) await sleep(250);
    }
    if(validVisualCache(target)) return;
    writeFileSync(temp,analyzeVisualData(decodeAnalysisSamples(source)),{flag:'wx'});
    renameSync(temp,target);
  } finally {
    rmSync(temp,{force:true});
    if(acquired) db.prepare('DELETE FROM builders WHERE target=? AND id=?').run(target,id);
    db.close();
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  await ensureVisualCache(process.argv[2],process.argv[3]).catch(error=>{
    console.error(error.message);
    process.exitCode=1;
  });
}

