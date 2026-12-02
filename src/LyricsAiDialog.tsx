import {useEffect,useState} from 'react';
import {LibraryDialog} from './LibraryDialog.tsx';
import {LanguageSelect} from './LyricDialogs.tsx';
import type {AlignmentCandidate} from './lyric-alignment.ts';
import type {AudioTrack} from './analysis.ts';
import {changeCue,hasTime,parseCues,sameVocalChannel} from './lyrics.ts';
import type {Cue} from './lyrics.ts';
import {parseTime,timeText} from './lyrics-formats.ts';
import {message,projectApi,projectRequest} from './studio-client.ts';

type AiOptions={models:string[];devices:string[];busy:{id:string;projectId:string}|null};
type Job={
  id:string;mode:'ai'|'alignment';status:'running'|'cancelling'|'complete'|'cancelled'|'failed'|'stale';
  stage:string;progress:number|null;model:string;device:string;actualDevice?:string;language?:string;
  from:number;to:number;result:Cue[]|AlignmentCandidate[];log:string;error?:string|null;
};
const labels:Record<string,string>={decode:'正在读取指定音频片段',inference:'Whisper 正在本机推理',alignment:'正在匹配演唱与原文',
  review:'等待人工复核',cancelled:'任务已取消',cancelling:'正在停止推理进程',failed:'任务未完成',stale:'任务结果已过期'};
const matchLabel={match:'候选',low:'低置信度',missing:'未对齐',confirmed:'保留已确认项'};

