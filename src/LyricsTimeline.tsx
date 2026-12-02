import {useEffect,useMemo,useRef,useState} from 'react';
import type {PointerEvent} from 'react';
import {visualBlockSize,visualSampleRate} from './audio-visual-format.ts';
import type {VisualData} from './audio-visual-format.ts';
import {cueTime,hasTime} from './lyrics.ts';
import type {Cue,TimedCue} from './lyrics.ts';
import {timeText} from './lyrics-formats.ts';
import {performersFor} from './performers.ts';
import type {Singer} from './performers.ts';

function vocalLanes(cues:Cue[],roster:Singer[]) {
  type Lane={key:string;label:string;colors:string[];cues:TimedCue[];until:number};
  const rows=new Map<string,Lane[]>();
  for(const cue of cues.filter(hasTime).sort((a,b)=>a.start-b.start)) {
    const singers=performersFor(cue,roster);
    const key=singers.map(singer=>singer.id).join(',');
    const group=rows.get(key)??[];
    let lane=group.find(row=>row.until<=cue.start);
    if(!lane) {
      lane={key,label:singers.length>1?'合唱 · '+singers.map(singer=>singer.short||singer.name).join(' / '):
        singers[0]?.name??'未指定',colors:singers.map(singer=>singer.color),cues:[],until:0};
      group.push(lane);rows.set(key,group);
    }
    lane.cues.push(cue);lane.until=cue.end;
  }
  return [...rows.values()].flat();
}
type Drag={cue:TimedCue;kind:'start'|'end'|'move';x:number;pointer:number;moved:boolean};
export function waveformPath(data:VisualData,duration:number,width:number) {
  const count=Math.min(5000,Math.max(320,Math.ceil(width/2.2)));
  const samples=Math.min(data.peaks.length/3,Math.ceil(duration*visualSampleRate/visualBlockSize));
  let path='';
  for(let i=0;i<count;i++){
    let low=0,high=0;
    const from=Math.floor(samples*i/count),through=Math.ceil(samples*(i+1)/count);
    for(let j=from;j<through;j++) {
      low=Math.min(low,data.peaks[j*3]??0);
      high=Math.max(high,data.peaks[j*3+1]??0);
    }
    path+='M'+Math.round(i*width/count*10)/10+' '+(31-Math.round(high*.235))+'v'+Math.max(1,Math.round((high-low)*.235));
  }
  return path;
}
export function LyricsTimeline({wave,cues,roster,duration,time,selected,active,zoom,following,canSeek,canEdit,status,
    choose,seek,change,begin,finish,cancel}:{
  wave?:VisualData;cues:Cue[];roster:Singer[];duration:number;time:number;selected:string|null;active:ReadonlySet<string>;zoom:number;
  following:boolean;canSeek:boolean;canEdit:boolean;status?:string;choose:(id:string)=>void;seek:(time:number)=>void;
  change:(cue:TimedCue,start:number,end:number)=>void;begin:()=>void;finish:()=>void;cancel:()=>void;
}) {
  const viewport=useRef<HTMLDivElement>(null);
  const [viewportWidth,setViewportWidth]=useState(960);
  useEffect(()=>{
    const element=viewport.current;
    if(!element) return;
    const resize=new ResizeObserver(()=>setViewportWidth(Math.max(1,element.clientWidth)));
    setViewportWidth(Math.max(1,element.clientWidth));
    resize.observe(element);
    return ()=>resize.disconnect();
  },[]);
  const width=Math.min(24000,viewportWidth*zoom);
  const pixels=width/duration;
  const drag=useRef<Drag|null>(null);
  const plot=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const element=viewport.current;
    if(!element||!following||drag.current) return;
    const cursor=time*pixels;
    if(cursor<element.scrollLeft||cursor>element.scrollLeft+viewportWidth-1) {
      element.scrollLeft=Math.max(0,cursor-viewportWidth*.24);
    }
  },[time,pixels,viewportWidth,following]);
  const path=useMemo(()=>wave?waveformPath(wave,duration,width):'', [wave,duration,width]);
  const lanes=useMemo(()=>vocalLanes(cues,roster),[cues,roster]);
  const spacing=[.25,.5,1,2,5,10,15,30,60,120,300].find(step=>step*pixels>=73)??600;
  const ticks=Array.from({length:Math.floor(duration/spacing)+1},(_,i)=>spacing*i);
  const at=(client:number)=>Math.max(0,Math.min(duration,(client-plot.current!.getBoundingClientRect().left)/pixels));
  function start(event:PointerEvent, cue:TimedCue, kind:Drag['kind']) {
    if(event.button!==0) return;
    event.preventDefault();event.stopPropagation();
    choose(cue.id);
    if(!canEdit) {if(canSeek)seek(cue.start);return;}
    const node=plot.current!;
    node.setPointerCapture(event.pointerId);
    drag.current={cue,kind,x:event.clientX,pointer:event.pointerId,moved:false};
  }
  function move(event:PointerEvent) {
    const g=drag.current;
    if(!g||g.pointer!==event.pointerId) return;
    if(!g.moved&&Math.abs(event.clientX-g.x)<2) return;
    if(!g.moved){g.moved=true;begin();}
    const delta=(event.clientX-g.x)/pixels;
    const length=g.cue.end-g.cue.start;
    const cap=(value:number,min:number,max:number)=>cueTime(Math.max(min,Math.min(max,value)));
    const from=g.kind==='end'?g.cue.start:cap(g.cue.start+delta,0,g.kind==='move'?duration-length:g.cue.end-.001);
    const to=g.kind==='start'?g.cue.end:g.kind==='move'?cueTime(from+length):cap(g.cue.end+delta,g.cue.start+.001,duration);
    change(g.cue,from,to);
  }
  function release(event:PointerEvent,aborted=false) {
    const g=drag.current;
    if(!g||g.pointer!==event.pointerId) return;
    if(!aborted&&g.moved) move(event);
    drag.current=null;
    if(g.moved) {if(aborted)cancel();else finish();}
    else if(!aborted&&canSeek) seek(g.cue.start);
  }
  return <div className="ls-timeline-scroll" ref={viewport} tabIndex={0} aria-label="歌词和波形时间轴">
    <div className="ls-time-content" ref={plot} style={{width,minWidth:width}} onPointerMove={move}
      onPointerUp={releaseEvent=>release(releaseEvent)} onPointerCancel={event=>release(event,true)}
      onLostPointerCapture={event=>release(event,true)}>
      <div className="ls-ruler" onPointerDown={event=>{if(canSeek)seek(at(event.clientX));}}>
        {ticks.map(s=><span key={s} style={{left:s*pixels}}>{timeText(s)}</span>)}
      </div>
      <div className="ls-wave" data-waveform={Boolean(path)} aria-label="整曲 PCM 峰值" onPointerDown={event=>{if(canSeek)seek(at(event.clientX));}}>
        {path?<svg width={width} height="62" viewBox={'0 0 '+width+' 62'} aria-hidden="true">
          <path d={path} stroke="currentColor" strokeWidth="1" fill="none"/></svg>:
          <span className="ls-wave-status">{status??'导入音频后显示整曲波形'}</span>}
      </div>
      <div className="ls-blocks">
        {lanes.map((lane,index)=><div key={lane.key+'-'+index} className="ls-vocal-lane" data-vocal-lane={lane.key}
          aria-label={lane.label}>
          {lane.key&&<span className="ls-lane-label" style={{color:lane.colors[0]}}>{lane.label}</span>}
          {lane.cues.map(cue=><div role="button" tabIndex={0} key={cue.id} data-cue-id={cue.id} title={cue.text}
          aria-label={timeText(cue.start)+' '+cue.text}
          className={'ls-block'+(cue.id===selected?' selected':'')+(active.has(cue.id)?' active':'')+(!cue.confirmed?' draft':'')}
          style={{left:cue.start*pixels,width:Math.max(9,(cue.end-cue.start)*pixels),
            ...(lane.colors.length?{borderColor:lane.colors[0]+'aa',background:lane.colors.length>1?
              'linear-gradient(100deg,'+lane.colors.map(color=>color+'69').join(',')+')':lane.colors[0]+'45'}:{})}}
          onPointerDown={event=>start(event,cue,'move')} onKeyDown={event=>{
            if(event.key==='Enter'){event.preventDefault();event.stopPropagation();choose(cue.id);if(canSeek)seek(cue.start);}
          }}>
          <span className="ls-block-edge start" title="调整开始" onPointerDown={event=>start(event,cue,'start')}/>
          <b>{cue.text||'空歌词'}</b>
          <span className="ls-block-edge end" title="调整结束" onPointerDown={event=>start(event,cue,'end')}/>
        </div>)}</div>)}
      </div>
      <div className="ls-playhead" aria-hidden="true" style={{left:Math.min(duration,time)*pixels}}/>
    </div>
  </div>;
}
