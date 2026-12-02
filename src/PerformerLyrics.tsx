import type {CSSProperties} from 'react';
import {Img} from 'remotion';
import {LyricComposition} from './LyricComposition.tsx';
import {lyricDesign} from './lyrics-design.ts';
import {matchesSingerFilter,performersFor,singingActivity} from './performers.ts';
import type {Singer,SingerDisplay} from './performers.ts';
import type {LyricsSettings} from './project.ts';
import type {LayerStyle} from './canvas-model.ts';
import type {TimedCue} from './lyrics.ts';

export function PerformerLyrics({cues,settings,style,display,roster,time,preview,fonts,media}:{
  cues:TimedCue[];settings:LyricsSettings;style:LayerStyle;display:SingerDisplay;roster:Singer[];time:number;
  preview:boolean;fonts:Record<string,string>;media:(file:string)=>string;
}) {
  const positions=new Map(roster.map((singer,index)=>[singer.id,index]));
  const shown=settings.cues.filter(cue=>matchesSingerFilter(cue,display));
  const sequence=cues.map(cue=>({cue,people:performersFor(cue,roster)})).map(item=>
    ({...item,order:positions.get(item.people[0]?.id)??roster.length})).sort((a,b)=>a.order-b.order);
  const spotlight=display.mode==='highlight'&&display.label!=='hidden'&&display.filter!=='unassigned';
  const spotlightRoster=display.filter==='selected'?roster.filter(singer=>display.ids.includes(singer.id)):roster;
  function tag(singer:Singer,opacity=1,highlight=false) {
    return <span key={singer.id} data-voice-badge={singer.id} style={{display:'inline-flex',alignItems:'center',gap:5,opacity,
      fontFamily:fonts[display.labelFont],fontSize:display.labelSize,lineHeight:1.18,color:highlight?singer.highlight:display.labelColor,
      backgroundColor:display.labelBackground,borderRadius:4,padding:'2px 6px',whiteSpace:'nowrap'}}>
      {singer.avatar&&<Img src={media(singer.avatar)} style={{width:display.labelSize,height:display.labelSize,objectFit:'cover',borderRadius:'50%'}}/>}
      {display.short?singer.short||singer.name:singer.name}
    </span>;
  }
  return <div style={{display:'grid',rowGap:display.gap,position:'relative',width:'100%',height:'100%',alignContent:'start'}}>
    {spotlight&&<div style={{display:'flex',gap:8,flexWrap:'wrap'}}>{spotlightRoster.map(singer=>{
      const activity=singingActivity(shown,singer.id,time,display.transition,preview);
      return tag(singer,display.inactive+(1-display.inactive)*activity,true);
    })}</div>}
    {sequence.map(({cue,people,order})=>{
      const solo=people.length===1?people[0]:undefined;
      const plain=lyricDesign();
      const base=settings.design??{...plain,gap:style.lyricGap??plain.gap,align:style.align??plain.align,
        main:{...plain.main,color:style.lyricsColor??plain.main.color,size:settings.size},
        translation:{...plain.translation,color:style.translationColor??plain.translation.color,size:settings.size*.64}};
      const usingColors=display.mode==='color'||display.mode==='chorus'||display.mode==='regions'||display.mode==='stack';
      const preserve=people.length>1&&display.chorus==='original';
      const chorus=people.length>1&&!preserve;
      const gradient=chorus&&display.mode==='chorus'&&display.chorus==='gradient'?
        'linear-gradient('+display.angle+'deg,'+(display.colors.length>1?display.colors:people.map(singer=>singer.color)).join(',')+')':undefined;
      const overrides=solo?.appearance;
      const d={...base,align:overrides?.align??base.align,
        activeColor:solo?.highlight??(chorus?display.chorusColor:base.activeColor),
        main:{...base.main,color:usingColors&&!preserve?(solo?.color??(chorus?display.chorusColor:base.main.color)):base.main.color,
          size:base.main.size*(overrides?.scale??1),font:overrides?.font??base.main.font,weight:overrides?.weight??base.main.weight},
        translation:{...base.translation,color:overrides?.translationColor??base.translation.color}};
      const custom=people[0]?.region;
      const region=display.mode==='regions'?(people.length?(custom??(order<2?{x:order*52,y:0,width:48}:
        {x:0,y:(order-1)*52,width:100})):{x:0,y:Math.max(1,roster.length-1)*52,width:100}):display.mode==='stack'?custom:undefined;
      const showTag=people.length>0&&display.label!=='hidden'&&['label','regions','stack'].includes(display.mode);
      const row:CSSProperties=region?{position:'absolute',left:region.x+'%',top:region.y+'%',width:region.width+'%'}:{minWidth:0};
      return <div key={cue.id} data-vocal-cue={cue.id} data-singers={people.map(singer=>singer.id).join(',')}
        style={{...row,display:showTag&&display.label==='before'?'flex':'block',columnGap:display.gap,alignItems:'start'}}>
        {showTag&&<div style={{display:'flex',width:'fit-content',flexShrink:0,gap:6,marginBottom:display.label==='above'?6:0}}>
          {people.map(singer=>tag(singer))}
        </div>}
        <LyricComposition cue={cue} cues={shown} time={time} d={d} preview={preview} fonts={fonts} inherit={settings.font}
          mainGradient={gradient}/>
      </div>;
    })}
  </div>;
}
