import {useEffect,useRef,useState} from 'react';
import {clock} from './project.ts';
import {EngineMetrics} from './RenderEngine.tsx';
import {api,formatBytes,message,projectApi,projectRequest} from './studio-client.ts';
import type {ExportJob,ExportRecord,ExportStatus as Status} from './studio-client.ts';

const stateLabels:Record<Status,string>={running:'进行中',cancelling:'正在取消',complete:'已完成',failed:'失败',cancelled:'已取消',deleted:'已删除'};
const stageLabels:Record<string,string>={prepare:'准备资源',render:'渲染视频帧',encode:'编码视频',transfer:'写入编码文件',mux:'封装音视频',
  write:'写入与检查文件',cancelling:'等待渲染进程退出',complete:'导出完成',failed:'导出失败',cancelled:'导出已取消',deleted:'已删除'};

export function useExportStatus(projectId:string) {
  const [job,setJob]=useState<ExportJob|null>(null);
  const [global,setGlobal]=useState<ExportJob|null>(null);
  const [history,setHistory]=useState<ExportRecord[]>([]);
  const [pollIssue,setPollIssue]=useState('');
  const current=useRef<string|null>(null);
  const [ready,setReady]=useState(false);

  function track(next:ExportJob) {
    current.current=next.id;
    setJob(next);
  }

  useEffect(()=>{
    let connected=true;
    let timer=0;
    const linked=new URLSearchParams(window.location.search).get('export');
    if (linked && /^[a-f0-9-]{36}$/.test(linked)) current.current=linked;
    const refreshHistory=async()=>{
      const items=await projectApi<ExportRecord[]>(projectId,'history');
      if(connected)setHistory(items);
    };
    let needHistory=true;
    async function poll() {
      const tracked=current.current;
      try {
        const running=await api<ExportJob|null>('jobs/active');
        if(!connected) return;
        setGlobal(running);
        if(running?.projectId===projectId) {
          // Do not overwrite a POST response that accepted a different job during this GET.
          if(current.current===tracked || current.current===running.id) track(running);
        } else if(tracked && current.current===tracked) {
          const finished=await projectApi<ExportJob>(projectId,'jobs/'+tracked).catch(()=>null);
          if (!connected) return;
          if(current.current===tracked) {
            current.current=null;
            setJob(finished);
            needHistory=true;
          }
        }
        if(needHistory) {await refreshHistory();needHistory=false;}
        if(connected){setReady(true);setPollIssue('');}
      } catch(error) {if(connected)setPollIssue(message(error));}
      finally {if(connected)timer=window.setTimeout(poll,850);}
    }
    void poll();
    return ()=>{connected=false;window.clearTimeout(timer);};
  },[projectId]);
  return {job,global,history,track,pollIssue,ready};
}

function resolution(job:ExportRecord) {
  return job.format==='SRT' || !job.width ? '—' : job.width+' × '+job.height;
}
const date=new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'short'});
const stageSpeed:Record<string,string>={render:'渲染速度',encode:'编码速度',mux:'封装速度'};
const pendingEstimate:Record<string,string>={prepare:'渲染开始后估算',render:'正在估算',encode:'等待编码进度',
  transfer:'等待文件写入',mux:'等待封装进度',write:'等待文件校验'};
export function ExportTask({job,cancelling,onCancel}:{job:ExportJob;cancelling:boolean;onCancel:()=>void}) {
  return <section className="job export-task" aria-label="当前导出任务">
    <div className="task-head">
      <strong>{job.name}</strong><span className={'task-state '+job.status}>{stateLabels[job.status]}</span>
    </div>
    <div className="task-stage" role="status"><span>{stageLabels[job.stage] ?? job.stage}</span><output>{job.progress}%</output></div>
    <progress aria-label="导出进度" max={100} value={job.progress}/>
    <dl className="task-metrics">
      <div><dt>视频帧</dt><dd>{job.totalFrames ? job.renderedFrames+' / '+job.totalFrames : '—'}</dd></div>
      {stageSpeed[job.stage] && <div><dt>{stageSpeed[job.stage]}</dt>
        <dd>{job.speed==null?'—':job.speed.toFixed(1)+(job.stage==='mux'?'×':' FPS')}</dd></div>}
      <div><dt>已用时间</dt><dd>{clock(job.elapsed)}</dd></div>
      <div><dt>本阶段预计剩余</dt><dd>{job.busy && job.status==='running' ?
        job.eta==null ? pendingEstimate[job.stage] ?? '—' : clock(Math.ceil(job.eta)) : '—'}</dd></div>
      <div><dt>输出规格</dt><dd>{job.format==='SRT'?job.format:resolution(job)+' · '+job.fps+' FPS · '+job.format}</dd></div>
    </dl>
    <EngineMetrics engine={job.engine} telemetry={job.telemetry}/>
    {job.error && <p className="issue" role="alert">{job.error}</p>}
    {job.busy && <button type="button" className="button outlined"
      disabled={cancelling || job.status==='cancelling'} onClick={onCancel}>
      {cancelling || job.status==='cancelling'?'正在取消…':'取消导出'}
    </button>}
  </section>;
}

export function ExportHistory({items,projectId}:{items:ExportRecord[];projectId:string}) {
  const [fileIssue,setFileIssue]=useState('');
  async function open(file:string,action:'file'|'folder') {
    setFileIssue('');
    try {await projectApi(projectId,'reveal',{file,action});} catch(error) {setFileIssue(message(error));}
  }
  if(!items.length) return null;
  return <div className="exports"><h3>导出历史</h3>{items.map((item)=>
    <article className="history-item" key={item.id}>
      <div className="task-head"><strong>{item.name}</strong>
        <span className={'task-state '+item.status}>{stateLabels[item.status]}</span></div>
      <p>{date.format(item.createdAt)} · {item.format} · {resolution(item)}{item.fps && item.format!=='SRT' ? ' · '+item.fps+' FPS' : ''}</p>
      <p>时长 {item.duration==null?'—':item.duration.toFixed(2)+' 秒'} · {formatBytes(item.size)}</p>
      {item.error && <p className="issue">{item.error}</p>}
      {item.filename && <><p className="history-destination">{item.outputDirectory}</p><div className="history-actions">
        <a href={'/api/'+projectRequest(projectId,'files/'+encodeURIComponent(item.filename))} download={item.name}>下载文件 ↓</a>
        <button className="button outlined" onClick={()=>void open(item.filename!,'file')}>打开文件</button>
        <button className="button plain" onClick={()=>void open(item.filename!,'folder')}>所在目录</button>
      </div></>}
    </article>)}{fileIssue&&<p className="issue" role="alert">{fileIssue}</p>}</div>;
}
