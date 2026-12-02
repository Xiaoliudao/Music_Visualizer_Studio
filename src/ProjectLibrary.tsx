import {useEffect,useMemo,useRef,useState} from 'react';
import {ProjectDeletion} from './ProjectDeletion.tsx';
import type {DeletedProject} from './ProjectDeletion.tsx';
import type {ReactNode} from 'react';
import {uploadAudio} from './AudioSource.tsx';
import {LibraryDialog,TileImage} from './LibraryDialog.tsx';
import {clock} from './project.ts';
import {api,editorRoute,formatBytes,message,projectApi,projectRequest} from './studio-client.ts';
import type {ExportJob,ExportRecord,ProjectEntry,Route,StudioState,TemplateEntry} from './studio-client.ts';

const updateTime=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'});
const exportTime=new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'short'});
const showStatus={ready:'可导出',draft:'草稿',archived:'已归档',unavailable:'待修复'};
const exportStatus={complete:'已完成',failed:'失败',cancelled:'已取消',running:'进行中',cancelling:'取消中',deleted:'已删除'};
const nameOrder=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
const href=(id:string,path:string)=>'/api/'+projectRequest(id,path);
type Modal={
  kind:'create';templateId?:string;
}|{
  kind:'rename'|'duplicate'|'archive'|'backup'|'delete';project:ProjectEntry;
}|{
  kind:'templateRename'|'templateDuplicate'|'templateDelete';template:TemplateEntry;
};