export function LyricsAiDialog({mode,projectId,revision,track,trackId,cues,chosen,time,language,
    exportBusy,close,apply}:{
  mode:'ai'|'alignment';projectId:string;revision:string;track:AudioTrack;trackId:string;cues:Cue[];chosen?:Cue;
  time:number;language:string;exportBusy:boolean;close:()=>void;apply:(rows:Cue[])=>void;
}) {
  const duration=track.info.duration;
  const origin=Math.max(0,Math.min(time,duration-.26));
  const [from,setFrom]=useState(timeText(origin));
  const [to,setTo]=useState(timeText(Math.min(duration,origin+24)));
  const [options,setOptions]=useState<AiOptions>();
  const [model,setModel]=useState('');
  const [device,setDevice]=useState('cpu');
  const [recognizeLanguage,setLanguage]=useState(mode==='ai'?'auto':language);
  const [selectedOnly,setSelectedOnly]=useState(false);
  const [file,setFile]=useState<File>();
  const [job,setJob]=useState<Job>();
  const [snapshot,setSnapshot]=useState('');
  const [error,setError]=useState('');
  const [submitting,setSubmitting]=useState(false);
  const source=JSON.stringify(parseCues(cues,duration));
  const localKey=['visualizer-lyrics-ai',projectId,track.key,trackId,mode].join(':');
  const taskPath=(id:string)=>'lyrics-ai/jobs/'+id;
  const locked=job?.status==='running'||job?.status==='cancelling';

  useEffect(()=>{
    let live=true;
    void projectApi<AiOptions>(projectId,'lyrics-ai/options').then(info=>{
      if(!live)return;
      setOptions(info);setModel(info.models[0]??'');if(!info.devices.includes('cpu'))setDevice(info.devices[0]??'cpu');
    }).catch(problem=>{if(live)setError(message(problem));});
    try {
      const draft=JSON.parse(sessionStorage.getItem(localKey)??'null');
      if(draft?.revision===revision&&typeof draft.id==='string') {
        setSnapshot(draft.input);
        void projectApi<Job>(projectId,taskPath(draft.id)).then(current=>{if(live)setJob(current);}).catch(()=>{});
      }
    } catch {}
    return ()=>{live=false;};
  },[projectId,track.key,trackId,mode,revision,localKey]);

  const busyProject=options?.busy?.projectId;
  useEffect(()=>{
    if(!busyProject||busyProject===projectId) return;
    let live=true;
    const timer=window.setInterval(()=>{
      void projectApi<AiOptions>(projectId,'lyrics-ai/options').then(info=>{
        if(live) setOptions(info);
      }).catch(()=>{});
    },900);
    return ()=>{live=false;window.clearInterval(timer);};
  },[busyProject,projectId]);

  useEffect(()=>{
    if(!locked||!job)return;
    let stopped=false;
    let timer=0;
    const id=job.id;
    async function poll(){
      try {
        const updated=await projectApi<Job>(projectId,taskPath(id));
        if(!stopped){setJob(updated);if(['running','cancelling'].includes(updated.status))timer=window.setTimeout(poll,420);}
      } catch(problem){if(!stopped){setError(message(problem));timer=window.setTimeout(poll,950);}}
    }
    timer=window.setTimeout(poll,420);
    return ()=>{stopped=true;window.clearTimeout(timer);};
  },[projectId,job?.id,locked]);

  async function start() {
    let a=parseTime(from),b=parseTime(to);
    if(selectedOnly&&chosen&&hasTime(chosen)){a=chosen.start;b=chosen.end;}
    if(a===null||b===null||b<=a||b>duration+.001){setError('请输入有效的歌曲范围。');return;}
    setError('');setSubmitting(true);
    try {
      let vocal:string|undefined;
      if(file) {
        const response=await fetch('/api/'+projectRequest(projectId,'lyrics-ai/vocal'),{method:'POST',body:file,
          headers:{'X-Visualizer-Request':'studio','X-Project-Revision':revision,'X-Audio-Key':track.key}});
        const result=await response.json();
        if(!response.ok)throw new Error(result.error);
        vocal=result.id;
      }
      const next=await projectApi<Job>(projectId,'lyrics-ai/run',{mode,model,device,trackId,from:a,to:b,language:recognizeLanguage,
        audioKey:track.key,revision,cues,selected:selectedOnly&&chosen?[chosen.id]:undefined,vocal});
      setSnapshot(source);setJob(next);
      try{sessionStorage.setItem(localKey,JSON.stringify({id:next.id,revision,input:source}));}catch{}
    } catch(problem){setError(message(problem));}
    finally{setSubmitting(false);}
  }
  async function cancel() {
    if(!job)return;
    try{setJob(await projectApi<Job>(projectId,taskPath(job.id)+'/cancel',{}));}
    catch(problem){setError(message(problem));}
  }
  const candidates=mode==='alignment'?(job?.result??[]) as AlignmentCandidate[]:[];
  const output=mode==='ai'?(job?.result??[]) as Cue[]:[];
  const count=candidates.filter(row=>row.status==='match').length;
  const stale=job?.status==='complete'&&snapshot!==source;
  function submit() {
    if(stale||job?.status!=='complete') return;
    if(mode==='ai'){apply([...cues,...output]);return;}
    const matches=new Map(candidates.filter(row=>row.status==='match').map(row=>[row.id,row]));
    const updated=cues.map(cue=>{
      const row=matches.get(cue.id);
      if(!row||cue.confirmed||row.start===undefined||row.end===undefined)return cue;
      const overlapsConfirmed=cues.some(other=>other.id!==cue.id&&sameVocalChannel(other,cue)&&other.confirmed&&hasTime(other)&&other.start<row.end!&&row.start!<other.end);
      return overlapsConfirmed?cue:{...changeCue(cue,{start:row.start,end:row.end}),confirmed:false,source:'alignment' as const,confidence:row.confidence};
    });
    if(updated.every((cue,index)=>cue===cues[index])) {setError('候选时间与已确认区间重叠。可缩小范围或手动校正。');return;}
    apply(updated);
  }
  return <LibraryDialog title={mode==='ai'?'本地 AI 识别':'已知歌词对齐 · 实验性'} close={close} wide>
    <div className="library-form">
      <p className="library-tip">{mode==='ai'?'在本机生成可编辑草稿。首次加载模型可能较慢，伴奏、混响和拖长音可能造成听写错误。':
        '根据本机识别片段匹配已有原文。低置信度和漏句保留原时间，可手动打轴。'}</p>
      <fieldset className="ls-ai-fields" disabled={locked||submitting}>
        <label>识别模型<select value={model} onChange={event=>setModel(event.target.value)}>
          {!options?.models.length&&<option value="">尚未安装可选模型</option>}
          {options?.models.map(name=><option key={name}>{name}</option>)}</select></label>
        <label>推理设备<select value={device} onChange={event=>setDevice(event.target.value)}>
          <option value="cpu" disabled={!options?.devices.includes('cpu')}>CPU</option>
          <option value="gpu" disabled={!options?.devices.includes('gpu')}>GPU · CUDA</option></select></label>
        <label>语言{recognizeLanguage==='auto'?<select value="auto" onChange={event=>setLanguage(event.target.value)}>
          <option value="auto">自动检测</option><option value={language}>指定语言</option></select>:
          <span className="ls-ai-language"><LanguageSelect value={recognizeLanguage} onChange={setLanguage}/>
            <button type="button" className="compact" onClick={()=>setLanguage('auto')}>自动</button></span>}</label>
        <label>片段开始<input value={from} onChange={event=>setFrom(event.target.value)}/></label>
        <label>片段结束<input value={to} onChange={event=>setTo(event.target.value)}/></label>
        {mode==='alignment'&&<label className="library-check">
          <input type="checkbox" checked={selectedOnly} disabled={!chosen} onChange={event=>setSelectedOnly(event.target.checked)}/>
          只对齐当前句</label>}
      </fieldset>
      <label>可选人声音轨<input type="file" accept=".wav,.flac,.mp3,.m4a,.aac" disabled={locked||submitting}
        onChange={event=>setFile(event.target.files?.[0])}/></label>
      <p className="library-tip">人声音轨须与原曲同起点、同长。可选环境放在 tools/lyrics-ai。</p>
      {exportBusy&&<p role="status">视频正在导出。任务结束后可启动推理。</p>}
      {!locked&&options?.busy&&options.busy.projectId!==projectId&&<p role="status">另一个项目正在推理。</p>}
      {job&&<div className="ls-ai-status" role="status">
        <strong>{labels[job.stage]??job.stage}</strong>
        {job.progress!==null&&<progress max="100" value={job.progress}/>}
        <span>{job.actualDevice??(job.device==='gpu'?'请求 CUDA':'请求 CPU')}{job.language?' · '+job.language:''}</span>
      </div>}
      {stale&&<p className="issue">当前歌词已修改，请重新运行后再应用。</p>}
      {(error||job?.error)&&<p className="issue" role="alert">{error||job?.error}</p>}
      {(output.length>0||candidates.length>0)&&<div className="ls-import-preview">
        {output.map(row=><div key={row.id}><time>{timeText(row.start)} – {timeText(row.end)}</time> {row.text}</div>)}
        {candidates.map(row=><div key={row.id}><strong>{matchLabel[row.status]}</strong> {row.status!=='confirmed'&&Math.round(row.confidence*100)+'%'}
          {row.start!==undefined&&<time> {timeText(row.start)} – {timeText(row.end??null)}</time>}
          {' '+(cues.find(cue=>cue.id===row.id)?.text??'')}</div>)}
      </div>}
      {job?.log&&<details><summary>推理日志</summary><pre className="ls-ai-log">{job.log}</pre></details>}
      <div className="library-actions">
        {locked&&<button type="button" className="button outlined" disabled={job?.status==='cancelling'} onClick={()=>void cancel()}>取消任务</button>}
        <button type="button" className="button outlined" onClick={close}>{locked?'后台运行':'关闭'}</button>
        {job?.status==='complete'&&(output.length+count)>0&&<button type="button" className="button accent" disabled={stale} onClick={submit}>
          {mode==='ai'?'添加 '+output.length+' 条草稿':'应用 '+count+' 条候选'}</button>}
        {!locked&&<button type="button" className="button accent" onClick={()=>void start()}
          disabled={exportBusy||submitting||!model||!options?.devices.includes(device)||options.busy?.projectId!==projectId&&Boolean(options.busy)}>
          {submitting?'正在准备…':job?'重新运行':'开始'}</button>}
      </div>
    </div>
  </LibraryDialog>;
}
