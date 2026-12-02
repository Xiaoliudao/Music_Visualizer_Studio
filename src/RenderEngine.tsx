import {useEffect,useState} from 'react';
import {api,message} from './studio-client.ts';
import type {RenderEngineOptions,RenderHardware} from './studio-client.ts';

export const defaultEngine:RenderEngineOptions={pipeline:'auto',mode:'auto',graphics:'auto',quality:'balanced',concurrency:null};

export function RenderEngine({value,onChange,disabled}:{
  value:RenderEngineOptions; onChange:(value:RenderEngineOptions)=>void; disabled:boolean;
}) {
  const [open,setOpen]=useState(false);
  const [hardware,setHardware]=useState<RenderHardware|null>(null);
  const [issue,setIssue]=useState('');
  useEffect(()=>{
    if (!open) return;
    let current=true;
    void api<RenderHardware>('engine').then(
      info=>{if(current){setHardware(info);setIssue('');}},
      error=>{if(current)setIssue(message(error));},
    );
    return ()=>{current=false;};
  },[open,disabled]);
  const gib=(mib:number|null) => mib===null ? '不可用' : (mib/1024).toFixed(1)+' GiB';
  const update=<K extends keyof RenderEngineOptions>(key:K,next:RenderEngineOptions[K])=>onChange({...value,[key]:next});

  return <details className="render-engine" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>渲染引擎</summary>
    {hardware ? <dl className="engine-hardware">
      <div><dt>CPU</dt><dd>{hardware.cpu ?? '不可用'} · {hardware.threads} 线程</dd></div>
      <div><dt>NVIDIA GPU</dt><dd>{hardware.gpu ?? '未检测到'}</dd></div>
      {hardware.driver && <div><dt>驱动</dt><dd>{hardware.driver}</dd></div>}
      <div><dt>可用显存 / 总量</dt><dd>{gib(hardware.availableVramMiB)} / {gib(hardware.vramMiB)}</dd></div>
      <div><dt>可用内存 / 总量</dt><dd>{gib(hardware.availableRamMiB)} / {gib(hardware.ramMiB)}</dd></div>
      <div><dt>Remotion · NVENC</dt><dd>{hardware.nvenc===true?'实际编码验证通过':hardware.nvenc===false?'不可用':'等待首次编码验证'}</dd></div>
      {hardware.rendererVersion && <div><dt>渲染 FFmpeg</dt><dd>{hardware.rendererVersion}</dd></div>}
      {hardware.reason && <div><dt>验证详情</dt><dd>{hardware.reason}</dd></div>}
    </dl> : <p className={issue?'issue':'field-hint'}>{issue || '正在读取本机硬件…'}</p>}
    <fieldset disabled={disabled}>
      <label className="control-row"><span>渲染路径</span><select value={value.pipeline} onChange={event=>{
        const pipeline=event.target.value as RenderEngineOptions['pipeline'];
        onChange(pipeline==='fast'?{...defaultEngine,pipeline,quality:value.quality}:{...value,pipeline});
      }}>
        <option value="auto">自动</option><option value="fast">Fast GPU</option><option value="remotion">Remotion</option>
      </select></label>
      <label className="control-row"><span>Remotion 编码</span><select value={value.mode} disabled={value.pipeline==='fast'}
        onChange={event=>update('mode',event.target.value as RenderEngineOptions['mode'])}>
        <option value="auto">自动</option><option value="gpu">硬件 · NVENC</option><option value="cpu">软件 · libx264</option>
      </select></label>
      <label className="control-row"><span>图形后端</span><select value={value.graphics} disabled={value.pipeline==='fast'}
        onChange={event=>update('graphics',event.target.value as RenderEngineOptions['graphics'])}>
        <option value="auto">自动检测</option><option value="default">Chromium 默认</option>
        <option value="angle">ANGLE · Direct3D 11</option><option value="software">SwiftShader · 软件</option>
      </select></label>
      <label className="control-row"><span>渲染并发</span><select value={value.concurrency ?? ''} disabled={value.pipeline==='fast'}
        onChange={event=>update('concurrency',event.target.value===''?null:Number(event.target.value))}>
        <option value="">自动</option>
        {Array.from({length:12},(_,index)=><option key={index} value={index+1}>{index+1}</option>)}
      </select></label>
      <label className="control-row"><span>H.264 质量</span><select value={value.quality}
        onChange={event=>update('quality',event.target.value as RenderEngineOptions['quality'])}>
        <option value="fast">快速</option><option value="balanced">均衡</option><option value="high">高质量</option>
      </select></label>
    </fieldset>

  </details>;
}

const percent=(value:number|null|undefined)=>value==null?'不可用':value+'%';
export function EngineMetrics({engine,telemetry}:{
  engine:import('./studio-client.ts').ExportJob['engine']; telemetry:import('./studio-client.ts').ExportJob['telemetry'];
}) {
  if (!engine) return null;
  const graphics=engine.graphicsInfo;
  const memory=(used:number|null|undefined,total:number|null|undefined)=>
    used==null || total==null ? '不可用' : (used/1024).toFixed(1)+' / '+(total/1024).toFixed(1)+' GiB';
  return <>
    <dl className="engine-hardware engine-job">
      {engine.pipeline && <div><dt>渲染路径</dt><dd>{engine.pipeline==='fast'?'Fast GPU':'Remotion'}</dd></div>}
      <div><dt>图形渲染</dt><dd>{graphics?.hardware==null?'暂未确认':graphics.hardware?'GPU 硬件合成':'软件合成'}
        {graphics?.renderer && ' · '+graphics.renderer}</dd></div>
      <div><dt>视频编码</dt><dd>{engine.hardwareEncoding==null?'暂未确认':engine.hardwareEncoding?'硬件编码':'软件编码'}
        {engine.encoder && ' · '+engine.encoder}</dd></div>
      <div><dt>任务并发</dt><dd>{engine.concurrency ?? '暂未确认'}</dd></div>
      <div><dt>系统 CPU / GPU</dt><dd>{percent(telemetry?.cpu)} / {percent(telemetry?.gpu)}</dd></div>
      <div><dt>Video Encode</dt><dd>{percent(telemetry?.encode)}</dd></div>
      <div><dt>系统内存</dt><dd>{memory(telemetry?.ramMiB,telemetry?.ramTotalMiB)}</dd></div>
      <div><dt>GPU 显存</dt><dd>{memory(telemetry?.vramMiB,telemetry?.vramTotalMiB)}</dd></div>
    </dl>
    {engine.fallback && <p className="field-hint">{engine.fallback}</p>}
  </>;
}

