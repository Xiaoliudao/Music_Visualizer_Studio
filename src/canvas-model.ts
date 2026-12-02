import type {Layer,Project,RenderLayer} from './project.ts';
import {matchesSingerFilter,normalizeSingerDisplay,singerIds} from './performers.ts';
import type {Singer,SingerDisplay} from './performers.ts';
import {confirmedLyrics} from './lyrics.ts';
import type {Cue} from './lyrics.ts';
import type {LyricTrackData} from './lyrics-formats.ts';
import {isLegacyStyle,needsVisualData} from './spectrum-model.ts';
import type {VisualStyle} from './spectrum-model.ts';

export const sceneWidth=1920;
export const sceneHeight=1080;
export const sceneSchemaVersion=2;
export const maxSceneLayers=160;
export type Rect={x:number;y:number;width:number;height:number};
export type Point={x:number;y:number};
export const builtinLayers={
  background:['background','背景'], glow:['effect','光晕'], particles:['effect','粒子'],
  vinyl:['vinyl','黑胶唱片'], cover:['cover','专辑封面'],
  hudFrame:['shape','画框'], hudHeader:['text','页眉'], hud:['text','歌曲标题'],
  progress:['progress','播放进度'], spectrum:['spectrum','音频频谱'], lyrics:['lyrics','双语歌词'],
  film:['effect','胶片与调色'], transitions:['effect','开场与淡出'],
} as const;
export type BuiltinSlot=keyof typeof builtinLayers;
export type SceneType=(typeof builtinLayers)[BuiltinSlot][0] | 'image';
export type AddableLayer='text'|'image'|'shape'|'spectrum'|'vinyl'|'lyrics';
export type SettingsSlot=Exclude<Layer,'hud'>;
export type LayerStyle=Partial<{
  text:string; font:'serif'|'sans'|'mono'|'display'; fontSize:number; weight:number;
  color:string; letterSpacing:number; lineHeight:number; align:'left'|'center'|'right';
  stroke:string; strokeWidth:number; shadow:number; shadowColor:string;
  file:string; fit:'cover'|'contain'|'fill'; radius:number; shape:'rectangle'|'circle'|'ellipse'|'line';
  fill:string; discColor:string; subtitle:string; label:string; caption:string;
  reflections:boolean; grooves:boolean; lyricsColor:string; translationColor:string; lyricGap:number;
  minHz:number; maxHz:number;
}>;
export type SceneLayer={
  id:string;name:string;type:SceneType;slot:BuiltinSlot|null;visible:boolean;locked:boolean;
  frame:Rect|null;rotation:number;scale:number;opacity:number;origin:Point;keepRatio:boolean;
  style:LayerStyle; settings?:Project[SettingsSlot]; performers?:SingerDisplay;
  singerResponse?:{id:string;inactive:number;transition:number};
};

export const typeLabels:Record<SceneType,string>={
  background:'背景',image:'图片',cover:'封面',vinyl:'黑胶',text:'文字',spectrum:'频谱',
  lyrics:'歌词',progress:'进度',shape:'形状',effect:'特效',
};
const slotIds=Object.keys(builtinLayers) as BuiltinSlot[];
const extras:Record<AddableLayer,Rect>={
  text:{x:690,y:455,width:540,height:125},image:{x:700,y:362,width:520,height:356},
  shape:{x:760,y:418,width:400,height:244},spectrum:{x:620,y:820,width:680,height:115},
  vinyl:{x:745,y:321,width:430,height:430},lyrics:{x:242,y:760,width:720,height:220},
};
const object=(value:unknown):Record<string,unknown>=>value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
const number=(value:unknown,fallback:number,min:number,max:number)=>
  typeof value==='number' && Number.isFinite(value) ? Math.max(min,Math.min(max,value)) : fallback;
