import {useEffect,useState} from 'react';
import type {Project} from './project.ts';
import {api,message,projectApi} from './studio-client.ts';
import type {TemplateEntry} from './studio-client.ts';
import {LibraryDialog,TileImage} from './LibraryDialog.tsx';

export function EditorTemplates({mode,id,project,revision,time,locked,close,onApply}:{
  mode:'save'|'apply';id:string;project:Project;revision:string;time:number;locked:boolean;
  close:()=>void;onApply:(visual:Project)=>void;
}) {
  const [items,setItems]=useState<TemplateEntry[]>([]);
  const [template,setTemplate]=useState<TemplateEntry>();
  const [name,setName]=useState('');
  const [description,setDescription]=useState('');
  const [images,setImages]=useState(false);
  const [busy,setBusy]=useState(false);
  const [issue,setIssue]=useState('');
  useEffect(()=>{
    if(mode==='apply') void api<TemplateEntry[]>('templates').then(setItems).catch(error=>setIssue(message(error)));
  },[mode]);

  async function save() {
    setBusy(true);setIssue('');
    try {
      const item=await projectApi<TemplateEntry>(id,'template',{name,description,images,project});
      let warning='';
      try {await api('templates/'+item.id+'/thumbnail',{sourceProject:id,time});}
      catch(error) {warning='。封面生成失败，可从模板库重试。'+message(error);}
      setIssue('已保存模板「'+item.name+'」'+(warning||'。'));
    } catch(error) {setIssue(message(error));}
    finally {setBusy(false);}
  }
  async function apply() {
    if(!template) return;
    setBusy(true);setIssue('');
    try {
      const {project:visual}=await projectApi<{project:Project}>(id,'apply-template',{templateId:template.id,revision,project});
      onApply(visual);
      close();
    } catch(error) {setIssue(message(error));}
    finally {setBusy(false);}
  }

  return <LibraryDialog title={mode==='save'?'保存为视觉模板':'应用视觉模板'} close={close} busy={busy} wide={mode==='apply'}>
    {mode==='save'?<form className="library-form" onSubmit={event=>{event.preventDefault();void save();}}>
      <label>模板名称<input required maxLength={90} value={name} onChange={event=>setName(event.target.value)}/></label>
      <label>简介<textarea rows={3} maxLength={400} value={description} onChange={event=>setDescription(event.target.value)}/></label>
      <label className="library-check"><input type="checkbox" checked={images} onChange={event=>setImages(event.target.checked)}/>
        包含已引用的图片（背景、封面及装饰）</label>
      <p className="library-tip">模板保存图层、颜色和动效参数。歌曲信息、音轨和歌词留在当前项目。</p>
      {issue&&<p role="status">{issue}</p>}
      <div className="library-actions"><button type="button" className="button outlined" disabled={busy} onClick={close}>关闭</button>
        <button type="submit" className="button accent" disabled={busy}>{busy?'正在保存…':'保存模板'}</button></div>
    </form>:<>
      <div className="library-template-pick">
        <div className="library-pick-list">
          {items.map(item=><button key={item.id} type="button" aria-pressed={template?.id===item.id} onClick={()=>setTemplate(item)}>
            {item.name}<small>{item.category}</small></button>)}
        </div>
        <div>
          <TileImage url={template?.thumbnail} fallback={template?.name??'视觉预览'}/>
          {template&&<p>{template.description}</p>}
          <p className="library-tip">应用会替换画面图层、布局与效果。当前歌曲、音频及歌词时间轴随项目保留，可按 Ctrl+Z 撤销。
            {template?.hasImages?' 模板图片将复制至当前项目。':' 模板使用可替换的图片占位。'}</p>
        </div>
      </div>
      {template?.hasImages&&locked&&<p role="status">导出期间暂锁定素材修改。</p>}
      {issue&&<p className="issue" role="alert">{issue}</p>}
      <div className="library-actions"><button type="button" className="button outlined" disabled={busy} onClick={close}>取消</button>
        <button type="button" className="button accent" disabled={busy||!template||(locked&&template.hasImages)}
          onClick={()=>void apply()}>应用到当前项目</button></div>
    </>}
  </LibraryDialog>;
}

