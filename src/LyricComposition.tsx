import type {CSSProperties} from 'react';
import {characterTokens,hasTime} from './lyrics.ts';
import type {Cue,TimedCue} from './lyrics.ts';
import {lyricMotionAt} from './lyrics-design.ts';
import type {LyricDesign} from './lyrics-design.ts';

export function lyricParts(cue:TimedCue,time:number,mode:'karaoke'|'typing',estimate:boolean) {
  const timings=characterTokens(cue,estimate);
  if(!timings?.length) return [{text:cue.text,active:true,show:true}];
  let position=0,previouslyActive=false;
  const parts:{text:string;active:boolean;show:boolean}[]=[];
  for(const token of timings) {
    const next=cue.text.indexOf(token.text,position);
    if(next<0) continue;
    if(next>position) parts.push({text:cue.text.slice(position,next),active:previouslyActive,show:mode==='karaoke'||previouslyActive});
    const active=time>=token.start;
    parts.push({text:token.text,active,show:mode==='karaoke'||active});
    previouslyActive=active;
    position=next+token.text.length;
  }
  if(position<cue.text.length) parts.push({text:cue.text.slice(position),active:previouslyActive,show:mode==='karaoke'||previouslyActive});
  return parts;
}

export function LyricComposition({cue,cues,time,d,preview,fonts,inherit,mainGradient}:{
  cue:TimedCue;cues:Cue[];time:number;d:LyricDesign;preview:boolean;fonts:Record<string,string>;inherit:string;mainGradient?:string;
}) {
  const motion=lyricMotionAt(d,time,cue.start,cue.end);
  const timed=cues.filter(line=>hasTime(line)&&(preview||line.confirmed)).sort((a,b)=>(a.start??0)-(b.start??0));
  const index=timed.indexOf(cue);
  const properMode=(cue.words?.length||d.estimate)&&(d.motion==='karaoke'||d.motion==='typing')?d.motion:null;
  function style(line:LyricDesign['main'],gradient=true):CSSProperties {
    return {color:line.color,fontFamily:fonts[line.font==='inherit'?inherit:line.font],fontSize:line.size,
      fontWeight:line.weight,letterSpacing:line.spacing,WebkitTextStroke:d.stroke?d.stroke+'px '+d.strokeColor:undefined,
      textShadow:d.shadow?'0 2px '+d.shadow+'px '+d.shadowColor:undefined,
      ...(line.gradient&&gradient?{backgroundImage:'linear-gradient(90deg,'+line.color+','+line.gradient+')',
        backgroundClip:'text',WebkitBackgroundClip:'text',WebkitTextFillColor:'transparent',textShadow:'none'}:{})};
  }
  const renderLine=(text:string|undefined,line:LyricDesign['main'],lang?:string)=>text&&line.visible?
    <div><span lang={lang} style={style(line)}>{text}</span></div>:null;
  const previewText=(other:Cue|undefined)=>other?.text?<div aria-hidden="true" style={{opacity:.32,fontSize:d.main.size*.65}}>{other.text}</div>:null;
  return <section className="mv-lyrics-modern" data-lyric-id={cue.id}
    style={{display:'grid',rowGap:d.gap,opacity:motion.opacity,transform:motion.offset?'translateY('+motion.offset+'px)':undefined,
      lineHeight:d.lineHeight,textAlign:d.align,whiteSpace:d.wrap?'pre-wrap':'pre',overflowWrap:d.wrap?'anywhere':undefined,
      padding:d.mask?16:0,borderRadius:d.mask?8:0,backgroundColor:d.mask?
        d.maskColor+Math.round(d.mask*255).toString(16).padStart(2,'0'):undefined,
      fontFamily:fonts[inherit],color:d.main.color,paintOrder:'stroke fill'}}>
    {d.layout==='scroll'&&d.main.visible&&previewText(timed[index-1])}
    {d.main.visible&&<div><span lang={cue.language} style={{...style(d.main,!properMode),...(mainGradient&&!properMode?{backgroundImage:mainGradient,backgroundClip:'text',WebkitBackgroundClip:'text',WebkitTextFillColor:'transparent',textShadow:'none'}:{})}}>
      {properMode?lyricParts(cue,time,properMode,d.estimate).map(({text,active,show},i)=><span key={i}
        style={{visibility:show?undefined:'hidden',color:properMode==='karaoke'?(active?d.activeColor:d.inactiveColor):undefined,
          ...(active&&properMode==='karaoke'&&mainGradient?{backgroundImage:mainGradient,backgroundClip:'text',WebkitBackgroundClip:'text',WebkitTextFillColor:'transparent'}:{})}}>{text}</span>):cue.text}
    </span></div>}
    {renderLine(cue.reading,d.reading)}
    {renderLine(cue.translation,d.translation,cue.translationLanguage)}
    {d.layout==='scroll'&&d.main.visible&&previewText(timed[index+1])}
  </section>;
}