const text=(value:unknown,fallback:string,max:number)=>typeof value==='string' ? value.slice(0,max) : fallback;
function layerBase(id:string,name:string,type:SceneType,slot:BuiltinSlot|null):SceneLayer {
  return {id,name,type,slot,visible:true,locked:false,frame:null,rotation:0,scale:1,opacity:1,
    origin:{x:.5,y:.5},keepRatio:type==='vinyl'||type==='cover'||type==='image',style:{}};
}
export function migrateLayers(visibility:Record<string,unknown>={}):SceneLayer[] {
  return slotIds.map(slot=>{
    const [type,name]=builtinLayers[slot];
    const key=slot==='hudFrame'||slot==='hudHeader'?'hud':slot;
    return {...layerBase(slot,name,type,slot),visible:typeof visibility[key]==='boolean'?visibility[key]:slot!=='particles'};
  });
}
export function spectrumFrame(style:VisualStyle):Rect {
  switch(style) {
    case 'radial':
    case 'circular':
    case 'pulse': return {x:690,y:286,width:540,height:540};
    case 'arc': return {x:700,y:280,width:520,height:430};
    case 'led': return {x:610,y:682,width:680,height:212};
    case 'meter': return {x:1210,y:765,width:420,height:152};
    case 'waveform': return {x:620,y:745,width:680,height:175};
    default: return {...extras.spectrum};
  }
}

