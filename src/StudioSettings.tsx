import {useEffect,useState} from 'react';
import {LibraryDialog} from './LibraryDialog.tsx';
import {api,formatBytes,message} from './studio-client.ts';
import type {RenderHardware,RenderEngineOptions} from './studio-client.ts';

export type Preferences={height:1080|2160;fps:30|60;quality:RenderEngineOptions['quality'];
  pipeline:RenderEngineOptions['pipeline'];autosave:'off'|'draft'|'project';projectDirectory:string;exportDirectory:string};
export const defaultsPreferences:Preferences={height:2160,fps:30,quality:'balanced',pipeline:'auto',
  autosave:'draft',projectDirectory:'',exportDirectory:''};
export type SettingsState={preferences:Preferences;version:string;mode:string;managed:boolean;
  projectDirectory:string;defaultProjectDirectory:string;defaultExportDirectory?:string|null;templateDirectory:string;logDirectory:string;libraryOverride:boolean};
type Info={cache:{count:number;bytes:number};ai:{models:string[];devices:string[]};ffmpeg:string|null;browser:string|null;
  node:string;projectSpace:{availableBytes:number}|null;exportSpace:{availableBytes:number}|null};
type CacheResult={cleared:{count:number;bytes:number};skipped:number};

export function StudioSettings({state,close,apply,dirty,exporting}:{
  state:SettingsState;close:()=>void;apply:(next:SettingsState)=>void;dirty:boolean;exporting:boolean;
}) {
  const [draft,setDraft]=useState(state.preferences);
  const [info,setInfo]=useState<Info>();
  const [hardware,setHardware]=useState<RenderHardware>();
  const [issue,setIssue]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [exited,setExited]=useState(false);
  const [clearArmed,setClearArmed]=useState(false);
  const changed=JSON.stringify(draft)!==JSON.stringify(state.preferences);
  function patch<K extends keyof Preferences>(key:K,value:Preferences[K]) {
    setDraft(previous=>({...previous,[key]:value}));
  }
  useEffect(()=>{
    let mounted=true;
    void Promise.allSettled([api<Info>('settings/info'),api<RenderHardware>('engine')]).then(([environment,engine])=>{
      if(!mounted) return;
      if(environment.status==='fulfilled') setInfo(environment.value);
      else setIssue(message(environment.reason));
      if(engine.status==='fulfilled') setHardware(engine.value);
    });
    return ()=>{mounted=false;};
  },[]);
  async function act(operation:()=>Promise<void>) {
    setIssue('');setNotice('');setBusy(true);
    try {await operation();} catch(error) {setIssue(message(error));}
    finally {setBusy(false);}
  }
  function select<K extends keyof Preferences>(key:K,label:string,options:readonly (readonly [Preferences[K],string])[]) {
    return <label>{label}<select value={draft[key]}
      onChange={event=>{const option=options.find(([value])=>String(value)===event.target.value);if(option)patch(key,option[0]);}}>
      {options.map(([value,text])=><option key={value} value={value}>{text}</option>)}</select></label>;
  }
  const chooseDirectory=window.studioDesktop?.chooseDirectory;
  function browse(key: 'projectDirectory'|'exportDirectory') {
    if(chooseDirectory) void act(async()=>{
      const path=await chooseDirectory();
      if(path) patch(key,path);
    });
  }
  const restartPending=!state.libraryOverride&&
    (state.preferences.projectDirectory||state.defaultProjectDirectory).toLowerCase()!==state.projectDirectory.toLowerCase();
  return <LibraryDialog title="软件设置" close={close} busy={busy} wide>
    {exited?<p role="status">工作台已退出。</p>:
      <div className="library-form studio-settings-form">
        <div className="settings-about"><img src={new URL('./assets/studio-mark.svg',import.meta.url).href} alt=""/>
          <div><strong>Music Visualizer Studio</strong><small>{state.version} · {state.mode==='desktop'?'Windows 便携版':state.mode==='production'?'正式运行':'开发模式'}</small></div>
        </div>
        <fieldset className="settings-options" disabled={busy}><legend>导出</legend>
          {select('height','默认分辨率',[[1080,'1920 × 1080'],[2160,'3840 × 2160']])}
          {select('fps','默认帧率',[[30,'30 FPS'],[60,'60 FPS']])}
          {select('quality','默认编码质量',[['fast','快速'],['balanced','均衡'],['high','高质量']])}
          {select('pipeline','默认渲染引擎',[['auto','自动（优先 Fast GPU）'],['fast','Fast GPU'],['remotion','Remotion']])}
          {select('autosave','自动保存',[['draft','保留浏览器草稿'],['project','自动写入工程'],['off','仅手动保存']])}
        </fieldset>
        <details className="settings-details">
          <summary>目录与存储</summary>
          <label>默认项目目录<input value={draft.projectDirectory} disabled={state.libraryOverride}
            placeholder={state.projectDirectory} onChange={event=>patch('projectDirectory',event.target.value)}/></label>
          {chooseDirectory&&<button className="button outlined" disabled={busy||state.libraryOverride} onClick={()=>browse('projectDirectory')}>选择项目目录</button>}
          <p className="library-tip">当前项目库在 {state.projectDirectory}。目录变更于重启后生效，现有文件保留在原位置。
            {state.libraryOverride?' 当前路径由 VISUALIZER_LIBRARY_ROOT 指定。':''}</p>
          <label>默认导出位置<input value={draft.exportDirectory} placeholder={state.defaultExportDirectory??"各项目下的 exports 文件夹"}
            onChange={event=>patch('exportDirectory',event.target.value)}/></label>
          {chooseDirectory&&<button className="button outlined" disabled={busy} onClick={()=>browse('exportDirectory')}>选择导出目录</button>}
          <p className="library-tip">填写已存在的绝对路径。新导出按项目存入该路径，既有导出仍可从历史打开。</p>
          <dl className="settings-metrics">
            <dt>可清理波形缓存</dt><dd>{info?formatBytes(info.cache.bytes)+' · '+info.cache.count+' 个文件':'正在读取…'}</dd>
            <dt>项目盘可用空间</dt><dd>{formatBytes(info?.projectSpace?.availableBytes)}</dd>
            {state.preferences.exportDirectory&&<><dt>导出盘可用空间</dt><dd>{formatBytes(info?.exportSpace?.availableBytes)}</dd></>}
          </dl>
          <div className="library-actions">
            {clearArmed&&<button className="button plain" onClick={()=>setClearArmed(false)}>取消清理</button>}
            <button className="button outlined" disabled={busy||exporting||!info?.cache.count} onClick={()=>{
              if(!clearArmed){setClearArmed(true);return;}
              setClearArmed(false);void act(async()=>{
                const result=await api<CacheResult>('settings/cache',{});
                setNotice('已清理 '+formatBytes(result.cleared.bytes)+(result.skipped?'，跳过 '+result.skipped+' 个正在使用或不可写的文件。':'。'));
                setInfo(await api<Info>('settings/info'));
              });
            }}>{clearArmed?'确认清理波形缓存':'清理波形缓存'}</button>
          </div>
          <p className="library-tip">波形缓存可从现有音频重建。工程、音频、图片、模板、导出文件和任务历史会保留。</p>
        </details>
        <details className="settings-details">
          <summary>硬件与可选 AI</summary>
          <dl className="settings-metrics">
            <dt>CPU</dt><dd>{hardware?.cpu??'不可用'}</dd>
            <dt>GPU</dt><dd>{hardware?.gpu??'不可用'}{hardware?.vramMiB?' · '+(hardware.vramMiB/1024).toFixed(1)+' GiB':''}</dd>
            <dt>视频硬件编码</dt><dd>{hardware?.nvenc===true?'NVENC 已验证':hardware?.reason??'尚未验证或不可用'}</dd>
            <dt>FFmpeg</dt><dd>{info?.ffmpeg?hardware?.mediaVersion??'已检测到':'未检测到，设置 FFMPEG_PATH 或加入 PATH'}</dd>
            <dt>浏览器</dt><dd>{info?.browser?(state.mode==='desktop'?'内置 Electron Chromium':'已检测到 Chrome / Edge'):'未检测到'}</dd>
            <dt>Node.js</dt><dd>{info?.node??'正在读取…'}</dd>
            <dt>AI 模型</dt><dd>{info?.ai.models.join('、')||'未安装（可选）'}</dd>
            <dt>AI 推理组件</dt><dd>{info?.ai.devices.map(device=>device==='gpu'?'CUDA':'CPU').join(' / ')||'未安装（可选）'}</dd>
          </dl>
          <p className="library-tip">安装路径见随包 README。GPU 首次加载可能需要较长时间。识别结果和实验性自动对齐都需要人工复核。</p>
          <button className="button outlined" disabled={busy} onClick={()=>void act(async()=>{await api('settings/logs',{});})}>打开日志目录</button>
        </details>
        {restartPending&&<p role="status">项目目录变更将在下次启动时应用。</p>}
        {issue&&<p className="issue" role="alert">{issue}</p>}
        {notice&&<p role="status">{notice}</p>}
        {exporting&&<p className="library-tip">正在导出。可等待完成，或取消后退出。</p>}
        {dirty&&<p className="library-tip">请先保存当前工程，再退出工作台。</p>}
        <div className="library-actions">
          {state.managed&&<button type="button" className="button outlined" disabled={busy||exporting||dirty||changed}
            onClick={()=>void act(async()=>{await api('shutdown',{});setExited(true);})}>退出工作台</button>}
          <button type="button" className="button accent" disabled={busy||!changed} onClick={()=>void act(async()=>{
            const next=await api<SettingsState>('settings',draft);
            apply(next);setDraft(next.preferences);setNotice('设置已保存。默认导出规格在下次打开项目时生效。');
          })}>保存设置</button>
        </div>
      </div>}
  </LibraryDialog>;
}
