import {hasTime,lyricRecord,singerIds} from './lyrics.ts';
import type {Cue} from './lyrics.ts';
export {singerIds} from './lyrics.ts';

export type Singer={
  id:string;name:string;short:string;role:string;color:string;highlight:string;avatar:string;
  region?:{x:number;y:number;width:number};
  appearance:{font?:'serif'|'sans'|'mono'|'display';scale:number;weight?:number;translationColor?:string;align?:'left'|'center'|'right'};
};
export const performerModes={classic:'原版 / 默认',color:'按歌手颜色',label:'歌手标签',regions:'左右与自定义分区',
  stack:'上下独立歌词',highlight:'当前歌手高亮',chorus:'合唱渐变'} as const;
export type SingerDisplay={
  mode:keyof typeof performerModes;source:'project'|'own';filter:'all'|'selected'|'chorus'|'unassigned';ids:string[];
  includeChorus:boolean;gap:number;label:'above'|'before'|'hidden';short:boolean;labelSize:number;
  labelFont:NonNullable<Singer['appearance']['font']>;labelColor:string;labelBackground:string;
  chorus:'fixed'|'gradient'|'original';chorusColor:string;colors:string[];angle:number;
  inactive:number;transition:number;
};
const palette=['#ffb994','#8ddbcf','#dca8ff','#f6d78b','#9eb9ff'];

const text=(value:unknown,fallback='',max=60)=>typeof value==='string'?value.trim().slice(0,max):fallback;
const color=(value:unknown,fallback:string)=>typeof value==='string'&&/^#[a-f0-9]{6}$/i.test(value)?value:fallback;
const num=(value:unknown,fallback:number,min:number,max:number)=>typeof value==='number'&&Number.isFinite(value)?
  Math.max(min,Math.min(max,value)):fallback;
function pick<T extends string>(value:unknown,values:readonly T[],fallback:T):T {
  return typeof value==='string'&&values.includes(value as T)?value as T:fallback;
}
const fonts=['serif','sans','mono','display'] as const;
export function newSinger(index:number,id:string=crypto.randomUUID()):Singer {
  const slot=index<26?String.fromCharCode(65+index):String(index+1);
  return {id,name:'歌手 '+slot,short:slot,role:'',color:palette[index%palette.length],highlight:'#fff2c1',avatar:'',appearance:{scale:1}};
}
export const defaultSingers=()=>[newSinger(0,'singer-a'),newSinger(1,'singer-b')];
export function normalizeSingers(input:unknown,isImage:(value:unknown)=>value is string):Singer[] {
  if(input===undefined) return defaultSingers();
  if(!Array.isArray(input)||input.length>40) throw new Error('歌手列表最多支持 40 位。');
  const seen=new Set<string>();
  return input.map((entry,index)=>{
    const raw=lyricRecord(entry);
    const id=singerIds([raw.id])[0];
    if(!id||seen.has(id)) throw new Error('歌手 ID 无效或重复。');
    seen.add(id);
    const fallback=newSinger(index,id);
    const region=lyricRecord(raw.region),a=lyricRecord(raw.appearance);
    return {id,name:text(raw.name)||fallback.name,short:text(raw.short,'',18),role:text(raw.role,'',24),
      color:color(raw.color,fallback.color),highlight:color(raw.highlight,fallback.highlight),avatar:isImage(raw.avatar)?raw.avatar:'',
      ...(raw.region?{region:{x:num(region.x,0,-200,300),y:num(region.y,0,-200,300),width:num(region.width,48,8,200)}}:{}),
      appearance:{scale:num(a.scale,1,.35,3),font:fonts.includes(a.font as typeof fonts[number])?a.font as typeof fonts[number]:undefined,
        weight:typeof a.weight==='number'?num(a.weight,400,100,900):undefined,translationColor:color(a.translationColor,'')||undefined,
        align:['left','center','right'].includes(String(a.align))?a.align as Singer['appearance']['align']:undefined}};
  });
}
export const defaultSingerDisplay:SingerDisplay={mode:'classic',source:'own',filter:'all',ids:[],includeChorus:false,gap:14,
  label:'above',short:false,labelSize:19,labelFont:'sans',labelColor:'#ffe8d7',labelBackground:'#402820',
  chorus:'gradient',chorusColor:'#ffe0a0',colors:[],angle:90,inactive:.38,transition:.2};
export function normalizeSingerDisplay(input:unknown):SingerDisplay {
  const raw=lyricRecord(input),d=defaultSingerDisplay;
  return {mode:pick(raw.mode,Object.keys(performerModes) as SingerDisplay['mode'][],d.mode),
    source:pick(raw.source,['project','own'],d.source),filter:pick(raw.filter,['all','selected','chorus','unassigned'],d.filter),
    ids:singerIds(raw.ids),includeChorus:raw.includeChorus===true,gap:num(raw.gap,d.gap,0,140),
    label:pick(raw.label,['above','before','hidden'],d.label),short:raw.short===true,labelSize:num(raw.labelSize,d.labelSize,8,90),
    labelFont:pick(raw.labelFont,fonts,d.labelFont),labelColor:color(raw.labelColor,d.labelColor),
    labelBackground:raw.labelBackground==='transparent'?'transparent':color(raw.labelBackground,d.labelBackground),
    chorus:pick(raw.chorus,['fixed','gradient','original'],d.chorus),chorusColor:color(raw.chorusColor,d.chorusColor),
    colors:Array.isArray(raw.colors)?raw.colors.map(value=>color(value,'')).filter(Boolean).slice(0,16):[],
    angle:num(raw.angle,d.angle,0,360),inactive:num(raw.inactive,d.inactive,0,1),transition:num(raw.transition,d.transition,0,3)};
}
export function matchesSingerFilter(cue:Cue,settings?:SingerDisplay) {
  const assigned=cue.singerIds??[];
  switch(settings?.filter) {
    case 'selected': return (settings.includeChorus||assigned.length<2)&&assigned.some(id=>settings.ids.includes(id));
    case 'chorus': return assigned.length>1;
    case 'unassigned': return !assigned.length;
    default: return true;
  }
}
export function performersFor(cue:Cue,roster:readonly Singer[]) {
  return roster.filter(singer=>cue.singerIds?.includes(singer.id));
}
export function singingActivity(cues:readonly Cue[],id:string,time:number,transition:number,drafts:boolean) {
  let activity=0;
  for(const cue of cues) {
    if(!hasTime(cue)||!cue.singerIds?.includes(id)||(!cue.confirmed&&!drafts)||time<cue.start) continue;
    if(!transition) {if(time<cue.end)return 1;continue;}
    const amount=time<cue.end?Math.min(1,(time-cue.start)/transition):Math.max(0,1-(time-cue.end)/transition)*Math.min(1,(cue.end-cue.start)/transition);
    activity=Math.max(activity,amount);
  }
  return activity;
}
