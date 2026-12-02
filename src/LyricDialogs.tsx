import {useMemo,useState} from 'react';
import {LibraryDialog} from './LibraryDialog.tsx';
import {lyricLanguages,overlaps,parseCues} from './lyrics.ts';
import type {Cue,LyricWord,TimedCue} from './lyrics.ts';
import {exportLyrics,importWithPerformers,parseTime,timeText} from './lyrics-formats.ts';
import type {LyricFormat,LyricTrackData} from './lyrics-formats.ts';
import {SingerChecks} from './SingerControls.tsx';
import type {Singer} from './performers.ts';
import {projectMedia} from './studio-client.ts';
import {mediaUrl} from './analysis.ts';

const formats=['txt','lrc','srt','vtt','json'] as const;
export function LanguageSelect({value,onChange}:{value:string;onChange:(code:string)=>void}) {
  return <select value={value} onChange={event=>onChange(event.target.value)}>
    {!Object.hasOwn(lyricLanguages,value)&&<option value={value}>{value}</option>}
    {Object.entries(lyricLanguages).map(([code,name])=><option key={code} value={code}>{name}</option>)}
  </select>;
}

export function LyricsImportDialog({initial,duration,roster,projectId,close,apply}:{
  initial?:{text:string;format:LyricFormat};duration?:number;roster:Singer[];projectId:string;close:()=>void;apply:(cues:Cue[],replace:boolean,bundle?:{singers?:Singer[];tracks?:LyricTrackData[]})=>void;
}) {
  const [text,setText]=useState(initial?.text??'');
  const [format,setFormat]=useState<LyricFormat>(initial?.format??'txt');
  const [language,setLanguage]=useState('ja');
  const [translation,setTranslation]=useState('zh');
  const [dual,setDual]=useState(false);
  const [replace,setReplace]=useState(false);
  const [tail,setTail]=useState('');
  const [markers,setMarkers]=useState(false);
  const [mapping,setMapping]=useState<Record<string,string[]>>({});
  const [busy,setBusy]=useState(false);
  const decoded=useMemo<{cues:Cue[];labels:Record<string,string>;singers?:Singer[];tracks?:LyricTrackData[];issue?:string}>(()=>{
    if(!text.trim()) return {cues:[],labels:{}};
    try {
      return importWithPerformers(text,format,{language,duration,bilingual:dual,translationLanguage:translation,
        lastSeconds:tail?Math.min(30,Math.max(.05,Number(tail))):undefined,performerMarkers:markers});
    } catch(error) {return {cues:[],labels:{},issue:error instanceof Error?error.message:String(error)};}
  },[text,format,language,duration,dual,translation,tail,markers]);
  const labels=[...new Set(Object.values(decoded.labels))];
  const normalize=(name:string)=>name.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g,'');
  const mapped=(label:string)=>{
    if(mapping[label]) return mapping[label];
    if(/^(合唱|chorus|all)$/i.test(label)) return roster.map(singer=>singer.id);
    const names=label.split('/').map(normalize);
    return roster.filter(singer=>names.includes(normalize(singer.name))||names.includes(normalize(singer.short))).map(singer=>singer.id);
  };
  const rows=decoded.cues.map(cue=>decoded.labels[cue.id]?{...cue,singerIds:mapped(decoded.labels[cue.id])}:cue);
  const conflicts=overlaps(rows);
  async function commit() {
    setBusy(true);
    try {
      const singers=decoded.singers?await Promise.all(decoded.singers.map(async singer=>{
        if(!singer.avatar)return singer;
        const response=await fetch(mediaUrl(singer.avatar,projectMedia(projectId)),{method:'HEAD'}).catch(()=>null);
        return response?.ok&&response.headers.get('content-type')?.startsWith('image/')?singer:{...singer,avatar:''};
      })):undefined;
      apply(rows,replace,{singers,tracks:decoded.tracks});
    } finally {setBusy(false);}
  }
  return <LibraryDialog title="导入歌词" close={close} wide busy={busy}>
    <div className="ls-import">
      <div className="ls-form-row">
        <label>格式<select value={format} onChange={event=>setFormat(event.target.value as LyricFormat)}>
          {formats.map(f=><option key={f} value={f}>{f.toUpperCase()}</option>)}</select></label>
        <label>原文语言<LanguageSelect value={language} onChange={setLanguage}/></label>
        {dual&&<label>翻译语言<LanguageSelect value={translation} onChange={setTranslation}/></label>}
        {format==='lrc'&&<label>末句时长（秒）<input type="number" value={tail} min=".05" max="30" placeholder="自动"
          onChange={event=>setTail(event.target.value)}/></label>}
      </div>
      <label className="ls-check"><input type="checkbox" checked={dual} onChange={event=>setDual(event.target.checked)}/>包含翻译</label>
      {format!=='json'&&<label className="ls-check"><input type="checkbox" checked={markers} onChange={e=>setMarkers(e.target.checked)}/>读取 [歌手] / [合唱] 标记</label>}
      <textarea aria-label="导入歌词文字" rows={7} value={text} onChange={event=>setText(event.target.value)}
        placeholder={dual?'原文与译文可用 Tab 或 || 分隔。带时间戳的多行字幕使用第一行为原文。':'粘贴歌词或字幕内容。'}/>
      {labels.length>0&&<div className="singer-mapping"><strong>演唱者映射</strong>{labels.map(label=><div key={label}>
        <span>[{label}]</span><SingerChecks roster={roster} ids={mapped(label)} onChange={ids=>setMapping({...mapping,[label]:ids})}/></div>)}</div>}
      {decoded.tracks&&<p className="library-tip">将导入 {decoded.tracks.length} 条时间轴及其中的歌手。头像文件请通过工程 ZIP 一起迁移。</p>}
      <div className="ls-import-preview"><strong>导入预览 · {decoded.cues.length} 行</strong>
        {decoded.issue&&<p className="issue" role="alert">{decoded.issue}</p>}
        {conflicts.size>0&&<p role="status">有 {conflicts.size} 个重叠区间，导入后可修正。</p>}
        {decoded.cues.slice(0,8).map(cue=><div key={cue.id}><time>{timeText(cue.start)}</time> {cue.text}
          {cue.translation&&<small>{cue.translation}</small>}</div>)}
      </div>
      <div className="library-actions">
        <label className="ls-check"><input type="checkbox" checked={replace} onChange={event=>setReplace(event.target.checked)}/>替换当前歌词轨道</label>
        <button type="button" className="button outlined" onClick={close}>取消</button>
        <button type="button" className="button accent" disabled={!rows.length||busy} onClick={()=>void commit()}>导入 {decoded.tracks?.reduce((total,track)=>total+track.cues.length,0)??rows.length} 行</button>
      </div>
    </div>
  </LibraryDialog>;
}

