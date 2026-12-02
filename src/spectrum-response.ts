import {useEffect,useState} from 'react';
import {mediaUrl} from './analysis.ts';
import {readVisualData,visualAnalysisRate,visualBlockSize,visualSampleRate} from './audio-visual-format.ts';
import type {VisualData} from './audio-visual-format.ts';
import type {Analysis} from './analysis.ts';
import type {Drive,SpectrumSettings,VisualOptions} from './spectrum-model.ts';
import {clamp} from './project.ts';

const extraTasks=new Map<string,Promise<VisualData>>();
export function useVisualData(file:string|undefined,base?:string) {
  const url=file?mediaUrl(file,base):undefined;
  const [state,setState]=useState<{file:string;data?:VisualData;error?:Error}>();
  useEffect(()=>{
    if(!url) return;
    let current=true;
    let task=extraTasks.get(url);
    if(!task) {
      task=fetch(url).then(async response=>{
        if(!response.ok) {
          const detail=await response.json().catch(()=>null);
          throw new Error(detail?.error??'无法读取实际波形与左右声道缓存。');
        }
        return readVisualData(await response.arrayBuffer());
      }).catch(error=>{extraTasks.delete(url);throw error;});
      extraTasks.set(url,task);
      if(extraTasks.size>2) extraTasks.delete(extraTasks.keys().next().value!);
    }
    task.then(data=>{if(current)setState({file:url,data});},error=>{if(current)setState({file:url,error});});
    return ()=>{current=false;};
  },[url]);
  return state?.file===url?state:undefined;
}

type Response={levels:number[];peaks:number[]};
type Band={first:number;last:number;mix:number;interpolate:boolean};
function bandMap(size:number,count:number,lo:number,hi:number):Band[] {
  const index=(hz:number)=>size*Math.log(clamp(hz,38,11500)/38)/Math.log(11500/38);
  const low=clamp(Math.floor(index(lo)),0,size-1),high=clamp(Math.ceil(index(hi)),low+1,size);
  const bands=high-low;
  return Array.from({length:count},(_,i)=>{
    if(count>bands) {
      const position=low+(bands-1)*i/Math.max(1,count-1);
      const first=Math.floor(position);
      return {first,last:Math.min(high-1,first+1),mix:position-first,interpolate:true};
    }
    return {first:low+Math.floor(i*bands/count),last:low+Math.floor((i+1)*bands/count)-1,mix:0,interpolate:false};
  });
}
function amount(value:number,settings:SpectrumSettings,options:VisualOptions) {
  const cutoff=(1-options.range)*.62;
  const response=clamp((value*settings.gain-cutoff)/(1-cutoff))**options.response;
  return options.floor+(options.ceiling-options.floor)*response;
}
export function responseAt(analysis:Analysis,extra:VisualData|undefined,time:number,settings:SpectrumSettings,
    options:VisualOptions,minHz:number,maxHz:number):Response {
  const {info,data}=analysis;
  const rate=info.analysisRate;
  const position=clamp(time*rate,0,info.frameCount-1);
  const frame=Math.floor(position);
  const fraction=position-frame;
  const driver:Drive|'stereo'=settings.type==='meter'?'stereo':options.driver;
  const count=driver==='fft'?settings.count:driver==='stereo'?2:1;
  const stride=info.bandCount+info.channels.length;
  const scalar=info.channels.indexOf(driver);
  const bands=driver==='fft'?bandMap(info.bandCount,count,minHz,maxHz):[];
  const factor=(ms:number)=>ms<=0?0:Math.exp(-1000/(rate*ms));
  const smoothing=factor(settings.smoothing*150),attack=factor(options.attack),release=factor(options.release);
  const holdFrames=Math.round(options.hold*rate/1000);
  const peakDecay=factor(Math.max(130,options.release));
  const history=Math.ceil((5*Math.max(options.attack,options.release,settings.smoothing*150)+options.hold)*rate/1000);

  function input(index:number,band:number) {
    if(driver==='fft') {
      const {first,last,mix,interpolate}=bands[band];
      const row=index*stride;
      if(interpolate) return (data[row+first]*(1-mix)+data[row+last]*mix)/255;
      let value=data[row+first];
      for(let k=first+1;k<=last;k++) value=Math.max(value,data[row+k]);
      return value/255;
    }
    if(driver==='left'||driver==='right'||driver==='stereo') {
      if(!extra) return 0;
      const channel=driver==='stereo'?band:driver==='right'?1:0;
      const frame=Math.min(extra.frameCount-1,Math.round(index*visualAnalysisRate/rate));
      return extra.meters.getUint16(frame*4+channel*2,true)/65535;
    }
    return scalar>=0?data[index*stride+info.bandCount+scalar]/255:0;
  }
  const levels:number[]=new Array(count),peaks:number[]=new Array(count);
  for(let i=0;i<count;i++) {
    let smooth=0,level=0,peak=0,lastPeak=-Infinity;
    for(let f=Math.max(0,frame-history);f<=frame;f++){
      const raw=input(f,i);
      smooth=smooth*smoothing+raw*(1-smoothing);
      const coefficient=smooth>level?attack:release;
      level=level*coefficient+smooth*(1-coefficient);
      if(holdFrames>0) {
        if(level>=peak){peak=level;lastPeak=f;}
        else if(f-lastPeak>holdFrames) peak=Math.max(level,peak*peakDecay);
      }
    }
    if(fraction>0&&frame+1<info.frameCount) {
      const next=smooth*smoothing+input(frame+1,i)*(1-smoothing);
      const coefficient=next>level?attack:release;
      level+=fraction*(next-level)*(1-coefficient);
      if(holdFrames>0) {
        if(level>peak) peak=level;
        else if(frame+1-lastPeak>holdFrames) peak=Math.max(level,peak*(1-fraction*(1-peakDecay)));
      }
    }
    function scale(value:number) {
      const scaled=amount(value,settings,options);
      return driver==='stereo'?(scaled>0?clamp(1+20*Math.log10(scaled)/48):0):scaled;
    }
    levels[i]=scale(level);
    peaks[i]=holdFrames>0?scale(Math.max(level,peak)):levels[i];
  }
  return {levels,peaks};
}

