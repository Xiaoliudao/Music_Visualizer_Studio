import {useEffect,useState} from 'react';
import {LibraryDialog} from './LibraryDialog.tsx';
import {formatBytes,message,projectApi} from './studio-client.ts';

type Plan={name:string;directory:string;sizes:Record<'audio'|'assets'|'configuration'|'cache'|'exports'|'other'|'total',number>;
  videoCount:number;confirmation:string};
export type DeletedProject={id:string;projectKey:string;legacyDraftKey:string;directory:string;removed:true;kept:number;retainedDirectory:string|null};
const sections=[['audio','音频'],['assets','图片及素材'],['configuration','配置与歌词'],['cache','音频分析缓存'],
  ['exports','已导出文件'],['other','其他文件'],['total','预计删除总大小']] as const;

export function ProjectDeletion({id,name,close,removed}:{id:string;name:string;close:()=>void;removed:(result:DeletedProject)=>void}) {
  const [plan,setPlan]=useState<Plan>();
  const [error,setError]=useState('');
  const [keep,setKeep]=useState(false);
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let live=true;
    void projectApi<Plan>(id,'deletion').then(value=>{if(live)setPlan(value);})
      .catch(problem=>{if(live)setError(message(problem));}).finally(()=>{if(live)setLoading(false);});
    return ()=>{live=false;};
  },[id,attempt]);
  async function submit() {
    if(!plan||busy)return;
    setBusy(true);setError('');
    try {removed(await projectApi<DeletedProject>(id,'delete',{confirmation:plan.confirmation,keepVideos:keep}));}
    catch(problem){setError(message(problem));}
    finally{setBusy(false);}
  }
  return <LibraryDialog title="删除项目" close={close} wide busy={busy}>
    <div className="library-form project-deletion">
      <strong>{plan?.name??name}</strong>
      {loading&&<p role="status">正在检查项目路径与文件占用…</p>}
      {plan&&<>
        <code className="deletion-path">{plan.directory}</code>
        <dl className="settings-metrics deletion-sizes">{sections.map(([key,label])=><div key={key} data-total={key==='total'}>
          <dt>{label}</dt><dd>{formatBytes(plan.sizes[key])}</dd></div>)}</dl>
        <label className="library-check"><input type="checkbox" checked={keep} disabled={busy||!plan.videoCount}
          onChange={event=>setKeep(event.target.checked)}/>保留已导出的视频{plan.videoCount>0?'（'+plan.videoCount+' 个）':''}</label>
        <p className="library-tip">项目文件夹将移入 Windows 回收站。外部成片和共享素材保留在原位置。</p>
        {keep&&<p className="library-tip">先校验成片副本，再删除项目。成片可在「导出记录」中打开。</p>}
      </>}
      {error&&<p className="issue" role="alert">{error}</p>}
      <div className="library-actions">
        <button className="button outlined" disabled={busy} onClick={close}>取消</button>
        {error&&<button className="button outlined" disabled={busy||loading} onClick={()=>{setError('');setPlan(undefined);setLoading(true);setAttempt(n=>n+1);}}>重新检查</button>}
        <button className="button deletion-submit" disabled={!plan||!!error||busy} onClick={()=>void submit()}>{busy?'正在校验并移入回收站…':'移入回收站'}</button>
      </div>
    </div>
  </LibraryDialog>;
}
