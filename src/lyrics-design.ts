import {lyricRecord} from './lyrics.ts';

export const lyricLayouts={classic:'经典双语',single:'单行歌词',triple:'三行歌词',scroll:'上下滚动',
  cinema:'电影字幕',large:'大型文字',karaoke:'卡拉 OK',typing:'逐字显示'} as const;
export const lyricMotions={none:'无动画',fade:'淡入淡出',rise:'上滑进入',fall:'下滑进入',scroll:'平滑滚动',
  karaoke:'卡拉 OK 高亮',typing:'逐字显示'} as const;
export const lyricEasings={linear:'线性',smooth:'平滑',out:'减速'} as const;
type Font='inherit'|'serif'|'sans'|'mono'|'display';
type Line={font:Font;size:number;weight:number;color:string;gradient:string;spacing:number;visible:boolean};
export type LyricDesign={
  layout:keyof typeof lyricLayouts;motion:keyof typeof lyricMotions;easing:keyof typeof lyricEasings;
  main:Line;translation:Line;reading:Line;align:'left'|'center'|'right';wrap:boolean;
  gap:number;lineHeight:number;boxWidth:number;mask:number;maskColor:string;stroke:number;strokeColor:string;
  shadow:number;shadowColor:string;enter:number;exit:number;travel:number;estimate:boolean;
  activeColor:string;inactiveColor:string;
};
const line=(size:number,color:string,visible=true):Line=>({font:'inherit',size,weight:400,color,gradient:'',spacing:0,visible});
export function lyricDesign(layout:LyricDesign['layout']='classic'):LyricDesign {
  return {layout,motion:layout==='scroll'||layout==='karaoke'||layout==='typing'?layout:'none',easing:'smooth',
    main:line(layout==='large'?68:layout==='cinema'?40:37,'#fff0da'),
    translation:line(layout==='large'?31:24,'#f0bea3',layout!=='single'),
    reading:line(19,'#e5c3a2',layout==='triple'),
    align:['cinema','scroll','large'].includes(layout)?'center':'left',wrap:true,
    gap:8,lineHeight:1.26,boxWidth:layout==='cinema'?1100:690,mask:layout==='cinema'?.48:0,
    maskColor:'#160f15',stroke:layout==='cinema'?1.2:0,strokeColor:'#211219',shadow:14,shadowColor:'#221318',
    enter:.23,exit:.18,travel:32,estimate:false,activeColor:'#ffd27d',inactiveColor:'#bd9e95'};
}
const number=(value:unknown,fallback:number,min:number,max:number)=>typeof value==='number'&&Number.isFinite(value)?
  Math.max(min,Math.min(max,value)):fallback;
const color=(value:unknown,fallback:string)=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value:fallback;
const bool=(value:unknown,fallback:boolean)=>typeof value==='boolean'?value:fallback;
function choice<T extends string>(value:unknown,allowed:Record<T,unknown>,fallback:T):T {
  return typeof value==='string'&&Object.hasOwn(allowed,value)?value as T:fallback;
}
function normalizeLine(raw:unknown,defaults:Line):Line {
  const t=lyricRecord(raw);
  return {font:choice(t.font,{inherit:0,serif:0,sans:0,display:0,mono:0},defaults.font),
    color:color(t.color,defaults.color),gradient:color(t.gradient,''),size:number(t.size,defaults.size,10,180),
    spacing:number(t.spacing,defaults.spacing,-3,28),weight:number(t.weight,defaults.weight,100,900),
    visible:bool(t.visible,defaults.visible)};
}
export function normalizeLyricDesign(raw:unknown):LyricDesign {
  const t=lyricRecord(raw);
  const layout=choice(t.layout,lyricLayouts,'classic');
  const d=lyricDesign(layout);
  return {...d,layout,motion:choice(t.motion,lyricMotions,d.motion),easing:choice(t.easing,lyricEasings,d.easing),
    main:normalizeLine(t.main,d.main),translation:normalizeLine(t.translation,d.translation),reading:normalizeLine(t.reading,d.reading),
    align:choice(t.align,{left:0,right:0,center:0},d.align),wrap:bool(t.wrap,d.wrap),
    gap:number(t.gap,d.gap,0,80),lineHeight:number(t.lineHeight,d.lineHeight,1,2.5),boxWidth:number(t.boxWidth,d.boxWidth,180,1800),
    mask:number(t.mask,d.mask,0,1),maskColor:color(t.maskColor,d.maskColor),
    stroke:number(t.stroke,d.stroke,0,12),strokeColor:color(t.strokeColor,d.strokeColor),
    shadow:number(t.shadow,d.shadow,0,65),shadowColor:color(t.shadowColor,d.shadowColor),
    enter:number(t.enter,d.enter,0,3),exit:number(t.exit,d.exit,0,3),travel:number(t.travel,d.travel,0,180),
    estimate:bool(t.estimate,d.estimate),activeColor:color(t.activeColor,d.activeColor),inactiveColor:color(t.inactiveColor,d.inactiveColor)};
}
const unit=(n:number)=>Math.max(0,Math.min(1,n));
export function lyricMotionAt(d:LyricDesign,time:number,start:number,end:number) {
  const ease=(x:number)=>d.easing==='linear'?x:d.easing==='out'?1-(1-x)**3:x*x*(3-2*x);
  const entering=d.enter?ease(unit((time-start)/d.enter)):1;
  const leaving=d.exit?ease(unit((end-time)/d.exit)):1;
  switch(d.motion) {
    case 'fade': return {opacity:Math.min(entering,leaving),offset:0};
    case 'rise': return {opacity:Math.min(entering,leaving),offset:d.travel*(1-entering)};
    case 'fall': return {opacity:Math.min(entering,leaving),offset:-d.travel*(1-entering)};
    case 'scroll':return {opacity:1,offset:d.travel*(.5-entering*.5-(1-leaving)*.5)};
    default: return {opacity:1,offset:0};
  }
}

