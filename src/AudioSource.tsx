import {memo,useMemo,useRef,useState} from 'react';
import type {Analysis,AudioTrack} from './analysis.ts';
import {clock} from './project.ts';
import type {Project} from './project.ts';
import {formatBytes,message,projectApi,projectRequest} from './studio-client.ts';
import type {Workspace} from './studio-client.ts';

type ImportJob = Partial<Workspace> & {id:string;status:'running'|'complete'|'failed';stage:string;progress:number|null;error:string|null};
const stages:Record<string,string>={metadata:'正在读取音频信息',decode:'正在解码音频',analysis:'正在分析波形与频谱',save:'正在保存音频',complete:'音频已就绪'};
const wait = () => new Promise((resolve)=>window.setTimeout(resolve,500));

function transfer(projectId:string,file:File,onProgress:(n:number)=>void) {
  return new Promise<{id:string}>((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    xhr.open('POST','/api/'+projectRequest(projectId,'audio/upload'));
    xhr.responseType='json';
    xhr.setRequestHeader('X-Visualizer-Request','studio');
    xhr.setRequestHeader('X-Audio-Name',encodeURIComponent(file.name));
    xhr.upload.onprogress=(event)=>{
      if(event.lengthComputable) onProgress(Math.round(100*event.loaded/event.total));
    };
    xhr.onload=()=>{
      if(xhr.status>=200 && xhr.status<300 && xhr.response?.id) resolve(xhr.response);
      else reject(new Error(xhr.response?.error ?? '上传失败。'));
    };
    xhr.onerror=()=>reject(new Error('无法连接本机音频导入服务。'));
    xhr.send(file);
  });
}

export async function uploadAudio(id:string,file:File,revision:string,project?:Project,keep=true,
    report:(text:string,amount?:number|null)=>void=()=>{}) {
  report('正在上传音频',0);
  const uploaded=await transfer(id,file,n=>report('正在上传音频',n));
  report('正在读取音频信息',null);
  let job=await projectApi<ImportJob>(id,'audio/import',{id:uploaded.id,keep,project,revision});
  while(job.status==='running') {
    report(stages[job.stage]??'正在处理音频',job.progress);
    await wait();
    job=await projectApi<ImportJob>(id,'audio/jobs/'+uploaded.id);
  }
  if(job.status!=='complete'||!job.project||!job.audio||!job.revision) throw new Error(job.error??'音频导入失败。');
  return {project:job.project,audio:job.audio,revision:job.revision};
}

const AudioOverview=memo(function AudioOverview({analysis}:{analysis:Analysis | undefined}) {
  const bars=useMemo(()=>{
    if (!analysis) return [];
    const {info,data}=analysis;
    const stride=info.bandCount+info.channels.length;
    const count=Math.min(94,info.frameCount);
    return Array.from({length:count},(_,i)=>{
      let peak=0;
      for(let frame=Math.floor(i*info.frameCount/count);frame<Math.floor((i+1)*info.frameCount/count);frame++) {
        peak=Math.max(peak,data[frame*stride+info.bandCount]);
      }
      return peak/255;
    });
  },[analysis]);
  if(!bars.length) return null;
  return <div className="audio-waveform" aria-label="全曲能量概览" role="img">
    {bars.map((value,i)=><i key={i} style={{height:(7+value*93)+'%'}} />)}
  </div>;
});

type Props = {
  track:AudioTrack|null; analysis?:Analysis; project:Project; blocked:boolean; projectId:string; revision:string;
  onBusy:(busy:boolean)=>void; onUpdate:(state:Workspace)=>void;
};

export function AudioSource({track,analysis,project,blocked,projectId,revision,onBusy,onUpdate}:Props) {
  const input=useRef<HTMLInputElement>(null);
  const processing=useRef(false);
  const [busy,setBusy]=useState(false);
  const [drag,setDrag]=useState(false);
  const [keep,setKeep]=useState(true);
  const [notice,setNotice]=useState<{text:string;amount?:number|null;error?:boolean}>({text:''});
  const disabled=blocked || busy;
  const info=track?.info;

  async function importFile(file:File) {
    if(blocked || processing.current) return;
    processing.current=true;
    setBusy(true);
    onBusy(true);
    try {
      const workspace=await uploadAudio(projectId,file,revision,project,keep,(text,amount)=>setNotice({text,amount}));
      onUpdate(workspace);
      setNotice({text:'音频与分析数据已更新。'});
    } catch(error) { setNotice({text:message(error),error:true}); }
    finally {processing.current=false;setBusy(false);onBusy(false);}
  }

  async function detach() {
    if(blocked || processing.current) return;
    processing.current=true;
    setBusy(true);
    onBusy(true);
    try {
      const state=await projectApi<Workspace>(projectId,'audio/detach',{project,audioKey:track?.key??null,revision});
      onUpdate(state);
      setNotice({text:'已移除当前音源。'});
    } catch(error) {setNotice({text:message(error),error:true});}
    finally {processing.current=false;setBusy(false);onBusy(false);}
  }

  return <section className="audio-source" aria-label="音频来源">
    <div className="audio-source-head"><h2>音频来源</h2>
      <select aria-label="导入音频时使用的视觉配置" value={keep?'keep':'default'} disabled={disabled}
        onChange={(event)=>setKeep(event.target.value==='keep')}>
        <option value="keep">保留当前视觉模板</option>
        <option value="default">恢复默认视觉配置</option>
      </select>
    </div>
    <div className={'audio-drop'+(drag?' drag':'')} onDragOver={(event)=>{event.preventDefault();if(!disabled)setDrag(true);}}
      onDragLeave={()=>setDrag(false)} onDrop={(event)=>{
        event.preventDefault();setDrag(false);
        const file=event.dataTransfer.files[0];
        if(file && !disabled) void importFile(file);
      }}>
      <div className="audio-details">
        <strong>{info?.audioLabel || info?.audioFile || '拖入音频文件'}</strong>
        <small>{info ? [info.format,clock(info.duration),info.sourceSampleRate && info.sourceSampleRate+' Hz',
          info.sourceChannels && info.sourceChannels+' 声道',formatBytes(info.size)].filter(Boolean).join(' · ')
          : 'WAV、MP3、FLAC、M4A、AAC'}</small>
      </div>
      <div className="audio-actions">
        <button type="button" className="button outlined" disabled={disabled}
          onClick={()=>input.current?.click()}>{info?'替换音频':'选择音频'}</button>
        {info && <button type="button" className="compact" disabled={disabled} onClick={()=>void detach()}>移除</button>}
      </div>
    </div>
    <input type="file" hidden ref={input} aria-label="选择本地音频文件" disabled={disabled}
      accept=".wav,.mp3,.flac,.m4a,.aac" onChange={(event)=>{
        const file=event.target.files?.[0];event.target.value='';
        if(file) void importFile(file);
      }}/>
    <AudioOverview analysis={analysis}/>
    {(notice.text || blocked) && <div className={'audio-note'+(notice.error?' issue':'')} role="status">
      {blocked ? '导出期间锁定音频和图片。' : notice.text}
      {!blocked && busy && <progress aria-label={notice.text} value={notice.amount ?? undefined} max={100}/>}
    </div>}
  </section>;
}

