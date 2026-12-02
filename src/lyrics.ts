
const singerIdPattern=/^[a-z0-9][a-z0-9_-]{0,89}$/i;
export const singerIds=(value:unknown):string[]=>Array.isArray(value)?
  [...new Set(value.filter((entry):entry is string=>typeof entry==='string'&&singerIdPattern.test(entry)))].slice(0,40):[];

export const lyricSources=['legacy','manual','txt','lrc','srt','vtt','json','ai','alignment'] as const;
export type LyricSource=(typeof lyricSources)[number];
export type LyricWord={text:string;start:number;end:number};
export type Cue={
  id:string;text:string;language:string;translation?:string;translationLanguage?:string;reading?:string;
  start:number|null;end:number|null;confirmed:boolean;source:LyricSource;confidence?:number;words?:LyricWord[];singerIds?:string[];
};
export type TimedCue=Cue & {start:number;end:number};
export const lyricLanguages={und:'未指定',zh:'中文',ja:'日本語',en:'English',ko:'한국어',es:'Español',
  fr:'Français',de:'Deutsch',pt:'Português',id:'Bahasa Indonesia'} as const;
export const cueTime=(n:number)=>Math.round(n*1000)/1000;
export const hasTime=(cue:Cue):cue is TimedCue=>cue.start!==null&&cue.end!==null&&cue.end>cue.start;
export const lyricRecord=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
export const languageTag=(value:unknown,fallback='und')=>typeof value==='string'&&/^[a-z]{2,8}(?:-[a-z0-9]{1,8}){0,3}$/i.test(value)?value:fallback;
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value);
const tidy=(value:string)=>value.trim().split(/\r?\n/).map(part=>part.trim()).filter(Boolean).join('\n');

export function emptyCue(text='',language='und',source:LyricSource='manual'):Cue {
  return {id:crypto.randomUUID(),text,language,start:null,end:null,confirmed:false,source};
}
export const lyricChannels=(cue:Cue)=>cue.singerIds?.length?cue.singerIds:[''];
export function sameVocalChannel(a:Cue,b:Cue) {
  return lyricChannels(a).some(id=>lyricChannels(b).includes(id));
}
export function overlaps(cues:readonly Cue[]) {
  const sorted=cues.filter(hasTime).sort((a,b)=>a.start-b.start);
  const result=new Set<string>();
  const previous=new Map<string,TimedCue>();
  for(const current of sorted) {
    for(const channel of lyricChannels(current)) {
      const prior=previous.get(channel);
      if(prior&&current.start<prior.end-.0001) {
        result.add(prior.id);result.add(current.id);
      }
      if(!prior||current.end>prior.end) previous.set(channel,current);
    }
  }
  return result;
}
export function readyCue(cue:Cue,conflicts:ReadonlySet<string>) {
  return hasTime(cue)&&Boolean(cue.text.trim())&&!conflicts.has(cue.id);
}
export function confirmedLyrics(cues:readonly Cue[]) {
  if(!cues.length) return false;
  const conflicts=overlaps(cues);
  return cues.every(cue=>cue.confirmed&&readyCue(cue,conflicts));
}

function normalizeWords(value:unknown,cue:Cue):LyricWord[]|undefined {
  if(value===undefined) return;
  if(!Array.isArray(value)||value.length>1000||!hasTime(cue)) throw new Error('逐词时间戳需要完整的句级时间。');
  let last=cue.start,offset=0;
  return value.map(item=>{
    const entry=lyricRecord(item);
    const {text,start,end}=entry;
    if(typeof text!=='string'||!text.trim()||!finite(start)||!finite(end)||start<last-.0001||end<=start||end>cue.end+.0001) {
      throw new Error('逐词时间戳超出歌词区间或存在重叠。');
    }
    const found=cue.text.indexOf(text,offset);
    if(found<0) throw new Error('逐词时间戳的文字必须与原文顺序一致。');
    offset=found+text.length;last=end;
    return {text,start,end};
  });
}

