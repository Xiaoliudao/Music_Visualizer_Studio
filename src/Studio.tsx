import {Player} from '@remotion/player';
import type {PlayerRef} from '@remotion/player';
import {useEffect, useMemo, useRef, useState} from 'react';
import type {ChangeEvent, ReactNode} from 'react';
import {useAnalysis} from './analysis.ts';
import type {AudioTrack} from './analysis.ts';
import {AudioSource} from './AudioSource.tsx';
import {ExportHistory,ExportTask,useExportStatus} from './ExportStatus.tsx';
import {SongInformation} from './SongInformation.tsx';
import {defaultEngine,RenderEngine} from './RenderEngine.tsx';
import {planExport} from './export-plan.ts';
import {LyricsStudio} from './LyricsStudio.tsx';
import {LyricStylePanel} from './LyricStylePanel.tsx';
import type {Cue} from './lyrics.ts';
import type {LyricTrackId} from './canvas-model.ts';
import {CanvasViewport} from './CanvasViewport.tsx';
import {LayerPanel,addActions} from './LayerPanel.tsx';
import {Appearance,LayerInspector} from './LayerInspector.tsx';
import {SingerDisplayPanel,SingerResponsePanel} from './SingerControls.tsx';
import type {Singer} from './performers.ts';
import type {LyricTrackData} from './lyrics-formats.ts';
import {importVocalTracks,replaceSingerRoster} from './canvas-model.ts';
import {SpectrumControls,SpectrumPicker} from './SpectrumControls.tsx';
import {isLegacyStyle,needsVisualData,normalizeVisual,visualDefaults,visualStyles} from './spectrum-model.ts';
import type {SpectrumSettings,VisualOptions,VisualStyle} from './spectrum-model.ts';
import {useVisualData} from './spectrum-response.ts';
import {useProjectHistory} from './canvas-history.ts';
import type {Preferences} from './StudioSettings.tsx';
import {addressedLayer,canvasFrame,createSceneLayer,maxSceneLayers,nodeAddress,primaryLyrics,projectImageFiles,sceneSettings,settingSlot,spectrumFrame,wantsVisualData,lyricTrackId,lyricExportIssue,lyricTracks,setLyricTrack} from './canvas-model.ts';
import type {AddableLayer,LayerStyle,SceneLayer,SettingsSlot} from './canvas-model.ts';
import {alignLayers} from './canvas-geometry.ts';
import {editorRoute,message,projectApi,projectMedia} from './studio-client.ts';
import {LibraryDialog} from './LibraryDialog.tsx';
import {EditorTemplates} from './EditorTemplates.tsx';
import type {StudioState,Workspace,ExportJob,ProjectEntry,Route} from './studio-client.ts';
import {Visualizer} from './Visualizer.tsx';
import type {VisualizerProps} from './Visualizer.tsx';
import {clamp, clock, defaults, fields, filmPasses, frameAt, layers, lyricFonts, normalizeProject, studioName} from './project.ts';
import type {Field, Project, RenderLayer} from './project.ts';

const passNames={...layers,...filmPasses};
const passes=Object.keys(passNames) as (keyof typeof passNames)[];
type Tab='properties'|'song'|'export';
type LayerAction='visibility'|'show'|'hide'|'lock'|'lockAll'|'unlockAll'|'delete'|'duplicate'|'up'|'down'|'top'|'bottom'|'rename';
const layoutFields:Partial<Record<SettingsSlot,string[]>>={
  cover:['x','y','size'],vinyl:['x','y','size'],spectrum:['x','y','width','height'],lyrics:['x','y'],progress:['y','inset'],
};

function Range({field, value, onChange}: {field: Field; value: number; onChange: (n:number) => void}) {
  const [,name, min, max, step] = field;
  return <label className="studio-range">
    <span>{name}</span><output>{Number(value.toFixed(step >= 1 ? 0 : step >= 0.1 ? 1 : 2))}</output>
    <input type="range" min={min} max={max} step={step} value={value}
      onChange={(event) => onChange(Number(event.target.value))} />
  </label>;
}

function Transport({player,frames,fps,start,duration}: {
  player:React.RefObject<PlayerRef|null>;frames:number;fps:number;start:number;duration:number;
}) {
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [repeat, setRepeat] = useState(false);
  useEffect(() => {
    const target = player.current;
    if (!target) return;
    const update = ({detail}: {detail:{frame:number}}) => setFrame(detail.frame);
    const started = () => setPlaying(true);
    const paused = () => setPlaying(false);
    const ended = () => {
      setPlaying(false);
      if (repeat) {
        target.seekTo(0);
        target.play();
      }
    };
    target.addEventListener('frameupdate', update);
    target.addEventListener('play', started);
    target.addEventListener('pause', paused);
    target.addEventListener('ended', ended);
    return () => {
      target.removeEventListener('frameupdate', update);
      target.removeEventListener('play', started);
      target.removeEventListener('pause', paused);
      target.removeEventListener('ended', ended);
    };
  }, [player, repeat]);
  return <div className="transport-controls">
    <button type="button" className="play" aria-label={playing ? '暂停' : '播放'} onClick={() => playing ? player.current?.pause() : player.current?.play()}>
      {playing ? <i className="pause-icon" /> : <i className="play-icon" />}
    </button>
    <span className="transport-ts">{clock((start + frame) / fps)}</span>
    <input aria-label="预览播放位置" type="range" value={frame} min={0} max={frames - 1}
      onChange={(event) => { const selected = Number(event.target.value); player.current?.seekTo(selected); setFrame(selected); }} />
    <span className="transport-ts" title="原曲总时长">{clock(duration)}</span>
    <button type="button" className="compact" onClick={() => {
      if (muted) player.current?.unmute();
      else player.current?.mute();
      setMuted(!muted);
    }}>{muted ? '取消静音' : '静音'}</button>
    <button type="button" className="compact" aria-pressed={repeat} onClick={() => setRepeat(!repeat)}>循环</button>
    <button type="button" className="compact" onClick={() => player.current?.requestFullscreen()}>全屏</button>
  </div>;
}

function monitorLabel(layer:'full'|keyof typeof passNames) {
  return layer === 'full' ? '完整画面' : passNames[layer];
}

