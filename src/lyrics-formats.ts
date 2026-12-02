import {confirmedLyrics,cueTime,emptyCue,hasTime,parseCues} from './lyrics.ts';
import type {Cue,LyricSource,TimedCue} from './lyrics.ts';
import {normalizeSingers} from './performers.ts';
import type {Singer} from './performers.ts';
import {isImageFileName} from './project.ts';

export type LyricFormat='txt'|'lrc'|'srt'|'vtt'|'json';
type ImportOptions={language:string;translationLanguage?:string;bilingual?:boolean;duration?:number;lastSeconds?:number;legacyConfirmed?:boolean;performerMarkers?:boolean};
export const timeText=(value:number|null,separator='.')=>{
  if(value===null) return '—';
  const ms=Math.max(0,Math.round(value*1000));
  const pad=(n:number,w=2)=>String(n).padStart(w,'0');
  const base=pad(Math.floor(ms/60000)%60)+':'+pad(Math.floor(ms/1000)%60)+separator+pad(ms%1000,3);
  return ms>=3600000?pad(Math.floor(ms/3600000))+':'+base:base;
};
export function parseTime(value:string):number|null {
  const v=value.trim();
  const match=/^(?:(\d+):)?(\d+):([0-5]\d)(?:[.,](\d{1,3}))?$/.exec(v);
  if(match) {
    const [,hours,minutes,seconds,ms]=match;
    if(hours&&Number(minutes)>=60) return null;
    return Number(hours??0)*3600+Number(minutes)*60+Number(seconds)+Number((ms??'').padEnd(3,'0'))/1000;
  }
  return /^\d+(?:[.,]\d{1,3})?$/.test(v)?Number(v.replace(',','.')):null;
}
function bodyText(lines:string[],options:ImportOptions) {
  const parts=lines.map(line=>line.trim()).filter(Boolean);
  if(options.bilingual) {
    if(parts.length>=2) return {text:parts[0],translation:parts.slice(1).join('\n')};
    const split=parts[0]?.split(/\t|\s*\|\|\s*/,2);
    if(split?.length===2) return {text:split[0],translation:split[1]};
  }
  return {text:parts.join('\n')};
}
function makeCue(lines:string[],source:LyricSource,options:ImportOptions,start:number|null=null,end:number|null=null):Cue {
  const text=bodyText(lines,options);
  return {...emptyCue(text.text,options.language,source),...text,start,end,
    ...(text.translation?{translationLanguage:options.translationLanguage??'und'}:{})};
}
const performerPrefix=/^\[([^\[\]\r\n:\d][^\[\]\r\n:]{0,79})\](?:\s*(.*))?$/;
function labelOf(value:string) {
  const match=performerPrefix.exec(value.trim());
  if(!match||/^(instrumental|music|ar|al|ti|au|by|length|offset|re|ve)$/i.test(match[1])) return null;
  return {label:match[1].trim(),text:match[2]??''};
}
export type LyricTrackData={id:string;name:string;cues:Cue[]};
export function lyricBundle(input:string,duration?:number) {
  const value=JSON.parse(input.replace(/^\uFEFF/,''));
  const singers=Array.isArray(value?.singers)?normalizeSingers(value.singers,isImageFileName):undefined;
  const inputTracks=value?.tracks;
  if(inputTracks!==undefined&&(!Array.isArray(inputTracks)||inputTracks.length>160)) throw new Error('歌词轨道配置无效。');
  const seen=new Set<string>();
  const tracks:LyricTrackData[]|undefined=inputTracks?.map((track:LyricTrackData)=>{
    if(typeof track?.id!=='string'||!/^(?:project|node:[a-zA-Z0-9_-]{1,90})$/.test(track.id)||seen.has(track.id)) {
      throw new Error('歌词轨道 ID 重复或无效。');
    }
    seen.add(track.id);
    return {id:track.id,name:typeof track.name==='string'?track.name.slice(0,90):'歌词',cues:parseCues(track.cues,duration)};
  });
  return {singers,tracks};
}
export function importWithPerformers(input:string,format:LyricFormat,options:ImportOptions) {
  let source=input;
  if(options.performerMarkers&&(format==='txt'||format==='lrc')) {
    let current='';
    source=input.replace(/^\uFEFF/,'').split(/\r?\n/).flatMap(line=>{
      const tag=labelOf(line);
      if(tag&&!tag.text) {current=tag.label;return [];}
      if(!current||tag||!line.trim()) return [line];
      if(format==='txt') return ['['+current+'] '+line];
      const time=/^((?:\[\d+:[^\]]+\])+)(.*)$/.exec(line.trim());
      return time&&!labelOf(time[2])?[time[1]+'['+current+'] '+time[2]]:[line];
    }).join('\n');
  }
  const bundle:Partial<ReturnType<typeof lyricBundle>>=format==='json'?lyricBundle(input,options.duration):{};
  const primary=bundle.tracks?.find(track=>track.id==='project'&&track.cues.length)??bundle.tracks?.find(track=>track.cues.length);
  const cues=primary?.cues??importLyrics(source,format,options);
  const labels:Record<string,string>={};
  if(options.performerMarkers&&format!=='json') {
    for(const cue of cues) {
      const [line,...tail]=cue.text.split('\n');
      const marker=labelOf(line);
      if(!marker) continue;
      labels[cue.id]=marker.label;
      cue.text=[marker.text,...tail].filter(Boolean).join('\n');
      if(cue.translation&&labelOf(cue.translation)?.label===marker.label) cue.translation=labelOf(cue.translation)?.text;
    }
  }
  return {cues,labels,...bundle};
}
function parseLrc(input:string,options:ImportOptions) {
  const offset=Number([...input.matchAll(/\[offset:\s*([+-]?\d+)\]/gi)].at(-1)?.[1]??0)/1000;
  const found=new Map<string,{start:number;parts:string[]}>();
  for(const line of input.split('\n')) {
    const tags=[...line.matchAll(/\[(\d+:[0-5]\d(?:[.:]\d{1,3})?)\]/g)];
    if(!tags.length) continue;
    const lyric=line.replace(/\[(\d+:[0-5]\d(?:[.:]\d{1,3})?)\]/g,'').trim();
    if(!lyric) continue;
    for(const tag of tags) {
      const start=parseTime(tag[1].replace(/^(\d+:\d{2}):/,'$1.'));
      if(start===null) continue;
      const at=cueTime(Math.max(0,start+offset));
      if(options.duration!==undefined&&at>=options.duration) continue;
      const channel=options.performerMarkers?labelOf(lyric)?.label??'':'';
      const key=at+'|'+channel;
      const item=found.get(key)??{start:at,parts:[]};
      if(!item.parts.includes(lyric)) item.parts.push(lyric);
      found.set(key,item);
    }
  }
  const instances=[...found.values()].sort((a,b)=>a.start-b.start);
  const times=[...new Set(instances.map(item=>item.start))];
  const nextStart=new Map(times.map((time,index)=>[time,times[index+1]]));
  return instances.map(({start,parts})=>{
    const end=nextStart.get(start)??(options.lastSeconds!==undefined?Math.min(options.duration??Infinity,start+options.lastSeconds):
      options.duration??start+3);
    return makeCue(parts,'lrc',options,start,end>start?cueTime(end):null);
  });
}
function parseTimed(input:string,format:'srt'|'vtt',options:ImportOptions) {
  let serial=0;
  return input.split(/\n[ \t]*\n+/).flatMap(block=>{
    const lines=block.split('\n').filter(x=>x.trim());
    if(!lines.length||/^WEBVTT(?:\s|$)|^(NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) return [];
    const at=lines.findIndex(line=>line.includes('-->'));
    if(at<0||at>1) throw new Error('第 '+(serial+1)+' 条字幕缺少有效的时间行。');
    const [from,to]=lines[at].split('-->');
    const start=parseTime(from),end=parseTime(to.trim().split(/\s+/,1)[0]);
    if(start===null||end===null||end<=start) throw new Error('第 '+(serial+1)+' 条字幕时间无效。');
    const entities:Record<string,string>={amp:'&',lt:'<',gt:'>',nbsp:'\u00a0'};
    const text=lines.slice(at+1).map(line=>line.replace(/<\/?(?:c(?:\.[\w-]+)*|i|b|u|ruby|rt|v(?: [^>]*)?|lang(?: [^>]*)?)>/gi,'')
      .replace(/&(amp|lt|gt|nbsp);/g,(_,key:string)=>entities[key]));
    const marker=options.performerMarkers?labelOf(text[0]??''):null;
    if(marker&&!marker.text&&text.length>1) text.splice(0,2,'['+marker.label+'] '+text[1]);
    serial++;
    return [makeCue(text,format,options,start,end)];
  });
}
export function importLyrics(input:string,format:LyricFormat,options:ImportOptions) {
  if(input.length>4_000_000) throw new Error('歌词文件超过 400 万字符。');
  const clean=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim();
  let cues:Cue[];
  if(format==='json') {
    const json=JSON.parse(clean);
    cues=parseCues(Array.isArray(json)?json:json?.cues??json?.lyrics?.cues,options.duration,
      json?.lyrics?.confirmed===true||options.legacyConfirmed===true);
  } else if(format==='lrc') cues=parseLrc(clean,options);
  else if(format==='srt'||format==='vtt') cues=parseTimed(clean,format,options);
  else cues=clean.split('\n').filter(line=>line.trim()).map(line=>makeCue([line],'txt',options));
  if(!cues.length) throw new Error('没有找到可导入的歌词。');
  return parseCues(cues,options.duration);
}
export function exportLyrics(cues:readonly Cue[],format:LyricFormat,options:{
  bilingual?:boolean;reading?:boolean;from?:number;to?:number;offset?:number;
  singers?:Singer[];tracks?:LyricTrackData[];withNames?:boolean;singer?:string;
}={}) {
  if(format==='json') return JSON.stringify({version:options.tracks?3:2,cues:options.tracks?.find(track=>track.id==='project')?.cues??cues,
    singers:options.singers,tracks:options.tracks},null,2)+'\n';
  if(options.singer) cues=cues.filter(cue=>cue.singerIds?.includes(options.singer!));
  const lines=(cue:Cue)=>{
    const label=options.withNames?options.singers?.filter(singer=>cue.singerIds?.includes(singer.id)).map(singer=>singer.name).join(' / '):'';
    return [label?'['+label+'] '+cue.text:cue.text,options.bilingual!==false?cue.translation:null,options.reading?cue.reading:null]
      .filter((part):part is string=>typeof part==='string'&&Boolean(part));
  };
  if(format==='txt') return cues.map(cue=>lines(cue).join(options.bilingual===false?'\n':'\t')).join('\n')+'\n';
  if(!confirmedLyrics(cues)) throw new Error('请先确认此歌词轨道的文字与时间。');
  const {from=0,to=Infinity,offset=0}=options;
  const timed=cues.filter(hasTime).sort((a,b)=>a.start-b.start).flatMap((cue):TimedCue[]=>{
    const start=Math.max(0,Math.max(cue.start,from)-from+offset);
    const end=Math.min(cue.end,to)-from+offset;
    return Math.round(end*1000)>Math.round(start*1000)?[{...cue,start,end}]:[];
  });
  if(!timed.length) throw new Error('此选段没有已确认的歌词。');
  if(format==='lrc') return timed.flatMap(cue=>{
    const ms=Math.round(cue.start*1000);
    const tag='['+String(Math.floor(ms/60000)).padStart(2,'0')+':'+((ms%60000)/1000).toFixed(3).padStart(6,'0')+']';
    return lines(cue).map(line=>tag+line);
  }).join('\n')+'\n';
  const timestamp=(value:number)=>{
    const t=timeText(value,format==='srt'?',':'.');
    return t.split(':').length===2?'00:'+t:t;
  };
  const vttLine=(line:string)=>line.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const newline=format==='srt'?'\r\n':'\n';
  const blocks=timed.map((cue,i)=>[String(i+1),timestamp(cue.start)+' --> '+timestamp(cue.end),
    ...lines(cue).map(line=>format==='vtt'?vttLine(line):line)].join(newline));
  return (format==='srt'?'\uFEFF':'WEBVTT\n\n')+blocks.join(newline+newline)+newline;
}