export function parseCues(value:unknown,duration=Infinity,legacyConfirmed=false):Cue[] {
  if(!Array.isArray(value)||value.length>2000) throw new Error('歌词最多可包含 2000 行。');
  const ids=new Set<string>();
  return value.map((row,index)=>{
    const entry=lyricRecord(row);
    const legacy=typeof entry.text!=='string'&&(typeof entry.ja==='string'||typeof entry.zh==='string');
    const ja=legacy&&typeof entry.ja==='string'?tidy(entry.ja):'';
    const zh=legacy&&typeof entry.zh==='string'?tidy(entry.zh):'';
    const id=entry.id??(legacy?'legacy-':'cue-')+(index+1);
    if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,90}$/.test(id)||ids.has(id)) throw new Error('第 '+(index+1)+' 行的歌词 ID 无效或重复。');
    ids.add(id);
    const start=entry.start??null,end=entry.end??null;
    if((start!==null&&(!finite(start)||start<0||start>duration+.001))||
      (end!==null&&(!finite(end)||start===null||end<=Number(start)||end>duration+.001))||
      (legacy&&(start===null||end===null))) throw new Error('第 '+(index+1)+' 行的开始或结束时间无效。');
    const original=legacy?(ja||zh):entry.text;
    const translation=legacy?(ja&&zh?zh:undefined):entry.translation;
    if(typeof original!=='string'||original.length>1500||(legacy&&!original)||
      (translation!==undefined&&(typeof translation!=='string'||translation.length>1500))||
      (entry.reading!==undefined&&(typeof entry.reading!=='string'||entry.reading.length>1500))) {
      throw new Error('第 '+(index+1)+' 行的歌词文字格式无效。');
    }
    const source=legacy?'legacy':(lyricSources.includes(entry.source as LyricSource)?entry.source as LyricSource:'json');
    const cue:Cue={id,start:start as number|null,end:end as number|null,text:tidy(original),
      language:legacy?(ja?'ja':'zh'):languageTag(entry.language),source,confirmed:false};
    if(translation&&typeof translation==='string') {
      cue.translation=tidy(translation);
      cue.translationLanguage=legacy?'zh':languageTag(entry.translationLanguage);
    }
    if(typeof entry.reading==='string'&&entry.reading.trim()) cue.reading=tidy(entry.reading);
    if(finite(entry.confidence)&&entry.confidence>=0&&entry.confidence<=1) cue.confidence=entry.confidence;
    const words=normalizeWords(entry.words,cue);
    if(words?.length) cue.words=words;
    const assigned=singerIds(entry.singerIds);
    if(assigned.length) cue.singerIds=assigned;
    cue.confirmed=(entry.confirmed===true||(legacy&&legacyConfirmed))&&hasTime(cue)&&!!cue.text;
    return cue;
  });
}

type CueChanges=Partial<Pick<Cue,'start'|'end'|'text'|'translation'|'reading'|'language'|'translationLanguage'|'singerIds'>>;
export function changeCue(cue:Cue,changes:CueChanges):Cue {
  if((Object.keys(changes) as (keyof CueChanges)[]).every(key=>changes[key]===cue[key])) return cue;
  const next={...cue,...changes,confirmed:false};
  if(changes.text!==undefined||changes.language!==undefined||next.start===null||next.end===null) {
    delete next.words;
  } else if(cue.words&&hasTime(cue)&&hasTime(next)&&(next.start!==cue.start||next.end!==cue.end)) {
    const offset=next.start-cue.start;
    if(Math.abs(next.end-cue.end-offset)<.0001) {
      next.words=cue.words.map(word=>({...word,start:cueTime(word.start+offset),end:cueTime(word.end+offset)}));
    } else if(cue.words.some(word=>word.start<(next.start as number)||word.end>(next.end as number))) delete next.words;
  }
  return next;
}
export function invalidateLyrics(cues:readonly Cue[]) {
  return cues.map(({words:_words,confidence:_confidence,...cue})=>({...cue,start:null,end:null,confirmed:false}));
}
export function cueAt(cues:readonly Cue[],time:number,includeDraft=false):TimedCue|undefined {
  return cues.find((cue):cue is TimedCue=>hasTime(cue)&&(includeDraft||cue.confirmed)&&cue.start<=time&&time<cue.end);
}
export function characterTokens(cue:TimedCue,estimate:boolean):LyricWord[]|undefined {
  if(cue.words?.length) return cue.words;
  if(!estimate) return;
  const segments=[...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(cue.text)];
  return segments.map(({segment},index)=>({text:segment,start:cue.start+(cue.end-cue.start)*index/segments.length,
    end:cue.start+(cue.end-cue.start)*(index+1)/segments.length}));
}