export function LyricExportDialog({cues,roster,tracks,previewStart,onClose}:{cues:Cue[];roster:Singer[];tracks:LyricTrackData[];previewStart:number;onClose:()=>void}) {
  const [format,setFormat]=useState<LyricFormat>('srt');
  const [dual,setDual]=useState(true);
  const [reading,setReading]=useState(false);
  const [withNames,setWithNames]=useState(false);
  const [singer,setSinger]=useState('');
  const [range,setRange]=useState('full');
  const [offset,setOffset]=useState('0');
  const [error,setError]=useState('');
  function download() {
    try {
      const shift=Number(offset);
      if(!Number.isFinite(shift)) throw new Error('请输入有效的时间偏移。');
      const lyric=exportLyrics(cues,format,{bilingual:dual,reading,offset:shift/1000,singers:roster,tracks,withNames,singer,
        ...(range==='preview'?{from:previewStart,to:previewStart+15}:{})});
      const url=URL.createObjectURL(new Blob([lyric],{type:'text/plain;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download='lyrics.'+format;link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch(issue) {setError(issue instanceof Error?issue.message:String(issue));}
  }
  const timed=format==='srt'||format==='vtt'||format==='lrc';
  return <LibraryDialog title="导出字幕" close={onClose}>
    <div className="library-form">
      <label>格式<select value={format} onChange={event=>{setError('');setFormat(event.target.value as LyricFormat);}}>
        {['srt','lrc','vtt','txt','json'].map(f=><option key={f} value={f}>{f.toUpperCase()}</option>)}</select></label>
      {format!=='json'&&<><label className="library-check"><input type="checkbox" checked={dual} onChange={event=>setDual(event.target.checked)}/>包含翻译</label>
        <label className="library-check"><input type="checkbox" checked={reading} onChange={event=>setReading(event.target.checked)}/>包含罗马音或注音</label></>}
      {format!=='json'&&<><label>演唱者<select value={singer} onChange={e=>setSinger(e.target.value)}>
        <option value="">完整轨道</option>{roster.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
        <label className="library-check"><input type="checkbox" checked={withNames} onChange={e=>setWithNames(e.target.checked)}/>附加歌手名称</label></>}
      {timed&&<><label>范围<select value={range} onChange={event=>setRange(event.target.value)}><option value="full">全曲</option><option value="preview">15 秒选段（从零计时）</option></select></label>
        <label>输出偏移（毫秒）<input type="number" value={offset} onChange={event=>setOffset(event.target.value)}/></label></>}
      <p className="library-tip">{format==='json'?'完整 JSON 保留各歌词轨道、演唱者、配色和已有的逐词时间戳。':
        '字幕按行输出。配色、画布布局和逐词时间请使用工程 ZIP 保留。'}</p>
      {error&&<p className="issue" role="alert">{error}</p>}
      <div className="library-actions"><button type="button" className="button accent" onClick={download}>下载 {format.toUpperCase()}</button></div>
    </div>
  </LibraryDialog>;
}

type WordDraft={text:string;start:number|null;end:number|null};
export function LyricWordsDialog({cue,time,playing,readTime,seek,toggle,close,apply}:{
  cue:TimedCue;time:number;playing:boolean;readTime:()=>number;seek:(n:number)=>void;toggle:()=>void;
  close:()=>void;apply:(words?:LyricWord[])=>void;
}) {
  const [rows,setRows]=useState<WordDraft[]>(()=>cue.words??[]);
  const [issue,setIssue]=useState('');
  function group(granularity:'word'|'grapheme') {
    const locale=Intl.Segmenter.supportedLocalesOf([cue.language.split('-')[0]])[0];
    const segments=[...new Intl.Segmenter(locale,{granularity}).segment(cue.text)]
      .filter(item=>granularity==='word'?item.isWordLike:item.segment.trim()&&/[\p{L}\p{N}\p{S}]/u.test(item.segment));
    if(!segments.length||segments.length>1000){setIssue('原文没有可标记的词字，或超过 1000 个时间戳。');return;}
    if(rows.some(row=>row.start!==null||row.end!==null)&&!window.confirm('重新分组会清空当前窗口内已有的词字时间。')) return;
    setIssue('');
    setRows(segments.map(({segment})=>({text:segment,start:null,end:null})));
  }
  function update(index:number,key:'start'|'end',value:number|null) {
    setIssue('');
    setRows(previous=>previous.map((row,i)=>i===index?{...row,[key]:value}:row));
  }
  function save() {
    if(!rows.length||rows.some(row=>row.start===null||row.end===null)){setIssue('请为每一组填写开始和结束时间。');return;}
    try {
      const [validated]=parseCues([{...cue,words:rows}]);
      apply(validated.words);
    } catch(error) {setIssue(error instanceof Error?error.message:String(error));}
  }
  return <LibraryDialog title="词字时间" close={close} wide>
    <div className="library-form">
      <p className="library-tip">{cue.text} · {timeText(cue.start)} – {timeText(cue.end)}</p>
      <div className="ls-word-tools">
        <button type="button" className="button outlined" onClick={()=>group('word')}>按词分组</button>
        <button type="button" className="button outlined" onClick={()=>group('grapheme')}>逐字分组</button>
        <button type="button" className="button outlined" onClick={()=>seek(cue.start)}>跳到句首</button>
        <button type="button" className="button accent" onClick={toggle}>{playing?'暂停':'试听'}</button>
        <time>{timeText(time)}</time>
      </div>
      <div className="ls-word-rows">
        {rows.map((row,i)=><div className="ls-word-row" key={i}>
          <b>{row.text}</b>
          <TimeField label={'第 '+(i+1)+' 组开始'} value={row.start} onCommit={value=>update(i,'start',value)}/>
          <TimeField label={'第 '+(i+1)+' 组结束'} value={row.end} onCommit={value=>update(i,'end',value)}/>
          <div className="ls-property-actions">
            <button type="button" onClick={()=>update(i,'start',readTime())}>取当前开始</button>
            <button type="button" onClick={()=>update(i,'end',readTime())}>取当前结束</button>
          </div>
        </div>)}
      </div>
      <p className="library-tip">时间使用原曲的绝对时间。应用后需要重新确认当前句。</p>
      {issue&&<p className="issue" role="alert">{issue}</p>}
      <div className="library-actions">
        {!!cue.words?.length&&<button type="button" className="button outlined" onClick={()=>apply(undefined)}>清除词字时间</button>}
        <button type="button" className="button accent" disabled={!rows.length} onClick={save}>应用词字时间</button>
      </div>
    </div>
  </LibraryDialog>;
}

export function TimeField({label,value,onCommit,disabled=false}:{label:string; value:number|null;onCommit:(n:number|null)=>void;disabled?:boolean}) {
  const [draft,setDraft]=useState<string>();
  return <label>{label}<input type="text" disabled={disabled} inputMode="decimal" placeholder="待打轴"
    aria-label={label} value={draft??(value===null?'':timeText(value))}
    onChange={event=>setDraft(event.target.value)} onBlur={()=>{
      if(draft!==undefined){const parsed=parseTime(draft);if(parsed!==null||!draft.trim())onCommit(parsed);}
      setDraft(undefined);
    }} onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/></label>;
}