export function waveformAt(extra:VisualData|undefined,time:number,density:number,windowMs:number,smoothing:number) {
  const blockRate=visualSampleRate/visualBlockSize;
  const start=(time-windowMs/2000)*blockRate;
  const step=windowMs/1000*blockRate/density;
  const lows:number[]=new Array(density),highs:number[]=new Array(density),signed:number[]=new Array(density);
  for(let i=0;i<density;i++) {
    const center=start+(i+.5)*step;
    let first=Math.floor(start+i*step),last=Math.max(first+1,Math.ceil(start+(i+1)*step));
    if(step<1) {first=Math.floor(center);last=first+1;}
    let lo=Infinity,hi=-Infinity;
    for(let n=first;n<last;n++) {
      const offset=n*3;
      lo=Math.min(lo,extra?.peaks[offset]??0);
      hi=Math.max(hi,extra?.peaks[offset+1]??0);
    }
    const at=center-.5;
    const floor=Math.floor(at);
    const f=at-floor;
    const a=(extra?.peaks[floor*3+2]??0)/127;
    const b=(extra?.peaks[(floor+1)*3+2]??0)/127;
    lows[i]=lo/127;highs[i]=hi/127;signed[i]=a+(b-a)*f;
  }
  if(!smoothing) return {lows,highs,signed};
  const smooth=(values:number[])=>values.map((v,i)=>v*(1-smoothing)+
    ((values[i-1]??v)+(values[i+1]??v))*smoothing/2);
  return {lows:smooth(lows),highs:smooth(highs),signed:smooth(signed)};
}

