import {Player} from '@remotion/player';
import type {PlayerRef} from '@remotion/player';
import {useEffect,useMemo,useRef,useState} from 'react';
import type {AudioTrack} from './analysis.ts';
import {mediaUrl} from './analysis.ts';
import type {Project} from './project.ts';
import {useVisualData} from './spectrum-response.ts';
import {lyricTracks} from './canvas-model.ts';
import type {LyricTrackId} from './canvas-model.ts';
import {changeCue,cueAt,cueTime,emptyCue,hasTime,lyricChannels,overlaps,readyCue,sameVocalChannel} from './lyrics.ts';
import type {Cue,TimedCue} from './lyrics.ts';
import {timeText} from './lyrics-formats.ts';
import type {LyricFormat,LyricTrackData} from './lyrics-formats.ts';
import {Visualizer} from './Visualizer.tsx';
import {LibraryDialog} from './LibraryDialog.tsx';
import {LanguageSelect,LyricExportDialog,LyricsImportDialog,LyricWordsDialog,TimeField} from './LyricDialogs.tsx';
import {LyricsTimeline} from './LyricsTimeline.tsx';
import {LyricsAiDialog} from './LyricsAiDialog.tsx';
import {SingerChecks,SingerManager} from './SingerControls.tsx';
import type {Singer} from './performers.ts';