export function createSceneLayer(type:AddableLayer,id:string,file?:string,aspect?:number):SceneLayer {
  const frame={...extras[type]};
  if (type==='image' && aspect && Number.isFinite(aspect) && aspect>0) {
    frame.width=Math.max(8,Math.round(Math.min(520,356*aspect)));
    frame.height=Math.max(8,Math.round(Math.min(356,520/aspect)));
    frame.x=(sceneWidth-frame.width)/2;
    frame.y=(sceneHeight-frame.height)/2;
  }
  return {...layerBase(id,typeLabels[type],type,type==='lyrics'?'lyrics':null),frame,
    ...(type==='lyrics'?{performers:normalizeSingerDisplay({source:'project'})}:{}),
    style:type==='text'?{text:'双击编辑文字',font:'sans',fontSize:60,color:'#fff0da'}:
      type==='image'?{file,fit:'cover'}:type==='shape'?{shape:'rectangle',fill:'#b76e58'}:{}};
}
export function normalizeSceneLayers(value:unknown,isImage:(value:unknown)=>value is string,
    settings:(slot:SettingsSlot,value:unknown)=>Project[SettingsSlot]):SceneLayer[] {
  if (!Array.isArray(value) || value.length>maxSceneLayers) throw new Error('图层配置无效，最多支持 '+maxSceneLayers+' 个图层。');
  const ids=new Set<string>();
  return value.map((entry)=>{
    const raw=object(entry);
    const id=raw.id;
    if (typeof id!=='string' || !/^[a-zA-Z0-9_-]{1,90}$/.test(id) || ids.has(id)) throw new Error('图层 ID 缺失或重复。');
    ids.add(id);
    const slot=typeof raw.slot==='string' && Object.hasOwn(builtinLayers,raw.slot) ? raw.slot as BuiltinSlot : null;
    const type=slot ? builtinLayers[slot][0] : raw.type;
    if (type!=='text' && type!=='image' && type!=='shape' && type!=='spectrum' && type!=='vinyl' && !slot) {
      throw new Error('图层类型不受支持。');
    }
    const base=slot ? layerBase(id,builtinLayers[slot][1],builtinLayers[slot][0],slot) : createSceneLayer(type as AddableLayer,id);
    const origin=object(raw.origin);
    const rect=object(raw.frame);
    const frame=raw.frame ? {x:number(rect.x,0,-7680,7680),y:number(rect.y,0,-4320,4320),
      width:number(rect.width,base.frame?.width??200,4,7680),height:number(rect.height,base.frame?.height??100,4,4320)} : base.frame;
    if (frame && (type==='vinyl' || object(raw.style).shape==='circle')) frame.width=frame.height=Math.min(frame.width,4320);
    const source=object(raw.style);
    const style:LayerStyle={};
    const keys=['color','fill','stroke','shadowColor','discColor','lyricsColor','translationColor'] as const;
    for(const key of keys) {
      const value=source[key];
      if (typeof value==='string' && (/^#[0-9a-f]{6}$/i.test(value) || (key==='fill' && value==='transparent'))) style[key]=value;
    }
    const strings=['text','subtitle','label','caption'] as const;
    for(const key of strings) if (typeof source[key]==='string') style[key]=text(source[key],'',key==='text'?4000:100);
    if (isImage(source.file) || source.file==='') style.file=source.file;
    const numbers={fontSize:[8,500],weight:[100,900],letterSpacing:[-10,80],lineHeight:[.6,4],strokeWidth:[0,80],
      shadow:[0,120],radius:[0,1920],lyricGap:[0,150],minHz:[38,11000],maxHz:[39,11500]} as const;
    for(const key of Object.keys(numbers) as (keyof typeof numbers)[]) {
      if(typeof source[key]==='number' && Number.isFinite(source[key])) style[key]=number(source[key],0,numbers[key][0],numbers[key][1]);
    }
    if (style.minHz!==undefined && style.maxHz!==undefined && style.maxHz<=style.minHz) style.maxHz=style.minHz+1;
    const choices={font:['serif','sans','mono','display'],align:['left','center','right'],
      fit:['cover','contain','fill'],shape:['rectangle','circle','ellipse','line']} as const;
    for (const key of Object.keys(choices) as (keyof typeof choices)[]) {
      const value=source[key];
      if (typeof value==='string' && (choices[key] as readonly string[]).includes(value)) Object.assign(style,{[key]:value});
    }
    for (const key of ['reflections','grooves'] as const) if (typeof source[key]==='boolean') style[key]=source[key];
    const sourceSlot=settingSlot(base);
    const response=object(raw.singerResponse);
    const performerId=singerIds([response.id])[0];
    return {...base,name:text(raw.name,base.name,90).trim()||base.name,visible:raw.visible!==false,locked:raw.locked===true,
      frame,style,rotation:number(raw.rotation,0,-180,180),scale:number(raw.scale,1,.05,12),opacity:number(raw.opacity,1,0,1),
      origin:{x:number(origin.x,.5,0,1),y:number(origin.y,.5,0,1)},keepRatio:typeof raw.keepRatio==='boolean'?raw.keepRatio:base.keepRatio,
      ...(slot==='lyrics'&&raw.performers?{performers:normalizeSingerDisplay(raw.performers)}:{}),
      ...((type==='image'||type==='text')&&performerId?{singerResponse:{id:performerId,inactive:number(response.inactive,.38,0,1),transition:number(response.transition,.2,0,3)}}:{}),
      ...(sourceSlot&&(raw.settings||!slot) ? {settings:settings(sourceSlot,raw.settings)} : {})};
  });
}
export function settingSlot(node:SceneLayer):SettingsSlot|null {
  const slot=node.slot;
  if (slot==='hud' || slot==='hudFrame' || slot==='hudHeader') return null;
  return slot ?? (node.type==='spectrum'||node.type==='vinyl'?node.type:null);
}
export function sceneSettings<K extends SettingsSlot>(project:Project,node:SceneLayer,slot:K):Project[K] {
  const style=(node.settings??project[slot]) as Project[K];
  if(slot==='lyrics'&&node.settings&&node.performers?.source==='project') {
    return {...style,cues:project.lyrics.cues,confirmed:project.lyrics.confirmed};
  }
  return style;
}
export function canvasFrame(project:Project,node:SceneLayer):Rect {
  if(node.frame) return node.frame;
  switch(node.slot) {
    case 'cover':
    case 'vinyl': {
      const {x,y,size}=sceneSettings(project,node,node.slot);
      const side=sceneWidth*size/100;
      return {x:sceneWidth*x/100-side/2,y:sceneHeight*y/100-side/2,width:side,height:side};
    }
    case 'spectrum': {
      const s=sceneSettings(project,node,'spectrum');
      const height=sceneHeight*s.height/100;
      if(!isLegacyStyle(s.type)&&!node.frame) {
        const base=spectrumFrame(s.type);
        return {...base,x:sceneWidth*s.x/100,y:sceneHeight*s.y/100-base.height};
      }
      return {x:sceneWidth*s.x/100,y:sceneHeight*s.y/100-height,width:sceneWidth*s.width/100,
        height:s.type==='mirror'?height*2:height+5};
    }
    case 'lyrics': {
      const {x,y,size}=sceneSettings(project,node,'lyrics');
      const design=sceneSettings(project,node,'lyrics').design;
      return {x:sceneWidth*x/100,y:sceneHeight*y/100,width:design?.boxWidth??690,height:design?Math.max(75,design.main.size*3):size*2.06+8};
    }
    case 'progress': {
      const {y,inset}=sceneSettings(project,node,'progress');
      return {x:sceneWidth*inset/100,y:sceneHeight-(sceneHeight*y/100)-24,width:sceneWidth*(1-2*inset/100),height:24};
    }
    case 'hud': return {x:1048,y:266,width:730,height:project.originalArtist?300:265};
    case 'hudFrame': return {x:63,y:51,width:1794,height:978};
    case 'hudHeader': return {x:106,y:90,width:1708,height:26};
    default: return {x:0,y:0,width:sceneWidth,height:sceneHeight};
  }
}
export function sourceFrame(project:Project,node:SceneLayer):Rect {
  return canvasFrame(project,{...node,frame:null});
}
export const nodeAddress=(id:string):RenderLayer=>'node:'+id as `node:${string}`;
export function addressedLayer(project:Project,layer:RenderLayer) {
  return layer.startsWith('node:')?project.sceneLayers.find(node=>node.id===layer.slice(5)):undefined;
}
export function wantsVisualData(project:Project,layer:RenderLayer) {
  if(layer==='srt') return false;
  const isolated=addressedLayer(project,layer);
  return project.sceneLayers.some(node=>node.type==='spectrum'&&node.opacity>0&&
    (layer==='full'?node.visible:isolated?node===isolated:layer==='spectrum'&&node.slot==='spectrum')&&
    needsVisualData(sceneSettings(project,node,'spectrum')));
}

export function primaryLyrics(project:Project):Project['lyrics'] {
  const node=project.sceneLayers?.find(item=>item.id==='lyrics'&&item.slot==='lyrics')??project.sceneLayers?.find(item=>item.slot==='lyrics');
  return node?sceneSettings(project,node,'lyrics'):project.lyrics;
}
export type LyricTrackId='project'|`node:${string}`;
export function lyricTrackId(node:SceneLayer):LyricTrackId {return node.settings&&node.performers?.source!=='project'?`node:${node.id}`:'project';}
export function lyricTracks(project:Project) {
  const root=project.sceneLayers.filter(node=>node.slot==='lyrics'&&!node.settings);
  return [{id:'project' as const,name:root.length?root.map(node=>node.name).join(' / '):'项目主歌词',settings:project.lyrics},
    ...project.sceneLayers.filter(node=>node.slot==='lyrics'&&node.settings&&node.performers?.source!=='project').map(node=>
      ({id:lyricTrackId(node),name:node.name,settings:sceneSettings(project,node,'lyrics')}))];
}
export function setLyricTrack(project:Project,id:LyricTrackId,cues:Cue[]) {
  const update=(settings:Project['lyrics'])=>({...settings,cues,confirmed:confirmedLyrics(cues)});
  if(id==='project') return {...project,lyrics:update(project.lyrics)};
  return {...project,sceneLayers:project.sceneLayers.map(node=>node.id===id.slice(5)&&node.slot==='lyrics'&&node.settings?
    {...node,settings:update(sceneSettings(project,node,'lyrics'))}:node)};
}
export function replaceSingerRoster(project:Project,singers:Singer[],replacements:Record<string,string>) {
  const available=new Set(singers.map(singer=>singer.id));
  const map=(id:string)=>Object.hasOwn(replacements,id)?replacements[id]:id;
  const ids=(values?:string[])=>[...new Set((values??[]).map(map).filter(id=>available.has(id)))];
  function lyricSettings(settings:Project['lyrics']) {
    const cues=settings.cues.map(cue=>cue.singerIds?.length?{...cue,singerIds:ids(cue.singerIds)}:cue);
    return {...settings,cues,confirmed:confirmedLyrics(cues)};
  }
  const sceneLayers=project.sceneLayers.map(node=>{
    const response=node.singerResponse;
    const id=response?map(response.id):'';
    return {...node,
      ...(node.slot==='lyrics'&&node.settings?{settings:lyricSettings(node.settings as Project['lyrics'])}:{}),
      ...(node.performers?{performers:{...node.performers,ids:ids(node.performers.ids)}}:{}),
      ...(response?{singerResponse:available.has(id)?{...response,id}:undefined}:{}),
    };
  });
  return {...project,sceneLayers,singers,lyrics:lyricSettings(project.lyrics)};
}
export function importVocalTracks(project:Project,roster:Singer[],incoming:LyricTrackData[],replace:boolean) {
  const joined=[...project.singers],ids=new Map<string,string>();
  const inUse=new Set([project.lyrics,...project.sceneLayers.flatMap(node=>node.slot==='lyrics'&&node.settings?[node.settings as Project['lyrics']]:[])]
    .flatMap(track=>track.cues.flatMap(cue=>cue.singerIds??[])));
  for(const entry of roster) {
    const index=joined.findIndex(singer=>singer.id===entry.id);
    if(index<0) {joined.push(entry);continue;}
    const existing=joined[index];
    if(existing.name!==entry.name&&inUse.has(entry.id)) {
      const id=crypto.randomUUID();ids.set(entry.id,id);joined.push({...entry,id});
    } else joined[index]=entry;
  }
  let next={...project,singers:joined};
  for(const track of incoming) {
    let id=track.id as LyricTrackId;
    let target=lyricTracks(next).find(item=>item.id===id);
    if(!target&&id.startsWith('node:')) {
      const requested=id.slice(5);
      const resolved=next.sceneLayers.some(node=>node.id===requested)?crypto.randomUUID():requested;
      const node=createSceneLayer('lyrics',resolved);
      next={...next,sceneLayers:[...next.sceneLayers,{...node,name:track.name,visible:false,
        performers:normalizeSingerDisplay({source:'own'}),settings:{...next.lyrics,cues:[],confirmed:false}}]};
      id='node:'+resolved as LyricTrackId;
      target=lyricTracks(next).find(item=>item.id===id);
    }
    const base=replace?[]:target?.settings.cues??[];
    const used=new Set(base.map(cue=>cue.id));
    const appended=track.cues.map(cue=>({...cue,id:used.has(cue.id)?crypto.randomUUID():cue.id,
      singerIds:cue.singerIds?.map(singer=>ids.get(singer)??singer)}));
    next=setLyricTrack(next,id,[...base,...appended]);
  }
  return next;
}
export function renderedLyricLayers(project:Project,layer:RenderLayer) {
  const isolated=addressedLayer(project,layer);
  return project.sceneLayers.filter(node=>node.slot==='lyrics'&&node.opacity>0&&
    (layer==='full'?node.visible:layer==='lyrics'||node===isolated));
}
export function lyricExportIssue(project:Project,layer:RenderLayer) {
  if(layer==='srt') return primaryLyrics(project).confirmed?null:'请先在歌词工作台核对主歌词和时间轴。';
  return renderedLyricLayers(project,layer).some(node=>{
    const track=sceneSettings(project,node,'lyrics');
    const cues=track.cues.filter(cue=>matchesSingerFilter(cue,node.performers));
    return cues.length>0&&!confirmedLyrics(cues);
  })?'可见歌词存在未确认或未打轴的条目。请先核对，或关闭歌词图层再导出。':null;
}

export function projectImageFiles(project:Project) {
  const files=new Set<string>(project.singers.map(singer=>singer.avatar).filter(Boolean));
  for (const node of project.sceneLayers) {
    if(node.style.file) files.add(node.style.file);
    const slot=settingSlot(node);
    if (slot==='background'||slot==='cover'||slot==='vinyl') {
      const file=sceneSettings(project,node,slot).file;
      if(file) files.add(file);
    }
  }
  return [...files].sort();
}
