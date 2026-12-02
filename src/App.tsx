import {useCallback,useEffect,useRef,useState} from 'react';
import {ProjectLibrary} from './ProjectLibrary.tsx';
import {Studio} from './Studio.tsx';
import type {DeletedProject} from './ProjectDeletion.tsx';
import {StudioSettings,defaultsPreferences} from './StudioSettings.tsx';
import type {SettingsState} from './StudioSettings.tsx';
import './settings.css';
import {api,editorRoute,message} from './studio-client.ts';
import type {ExportJob,ProjectEntry,Route} from './studio-client.ts';

function routeFromPath():Route {
  const path=window.location.pathname.slice(1);
  return path==='templates'||path==='exports'||/^editor\/[a-z0-9][a-z0-9-]{0,79}$/.test(path)?path as Route:'home';
}
const locationOf=(route:Route)=>route==='home'?'/':'/'+route;
const recentKey='visualizer-recent-project-v1';
function getRecent() {try{return localStorage.getItem(recentKey);}catch{return null;}}

export function App() {
  const [route,setRoute]=useState<Route>(routeFromPath);
  const [recent,setRecent]=useState(getRecent);
  const [projects,setProjects]=useState<ProjectEntry[]>([]);
  const [loading,setLoading]=useState(true);
  const [settings,setSettings]=useState<SettingsState>();
  const [settingsReady,setSettingsReady]=useState(false);
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [dirty,setDirty]=useState(false);
  const [issue,setIssue]=useState('');
  const [global,setGlobal]=useState<ExportJob|null>(null);
  const [cancelIssue,setCancelIssue]=useState('');
  const [cancelling,setCancelling]=useState(false);
  const guard=useRef<((target:Route)=>boolean)|null>(null);
  const routeRef=useRef(route);
  routeRef.current=route;
  const setGuard=useCallback((fn:((target:Route)=>boolean)|null)=>{guard.current=fn;},[]);

  const refresh=useCallback(()=>{
    void api<{projects:ProjectEntry[]}>('projects').then(result=>{setProjects(result.projects);setIssue('');})
      .catch(error=>setIssue(message(error))).finally(()=>setLoading(false));
  },[]);
  function loadSettings() {
    void api<SettingsState>('settings').then(setSettings).catch(error=>setIssue(message(error))).finally(()=>setSettingsReady(true));
  }
  useEffect(()=>{loadSettings();},[]);
  function openSettings() {setSettingsOpen(true);if(!settings)loadSettings();}
  const navigate=useCallback((target:Route,confirmed=false)=>{
    if(routeRef.current===target||(!confirmed&&guard.current&&!guard.current(target))) return;
    window.history.pushState(null,'',locationOf(target));
    setRoute(target);
  },[]);
  useEffect(()=>{
    function back() {
      const target=routeFromPath();
      if(target!==routeRef.current&&guard.current&&!guard.current(target)) {
        window.history.pushState(null,'',locationOf(routeRef.current));
      } else setRoute(target);
    }
    window.addEventListener('popstate',back);
    return ()=>window.removeEventListener('popstate',back);
  },[]);
  useEffect(()=>{
    refresh();
    if(route.startsWith('editor/')) {
      const id=route.slice(7);
      setRecent(id);
      try{localStorage.setItem(recentKey,id);}catch{}
    }
  },[route,refresh]);
  useEffect(()=>{
    let live=true,timer=0;
    async function poll() {
      try {const job=await api<ExportJob|null>('jobs/active');if(live)setGlobal(job);}
      catch {}
      finally {if(live)timer=window.setTimeout(poll,900);}
    }
    void poll();
    return ()=>{live=false;window.clearTimeout(timer);};
  },[]);
  function clearRemovedProject(result:DeletedProject) {
    setProjects(items=>items.filter(item=>item.id!==result.id));
    if(recent===result.id) setRecent(null);
    try {
      if(localStorage.getItem(recentKey)===result.id) localStorage.removeItem(recentKey);
      for(const key of [result.projectKey,result.legacyDraftKey]) localStorage.removeItem('visualizer-draft-v2:'+key);
      for(const key of Object.keys(sessionStorage)) if(key.startsWith('visualizer-lyrics-ai:'+result.id+':')) sessionStorage.removeItem(key);
    } catch {}
  }
  async function cancel() {
    if(!global||cancelling||global.status==='cancelling') return;
    setCancelling(true);setCancelIssue('');
    try {setGlobal(await api<ExportJob>('jobs/'+global.id+'/cancel',{}));}
    catch(error) {setCancelIssue(message(error));}
    finally {setCancelling(false);}
  }
  return <>
    {global?.busy&&<aside className="global-job" aria-label="全局导出任务">
      <div><strong>{global.projectName}</strong><span>{global.status==='cancelling'?'正在取消':'正在导出'} · {global.progress}%</span></div>
      <progress max={100} value={global.progress} aria-label="全局导出进度"/>
      {global.projectId&&<button type="button" className="button plain" onClick={()=>navigate(editorRoute(global.projectId!))}>返回项目</button>}
      <button type="button" className="button outlined" disabled={cancelling||global.status==='cancelling'} onClick={()=>void cancel()}>取消导出</button>
      {cancelIssue&&<p className="issue" role="alert">{cancelIssue}</p>}
    </aside>}
    {route.startsWith('editor/')?(settingsReady?<Studio key={route} projectId={route.slice(7)} projects={projects}
      preferences={settings?.preferences??defaultsPreferences} navigate={navigate} setGuard={setGuard}
      onDirty={setDirty} openSettings={openSettings}/>:<p className="library-alert" role="status">正在读取软件设置…</p>):
      <ProjectLibrary section={route==='templates'||route==='exports'?route:'home'} projects={projects} recent={recent}
        navigate={navigate} refresh={refresh} loadIssue={issue} loading={loading} openSettings={openSettings} onRemoved={clearRemovedProject} active={global}/>}
    {settingsOpen&&settings&&<StudioSettings state={settings} close={()=>setSettingsOpen(false)} apply={setSettings}
      dirty={dirty} exporting={global?.busy===true}/>}
  </>;
}