export function Studio({projectId,projects,navigate,setGuard,preferences,onDirty,openSettings}:{
  projectId:string;projects:ProjectEntry[];navigate:(route:Route,confirmed?:boolean)=>void;
  setGuard:(guard:((target:Route)=>boolean)|null)=>void;
  preferences:Preferences;onDirty:(dirty:boolean)=>void;openSettings:()=>void;
}) {
  const mediaBase=projectMedia(projectId);
  const api=<T,>(path:string,input?:object|File)=>projectApi<T>(projectId,path,input);
  const [entry,setEntry]=useState<ProjectEntry>();
  const [revision,setRevision]=useState('');
  const [pendingRoute,setPendingRoute]=useState<Route|null>(null);
  const [usingTemplate,setUsingTemplate]=useState<'save'|'apply'|null>(null);
  const [takingCover,setTakingCover]=useState(false);
  const [track,setTrack] = useState<AudioTrack|null>(null);
  const {analysis,error} = useAnalysis(track);
  const edits=useProjectHistory(defaults);
  const {project,edit:setProject}=edits;
  const [selection,setSelection]=useState<string[]>([]);
  const [spectrumPicker,setSpectrumPicker]=useState<{id?:string}|null>(null);
  const [tool,setTool]=useState<'select'|'hand'>('select');
  const [zoom,setZoom]=useState<number|null>(null);
  const [pan,setPan]=useState({x:0,y:0});
  const [snapping,setSnapping]=useState(true);
  const [leftFolded,setLeftFolded]=useState(false);
  const [rightFolded,setRightFolded]=useState(false);
  const [draftKey,setDraftKey]=useState<string|null>(null);
  const [saved,setSaved]=useState<Project|null>(null);
  const [tab,setTab]=useState<Tab>(new URLSearchParams(window.location.search).has('export')?'export':'properties');
  const [mode, setMode] = useState<'preview'|'full'>('preview');
  const [solo,setSolo]=useState<Exclude<RenderLayer,'srt'>>('full');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [lyricsMode,setLyricsMode]=useState<{initialTime:number;id:LyricTrackId}|null>(null);
  const [exportLayer, setExportLayer] = useState<RenderLayer>('full');
  const [exportRange, setExportRange] = useState<'preview'|'full'>('preview');
  const [exportHeight,setExportHeight]=useState(preferences.height);
  const [exportFps,setExportFps]=useState(preferences.fps);
  const [exportName,setExportName]=useState('');
  const [outputDirectory,setOutputDirectory]=useState('');
  const [engine,setEngine]=useState({...defaultEngine,pipeline:preferences.pipeline,quality:preferences.quality});
  const {job,global,history,track:followExport,pollIssue,ready:exportReady}=useExportStatus(projectId);
  const [exportPending,setExportPending] = useState(false);
  const [exportIssue,setExportIssue] = useState('');
  const [cancelPending,setCancelPending] = useState(false);
  const [audioBusy,setAudioBusy] = useState(false);
  const [loaded,setLoaded] = useState(false);
  const submitting = useRef(false);
  const saving = useRef(false);
  const autoAttempt=useRef<Project|null>(null);
  const player = useRef<PlayerRef>(null);
  const configPicker=useRef<HTMLInputElement>(null);
  const newImagePicker=useRef<HTMLInputElement>(null);
  const selected=project.sceneLayers.filter(node=>selection.includes(node.id));
  useEffect(()=>{
    if(solo.startsWith('node:')&&!addressedLayer(project,solo)) setSolo('full');
    if(exportLayer.startsWith('node:')&&!addressedLayer(project,exportLayer)) setExportLayer('full');
  },[project,solo,exportLayer]);


  function applyWorkspace(state:Workspace,recovered?:Project) {
    edits.replace(recovered??state.project,true);
    setSelection([]);
    setTrack(state.audio?{...state.audio,mediaBase}:null);
    setSaved(state.project);
    setRevision(state.revision);
  }

  useEffect(()=>{
    let alive=true;
    api<StudioState>('state').then((state)=>{
      if(!alive) return;
      setEntry(state.entry);
      const key='visualizer-draft-v2:'+state.projectKey;
      setDraftKey(key);
      let recovered:Project|undefined;
      try {
        const raw=localStorage.getItem(key)??localStorage.getItem('visualizer-draft-v2:'+state.legacyDraftKey);
        const draft=raw?JSON.parse(raw):null;
        if (draft && (draft.revision===state.revision||(!draft.revision&&draft.base===JSON.stringify(state.project))) && draft.audio===(state.audio?.key??null)) {
          recovered=normalizeProject(draft.project,state.audio?.info.duration);
          setNotice('已恢复未保存的编辑。');
          localStorage.removeItem('visualizer-draft-v2:'+state.legacyDraftKey);
        }
      } catch {}
      applyWorkspace(state,recovered);
      if(state.active?.projectId===projectId) {followExport(state.active);setTab('export');}
      setLoaded(true);
    }).catch(problem=>{if(alive)setNotice(message(problem));});
    return ()=>{alive=false;};
  },[projectId]);

  const info = analysis?.info;
  const assetLocked=exportPending||global?.busy===true||job?.busy===true;
  const archived=Boolean(entry?.archivedAt);
  const fps = project.fps;
  const exportPlan=planExport({project,layer:exportLayer,height:exportHeight,fps:exportFps,engine});
  const lyricsBlock=lyricExportIssue(project,exportLayer);
  const needExtra=wantsVisualData(project,solo)||selected.some(node=>node.type==='spectrum'&&needsVisualData(sceneSettings(project,node,'spectrum')));
  const visualFile=needExtra?track?.info.visualFile:undefined;
  const extras=useVisualData(visualFile,mediaBase);
  const start = info && mode === 'preview' ? frameAt(info.previewStart, fps) : 0;
  const frames=info?Math.max(1,Math.min(Math.ceil(info.duration*fps)-start,mode==='preview'?15*fps:Infinity)):2;
  const props = useMemo<VisualizerProps>(() => ({
    project,startFrame:start,layer:solo,playAudio:solo==='full'&&Boolean(track),preview:mode==='preview',
    analysisRef:track??undefined,silentPreview:!track,mediaBase,editorPreview:true,
  }), [project, start, solo, mode, track,mediaBase]);
  const playerKey = [track?.key, track?.info.audioLabel, start, fps, solo, mode].join('-');
  const changed=saved!==null&&project!==saved;
  useEffect(()=>{onDirty(changed);return ()=>onDirty(false);},[changed,onDirty]);
  useEffect(()=>{
    let live=true;
    void api<{directory:string}>('export-location').then(entry=>{if(live)setOutputDirectory(entry.directory);})
      .catch(problem=>{if(live)setExportIssue(message(problem));});
    return ()=>{live=false;};
  },[projectId,preferences.exportDirectory]);
  useEffect(()=>{
    if(!draftKey||saved===null||preferences.autosave==='off') return;
    const persist=()=>{
      try {
        const latest=edits.current.current;
        if(latest===saved) localStorage.removeItem(draftKey);
        else localStorage.setItem(draftKey,JSON.stringify({revision,audio:track?.key??null,project:latest}));
      } catch {}
    };
    const timeout=window.setTimeout(persist,400);
    window.addEventListener('pagehide',persist);
    return ()=>{window.clearTimeout(timeout);window.removeEventListener('pagehide',persist);};
  },[project,saved,track?.key,draftKey,revision,edits.current,preferences.autosave]);
  useEffect(()=>{
    setGuard(destination=>{
      if(!changed) return true;
      setPendingRoute(destination);
      return false;
    });
    const leave=(event:BeforeUnloadEvent)=>{if(changed){event.preventDefault();event.returnValue='';}};
    window.addEventListener('beforeunload',leave);
    return ()=>{setGuard(null);window.removeEventListener('beforeunload',leave);};
  },[changed,setGuard]);
  const patch=<K extends keyof Project,>(key:K,value:Project[K])=>setProject(old=>({...old,[key]:value}));
  function changeTab(next:Tab) {edits.finish();setTab(next);setRightFolded(false);}
  function choose(ids:string[]) {
    edits.finish();
    setSelection(ids);
    if(ids.length){setTab('properties');setRightFolded(false);}
  }
  function patchLayer(id:string,changes:Partial<SceneLayer>) {
    setProject(old=>({...old,sceneLayers:old.sceneLayers.map(node=>node.id===id&&!node.locked?{...node,...changes}:node)}));
  }
  function patchStyle(id:string,style:LayerStyle) {
    setProject(old=>({...old,sceneLayers:old.sceneLayers.map(node=>{
      if(node.id!==id||node.locked) return node;
      const next={...node,style:{...node.style,...style}};
      if(style.shape==='circle') {
        const frame=canvasFrame(old,node);
        const diameter=Math.min(frame.width,4320);
        next.frame={...frame,width:diameter,height:diameter};
      }
      return next;
    })}));
  }
  function patchSetting(id:string,slot:SettingsSlot,key:string,value:unknown) {
    setProject(old=>{
      const node=old.sceneLayers.find(item=>item.id===id);
      if(!node||node.locked) return old;
      if(node.settings||!node.slot) return {...old,sceneLayers:old.sceneLayers.map(item=>item===node?
        {...item,settings:{...(item.settings??sceneSettings(old,item,slot)),[key]:value}}:item)};
      return {...old,[slot]:{...old[slot],[key]:value}};
    });
  }
  function addNode(type:AddableLayer,file?:string,aspect?:number,visualType?:VisualStyle) {
    edits.finish();
    if(edits.current.current.sceneLayers.length>=maxSceneLayers){setNotice('已达到图层数量上限。');return;}
    const node=createSceneLayer(type,crypto.randomUUID(),file,aspect);
    if(type==='spectrum') {
      const style=visualType??'bars';
      const settings:SpectrumSettings={...defaults.spectrum,type:style};
      if(!isLegacyStyle(style)) {
        settings.visual=visualDefaults(style);
        settings.count=style==='waveform'?160:style==='led'?32:style==='arc'?46:76;
        node.frame=spectrumFrame(style);
      }
      node.name=visualStyles[style].name;
      node.settings=settings;
    }
    if(type==='vinyl') node.settings={...defaults.vinyl,file:''};
    setProject(old=>{
      if(type==='lyrics') node.settings={...old.lyrics,cues:[],confirmed:false};
      const ordered=[...old.sceneLayers];
      const fade=ordered.findIndex(item=>item.slot==='transitions');
      ordered.splice(fade===-1?ordered.length:fade,0,node);
      return {...old,sceneLayers:ordered};
    });
    setSolo('full');
    choose([node.id]);
  }
  function add(type:AddableLayer) {
    if(type==='image') {if(!assetLocked&&!audioBusy) newImagePicker.current?.click();return;}
    if(type==='spectrum') {setSpectrumPicker({});return;}
    addNode(type);
  }
  function editSpectrum(id:string,basic:Partial<SpectrumSettings>,visual?:Partial<VisualOptions>,frequency?:Pick<LayerStyle,'minHz'|'maxHz'>) {
    setProject(old=>{
      const node=old.sceneLayers.find(item=>item.id===id);
      if(!node||node.locked) return old;
      const previous=sceneSettings(old,node,'spectrum');
      const type=basic.type??previous.type;
      const after={...previous,...basic};
      if(visual!==undefined||previous.visual||!isLegacyStyle(type)) {
        after.visual=normalizeVisual(type,{...(previous.visual??visualDefaults(type)),...visual});
      }
      const frame=type!==previous.type?canvasFrame(old,node):node.frame;
      const updated={...node,frame,style:{...node.style,...frequency},...(!node.slot||node.settings?{settings:after}:{})};
      const next={...old,sceneLayers:old.sceneLayers.map(item=>item===node?updated:item)};
      if(node.slot&&!node.settings) next.spectrum=after;
      return next;
    });
  }
  function pickSpectrum(type:VisualStyle) {
    const id=spectrumPicker?.id;
    setSpectrumPicker(null);
    if(!id) {addNode('spectrum',undefined,undefined,type);return;}
    edits.finish();
    const node=edits.current.current.sceneLayers.find(item=>item.id===id);
    if(!node) return;
    const previous=sceneSettings(edits.current.current,node,'spectrum');
    if(previous.type===type) return;
    const defaultsForType=visualDefaults(type);
    const response=previous.visual;
    const visual=response||!isLegacyStyle(type)?{
      ...defaultsForType,...(response&&{
        paint:response.paint,color2:response.color2,color3:response.color3,shadow:response.shadow,glow:response.glow,
        driver:response.driver==='pcm'||previous.type==='meter'?defaultsForType.driver:response.driver,
        order:response.order,mirrorY:response.mirrorY,attack:response.attack,release:response.release,
        floor:response.floor,ceiling:response.ceiling,range:response.range,response:response.response,hold:response.hold,
      }),
    }:undefined;
    editSpectrum(id,{type},visual);
  }

  function layerAction(action:LayerAction,ids=selection) {
    edits.finish();
    const active=edits.current.current;
    const nodes=active.sceneLayers.filter(node=>ids.includes(node.id));
    if(!nodes.length) return;
    if(action==='visibility'||action==='show'||action==='hide'||action==='lock'||action==='lockAll'||action==='unlockAll') {
      const property=action==='lock'||action==='lockAll'||action==='unlockAll'?'locked':'visible';
      const state=action==='show'||action==='lockAll'?true:action==='hide'||action==='unlockAll'?false:!nodes.every(node=>node[property]);
      setProject({...active,sceneLayers:active.sceneLayers.map(node=>ids.includes(node.id)&&node[property]!==state?
        {...node,[property]:state}:node)});
      if(property==='visible'&&!state) setSelection(current=>current.filter(id=>!ids.includes(id)));
      return;
    }
    const available=nodes.filter(node=>!node.locked);
    if(!available.length) return;
    const movable=new Set(available.map(node=>node.id));
    if(action==='delete') {
      setProject({...active,sceneLayers:active.sceneLayers.filter(node=>!movable.has(node.id))});
      setSelection(current=>current.filter(id=>!movable.has(id)));
      return;
    }
    if(action==='duplicate') {
      if(active.sceneLayers.length+available.length>maxSceneLayers){setNotice('已达到图层数量上限。');return;}
      const copies=new Map(available.map(node=>{
        const copy={...structuredClone(node),id:crypto.randomUUID(),name:node.name.slice(0,80)+' 副本'};
        const frame=canvasFrame(active,node);
        copy.frame={...frame,x:frame.x+24,y:frame.y+24};
        const slot=settingSlot(node);
        if(slot) copy.settings=structuredClone(sceneSettings(active,node,slot));
        return [node.id,copy] as const;
      }));
      setProject({...active,sceneLayers:active.sceneLayers.flatMap(node=>{
        const copy=copies.get(node.id);return copy?[node,copy]:[node];
      })});
      choose([...copies.values()].map(node=>node.id));
      return;
    }
    if(action==='rename') return;
    const ordered=[...active.sceneLayers];
    if(action==='top'||action==='bottom') {
      const rest=ordered.filter(node=>!movable.has(node.id));
      setProject({...active,sceneLayers:action==='top'?[...rest,...available]:[...available,...rest]});
      return;
    }
    const up=action==='up';
    for(let index=up?ordered.length-2:1;up?index>=0:index<ordered.length;index+=up?-1:1) {
      const neighbor=index+(up?1:-1);
      if(movable.has(ordered[index].id)&&!movable.has(ordered[neighbor].id)) {
        [ordered[index],ordered[neighbor]]=[ordered[neighbor],ordered[index]];
      }
    }
    setProject({...active,sceneLayers:ordered});
  }
  function reorder(source:string,target:string,above:boolean) {
    if(source===target) return;
    edits.finish();
    setProject(old=>{
      const node=old.sceneLayers.find(item=>item.id===source);
      if(!node||node.locked) return old;
      const order=old.sceneLayers.filter(item=>item.id!==source);
      const targetIndex=order.findIndex(item=>item.id===target);
      if(targetIndex<0) return old;
      order.splice(targetIndex+(above?1:0),0,node);
      return {...old,sceneLayers:order};
    });
  }
  function resetView(){setZoom(null);setPan({x:0,y:0});}
  function editText() {
    if(selected.length!==1||selected[0].type!=='text'||selected[0].slot||selected[0].locked) return;
    changeTab('properties');
    requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('[data-layer-text]')?.focus());
  }

  async function save() {
    if(!loaded||audioBusy||saving.current||archived) return null;
    saving.current=true;setBusy(true);
    try {
      const draft=edits.current.current;
      const snapshot=normalizeProject(draft,track?.info.duration);
      const written=await api<{project:Project;revision:string}>('project',
        {project:snapshot,audioKey:track?.key??null,revision});
      const unchanged=edits.current.current===draft;
      if(unchanged) {
        edits.replace(written.project);
        if(draftKey) localStorage.removeItem(draftKey);
      }
      setSaved(written.project);
      setRevision(written.revision);
      setNotice('配置已保存。');
      return {...written,unchanged};
    } catch(problem) {
      setNotice(message(problem));
      return null;
    } finally {saving.current=false;setBusy(false);}
  }
  useEffect(()=>{
    if(preferences.autosave!=='project'||!changed||!loaded||audioBusy||busy||archived||autoAttempt.current===project) return;
    const timer=window.setTimeout(()=>{
      autoAttempt.current=project;
      void save();
    },1600);
    return ()=>window.clearTimeout(timer);
  },[preferences.autosave,changed,project,loaded,audioBusy,busy,archived,revision]);
  async function coverFrame() {
    if(!loaded||archived||takingCover) return;
    setTakingCover(true);
    try {
      const time=(start+(player.current?.getCurrentFrame()??0))/fps;
      const version=changed?(await save())?.revision:revision;
      if(!version) return;
      await api('thumbnail',{revision:version,time});
      setNotice('项目封面已更新。');
    } catch(error) {setNotice(message(error));}
    finally {setTakingCover(false);}
  }
  function leaveWithoutSaving() {
    if(draftKey) localStorage.removeItem(draftKey);
    if(pendingRoute) navigate(pendingRoute,true);
  }
  async function saveAndLeave() {
    const written=await save();
    if(written?.unchanged&&pendingRoute) navigate(pendingRoute,true);
  }

  function downloadConfig() {
    const blob = new Blob([JSON.stringify(normalizeProject(project, info?.duration), null, 2)], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'visualizer-config.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function importConfig(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if(!file||assetLocked||audioBusy||archived) return;
    try {
      const imported = normalizeProject(JSON.parse(await file.text()), info?.duration);
      const names=projectImageFiles(imported);
      const assets = await Promise.all(names.map((name) => fetch(mediaBase+'/'+encodeURIComponent(name), {method:'HEAD'})));
      if (assets.some((asset) => !asset.ok || !asset.headers.get('content-type')?.startsWith('image/'))) {
        throw new Error('配置引用的图片需要一并复制到 public/media。');
      }
      edits.finish();
      setProject(imported);
      choose([]);
      setNotice('已载入配置。保存后将成为项目默认设置。');
    } catch (problem) { setNotice(message(problem)); }
  }

  async function restoreAsset(id:string,layer:'background'|'cover'|'vinyl') {
    const candidate = defaults[layer].file;
    try {
      const response = candidate ? await fetch(mediaBase+'/'+encodeURIComponent(candidate), {method:'HEAD'}) : null;
      patchSetting(id,layer,'file',response?.ok && response.headers.get('content-type')?.startsWith('image/') ? candidate : '');
    } catch (error) { setNotice(message(error)); }
  }

  async function upload(node:SceneLayer|null,event:ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if(!file||assetLocked||audioBusy||archived) return;
    try {
      const {filename} = await api<{filename:string}>('assets', file);
      if(!node) {
        let aspect:number|undefined;
        try {const bitmap=await createImageBitmap(file);aspect=bitmap.width/bitmap.height;bitmap.close();} catch {}
        addNode('image',filename,aspect);
      } else if (node.type==='image') patchStyle(node.id,{file:filename});
      else {
        const slot=settingSlot(node);
        if(slot==='background'||slot==='cover'||slot==='vinyl') patchSetting(node.id,slot,'file',filename);
      }
      setNotice(node?'图片已替换。':'图片图层已添加。');
    } catch (problem) { setNotice(message(problem)); }
  }

  function openLyrics(node?:SceneLayer) {
    edits.finish();
    setLyricsMode({initialTime:(start+(player.current?.getCurrentFrame()??0))/fps,id:node?lyricTrackId(node):'project'});
  }
  function updateSingers(singers:Singer[],replacements:Record<string,string>,tracks?:LyricTrackData[],replace=false) {
    setProject(old=>tracks?importVocalTracks(old,singers,tracks,replace):replaceSingerRoster(old,singers,replacements));
  }
  function updateLyrics(id:LyricTrackId,fn:(cues:Cue[])=>Cue[]) {
    setProject(old=>{
      const track=lyricTracks(old).find(item=>item.id===id);
      return track?setLyricTrack(old,id,fn(track.settings.cues)):old;
    });
  }
  function updateAudio(state:Workspace) {
    if(track?.key!==state.audio?.key&&lyricTracks(state.project).some(item=>item.settings.cues.length)) {
      setNotice('音源已更换，原歌词已保留为待打轴草稿。');
    }
    applyWorkspace(state);
  }

  async function startExport() {
    if(submitting.current||assetLocked||audioBusy||!track||archived||exportPlan.blocked||lyricsBlock) return;
    submitting.current = true;
    setExportIssue('');
    setExportPending(true);
    try {
      const started=await api<ExportJob>('export',{project,layer:exportLayer,height:exportHeight,fps:exportFps,range:exportRange,audioKey:track.key,engine,
        name:exportName.trim()||undefined});
      followExport(started);
      const url=new URL(window.location.href);
      url.searchParams.set('export',started.id);
      window.history.replaceState(window.history.state,'',url);
    } catch(error) {
      setExportIssue(message(error));
    } finally {submitting.current=false;setExportPending(false);}
  }

  async function cancel() {
    if (!job?.busy || cancelPending || job.status==='cancelling') return;
    setCancelPending(true);
    setExportIssue('');
    try { followExport(await api<ExportJob>('jobs/'+job.id+'/cancel',{})); }
    catch(error) {setExportIssue(message(error));}
    finally {setCancelPending(false);}
  }

  function settings(node:SceneLayer):ReactNode {
    const slot=settingSlot(node);
    const style=<Appearance node={node} patch={changes=>patchStyle(node.id,changes)}/>;
    const typed=slot?sceneSettings(project,node,slot):null;
    const controls=(slot?fields[slot]??[]:[]).filter(field=>!layoutFields[slot!]?.includes(field[0])).map(field=>
      <Range key={field[0]} field={field} value={Number((typed as Record<string,unknown>)[field[0]])}
        onChange={value=>patchSetting(node.id,slot!,field[0],value)}/>);
    if(node.slot==='hud'||node.slot==='hudHeader') {
      return <button type="button" className="button outlined" onClick={()=>changeTab('song')}>编辑歌曲信息</button>;
    }
    if (slot==='background'||slot==='cover'||slot==='vinyl'||node.type==='image') {
      const file=node.type==='image'?node.style.file:(typed as {file:string}).file;
      return <>
        <h3>素材</h3>
        <div className="asset-row">
          {file&&<img src={mediaBase+'/'+encodeURIComponent(file)} alt={node.name+'缩略图'}/>}
          <label className="button outlined file-field">替换图片<input type="file"
            accept="image/png,image/jpeg,image/webp" aria-label={'替换 '+node.name} disabled={assetLocked||audioBusy}
            onChange={event=>void upload(node,event)}/></label>
          {slot&&(slot==='background'||slot==='cover'||slot==='vinyl')&&
            <button type="button" className="compact" disabled={assetLocked||audioBusy} onClick={()=>void restoreAsset(node.id,slot)}>还原素材</button>}
        </div>
        {style}{controls}
        {node.type==='image'&&<SingerResponsePanel node={node} roster={project.singers}
          change={singerResponse=>patchLayer(node.id,{singerResponse})}/>}
      </>;
    }
    if(slot==='spectrum') {
      const spectrum=sceneSettings(project,node,slot);
      const status=needsVisualData(spectrum)?(!track?'导入音频后显示实测数据':
        extras?.error?.message??(extras?.data?undefined:'正在加载波形与左右声道')):undefined;
      return <SpectrumControls s={spectrum} style={node.style} extraStatus={status}
        patch={(basic,visual,frequency)=>editSpectrum(node.id,basic,visual,frequency)}/>;
    }
    if(slot==='lyrics') {
      const lyrics=sceneSettings(project,node,slot);
      return <>
        <button type="button" className="button outlined" onClick={()=>openLyrics(node)}>打开歌词工作台</button>
        <p className="inspector-note">{lyrics.cues.length} 行歌词 · {lyrics.confirmed?'已确认':'待核对'}</p>
        <SingerDisplayPanel node={node} roster={project.singers} change={performers=>patchLayer(node.id,{performers})}/>
        <LyricStylePanel design={lyrics.design} change={value=>patchSetting(node.id,slot,'design',value)}/>
        {!lyrics.design&&style}
        <label className="control-row"><span>字幕字体</span><select value={lyrics.font}
          onChange={event=>patchSetting(node.id,slot,'font',event.target.value)}>
          {Object.entries(lyricFonts).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select></label>
        {!lyrics.design&&controls}
      </>;
    }
    return <>{style}{controls}
      {node.type==='text'&&<SingerResponsePanel node={node} roster={project.singers}
        change={singerResponse=>patchLayer(node.id,{singerResponse})}/>}
    </>;
  }

  useEffect(()=>{
    function keys(event:KeyboardEvent) {
      if(lyricsMode||document.querySelector('dialog[open]')) return;
      const input=event.target instanceof HTMLElement&&Boolean(event.target.closest('input,textarea,select,[contenteditable="true"]'));
      const ctrl=event.ctrlKey||event.metaKey;
      const key=event.key.toLowerCase();
      if(ctrl&&key==='s') {event.preventDefault();edits.finish();void save();return;}
      if(input) return;
      if(key==='escape') {if(selection.length) choose([]);return;}
      if(ctrl&&(key==='z'||key==='y')) {
        event.preventDefault();
        if(key==='y'||event.shiftKey) edits.redo();else edits.undo();
        return;
      }
      if(ctrl&&key==='d'&&selection.length) {event.preventDefault();layerAction('duplicate');return;}
      if(key==='delete'&&selection.length) {event.preventDefault();layerAction('delete');return;}
      const arrows:Record<string,[number,number]>={arrowleft:[-1,0],arrowright:[1,0],arrowup:[0,-1],arrowdown:[0,1]};
      const direction=arrows[key];
      if(ctrl||!direction||!selection.length) return;
      event.preventDefault();
      const step=event.shiftKey?10:1;
      setProject(old=>({...old,sceneLayers:old.sceneLayers.map(node=>{
        if(!selection.includes(node.id)||node.locked||!node.visible) return node;
        const rect=canvasFrame(old,node);
        return {...node,frame:{...rect,x:clamp(rect.x+direction[0]*step,-7680,7680),
          y:clamp(rect.y+direction[1]*step,-4320,4320)}};
      })}));
    }
    window.addEventListener('keydown',keys);
    return ()=>window.removeEventListener('keydown',keys);
  });

  const zoomOptions=[.25,.5,.75,1,2];
  const clearPlan=()=>{edits.finish();setNotice('');};
  const focusEditor=(target:EventTarget)=>{
    if(target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement &&
        ['text','number','range','color'].includes(target.type))) edits.begin();
  };
  const styleTarget=spectrumPicker?.id?project.sceneLayers.find(node=>node.id===spectrumPicker.id):undefined;
  const navigationDialog=pendingRoute&&<LibraryDialog title="保留当前修改？" close={()=>setPendingRoute(null)} busy={busy}>
      <p>此项目有未保存的编辑。选择如何处理后再继续。</p>
      {notice&&<p role="status">{notice}</p>}
      <div className="library-actions">
        <button type="button" className="button outlined" disabled={busy} onClick={()=>setPendingRoute(null)}>取消切换</button>
        <button type="button" className="button outlined" disabled={busy} onClick={leaveWithoutSaving}>放弃修改</button>
        <button type="button" className="button accent" disabled={busy||audioBusy||archived} onClick={()=>void saveAndLeave()}>保存并继续</button>
      </div>
    </LibraryDialog>;
  if(lyricsMode) return <>
    {navigationDialog}
    <LyricsStudio project={project} track={track} projectId={projectId} revision={revision}
      initialTime={lyricsMode.initialTime} initialTrack={lyricsMode.id} locked={archived||audioBusy}
      saveDisabled={!loaded||busy||audioBusy||archived} changed={changed} busy={busy}
      notice={notice} exportBusy={assetLocked} edit={updateLyrics} editSingers={updateSingers} save={()=>void save()} close={()=>{edits.finish();setLyricsMode(null);}}
      begin={edits.begin} finish={edits.finish} cancel={edits.cancel} undo={edits.undo} redo={edits.redo}
      canUndo={edits.canUndo} canRedo={edits.canRedo}/>
  </>;
  return <div className="studio-shell editor-shell">
    {spectrumPicker&&<SpectrumPicker selected={styleTarget?sceneSettings(project,styleTarget,'spectrum').type:undefined}
      onChoose={pickSpectrum} onClose={()=>setSpectrumPicker(null)}/>}

    {navigationDialog}
    {usingTemplate&&<EditorTemplates mode={usingTemplate} id={projectId} project={project} revision={revision}
      time={(start+(player.current?.getCurrentFrame()??0))/fps} locked={assetLocked}
      close={()=>setUsingTemplate(null)} onApply={visual=>{edits.finish();setProject(visual);choose([]);
        setNotice('已应用模板。可撤销或保存配置。');}}/>}
    <header className="studio-header editor-header">
      <div className="editor-project-heading">
        <button type="button" className="button outlined" onClick={()=>navigate('home')}>‹ 我的项目</button>
        <div><h1>{entry?.name??projects.find(item=>item.id===projectId)?.name??studioName}</h1><span>{track?project.title:'未导入音频'}</span></div>
        <select aria-label="切换项目" value={projectId} onChange={event=>navigate(editorRoute(event.target.value))}>
          {projects.filter(item=>!item.archivedAt||item.id===projectId).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </div>
      <div className="header-actions">
        <button type="button" className="icon-button" aria-label="软件设置" title="软件设置" onClick={openSettings}>⚙</button>
        <span className={changed?'save-state pending':'save-state'}>{changed?'未保存':'已保存'}</span>
        <details className="config-menu"><summary>配置</summary><div>
          <button type="button" className="button plain" disabled={!loaded||assetLocked||audioBusy}
            onClick={()=>configPicker.current?.click()}>导入配置</button>
          <button type="button" className="button plain" onClick={downloadConfig}>下载配置</button>
          <button type="button" className="button plain" disabled={!loaded||archived||audioBusy} onClick={()=>setUsingTemplate('save')}>保存为视觉模板</button>
          <button type="button" className="button plain" disabled={!loaded||archived||audioBusy} onClick={()=>setUsingTemplate('apply')}>应用视觉模板</button>
          <button type="button" className="button plain" disabled={!loaded||archived||takingCover||audioBusy}
            onClick={()=>void coverFrame()}>{takingCover?'正在取帧…':'设当前帧为封面'}</button>
        </div></details>
        <input type="file" accept=".json,application/json" ref={configPicker} hidden onChange={event=>void importConfig(event)}/>
        <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="添加图片素材" ref={newImagePicker}
          hidden onChange={event=>void upload(null,event)}/>
        <button type="button" className="button outlined" disabled={!loaded||audioBusy} onClick={()=>openLyrics()}>歌词工作台</button>
        <button type="button" className="button outlined" disabled={!loaded||busy||audioBusy||archived} onClick={()=>void save()}>
          {busy?'保存中':'保存配置'}</button>
        <button type="button" className="button accent" onClick={()=>changeTab('export')}>导出视频</button>
      </div>
    </header>
    <div className="editor-tools" role="toolbar" aria-label="画布工具">
      <button type="button" className="tool-button" aria-pressed={tool==='select'} onClick={()=>setTool('select')}><i>↖</i>选择</button>
      <button type="button" className="tool-button" aria-pressed={tool==='hand'} onClick={()=>setTool('hand')}><i>✋</i>抓手</button>
      <span className="tool-rule" aria-hidden="true"/>
      {addActions.map(([type,icon,label])=><button type="button" className="tool-button" key={type}
        disabled={!loaded||(type==='image'&&(assetLocked||audioBusy))} aria-label={'添加'+label} onClick={()=>add(type)}>
        <i aria-hidden="true">{icon}</i>{label}</button>)}
      <span className="tool-rule" aria-hidden="true"/>
      <button type="button" className="tool-button" aria-label="撤销" disabled={!edits.canUndo} title="撤销 Ctrl+Z" onClick={edits.undo}><i>↶</i></button>
      <button type="button" className="tool-button" aria-label="重做" disabled={!edits.canRedo} title="重做 Ctrl+Shift+Z" onClick={edits.redo}><i>↷</i></button>
      <div className="toolbar-spacer"/>
      <button type="button" className="tool-button snap-button" aria-pressed={snapping}
        title="拖动时按 Alt 临时关闭吸附" onClick={()=>setSnapping(value=>!value)}><i aria-hidden="true">⌖</i>吸附</button>
    </div>
    <main className={'studio-workspace canvas-workspace'+(leftFolded?' left-folded':'')+(rightFolded?' right-folded':'')}>
      <LayerPanel nodes={project.sceneLayers} ids={selection.filter(id=>project.sceneLayers.some(node=>node.id===id))}
        choose={choose} collapsed={leftFolded} collapse={()=>setLeftFolded(value=>!value)} add={add} action={layerAction} reorder={reorder}
        rename={(id,name)=>{const label=name.trim().slice(0,90);if(label) patchLayer(id,{name:label});}}/>
      <section className="viewer editor-viewer" aria-label="画布与播放">
        <div className="canvas-view-head">
          <label><span className="sr-only">预览图层</span><select value={solo} onChange={event=>setSolo(event.target.value as typeof solo)}>
            {(['full',...passes] as const).map(layer=><option value={layer} key={layer}>{monitorLabel(layer)}</option>)}
            <optgroup label="单个图层">{[...project.sceneLayers].reverse().map(node=>
              <option value={nodeAddress(node.id)} key={node.id}>{node.name}</option>)}</optgroup>
          </select></label>
          <div className="canvas-view-settings">
            <label><span className="sr-only">画布缩放</span><select value={zoom??'fit'} onChange={event=>{
              if(event.target.value==='fit') resetView();else {setZoom(Number(event.target.value));setPan({x:0,y:0});}
            }}>
              <option value="fit">适应窗口</option>
              {zoomOptions.map(value=><option key={value} value={value}>{value*100}%</option>)}
              {zoom!==null&&!zoomOptions.includes(zoom)&&<option value={zoom}>{Math.round(zoom*100)}%</option>}
            </select></label>
            <button type="button" className="compact" onClick={resetView}>重置视图</button>
          </div>
        </div>
        <CanvasViewport project={project} ids={selection} choose={choose} begin={edits.begin} finish={edits.finish} cancel={edits.cancel}
          edit={setProject} tool={tool} editable={solo==='full'} zoom={zoom} setZoom={setZoom} pan={pan} setPan={setPan}
          snapping={snapping} editText={editText}>
          <div className={'editor-monitor'+(solo==='full'?'':' checker')}>
            {error?<div className="monitor-status">{error.message}</div>:(info||(!track&&loaded))?<Player key={playerKey} ref={player}
              component={Visualizer} inputProps={props} durationInFrames={frames} compositionWidth={3840} compositionHeight={2160}
              fps={fps} numberOfSharedAudioTags={1} showPosterWhenUnplayed={false} style={{width:'100%',height:'100%'}}/>:
              <div className="monitor-status">{track?'正在载入音频分析':'导入音频后即可预览'}</div>}
          </div>
        </CanvasViewport>
        <div className="editor-playback">
          {info&&<Transport key={playerKey} player={player} frames={frames} fps={fps} start={start} duration={info.duration}/>}
          <div className="segment editor-range" aria-label="预览范围">
            <button type="button" aria-pressed={mode==='preview'} onClick={()=>setMode('preview')}>15 秒选段</button>
            <button type="button" aria-pressed={mode==='full'} onClick={()=>setMode('full')}>全曲</button>
          </div>
        </div>
        <AudioSource track={track} analysis={analysis} project={project} projectId={projectId} revision={revision} blocked={assetLocked||archived} onBusy={setAudioBusy} onUpdate={updateAudio}/>
      </section>
      <aside className={'inspector editor-inspector'+(rightFolded?' folded':'')} aria-label="属性和导出">
        <div className="editor-panel-head">
          <button className="icon-button" type="button" aria-label={rightFolded?'展开属性面板':'折叠属性面板'}
            onClick={()=>setRightFolded(value=>!value)}>{rightFolded?'‹':'›'}</button>
          {!rightFolded&&<nav className="tab-list" aria-label="属性分组">
            <button type="button" aria-pressed={tab==='properties'} onClick={()=>changeTab('properties')}>属性</button>
            <button type="button" aria-pressed={tab==='song'} onClick={()=>changeTab('song')}>歌曲信息</button>
            <button type="button" aria-pressed={tab==='export'} onClick={()=>{clearPlan();changeTab('export');}}>导出</button>
          </nav>}
        </div>
        {!rightFolded&&<div className="inspector-body" onFocusCapture={event=>focusEditor(event.target)} onBlurCapture={edits.finish}>
          {tab==='song'?<SongInformation project={project} onText={patch}
            onVisibility={(key,visible)=>setProject(old=>({...old,textVisible:{...old.textVisible,[key]:visible}}))}/>:
            tab==='properties'?<LayerInspector project={project} nodes={selected} patch={patchLayer} details={settings}
              styleChoice={node=>node.type==='spectrum'?<div className="visual-style-choice">
                <span>样式</span><button type="button" className="button outlined" aria-label="切换可视化样式"
                  onClick={()=>setSpectrumPicker({id:node.id})}>{visualStyles[sceneSettings(project,node,'spectrum').type].name} <b aria-hidden="true">⌄</b></button>
              </div>:null}
              align={direction=>{edits.finish();setProject(old=>alignLayers(old,selection,direction));}}/>:<div className="export-panel">
            <h2>导出素材</h2>
            <label className="control-row"><span>素材</span><select value={exportLayer} onChange={(event) => setExportLayer(event.target.value as RenderLayer)}>
              <option value="full">完整成片 · MP4</option>
              <option value="background">背景 · MP4</option>
              {passes.filter((layer) => layer !== 'background').map((layer) =>
                <option key={layer} value={layer}>{passNames[layer]} · 透明 MOV</option>)}
              <option value="srt" disabled={!primaryLyrics(project).confirmed}>双语歌词 · SRT</option>
              <optgroup label="单个图层 · 透明 MOV">{[...project.sceneLayers].reverse().map(node=>
                <option key={node.id} value={nodeAddress(node.id)}>{node.name}</option>)}</optgroup>
            </select></label>
            <label className="control-row"><span>范围</span><select value={exportRange}
              onChange={(event) => setExportRange(event.target.value as typeof exportRange)}>
              <option value="preview">15 秒选段</option><option value="full">全曲</option></select></label>
            <label className="control-row"><span>分辨率</span><select value={exportHeight} onChange={event=>setExportHeight(Number(event.target.value) as Preferences['height'])}>
              <option value={2160}>3840 × 2160</option><option value={1080}>1920 × 1080</option></select></label>
            <label className="control-row"><span>帧率</span><select value={exportFps} onChange={event=>setExportFps(Number(event.target.value) as Preferences['fps'])}>
              <option value={30}>30 FPS</option><option value={60}>60 FPS</option></select></label>
            <label className="control-row"><span>文件名</span><input type="text" value={exportName} maxLength={65}
              placeholder={project.title||'跟随歌曲标题'} onChange={event=>setExportName(event.target.value)}/></label>
            {outputDirectory&&<p className="export-destination">输出到 {outputDirectory}</p>}
            <RenderEngine value={engine} onChange={setEngine} disabled={assetLocked || exportLayer==='srt'}/>
            <p className={'export-plan'+(exportPlan.blocked?' issue':'')} role="status">
              {exportPlan.blocked ? '当前设置无法使用 Fast GPU。' :
                exportPlan.pipeline==='fast' ? '预计使用 Fast GPU。GPU 合成画面，WebCodecs 软件编码。' :
                exportPlan.pipeline==='remotion' ? '将使用 Remotion。' : '将导出 SRT 字幕。'}
              {exportPlan.reason && <span>{exportPlan.reason}</span>}
            </p>
            {!track&&<p role="status">导入音频后即可导出音乐视频。</p>}
            {global?.busy&&global.projectId!==projectId&&<p role="status">「{global.projectName}」正在导出，任务结束后可提交。</p>}
            {archived&&<p role="status">此项目已归档，可从项目首页恢复。</p>}
            {lyricsBlock&&<p className="issue" role="alert">{lyricsBlock}</p>}
            <button type="button" className="button accent export-button" disabled={!track||!loaded||!exportReady||audioBusy||archived||assetLocked||exportPlan.blocked||Boolean(lyricsBlock)}
              onClick={() => void startExport()}>{exportPending ? '正在提交导出…' : '生成导出文件'}</button>
            {(exportIssue || pollIssue) && <p className="issue job" role="alert">{exportIssue || pollIssue}</p>}
            {job && <ExportTask job={job} cancelling={cancelPending} onCancel={()=>void cancel()}/>}
            <ExportHistory items={history} projectId={projectId}/>
          </div>}
        </div>}
      </aside>
    </main>
    <footer className="studio-status"><span>{info ? 'FFT ' + info.fftSize + ' · 分析 ' + info.analysisRate + ' Hz' : ''}</span>
      <span role="status">{notice}</span><span>3840 × 2160 / {fps} FPS</span></footer>
  </div>;
}