type Input={text:string;format:LyricFormat};
type Props={
  project:Project;projectId:string;revision:string;track:AudioTrack|null;initialTime:number;initialTrack:LyricTrackId;
  locked:boolean;saveDisabled:boolean;changed:boolean;busy:boolean;notice:string;exportBusy:boolean;
  editSingers:(roster:Singer[],replacements:Record<string,string>,tracks?:LyricTrackData[],replace?:boolean)=>void;
  edit:(id:LyricTrackId,fn:(cues:Cue[])=>Cue[])=>void;save:()=>void;close:()=>void;
  begin:()=>void;finish:()=>void;cancel:()=>void;undo:()=>void;redo:()=>void;canUndo:boolean;canRedo:boolean;
};
export function LyricsStudio({project,projectId,revision,track,initialTime,initialTrack,locked,saveDisabled,changed,busy,notice,
    exportBusy,edit,editSingers,save,close,begin,finish,cancel,undo,redo,canUndo,canRedo}:Props) {
  const tracks=useMemo(()=>lyricTracks(project),[project]);
  const [trackId,setTrackId]=useState<LyricTrackId>(initialTrack);
  const activeTrack=tracks.find(item=>item.id===trackId)??tracks[0];
  const cues=activeTrack.settings.cues;
  const duration=track?.info.duration??Math.max(30,...cues.map(cue=>cue.end??cue.start??0));
  const wave=useVisualData(track?.info.visualFile,track?.mediaBase);
  const audio=useRef<HTMLAudioElement>(null);
  const player=useRef<PlayerRef>(null);
  const filePicker=useRef<HTMLInputElement>(null);
  const original=useRef<HTMLTextAreaElement>(null);
  const [time,setTime]=useState(initialTime);
  const [playing,setPlaying]=useState(false);
  const [selected,setSelected]=useState<string|null>(()=>cueAt(cues,initialTime,true)?.id??cues[0]?.id??null);
  const [search,setSearch]=useState('');
  const [singerFilter,setSingerFilter]=useState('all');
  const [markingSinger,setMarkingSinger]=useState('');
  const [batchIds,setBatchIds]=useState<string[]>([]);
  const roster=project.singers;
  const storedTracks=[project.lyrics,...project.sceneLayers.flatMap(node=>node.slot==='lyrics'&&node.settings?[node.settings as Project['lyrics']]:[])];
  const [follow,setFollow]=useState(true);
  const [loop,setLoop]=useState(false);
  const [placeholders,setPlaceholders]=useState(false);
  const [spokenLanguage,setSpokenLanguage]=useState('ja');
  const [shortcut,setShortcut]=useState('End');
  const [zoom,setZoom]=useState(1);
  const [fault,setFault]=useState('');
  const [dialog,setDialog]=useState<'import'|'export'|'batch'|'translation'|'ai'|'alignment'|'words'|'singers'|'assign'|null>(null);
  const [upload,setUpload]=useState<Input>();
  const selectedCue=cues.find(cue=>cue.id===selected);
  const filter=(cue:Cue)=>singerFilter==='all'||(singerFilter==='chorus'?(cue.singerIds?.length??0)>1:
    singerFilter==='unassigned'?!cue.singerIds?.length:cue.singerIds?.includes(singerFilter));
  const timelineCues=cues.filter(filter);
  const active=cueAt(timelineCues,time,true);
  const playingIds=new Set(timelineCues.filter(cue=>hasTime(cue)&&cue.start<=time&&time<cue.end).map(cue=>cue.id));
  const collisions=useMemo(()=>overlaps(cues),[cues]);
  const fps=60;
  const props=useMemo(()=>({project,layer:'full' as const,startFrame:0,playAudio:false,
    analysisRef:track??undefined,mediaBase:track?.mediaBase,editorPreview:true,
    silentPreview:!track,lyricPlaceholders:placeholders}),[project,track,placeholders]);
  const count=Math.max(1,Math.ceil(duration*fps));
  const seenFrame=useRef<number|null>(null);
  function show(at:number) {
    const next=Math.max(0,Math.min(duration,at));
    setTime(next);
    const frame=Math.min(count-1,Math.floor(next*fps+1e-7));
    if(frame!==seenFrame.current&&player.current) {
      player.current.seekTo(frame);
      seenFrame.current=frame;
    }
  }
  function seek(at:number) {
    const next=Math.max(0,Math.min(duration,at));
    if(audio.current) audio.current.currentTime=next;
    show(next);
  }
  function readTime() {return cueTime(audio.current?.currentTime??time);}
  function toggle() {
    const node=audio.current;
    if(!node) return;
    if(!node.paused) node.pause();
    else {
      if(loop&&selectedCue&&hasTime(selectedCue)&&(node.currentTime<selectedCue.start||node.currentTime>=selectedCue.end)) seek(selectedCue.start);
      void node.play().catch(error=>setFault(error.message));
    }
  }
  useEffect(()=>{
    if(!playing) return;
    let id=0;
    let last=0;
    function tick(stamp:number) {
      const node=audio.current;
      if(!node) return;
      if(loop&&selectedCue&&hasTime(selectedCue)&&node.currentTime>=selectedCue.end) node.currentTime=selectedCue.start;
      if(stamp-last>27){last=stamp;show(node.currentTime);}
      id=requestAnimationFrame(tick);
    }
    id=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(id);
  },[playing,loop,selectedCue,duration,count]);
  useEffect(()=>{
    if(!follow||!active) return;
    document.getElementById('ls-row-'+active.id)?.scrollIntoView({block:'nearest',inline:'nearest'});
  },[follow,active?.id]);
  useEffect(()=>{show(initialTime);},[]);

  function change(fn:(rows:Cue[])=>Cue[]) {
    if(!locked) edit(activeTrack.id,fn);
  }
  function editLine(id:string,patch:Parameters<typeof changeCue>[1]) {
    change(lines=>lines.map(cue=>cue.id===id?changeCue(cue,patch):cue));
  }
  const choose=(id:string)=>setSelected(id);
  function selectRow(cue:Cue,movePlayhead=true) {
    choose(cue.id);
    if(movePlayhead&&cue.start!==null) seek(cue.start);
  }
  function moveSelection(step:number) {
    const index=timelineCues.findIndex(cue=>cue.id===selected);
    const next=timelineCues[Math.max(0,Math.min(timelineCues.length-1,index+step))];
    if(next) selectRow(next,false);
  }
  function atStart(at:number|null) {
    if(!selectedCue)return;
    editLine(selectedCue.id,{start:at,end:at===null||selectedCue.end!==null&&at>=selectedCue.end?null:selectedCue.end});
  }
  function atEnd(at:number|null) {
    if(!selectedCue) return;
    if(at!==null&&(selectedCue.start===null||at<=selectedCue.start)) {
      setFault('结束时间需晚于开始时间。');return;
    }
    setFault('');editLine(selectedCue.id,{end:at});
  }
  function marked() {
    if(!selectedCue||!track) return;
    finish();
    const now=readTime();
    if(now>=duration) return;
    const index=cues.indexOf(selectedCue);
    const markedIds=markingSinger&&!selectedCue.singerIds?.length?[markingSinger]:selectedCue.singerIds;
    const previous=cues.slice(0,index).reverse().find(cue=>sameVocalChannel(cue,{...selectedCue,singerIds:markedIds}));
    change(lines=>lines.map(cue=>cue.id===selectedCue.id?changeCue(cue,{start:now,end:cue.end&&cue.end>now?cue.end:null,singerIds:markedIds}):
      cue.id===previous?.id&&cue.start!==null&&cue.end===null&&cue.start<now?changeCue(cue,{end:now}):cue));
    const next=cues.slice(index+1).find(filter);
    if(next) choose(next.id);
  }
  function add() {
    if(locked)return;
    const cue={...emptyCue('',spokenLanguage),...(markingSinger?{singerIds:[markingSinger]}:{})};
    change(rows=>[...rows,cue]);choose(cue.id);
    requestAnimationFrame(()=>original.current?.focus());
  }
  function remove() {
    if(!selectedCue)return;
    const index=cues.indexOf(selectedCue);
    change(rows=>rows.filter(cue=>cue.id!==selectedCue.id));
    setSelected(cues[index+1]?.id??cues[index-1]?.id??null);
  }
  function reorder(step:number) {
    if(!selectedCue) return;
    const index=cues.indexOf(selectedCue),to=index+step;
    if(to<0||to>=cues.length)return;
    change(rows=>{const next=[...rows];[next[index],next[to]]=[next[to],next[index]];return next;});
  }
  function split() {
    if(!selectedCue||selectedCue.text.length<2)return;
    const cue=selectedCue;
    const cursor=original.current?.selectionStart??0;
    const at=cursor>0&&cursor<cue.text.length?cursor:Math.ceil(cue.text.length/2);
    let first=changeCue(cue,{text:cue.text.slice(0,at).trim()});
    let second:Cue={...emptyCue(cue.text.slice(at).trim(),cue.language),singerIds:cue.singerIds};
    if(hasTime(cue)) {
      const here=readTime();
      const boundary=here>cue.start&&here<cue.end?here:cueTime((cue.start+cue.end)/2);
      if(boundary>cue.start&&boundary<cue.end) {
        first=changeCue(first,{end:boundary});second=changeCue(second,{start:boundary,end:cue.end});
      }
    }
    change(rows=>rows.flatMap(row=>row.id===cue.id?[first,second]:[row]));choose(second.id);
  }
  function merge() {
    if(!selectedCue)return;
    const next=cues[cues.indexOf(selectedCue)+1];
    if(!next)return;
    if(JSON.stringify([...(selectedCue.singerIds??[])].sort())!==JSON.stringify([...(next.singerIds??[])].sort())) {
      setFault('请选择演唱者一致的相邻歌词再合并。');return;
    }
    const text=[selectedCue.text,next.text].filter(Boolean).join('\n');
    const translation=[selectedCue.translation,next.translation].filter(Boolean).join('\n');
    const reading=[selectedCue.reading,next.reading].filter(Boolean).join('\n');
    if([text,translation,reading].some(value=>value.length>1500)){setFault('合并后的单项文字不能超过 1500 字符。');return;}
    const start=hasTime(selectedCue)&&hasTime(next)?Math.min(selectedCue.start,next.start):selectedCue.start;
    const end=hasTime(selectedCue)&&hasTime(next)?Math.max(selectedCue.end,next.end):selectedCue.end;
    change(rows=>rows.filter(row=>row.id!==next.id).map(row=>row.id===selectedCue.id?
      changeCue(row,{text,translation,reading,start,end}):row));
  }
  function confirm() {
    if(!selectedCue||!readyCue(selectedCue,collisions))return;
    change(rows=>rows.map(row=>row.id===selectedCue.id?{...row,confirmed:!row.confirmed}:row));
  }
  function openFile(input:File|undefined) {
    if(!input) return;
    const format=(input.name.split('.').at(-1)??'txt').toLowerCase() as LyricFormat;
    if(!['txt','lrc','srt','vtt','json'].includes(format)) {setFault('请选择 TXT、LRC、SRT、VTT 或歌词 JSON。');return;}
    if(input.size>5*1024*1024){setFault('歌词文件超过 5 MiB。');return;}
    void input.text().then(text=>{setUpload({text,format});setDialog('import');}).catch(error=>setFault(error.message));
  }
  function install(rows:Cue[],replace:boolean,bundle?:{singers?:Singer[];tracks?:LyricTrackData[]}) {
    if(bundle?.singers||bundle?.tracks) {
      const incoming=bundle.tracks??[{id:activeTrack.id,name:activeTrack.name,cues:rows}];
      if(incoming.some(entry=>entry.cues.length+(replace?0:tracks.find(t=>t.id===entry.id)?.settings.cues.length??0)>2000)) {
        setFault('合并后的歌词超过 2000 行。');return;
      }
      if(project.sceneLayers.length+incoming.filter(entry=>!tracks.some(t=>t.id===entry.id)).length>160) {
        setFault('导入后的图层超过 160 个。');return;
      }
      const used=new Set(storedTracks.flatMap(track=>track.cues.flatMap(cue=>cue.singerIds??[])));
      const additions=(bundle.singers??[]).filter(person=>!roster.some(singer=>singer.id===person.id&&
        (singer.name===person.name||!used.has(person.id))));
      if(roster.length+additions.length>40){setFault('导入后的歌手列表超过 40 位。');return;}
      editSingers(bundle.singers??roster,{},incoming,replace);closeDialog();return;
    }
    if(!replace&&cues.length+rows.length>2000){setFault('合并后的歌词超过 2000 行。');return;}
    const ids=new Set(replace?[]:cues.map(cue=>cue.id));
    const next=rows.map(row=>ids.has(row.id)?{...row,id:crypto.randomUUID()}:row);
    change(old=>replace?next:[...old,...next]);
    choose(next[0].id);setDialog(null);setUpload(undefined);
  }
  function editTime(cue:TimedCue,start:number,end:number) {
    change(rows=>rows.map(row=>row.id===cue.id?changeCue(cue,{start,end}):row));
  }
  useEffect(()=>{
    function keyboard(event:KeyboardEvent) {
      if(document.querySelector('dialog[open]')) return;
      const field=event.target instanceof HTMLElement&&event.target.closest('input,textarea,select,[contenteditable]');
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s') {
        event.preventDefault();finish();if(!saveDisabled) save();return;
      }
      if(field)return;
      if((event.ctrlKey||event.metaKey)&&['z','y'].includes(event.key.toLowerCase())){
        event.preventDefault();if(!locked)(event.shiftKey||event.key.toLowerCase()==='y'?redo:undo)();return;
      }
      if(event.code==='Space') {
        event.preventDefault();if(!event.repeat) toggle();return;
      }
      if(event.key==='Enter'&&!locked&&!(event.target instanceof HTMLElement&&event.target.closest('button:not(.ls-row)'))) {
        event.preventDefault();if(!event.repeat)marked();return;
      }
      if(event.key===shortcut&&!locked&&track){event.preventDefault();atEnd(readTime());return;}
      if(event.key==='ArrowUp'||event.key==='ArrowDown'){
        event.preventDefault();moveSelection(event.key==='ArrowUp'?-1:1);
      }
      if(track&&(event.key==='ArrowLeft'||event.key==='ArrowRight')){
        event.preventDefault();seek(readTime()+(event.key==='ArrowLeft'?-1:1)*(event.shiftKey?.5:.05));
      }
    }
    window.addEventListener('keydown',keyboard);
    return ()=>window.removeEventListener('keydown',keyboard);
  });
  const drafts=cues.filter(cue=>!cue.confirmed).length;
  const filtered=timelineCues.filter(cue=>[cue.text,cue.translation,cue.reading].join(' ').toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const closeDialog=()=>{setDialog(null);setUpload(undefined);};
  return <div className="ls-shell">
    <header className="ls-header">
      <button type="button" className="button outlined" onClick={close}>‹ 返回画布</button>
      <div><h1>歌词工作台</h1><span>{track?project.title:'尚未导入音频'}</span></div>
      <div className="ls-header-actions">
        <span className={changed?'save-state pending':'save-state'}>{changed?'未保存':'已保存'}</span>
        <button type="button" className="button accent" disabled={saveDisabled} onClick={save}>{busy?'保存中':'保存配置'}</button>
      </div>
    </header>
    <div className="ls-toolbar" role="toolbar" aria-label="歌词工具">
      <button className="tool-button" disabled={locked} onClick={()=>filePicker.current?.click()}>导入歌词</button>
      <button className="tool-button" disabled={locked} onClick={()=>setDialog('import')}>粘贴歌词</button>
      <span className="tool-rule"/>
      <button className="tool-button" disabled={!track||locked} onClick={()=>setDialog('ai')}>AI 识别</button>
      <button className="tool-button" disabled={!track||locked||!cues.length} onClick={()=>setDialog('alignment')}>自动对齐</button>
      <span className="tool-rule"/>
      <button className="tool-button" disabled={locked} onClick={()=>setDialog('singers')}>歌手管理</button>
      <button className="tool-button" disabled={locked||!cues.length} onClick={()=>setDialog('batch')}>批量编辑</button>
      <button className="tool-button" disabled={locked||!cues.length} onClick={()=>setDialog('translation')}>匹配翻译</button>
      <button className="tool-button" aria-label="撤销歌词编辑" disabled={!canUndo||locked} onClick={undo}>↶</button>
      <button className="tool-button" aria-label="重做歌词编辑" disabled={!canRedo||locked} onClick={redo}>↷</button>
      <button className="tool-button ls-toolbar-end" disabled={!cues.length} onClick={()=>setDialog('export')}>导出字幕</button>
    </div>
    <input ref={filePicker} type="file" hidden aria-label="选择歌词文件" accept=".txt,.lrc,.srt,.vtt,.json"
      onChange={event=>{openFile(event.target.files?.[0]);event.target.value='';}}/>
    {track&&<audio ref={audio} src={mediaUrl(track.info.audioFile,track.mediaBase)} aria-label="歌词打轴音频" preload="auto"
      onLoadedMetadata={()=>seek(initialTime)} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)}
      onEnded={()=>{if(loop&&selectedCue&&hasTime(selectedCue)&&audio.current){
        seek(selectedCue.start);void audio.current.play().catch(error=>setFault(error.message));
      }else setPlaying(false);}} hidden/>}
    <main className="ls-main">
      <section className="ls-card ls-list" aria-label="歌词列表">
        <div className="ls-card-head"><div><h2>歌词</h2><span>{cues.length} 行 · {drafts} 条待核对</span></div>
          <button className="button outlined" disabled={locked} onClick={add}>＋ 新增</button></div>
        <div className="ls-list-filters">
          <label><span className="sr-only">歌词轨道</span><select value={activeTrack.id} aria-label="歌词轨道"
            onChange={event=>{setTrackId(event.target.value as LyricTrackId);setBatchIds([]);choose('');}}>
            {tracks.map(item=><option key={item.id} value={item.id}>{item.name||'项目主歌词'}</option>)}</select></label>
          <input type="search" value={search} aria-label="搜索歌词" placeholder="搜索歌词" onChange={event=>setSearch(event.target.value)}/>
        </div>
        <div className="singer-filters">
          <label>筛选<select aria-label="筛选演唱者" value={singerFilter} onChange={e=>setSingerFilter(e.target.value)}>
            <option value="all">全部</option><option value="unassigned">未指定</option><option value="chorus">仅合唱</option>
            {roster.map(singer=><option key={singer.id} value={singer.id}>{singer.name}</option>)}</select></label>
          <label>打轴<select aria-label="当前打轴歌手" value={markingSinger} onChange={e=>setMarkingSinger(e.target.value)}>
            <option value="">未指定</option>{roster.map(singer=><option key={singer.id} value={singer.id}>{singer.name}</option>)}</select></label>
        </div>
        {batchIds.length>0&&<button className="button outlined singer-batch" disabled={locked} onClick={()=>setDialog('assign')}>分配选中 {batchIds.length} 行</button>}
        <div className="ls-rows" role="group">
          {filtered.map(cue=><div className="singer-lyric-row" key={cue.id}>
            <input type="checkbox" aria-label={'批量选择 '+cue.text} checked={batchIds.includes(cue.id)} onChange={e=>setBatchIds(ids=>e.target.checked?[...ids,cue.id]:ids.filter(id=>id!==cue.id))}/>
            <button type="button" id={'ls-row-'+cue.id}
            data-lyric-row={cue.id} aria-current={playingIds.has(cue.id)?'true':undefined}
            className={'ls-row'+(cue.id===selected?' selected':'')+(playingIds.has(cue.id)?' active':'')}
            onClick={()=>selectRow(cue)} onDoubleClick={()=>original.current?.focus()}>
            <span className="ls-row-time">{timeText(cue.start)}<small>{timeText(cue.end)}</small></span>
            <span className="ls-row-text"><b>{cue.text||'空歌词'}</b>{cue.translation&&<small>{cue.translation}</small>}
              {cue.singerIds?.length?<small className="singer-row-names">{roster.filter(person=>cue.singerIds?.includes(person.id)).map(person=>person.name).join(' / ')}</small>:null}</span>
            <span className={'ls-tag '+(cue.confirmed&&!collisions.has(cue.id)?'confirmed':'draft')}>
              {collisions.has(cue.id)?'同轨重叠':cue.confirmed?'已确认':hasTime(cue)?'待核对':'待打轴'}</span>
          </button></div>)}
          {!filtered.length&&<p className="ls-empty">{search?'没有匹配的歌词。':'导入或粘贴歌词，开始打轴。'}</p>}
        </div>
        <div className="ls-row-tools">
          <button disabled={!selectedCue||locked} onClick={()=>reorder(-1)}>上移</button>
          <button disabled={!selectedCue||locked} onClick={()=>reorder(1)}>下移</button>
          <button disabled={!selectedCue||locked} onClick={split}>拆分</button>
          <button disabled={!selectedCue||locked} onClick={merge}>合并下一句</button>
          <button disabled={!selectedCue||locked} onClick={remove}>删除</button>
        </div>
      </section>
      <section className="ls-card ls-preview" aria-label="实际视频预览">
        <div className="ls-card-head"><h2>视频预览</h2>
          <label className="ls-check"><input type="checkbox" checked={placeholders} onChange={event=>setPlaceholders(event.target.checked)}/>预览占位</label></div>
        <div className="ls-monitor">
          <Player ref={player} component={Visualizer} inputProps={props} durationInFrames={count}
            compositionWidth={3840} compositionHeight={2160} fps={fps}
            initialFrame={Math.min(count-1,Math.floor(initialTime*fps))} style={{width:'100%',height:'100%'}}/>
        </div>
        <div className="ls-preview-foot"><time>{timeText(time)}</time>
          <span>{active?(active.confirmed?'已确认歌词':'当前为未确认歌词预览'):'当前时间无歌词'}</span></div>
      </section>
      <section className="ls-card ls-inspector" aria-label="当前歌词属性">
        <div className="ls-card-head"><h2>当前歌词</h2><span>{selectedCue?.words?.length?selectedCue.words.length+' 个时间戳':''}</span></div>
        {selectedCue?<fieldset disabled={locked} className="ls-properties" onFocusCapture={event=>{
          if(event.target instanceof HTMLTextAreaElement)begin();
        }} onBlurCapture={event=>{if(event.target instanceof HTMLTextAreaElement)finish();}}>
          <div className="ls-form-row">
            <TimeField key={'s-'+selectedCue.id} label="开始时间" value={selectedCue.start}
              onCommit={n=>n===null||!track||n<=duration?atStart(n):setFault('时间超出歌曲范围。')}/>
            <TimeField key={'e-'+selectedCue.id} label="结束时间" value={selectedCue.end}
              onCommit={n=>n===null||!track||n<=duration?atEnd(n):setFault('时间超出歌曲范围。')}/></div>
          <div className="ls-property-actions"><button disabled={!track} onClick={()=>atStart(readTime())}>标记开始</button>
            <button disabled={!track} onClick={()=>atEnd(readTime())}>标记结束</button></div>
          <div className="ls-form-row">
            <label>原文语言<LanguageSelect value={selectedCue.language} onChange={value=>{setSpokenLanguage(value);editLine(selectedCue.id,{language:value});}}/></label>
            <label>翻译语言<LanguageSelect value={selectedCue.translationLanguage??'und'}
              onChange={value=>editLine(selectedCue.id,{translationLanguage:value})}/></label></div>
          <div className="singer-assignment"><span>演唱者</span>
            <SingerChecks roster={roster} ids={selectedCue.singerIds??[]} onChange={ids=>editLine(selectedCue.id,{singerIds:ids})}/>
            <div className="ls-property-actions"><button disabled={roster.length<2} onClick={()=>editLine(selectedCue.id,{singerIds:roster.map(s=>s.id)})}>全员合唱</button>
            <button onClick={()=>editLine(selectedCue.id,{singerIds:[]})}>未指定</button></div>
          </div>
          <label>原文<textarea ref={original} value={selectedCue.text} rows={2} maxLength={1500}
            onChange={event=>editLine(selectedCue.id,{text:event.target.value})}/></label>
          <label>翻译<textarea value={selectedCue.translation??''} rows={2} maxLength={1500}
            onChange={event=>editLine(selectedCue.id,{translation:event.target.value})}/></label>
          <label>罗马音或注音<textarea value={selectedCue.reading??''} rows={1} maxLength={1500}
            onChange={event=>editLine(selectedCue.id,{reading:event.target.value})}/></label>
          <div className="ls-property-actions">
            <button disabled={!readyCue(selectedCue,collisions)} onClick={confirm}>{selectedCue.confirmed?'取消确认':'确认当前句'}</button>
            <button type="button" disabled={!track||!hasTime(selectedCue)||!selectedCue.text.trim()} onClick={()=>setDialog('words')}>词字时间</button>
            {selectedCue.source!=='manual'&&<span>{selectedCue.source==='legacy'?'旧版配置':selectedCue.source.toUpperCase()}</span>}
            {selectedCue.confidence!==undefined&&<span>匹配 {Math.round(selectedCue.confidence*100)}%</span>}
          </div>
        </fieldset>:<p className="ls-empty">选择一条歌词查看时间和文字。</p>}
      </section>
    </main>
    <section className="ls-card ls-timeline" aria-label="可视化歌词时间轴">
      <div className="ls-transport">
        <button type="button" className="button accent" disabled={!track} onClick={toggle}>{playing?'暂停':'播放'}</button>
        <output className="ls-clock">{timeText(time)} <span>/ {timeText(duration)}</span></output>
        <button type="button" className="button outlined" disabled={!selectedCue||!hasTime(selectedCue)||!track}
          aria-pressed={loop} onClick={()=>{setLoop(value=>!value);if(!loop&&selectedCue?.start!=null)seek(selectedCue.start);}}>循环当前句</button>
        <label className="ls-check"><input type="checkbox" checked={follow} onChange={event=>setFollow(event.target.checked)}/>跟随播放</label>
        <div className="ls-timeline-controls">
          <label>缩放<select aria-label="时间轴缩放" value={zoom} onChange={event=>setZoom(Number(event.target.value))}>
            {[1,2,4,8,16].map(x=><option key={x} value={x}>{x===1?'全曲':x+'×'}</option>)}</select></label>
          <label>结束键<select value={shortcut} onChange={event=>setShortcut(event.target.value)}>
            <option>End</option><option>F8</option><option>F9</option></select></label>
        </div>
      </div>
      <LyricsTimeline wave={wave?.data} cues={timelineCues} roster={roster} duration={duration} time={time} selected={selected} active={playingIds}
        zoom={zoom} following={follow} canSeek={Boolean(track)} canEdit={!locked} status={track?(wave?.error?.message??'正在载入整曲 PCM 波形'):undefined}
        choose={choose} seek={seek} change={editTime} begin={begin} finish={finish} cancel={cancel}/>
      <div className="ls-hints"><span>空格 播放 · Enter 标记开始并前进 · {shortcut} 标记结束 · ←/→ ±50 ms</span>
        <span role="status">{fault||notice}</span></div>
    </section>
    {dialog==='singers'&&<SingerManager roster={roster} projectId={projectId} close={closeDialog} usage={Object.fromEntries(roster.map(person=>
      [person.id,storedTracks.reduce((count,track)=>count+track.cues.filter(cue=>cue.singerIds?.includes(person.id)).length,0)+
        project.sceneLayers.filter(node=>node.singerResponse?.id===person.id||node.performers?.ids.includes(person.id)).length]))}
      apply={(people,replacements)=>{
        editSingers(people,replacements);
        if(!people.some(person=>person.id===markingSinger))setMarkingSinger('');
        if(!people.some(person=>person.id===singerFilter))setSingerFilter('all');
        closeDialog();
      }}/>}
    {dialog==='assign'&&<AssignSingers roster={roster} count={batchIds.length} close={closeDialog} apply={ids=>{
      change(rows=>rows.map(cue=>batchIds.includes(cue.id)?changeCue(cue,{singerIds:ids}):cue));
      setBatchIds([]);closeDialog();
    }}/>}
    {dialog==='words'&&selectedCue&&hasTime(selectedCue)&&<LyricWordsDialog cue={selectedCue} time={time} playing={playing}
      readTime={readTime} seek={seek} toggle={toggle} close={closeDialog} apply={words=>{
        change(rows=>rows.map(cue=>cue.id===selectedCue.id?{...cue,words,confirmed:false}:cue));closeDialog();
      }}/>}
    {dialog==='import'&&<LyricsImportDialog initial={upload} duration={track?.info.duration} roster={roster} projectId={projectId} close={closeDialog} apply={install}/>}
    {dialog==='export'&&<LyricExportDialog cues={cues} roster={roster} tracks={tracks.map(rule=>({id:rule.id,name:rule.name,cues:rule.settings.cues}))} previewStart={track?.info.previewStart??0} onClose={closeDialog}/>}
    {(dialog==='batch'||dialog==='translation')&&<BatchLyrics mode={dialog} cues={cues} duration={track?.info.duration}
      close={closeDialog} apply={rows=>{change(()=>rows);closeDialog();}}/>}
    {(dialog==='ai'||dialog==='alignment')&&track&&<LyricsAiDialog mode={dialog} projectId={projectId} revision={revision}
      track={track} trackId={activeTrack.id} cues={cues} chosen={selectedCue} time={time} language={spokenLanguage}
      exportBusy={exportBusy} close={closeDialog} apply={rows=>{if(rows.length>2000){setFault('歌词超过 2000 行。');return;}
        change(()=>rows);closeDialog();}}/>}
  </div>;
}