type Props={
  section:'home'|'templates'|'exports';projects:ProjectEntry[];recent?:string|null;loadIssue:string;
  navigate:(route:Route)=>void;refresh:()=>void;active:ExportJob|null;loading:boolean;openSettings:()=>void;onRemoved:(result:DeletedProject)=>void;
};
export function ProjectLibrary({section,projects,recent,loadIssue,navigate,refresh,active,loading,openSettings,onRemoved}:Props) {
  const [search,setSearch]=useState('');
  const [sort,setSort]=useState('updated');
  const [archived,setArchived]=useState(false);
  const [modal,setModal]=useState<Modal|null>(null);
  const [templates,setTemplates]=useState<TemplateEntry[]>([]);
  const [issue,setIssue]=useState('');
  const [deleteNotice,setDeleteNotice]=useState('');
  const [updating,setUpdating]=useState(false);
  const filePicker=useRef<HTMLInputElement>(null);

  const [projectFilter,setProjectFilter]=useState('');
  const [statusFilter,setStatusFilter]=useState('');
  const [exports,setExports]=useState<ExportRecord[]>([]);
  const projectList=useMemo(()=>projects.filter(item=>Boolean(item.archivedAt)===archived&&
    (item.name+' '+(item.song??'')).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
    .sort((a,b)=>sort==='name'?nameOrder.compare(a.name,b.name):sort==='created'?b.createdAt-a.createdAt:b.updatedAt-a.updatedAt),
  [projects,archived,sort,search]);
  const recentItem=projects.find(item=>item.id===recent&&!item.archivedAt&&item.state!=='unavailable');
  const recentProject=recentItem??projects.find(item=>!item.archivedAt&&item.state!=='unavailable');
  async function loadTemplates() {
    try {setTemplates(await api<TemplateEntry[]>('templates'));}
    catch(error) {setIssue(message(error));}
  }
  useEffect(()=>{void loadTemplates();},[]);
  useEffect(()=>{
    if(section!=='exports') return;
    let live=true;
    void api<ExportRecord[]>('exports'+(projectFilter?'?project='+encodeURIComponent(projectFilter):'')).then(items=>{
      if(live)setExports(items);
    }).catch(error=>{if(live)setIssue(message(error));});
    return ()=>{live=false;};
  },[section,projectFilter,active?.id]);
  const openRemoved=(item:ExportRecord,action:'file'|'folder')=>{
    setIssue('');void api('deleted-exports/'+item.removedProject+'/'+item.id+'/'+action,{}).catch(error=>setIssue(message(error)));
  };
  const visibleExports=exports.filter(item=>!statusFilter||item.status===statusFilter);
  const open=(id:string)=>navigate(editorRoute(id));
  const closeModal=()=>setModal(null);
  function afterProject(id:string) {refresh();closeModal();open(id);}
  async function doProjectAction(item:Pick<ProjectEntry,'id'>,path:string,input:object) {
    setIssue('');
    try {await projectApi(item.id,path,input);refresh();}
    catch(error) {setIssue(message(error));}
  }
  async function importFile(file?:File) {
    if(!file) return;
    setUpdating(true);setIssue('');
    try {
      if(section==='templates') {
        await api<TemplateEntry>('templates/import',file);
        await loadTemplates();
      } else afterProject((await api<ProjectEntry>('projects/import',file)).id);
    } catch(error) {setIssue(message(error));}
    finally {setUpdating(false);}
  }
  async function refreshThumbnail(template:TemplateEntry) {
    setUpdating(true);setIssue('');
    try {
      await api('templates/'+template.id+'/thumbnail',{sourceProject:recentProject?.id,time:1.5});
      await loadTemplates();

    } catch(error) {setIssue(message(error));}
    finally {setUpdating(false);}
  }
  return <div className="library-shell">
    <aside className="library-rail">
      <div className="library-brand"><img className="library-icon" src={new URL('./assets/studio-mark.svg',import.meta.url).href} alt=""/>
        <div>Music Visualizer<span>Studio</span></div></div>
      <nav aria-label="工作区导航">
        {([['home','▤','我的项目'],['templates','◈','视觉模板'],['exports','↓','导出记录']] as const).map(([target,icon,label])=>
          <button type="button" key={target} aria-current={section===target?'page':undefined} onClick={()=>navigate(target)}>
            <i aria-hidden="true">{icon}</i>{label}</button>)}
        <button type="button" onClick={openSettings}><i aria-hidden="true">⚙</i>软件设置</button>
      </nav>
      <div className="library-rail-footer"><i/>本地工作区</div>
    </aside>
    <main className="library-main">
      <header className="library-page-head">
        <div><h1>{section==='home'?'我的项目':section==='templates'?'视觉模板':'导出记录'}</h1>
          <p>{section==='home'?'打开现有工程，或为下一首歌建立独立画布。':section==='templates'?
            '选择一套构图作为起点，把音频与歌词留给新项目。':'在一处查看各个项目的成片和任务状态。'}</p></div>
        <div className="library-actions">
          {section!=='exports'&&<button type="button" className="button outlined" disabled={updating}
            onClick={()=>filePicker.current?.click()}>{updating?'正在处理…':section==='templates'?'导入模板':'导入工程'}</button>}
          {section==='home'&&<button type="button" className="button accent" onClick={()=>setModal({kind:'create'})}>＋ 新建项目</button>}
        </div>
      </header>
      <input ref={filePicker} type="file" accept=".zip,application/zip" hidden aria-label="选择工程或模板压缩包"
        onChange={event=>{const file=event.target.files?.[0];event.target.value='';void importFile(file);}}/>
      {(issue||loadIssue)&&<p className="library-alert issue" role="alert">{issue||loadIssue}</p>}
      {deleteNotice&&section==='home'&&<p className="library-alert" role="status">{deleteNotice}</p>}
      {section==='home'&&loading&&<p className="library-alert" role="status">正在读取项目库…</p>}
      {section==='home'&&!loading&&<>
        {!archived&&recentProject&&<section className="library-recent" aria-label="继续编辑最近项目">
          <TileImage url={recentProject.thumbnail} fallback={recentProject.name}/>
          <div className="library-recent-detail"><small>最近编辑</small><h2>{recentProject.name}</h2>
            <p>{recentProject.song??'待导入音频'}{recentProject.duration? '  ·  '+clock(recentProject.duration):''}</p>
            <button type="button" className="button accent" onClick={()=>open(recentProject.id)}>继续编辑 <span aria-hidden="true">↗</span></button></div>
        </section>}
        <div className="library-filters">
          <div className="segment"><button type="button" aria-pressed={!archived} onClick={()=>setArchived(false)}>进行中</button>
            <button type="button" aria-pressed={archived} onClick={()=>setArchived(true)}>已归档</button></div>
          <div className="library-search">
            <input type="search" placeholder="搜索项目或歌曲" aria-label="搜索项目或歌曲" value={search} onChange={event=>setSearch(event.target.value)}/>
            <select value={sort} aria-label="项目排序" onChange={event=>setSort(event.target.value)}>
              <option value="updated">最近修改</option><option value="created">创建时间</option><option value="name">项目名称</option>
            </select>
          </div>
        </div>
        {!projectList.length?<section className="library-empty">
          <h2>{search?'没有匹配的项目':archived?'没有已归档的项目':'创建第一个项目'}</h2>
          {!search&&!archived&&<button type="button" className="button accent" onClick={()=>setModal({kind:'create'})}>新建项目</button>}
        </section>:<section className="library-grid" aria-label="项目列表">
          {projectList.map(item=><article className="library-card" key={item.id} data-project-id={item.id}>
            <button type="button" className="library-card-preview" disabled={Boolean(item.archivedAt)||item.state==='unavailable'}
              aria-label={'打开 '+item.name} onClick={()=>open(item.id)}><TileImage url={item.thumbnail} fallback={item.name}/></button>
            <div className="library-card-body">
              <div className="library-card-top"><h2>{item.name}</h2><span className={'library-state '+item.state}>{showStatus[item.state]}</span></div>
              <p>{item.song??'未导入音频'}{item.duration?' · '+clock(item.duration):''}</p>
              {item.issue&&<p className="issue">{item.issue}</p>}
              <footer><small>{updateTime.format(item.updatedAt)}</small>
                <Actions label={'管理 '+item.name}>
                  {!item.archivedAt&&<button type="button" onClick={()=>setModal({kind:'rename',project:item})}>重命名</button>}
                  <button type="button" onClick={()=>setModal({kind:'duplicate',project:item})}>复制项目</button>
                  <button type="button" onClick={()=>setModal({kind:'backup',project:item})}>备份工程</button>
                  <button type="button" onClick={()=>void doProjectAction(item,'reveal',{})}>打开所在文件夹</button>
                  {item.archivedAt?<button type="button" onClick={()=>void doProjectAction(item,'metadata',{archive:false})}>恢复项目</button>:
                    <button type="button" onClick={()=>setModal({kind:'archive',project:item})}>归档项目</button>}
                  <button type="button" className="delete-menu-item" disabled={active?.projectId===item.id} onClick={()=>setModal({kind:'delete',project:item})}>删除项目…</button>
                </Actions>
              </footer>
            </div>
          </article>)}
        </section>}
      </>}
      {section==='templates'&&<section className="library-grid template-grid" aria-label="模板列表">
        {templates.map(item=><article className="library-card" key={item.id} data-template-id={item.id}>
          <button type="button" className="library-card-preview" aria-label={'使用 '+item.name}
            onClick={()=>setModal({kind:'create',templateId:item.id})}><TileImage url={item.thumbnail} fallback={item.name}/></button>
          <div className="library-card-body"><div className="library-card-top"><h2>{item.name}</h2><span className="library-state">{item.category}</span></div>
            <p>{item.description||'自定义视觉配置'}</p>
            <footer><button type="button" className="button outlined" onClick={()=>setModal({kind:'create',templateId:item.id})}>使用模板</button>
              <Actions label={'管理 '+item.name}>
                {!item.builtin&&<button type="button" onClick={()=>setModal({kind:'templateRename',template:item})}>修改名称和简介</button>}
                <button type="button" onClick={()=>setModal({kind:'templateDuplicate',template:item})}>复制模板</button>
                <a href={'/api/templates/'+item.id+'/backup'} download>导出模板</a>
                {!item.builtin&&<button type="button" onClick={()=>void refreshThumbnail(item)}>生成预览封面</button>}
                {!item.builtin&&<button type="button" onClick={()=>setModal({kind:'templateDelete',template:item})}>删除模板</button>}
              </Actions></footer>
          </div>
        </article>)}
      </section>}
      {section==='exports'&&<>
        <div className="library-filters exports-filters">
          <select aria-label="按项目筛选" value={projectFilter} onChange={event=>setProjectFilter(event.target.value)}>
            <option value="">所有项目</option>{projects.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <select aria-label="按任务状态筛选" value={statusFilter} onChange={event=>setStatusFilter(event.target.value)}>
            <option value="">所有状态</option><option value="complete">已完成</option><option value="failed">失败</option><option value="cancelled">已取消</option><option value="deleted">已删除</option>
          </select>
        </div>
        {!visibleExports.length?<section className="library-empty"><h2>没有符合条件的导出记录</h2></section>:
          <div className="library-exports">
            {visibleExports.map(item=><article key={(item.projectId??'')+'/'+item.id} className="library-export-row">
              <div className="library-file-icon" aria-hidden="true">{item.format}</div>
              <div><h2>{item.name}</h2><p>{item.projectName} · {exportTime.format(item.createdAt)}</p>
                <p>{[item.width&&item.height?item.width+'×'+item.height:null,item.fps?item.fps+' FPS':null,
                  item.duration!=null?item.duration.toFixed(2)+' 秒':null,formatBytes(item.size),
                  item.engine?.pipeline==='fast'?'Fast GPU':item.engine?.pipeline==='remotion'?'Remotion':null,item.engine?.encoder??(item.status==='complete'?'引擎未记录':null)].filter(Boolean).join(' · ')}</p>
                {item.error&&<p className="issue">{item.error}</p>}</div>
              <div className="library-record-actions"><span className={'library-state '+item.status}>{exportStatus[item.status]}</span>
                {item.projectId&&<><button type="button" className="button outlined" onClick={()=>open(item.projectId!)}>打开项目</button>
                  {item.filename&&<><a className="button outlined" href={href(item.projectId,'files/'+encodeURIComponent(item.filename))} download>下载</a>
                    <button type="button" className="button plain" onClick={()=>void doProjectAction({id:item.projectId!},'reveal',{file:item.filename,action:'file'})}>打开文件</button>
                    <button type="button" className="button plain" onClick={()=>void doProjectAction({id:item.projectId!},'reveal',{file:item.filename})}>所在目录</button></>}</>}
                {item.removedProject&&item.filename&&<>
                  <a className="button outlined" href={'/api/deleted-exports/'+item.removedProject+'/'+item.id} download>下载</a>
                  <button className="button plain" onClick={()=>openRemoved(item,'file')}>打开文件</button>
                  <button className="button plain" onClick={()=>openRemoved(item,'folder')}>所在目录</button>
                </>}</div>
            </article>)}
          </div>}
      </>}
      {modal&&(modal.kind==='create'?<NewProject initial={modal.templateId} templates={templates} active={active} close={closeModal} finish={afterProject}/>:
        modal.kind==='delete'?<ProjectDeletion id={modal.project.id} name={modal.project.name} close={closeModal} removed={result=>{
          setDeleteNotice('项目已移入回收站。'+(result.kept?' 已保留 '+result.kept+' 个成片至 '+result.retainedDirectory+'。':''));
          closeModal();onRemoved(result);refresh();
        }}/>:
        'project' in modal?<ProjectAction mode={modal.kind} item={modal.project} close={closeModal} finish={()=>{closeModal();refresh();}} created={afterProject}/>:
        <TemplateAction mode={modal.kind} item={modal.template} close={closeModal}
          finish={()=>{closeModal();void loadTemplates();}}/>)}
    </main>
  </div>;
}

function Actions({label,children}:{label:string;children:ReactNode}) {
  return <details className="library-menu"><summary aria-label={label}>•••</summary>
    <div onClick={event=>{event.currentTarget.closest('details')!.open=false;}}>{children}</div></details>;
}
const audioAccept='.wav,.mp3,.flac,.m4a,.aac';
function NewProject({initial,templates,active,close,finish}:{
  initial?:string;templates:TemplateEntry[];active:ExportJob|null;close:()=>void;finish:(id:string)=>void;
}) {
  const [kind,setKind]=useState(initial?'template':'blank');
  const [templateId,setTemplate]=useState(initial??templates[0]?.id??'');
  const [name,setName]=useState('');
  const [file,setFile]=useState<File>();
  const [status,setStatus]=useState('');
  const [amount,setAmount]=useState<number|null>();
  const [issue,setIssue]=useState('');
  const [deleteNotice,setDeleteNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [created,setCreated]=useState<ProjectEntry>();
  const template=templates.find(item=>item.id===templateId);
  async function submit() {
    setBusy(true);setIssue('');setStatus('正在创建项目');
    try {
      const item=created??await api<ProjectEntry>('projects',{name,templateId:kind==='template'?templateId:undefined});
      setCreated(item);
      if(file) {
        const {revision}=await projectApi<StudioState>(item.id,'state');
        await uploadAudio(item.id,file,revision,undefined,true,(text,progress)=>{setStatus(text);setAmount(progress);});
      }
      finish(item.id);
    } catch(error) {setIssue(message(error));}
    finally {setBusy(false);setStatus('');setAmount(undefined);}
  }
  const needsAudio=kind==='template';
  return <LibraryDialog title="新建项目" close={close} busy={busy}>
    <form className="library-form" onSubmit={event=>{event.preventDefault();void submit();}}>
      <div className="segment">
        <button type="button" disabled={busy||Boolean(created)} aria-pressed={kind==='blank'} onClick={()=>setKind('blank')}>空白项目</button>
        <button type="button" disabled={busy||Boolean(created)} aria-pressed={kind==='template'} onClick={()=>setKind('template')}>从模板创建</button>
      </div>
      <label>项目名称<input required disabled={busy||Boolean(created)} placeholder="例如 夏日现场" maxLength={90}
        value={name} onChange={event=>setName(event.target.value)}/></label>
      {needsAudio&&<><label>视觉模板<select value={templateId} disabled={busy||Boolean(created)} onChange={event=>setTemplate(event.target.value)}>
        {templates.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label><TileImage url={template?.thumbnail} fallback={template?.name??'选择模板'}/></>}
      <label className="library-file-select">{needsAudio?'导入新歌曲':'音频（可稍后导入）'}
        <input type="file" accept={audioAccept} disabled={busy||active?.busy} onChange={event=>setFile(event.target.files?.[0])}/></label>
      {needsAudio&&<p className="library-tip">模板提供画面与设置，新歌曲的信息由此次导入初始化。</p>}
      {active?.busy&&<p className="library-tip">有项目正在导出，音频导入将在导出结束后开放。</p>}
      {issue&&<p className="issue" role="alert">{issue}</p>}
      {status&&<div role="status">{status}<progress max={100} value={amount??undefined}/></div>}
      <div className="library-actions"><button type="button" className="button outlined" disabled={busy} onClick={created?()=>finish(created.id):close}>
        {created?'打开项目草稿':'取消'}</button><button type="submit" className="button accent"
        disabled={busy||(needsAudio&&(!file||!template))||Boolean(file&&active?.busy)}>创建并打开</button></div>
    </form>
  </LibraryDialog>;
}

type Usage={directory:string;mediaBytes:number;exportCount:number;exportBytes:number};
function ProjectAction({mode,item,close,finish,created}:{
  mode:'rename'|'duplicate'|'archive'|'backup';item:ProjectEntry;close:()=>void;finish:()=>void;created:(id:string)=>void;
}) {
  const [name,setName]=useState(mode==='duplicate'?item.name+' 副本':item.name);
  const [cache,setCache]=useState(true);
  const [include,setInclude]=useState(false);
  const [usage,setUsage]=useState<Usage>();
  const [issue,setIssue]=useState('');
  const [deleteNotice,setDeleteNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const titles={rename:'重命名项目',duplicate:'复制项目',archive:'归档项目',backup:'备份工程'};
  useEffect(()=>{if(mode==='archive') void projectApi<Usage>(item.id,'usage').then(setUsage).catch(error=>setIssue(message(error)));},[item.id,mode]);
  async function submit() {
    if(mode==='backup') return;
    setBusy(true);setIssue('');
    try {
      if(mode==='duplicate') created((await projectApi<ProjectEntry>(item.id,'duplicate',{name,cache})).id);
      else {await projectApi(item.id,'metadata',mode==='archive'?{archive:true}:{name});finish();}
    } catch(error) {setIssue(message(error));}
    finally {setBusy(false);}
  }
  return <LibraryDialog title={titles[mode]} close={close} busy={busy}>
    <form className="library-form" onSubmit={event=>{event.preventDefault();void submit();}}>
      {mode==='rename'||mode==='duplicate'?<label>项目名称<input required maxLength={90} value={name}
        onChange={event=>setName(event.target.value)}/></label>:<p>{item.name}</p>}
      {(mode==='duplicate'||mode==='backup')&&<label className="library-check"><input type="checkbox" checked={cache}
        onChange={event=>setCache(event.target.checked)}/>包含音频分析缓存</label>}
      {mode==='backup'&&<><p className="library-tip">包含当前配置、原始音频、歌词和所需图片。</p><label className="library-check">
        <input type="checkbox" checked={include} onChange={event=>setInclude(event.target.checked)}/>包含已生成的导出文件</label></>}
      {mode==='duplicate'&&<p className="library-tip">副本拥有独立的配置和素材目录。已生成的成片留在原项目。</p>}
      {mode==='archive'&&<><p className="library-tip">项目将移到「已归档」。原始音频、素材、成片与导出历史会保留，可随时恢复。</p>
        {usage&&<dl className="library-usage"><dt>项目目录</dt><dd>{usage.directory}</dd>
          <dt>原始音频与素材</dt><dd>{formatBytes(usage.mediaBytes)}</dd>
          <dt>导出文件</dt><dd>{usage.exportCount} 项 · {formatBytes(usage.exportBytes)}</dd></dl>}</>}
      {issue&&<p className="issue" role="alert">{issue}</p>}
      <div className="library-actions"><button type="button" className="button outlined" disabled={busy} onClick={close}>取消</button>
        {mode==='backup'?<a className="button accent" href={href(item.id,'backup?cache='+(cache?'1':'0')+'&exports='+(include?'1':'0'))}
          download>下载工程 ZIP</a>:<button type="submit" className="button accent" disabled={busy||(mode==='archive'&&!usage)}>
          {busy?'正在处理…':mode==='archive'?'确认归档':mode==='duplicate'?'创建副本':'保存名称'}</button>}</div>
    </form>
  </LibraryDialog>;
}

function TemplateAction({mode,item,close,finish}:{
  mode:'templateRename'|'templateDuplicate'|'templateDelete';item:TemplateEntry;close:()=>void;finish:()=>void;
}) {
  const [name,setName]=useState(mode==='templateDuplicate'?item.name+' 副本':item.name);
  const [description,setDescription]=useState(item.description);
  const [issue,setIssue]=useState('');
  const [deleteNotice,setDeleteNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const title=mode==='templateRename'?'编辑模板':mode==='templateDuplicate'?'复制模板':'删除模板';
  const remove=mode==='templateDelete';
  async function submit(){
    setBusy(true);
    try {await api('templates/'+item.id+'/'+(mode==='templateDuplicate'?'duplicate':'metadata'),remove?{delete:true}:{name,description});finish();}
    catch(error) {setIssue(message(error));}
    finally {setBusy(false);}
  }
  return <LibraryDialog title={title} close={close} busy={busy}>
    <form className="library-form" onSubmit={event=>{event.preventDefault();void submit();}}>
      {remove?<p>从模板库移除「{item.name}」。使用过该模板的项目保留自己的素材和布局。</p>:<>
        <label>模板名称<input required maxLength={90} value={name} onChange={event=>setName(event.target.value)}/></label>
        {mode==='templateRename'&&<label>简介<textarea rows={3} maxLength={400} value={description}
          onChange={event=>setDescription(event.target.value)}/></label>}
      </>}
      {issue&&<p className="issue" role="alert">{issue}</p>}
      <div className="library-actions"><button type="button" className="button outlined" disabled={busy} onClick={close}>取消</button>
        <button type="submit" className="button accent" disabled={busy}>{busy?'正在处理…':title}</button></div>
    </form>
  </LibraryDialog>;
}
