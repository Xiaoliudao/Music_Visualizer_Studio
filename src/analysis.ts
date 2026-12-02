import {useEffect,useState} from 'react';
import {staticFile} from 'remotion';
import {clamp,isMediaFileName} from './project.ts';

export type AudioInfo = {
  audioFile:string; audioLabel?:string; duration:number; analysisRate:number; bandCount:number;
  frameCount:number; sampleRate:number; fftSize:number; previewStart:number; channels:string[];
  analysisVersion?:number; visualFile?:string;
  format?:string; codec?:string; sourceSampleRate?:number; sourceChannels?:number; size?:number;
};
export type AnalysisRef = {key:string;metadataFile:string;dataFile:string;mediaBase?:string};
export type AudioTrack = AnalysisRef & {info:AudioInfo};
export type Analysis = {info:AudioInfo;data:Uint8Array};
const snapshot: AnalysisRef={key:'snapshot',metadataFile:'analysis.json',dataFile:'analysis.bin'};
const tasks=new Map<string,Promise<Analysis>>();

export const mediaUrl=(name:string,base?:string)=>base?base+'/'+encodeURIComponent(name):staticFile('media/'+name);

export function loadAnalysis(reference: AnalysisRef = snapshot) {
  const {key,metadataFile,dataFile,mediaBase}=reference;
  const id=JSON.stringify([key,metadataFile,dataFile,mediaBase]);
  const cached=tasks.get(id);
  if (cached) return cached;
  const version=key==='snapshot' ? '' : '?v='+encodeURIComponent(key);
  const loading=Promise.all([
    fetch(mediaUrl(metadataFile,mediaBase)+version),fetch(mediaUrl(dataFile,mediaBase)+version),
  ]).then(async ([metadata,binary])=>{
    if (!metadata.ok || !binary.ok) throw new Error('无法读取当前音频的分析数据。');
    const info:AudioInfo=await metadata.json();
    if (!isMediaFileName(info.audioFile) || !/\.wav$/i.test(info.audioFile)) throw new Error('音频分析缺少有效的播放文件。');
    if (/^[a-f0-9]{64}$/.test(key) && (info as AudioInfo & {key?:string}).key!==key) throw new Error('分析数据与当前音频不匹配。');
    const data=new Uint8Array(await binary.arrayBuffer());
    if (data.length!==info.frameCount*(info.bandCount+info.channels.length)) throw new Error('音频分析文件长度不一致。');
    return {info,data};
  }).catch((error)=>{
    tasks.delete(id);
    throw error;
  });
  tasks.set(id,loading);
  if (tasks.size>5) tasks.delete(tasks.keys().next().value!);
  return loading;
}

export function useAnalysis(reference: AnalysisRef | null = snapshot) {
  const key=reference?.key;
  const visualFile=reference&&'info' in reference?(reference as AudioTrack).info.visualFile:undefined;
  const mediaBase=reference?.mediaBase;
  const identity=[mediaBase,key].join('/');
  const metadataFile=reference?.metadataFile;
  const dataFile=reference?.dataFile;
  const [state,setState]=useState<{key?:string;analysis?:Analysis;error?:Error}>({});
  useEffect(()=>{
    if (key===undefined || !metadataFile || !dataFile) return;
    let current=true;
    loadAnalysis({key,metadataFile,dataFile,mediaBase}).then(
      (analysis)=>{if(current) setState({key:identity,analysis:visualFile?{...analysis,info:{...analysis.info,visualFile}}:analysis});},
      (error:Error)=>{if(current) setState({key:identity,error});},
    );
    return ()=>{current=false;};
  },[key,metadataFile,dataFile,visualFile,mediaBase,identity]);
  return key!==undefined&&state.key===identity?state:{};
}

export function valuesAt(analysis: Analysis,time:number,count:number,smoothing:number,minHz=38,maxHz=11500) {
  const {info,data}=analysis;
  const width=info.bandCount+info.channels.length;
  const at=clamp(time*info.analysisRate,0,info.frameCount-1);
  const timeLeft=Math.floor(at);
  const timeRight=Math.min(info.frameCount-1,timeLeft+1);
  const phase=at-timeLeft;
  const decay=smoothing*0.965;
  const band=(hz:number)=>info.bandCount*Math.log(clamp(hz,38,11500)/38)/Math.log(11500/38);
  const firstBand=clamp(Math.floor(band(minHz)),0,info.bandCount-1);
  const lastBand=clamp(Math.ceil(band(maxHz)),firstBand+1,info.bandCount);
  const bands=lastBand-firstBand;
  const bins=Array.from({length:count},(_,i)=>{
    const first=firstBand+Math.floor(i*bands/count);
    const end=Math.max(first+1,firstBand+Math.floor((i+1)*bands/count));
    let sum=0,weights=0,weight=1;
    for(let ago=0;ago<=24 && weight>0.012;ago++,weight*=decay){
      const left=Math.max(0,timeLeft-ago)*width;
      const right=Math.max(0,timeRight-ago)*width;
      let peak=0;
      for(let bin=first;bin<end;bin++){
        peak=Math.max(peak,data[left+bin]*(1-phase)+data[right+bin]*phase);
      }
      sum+=peak*weight;
      weights+=weight;
    }
    return sum/(weights*255);
  });
  const [rms,bass,mid,treble,onset]=info.channels.map((_,i)=>{
    const n=info.bandCount+i;
    return (data[timeLeft*width+n]*(1-phase)+data[timeRight*width+n]*phase)/255;
  });
  return {bins,rms,bass,mid,treble,onset};
}