function AssignSingers({roster,count,close,apply}:{roster:Singer[];count:number;close:()=>void;apply:(ids:string[])=>void}) {
  const [ids,setIds]=useState<string[]>([]);
  return <LibraryDialog title="批量分配演唱者" close={close}>
    <p>将替换 {count} 行歌词的演唱者。选择多位即为合唱。</p>
    <SingerChecks roster={roster} ids={ids} onChange={setIds}/>
    <div className="library-actions">
      <button className="button outlined" onClick={()=>setIds(roster.map(s=>s.id))}>全员合唱</button>
      <button className="button outlined" onClick={()=>setIds([])}>未指定</button>
      <button className="button accent" onClick={()=>apply(ids)}>应用分配</button>
    </div>
  </LibraryDialog>;
}
function BatchLyrics({mode,cues,duration,apply,close}:{
  mode:'batch'|'translation';cues:Cue[];duration?:number;apply:(rows:Cue[])=>void;close:()=>void;
}) {
  const [operation,setOperation]=useState('offset');
  const [amount,setAmount]=useState('0');
  const [translation,setTranslation]=useState('');
  const [language,setLanguage]=useState('zh');
  const [overwrite,setOverwrite]=useState(false);
  const [issue,setIssue]=useState('');
  function commit() {
    if(mode==='translation') {
      const lines=translation.replace(/\r/g,'').split('\n');
      if(lines.length!==cues.length){setIssue('译文需与当前轨道的 '+cues.length+' 行逐行对应。可用空行跳过单句。');return;}
      apply(cues.map((cue,i)=>lines[i].trim()&&(!cue.confirmed||overwrite)?
        changeCue(cue,{translation:lines[i].trim().slice(0,1500),translationLanguage:language}):cue));return;
    }
    const millis=Number(amount);
    if(!Number.isFinite(millis)){setIssue('请输入有效的毫秒数。');return;}
    if(operation==='confirm') {
      const competing=overlaps(cues);
      apply(cues.map(cue=>({...cue,confirmed:readyCue(cue,competing)})));return;
    }
    if(operation==='clearTranslation'){
      apply(cues.map(cue=>cue.confirmed&&!overwrite?cue:changeCue(cue,{translation:''})));return;
    }
    if(operation==='repair') {
      const sorted=cues.filter(hasTime).sort((a,b)=>a.start-b.start);
      const updates=new Map<string,Cue>(),starts=new Map<string,number>();
      for(const cue of sorted.reverse()) {
        const channels=lyricChannels(cue);
        const next=Math.min(...channels.map(channel=>starts.get(channel)??Infinity));
        const end=cueTime(next-Math.max(0,millis)/1000);
        if(end<cue.end)updates.set(cue.id,changeCue(cue,{end:end>cue.start?end:null}));
        for(const channel of channels) starts.set(channel,cue.start);
      }
      apply(cues.map(cue=>updates.get(cue.id)??cue));return;
    }
    const delta=millis/1000;
    const next=cues.map(cue=>cue.start===null?cue:
      operation==='offset'?changeCue(cue,{start:cueTime(cue.start+delta),end:cue.end===null?null:cueTime(cue.end+delta)}):
        cue.end===null?cue:changeCue(cue,{end:cueTime(cue.end+delta)}));
    if(next.some(cue=>(cue.start??0)<0||(cue.start??0)>(duration??Infinity)||
      (cue.end!==null&&(cue.end<=(cue.start??-1)||cue.end>(duration??Infinity)+.001)))) {
      setIssue('调整后有歌词超出歌曲范围或结束时间早于开始时间。');return;
    }
    apply(next);
  }
  return <LibraryDialog title={mode==='translation'?'逐行匹配译文':'批量编辑歌词'} close={close}>
    <div className="library-form">
      {mode==='translation'?<>
        <label>翻译语言<LanguageSelect value={language} onChange={setLanguage}/></label>
        <label>每行对应一条歌词<textarea rows={7} value={translation} onChange={event=>setTranslation(event.target.value)}/></label>
      </>:<>
        <label>操作<select value={operation} onChange={event=>setOperation(event.target.value)}>
          <option value="offset">整体时间偏移</option><option value="duration">增减每句持续时间</option>
          <option value="repair">修复时间重叠并设置间隔</option><option value="confirm">确认全部有效歌词</option>
          <option value="clearTranslation">批量清除译文</option></select></label>
        {!['confirm','clearTranslation'].includes(operation)&&<label>{operation==='repair'?'句间最小间隔（毫秒）':'调整量（毫秒）'}
          <input type="number" value={amount} onChange={event=>setAmount(event.target.value)}/></label>}
      </>}
      {(mode==='translation'||operation==='clearTranslation')&&<label className="library-check">
        <input type="checkbox" checked={overwrite} onChange={event=>setOverwrite(event.target.checked)}/>更新已确认的译文</label>}
      <p className="library-tip">作用于当前歌词轨道。修改的条目需要重新核对。</p>
      {issue&&<p className="issue" role="alert">{issue}</p>}
      <div className="library-actions"><button type="button" className="button accent" onClick={commit}>应用</button></div>
    </div>
  </LibraryDialog>;
}
