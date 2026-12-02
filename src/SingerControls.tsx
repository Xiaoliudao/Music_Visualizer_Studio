import {useState} from 'react';
import {LibraryDialog} from './LibraryDialog.tsx';
import {defaultSingerDisplay,normalizeSingerDisplay,newSinger,performerModes} from './performers.ts';
import type {Singer,SingerDisplay} from './performers.ts';
import {message,projectApi,projectMedia} from './studio-client.ts';
import {mediaUrl} from './analysis.ts';
import type {SceneLayer} from './canvas-model.ts';

type Replacement=Record<string,string>;
export function SingerManager({roster,usage,close,apply,projectId}:{
  roster:Singer[];usage:Record<string,number>;close:()=>void;apply:(singers:Singer[],replacements:Replacement)=>void;projectId:string;
}) {
  const [list,setList]=useState(roster);
  const [id,setId]=useState(roster[0]?.id??'');
  const [reassignment,setReassignment]=useState<{id:string;to:string}>();
  const [replacements,setReplacements]=useState<Replacement>({});
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const item=list.find(singer=>singer.id===id);
  const patch=(value:Partial<Singer>)=>setList(rows=>rows.map(singer=>singer.id===id?{...singer,...value}:singer));
  function add() {
    const free=Array.from({length:list.length+1},(_,index)=>index)
      .find(index=>!list.some(item=>item.name===newSinger(index,'draft').name));
    const singer=newSinger(free??list.length);
    setList(rows=>[...rows,singer]);setId(singer.id);
  }
  function move(delta:number) {
    const index=list.findIndex(singer=>singer.id===id),target=index+delta;
    if(index<0||target<0||target>=list.length)return;
    const next=[...list];
    [next[index],next[target]]=[next[target],next[index]];
    setList(next);
  }
  function remove(target:string,to='') {
    setReplacements(prior=>({...Object.fromEntries(Object.entries(prior).map(([key,value])=>[key,value===target?to:value])),[target]:to}));
    const next=list.filter(singer=>singer.id!==target);
    setList(next);setId(next[0]?.id??'');setReassignment(undefined);
  }
  async function avatar(file?:File) {
    if(!file)return;
    setBusy(true);setError('');
    try {patch({avatar:(await projectApi<{filename:string}>(projectId,'assets',file)).filename});}
    catch(problem){setError(message(problem));} finally{setBusy(false);}
  }
  return <LibraryDialog title="歌手管理" close={close} wide busy={busy}>
    <div className="singer-manager">
      <nav aria-label="歌手列表" className="singer-list">
        {list.map(singer=><button key={singer.id} type="button" className="button outlined" aria-pressed={id===singer.id}
          onClick={()=>{setId(singer.id);setReassignment(undefined);}}><i style={{background:singer.color}}/>{singer.name}</button>)}
        <button type="button" className="button outlined" disabled={busy||list.length>=40} onClick={add}>＋ 添加歌手</button>
      </nav>
      {item?<div className="library-form singer-fields">
        <div className="ls-form-row">
          <label>名称<input aria-label="歌手名称" value={item.name} maxLength={60} onChange={e=>patch({name:e.target.value})}/></label>
          <label>简称<input value={item.short} maxLength={18} onChange={e=>patch({short:e.target.value})}/></label>
          <label>角色<input value={item.role} placeholder="主唱、和声…" maxLength={24} onChange={e=>patch({role:e.target.value})}/></label>
        </div>
        <div className="ls-form-row">
          <label>歌词颜色<input type="color" value={item.color} onChange={e=>patch({color:e.target.value})}/></label>
          <label>高亮颜色<input type="color" value={item.highlight} onChange={e=>patch({highlight:e.target.value})}/></label>
          <label>头像<input type="file" accept=".png,.jpg,.jpeg,.webp" disabled={busy} onChange={e=>void avatar(e.target.files?.[0])}/></label>
          {item.avatar&&<button type="button" className="button outlined singer-avatar" aria-label="移除头像" onClick={()=>patch({avatar:''})}>
            <img alt="" src={mediaUrl(item.avatar,projectMedia(projectId))}/>移除</button>}
        </div>
        <details className="settings-details"><summary>显示区域与样式覆盖</summary>
          <label className="library-check"><input type="checkbox" checked={!!item.region} onChange={e=>patch({region:e.target.checked?{x:0,y:0,width:48}:undefined})}/>自定义位置</label>
          {item.region&&<div className="ls-form-row">{(['x','y','width'] as const).map((key,i)=><label key={key}>{['水平 %','垂直 %','宽度 %'][i]}
            <input type="number" value={item.region![key]} onChange={e=>patch({region:{...item.region!,[key]:Number(e.target.value)}})}/></label>)}</div>}
          <div className="ls-form-row">
            <label>字体<select value={item.appearance.font??''} onChange={e=>patch({appearance:{...item.appearance,font:e.target.value as Singer['appearance']['font']||undefined}})}>
              <option value="">随歌词图层</option><option value="serif">明朝 / 宋体</option><option value="sans">黑体</option><option value="mono">等宽</option></select></label>
            <label>字号倍率<input type="number" min=".35" max="3" step=".05" value={item.appearance.scale}
              onChange={e=>patch({appearance:{...item.appearance,scale:Number(e.target.value)}})}/></label>
            <label>对齐<select value={item.appearance.align??''} onChange={e=>patch({appearance:{...item.appearance,align:e.target.value as Singer['appearance']['align']||undefined}})}>
              <option value="">随图层</option><option value="left">左</option><option value="center">中</option><option value="right">右</option></select></label>
          </div>
          <div className="ls-form-row">
            <label>字重<input type="number" min="100" max="900" step="100" placeholder="随图层" value={item.appearance.weight??''}
              onChange={e=>patch({appearance:{...item.appearance,weight:e.target.value?Number(e.target.value):undefined}})}/></label>
            <label className="library-check"><input type="checkbox" checked={!!item.appearance.translationColor}
              onChange={e=>patch({appearance:{...item.appearance,translationColor:e.target.checked?item.color:undefined}})}/>自定译文颜色</label>
            {item.appearance.translationColor&&<input aria-label="译文颜色" type="color" value={item.appearance.translationColor}
              onChange={e=>patch({appearance:{...item.appearance,translationColor:e.target.value}})}/>}
          </div>
        </details>
        <div className="library-actions">
          <button type="button" className="button outlined" disabled={busy} onClick={()=>move(-1)}>上移</button>
          <button type="button" className="button outlined" disabled={busy} onClick={()=>move(1)}>下移</button>
          <button type="button" className="button outlined" disabled={busy} onClick={()=>usage[id]||Object.values(replacements).includes(id)?setReassignment({id,to:''}):remove(id)}>删除歌手</button>
        </div>
        {reassignment&&<div className="singer-reassign">
          <p>此歌手仍有关联。选择替代角色，或保留歌词并取消这位歌手的关联。</p>
          <select aria-label="替代歌手" value={reassignment.to} onChange={e=>setReassignment({...reassignment,to:e.target.value})}>
            <option value="">取消此歌手关联</option>{list.filter(s=>s.id!==reassignment.id).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <button className="button outlined" onClick={()=>setReassignment(undefined)}>取消删除</button>
          <button className="button accent" onClick={()=>remove(reassignment.id,reassignment.to)}>应用重分配</button>
        </div>}
      </div>:<p className="library-tip">添加歌手后可为歌词分配演唱者。</p>}
    </div>
    {error&&<p className="issue" role="alert">{error}</p>}
    <div className="library-actions"><button className="button accent" disabled={busy||!!reassignment||list.some(s=>!s.name.trim())}
      onClick={()=>apply(list,replacements)}>应用歌手设置</button></div>
  </LibraryDialog>;
}

export function SingerChecks({roster,ids,onChange}:{
  roster:Singer[];ids:string[];onChange:(ids:string[])=>void;
}) {
  return <div className="singer-checks">{roster.map(person=><label key={person.id} className="ls-check">
    <input type="checkbox" checked={ids.includes(person.id)} onChange={e=>onChange(e.target.checked?[...ids,person.id]:ids.filter(id=>id!==person.id))}/>
    <i style={{background:person.color}}/>{person.name}</label>)}</div>;
}
export function SingerDisplayPanel({node,roster,change}:{node:SceneLayer;roster:Singer[];change:(settings:SingerDisplay)=>void}) {
  const value=node.performers??defaultSingerDisplay;
  const update=(patch:Partial<SingerDisplay>)=>change(normalizeSingerDisplay({...value,...patch}));
  const select=<K extends keyof SingerDisplay,>(key:K,label:string,choices:Record<string,string>)=><label className="control-row">
    <span>{label}</span><select value={String(value[key])} onChange={e=>update({[key]:e.target.value})}>
      {Object.entries(choices).map(([k,name])=><option key={k} value={k}>{name}</option>)}</select></label>;
  const color=(label:string,key:'labelColor'|'labelBackground'|'chorusColor',fallback='#402820')=><label className="control-row"><span>{label}</span>
    <input type="color" value={value[key]==='transparent'?fallback:value[key]} onChange={e=>update({[key]:e.target.value})}/></label>;
  const number=(label:string,key:'gap'|'angle'|'labelSize'|'inactive'|'transition',min:number,max:number,step:number)=>
    <label className="control-row"><span>{label}</span><input type="number" min={min} max={max} step={step}
      value={value[key]} onChange={e=>update({[key]:Number(e.target.value)})}/></label>;
  return <details className="visual-advanced singer-display"><summary>多歌手显示</summary>
    {select('mode','模式',performerModes)}
    {node.settings&&select('source','歌词来源',{project:'共享项目主歌词',own:'独立歌词轨道'})}
    {select('filter','显示范围',{all:'所有歌词',selected:'指定歌手',chorus:'仅合唱',unassigned:'仅未指定'})}
    {value.filter==='selected'&&<>
      <SingerChecks roster={roster} ids={value.ids} onChange={ids=>update({ids})}/>
      <label className="confirm"><input type="checkbox" checked={value.includeChorus} onChange={e=>update({includeChorus:e.target.checked})}/>包含这些歌手参加的合唱</label>
    </>}
    {number('歌词间距','gap',0,140,1)}
    {['label','highlight','regions','stack'].includes(value.mode)&&<>
      {select('label','标签位置',{above:'歌词上方',before:'歌词前方',hidden:'隐藏标签'})}
      {select('labelFont','标签字体',{sans:'黑体',serif:'明朝 / 宋体',mono:'等宽',display:'标题字体'})}
      {number('标签字号','labelSize',8,90,1)}{color('标签颜色','labelColor')}{color('标签背景','labelBackground')}
      <label className="confirm"><input type="checkbox" checked={value.labelBackground==='transparent'}
        onChange={e=>update({labelBackground:e.target.checked?'transparent':'#402820'})}/>透明标签背景</label>
      <label className="confirm"><input type="checkbox" checked={value.short} onChange={e=>update({short:e.target.checked})}/>显示简称</label>
    </>}
    {value.mode==='highlight'&&<>{number('未演唱不透明度','inactive',0,1,.05)}{number('高亮过渡（秒）','transition',0,3,.05)}</>}
    {['color','chorus','regions','stack'].includes(value.mode)&&<>
      {select('chorus','合唱配色',value.mode==='chorus'?{fixed:'固定颜色',gradient:'多歌手渐变',original:'保留原色'}:
        {gradient:'固定合唱色',fixed:'固定合唱色（自定）',original:'保留原色'})}
      {color('合唱颜色','chorusColor')}
      {value.mode==='chorus'&&value.chorus==='gradient'&&<>
        {number('渐变方向','angle',0,360,1)}
        <GradientStops value={value.colors} save={colors=>update({colors})}/>
      </>}
    </>}
  </details>;
}
function GradientStops({value,save}:{value:string[];save:(colors:string[])=>void}) {
  return <label className="control-row"><span>自定义渐变色</span><input key={value.join(',')} defaultValue={value.join(',')}
    placeholder="#ffb994, #8ddbcf" onBlur={e=>save(e.target.value.split(',').map(color=>color.trim()))}/></label>;
}
export function SingerResponsePanel({node,roster,change}:{node:SceneLayer;roster:Singer[];change:(response:SceneLayer['singerResponse'])=>void}) {
  const current=node.singerResponse;
  return <details className="visual-advanced"><summary>演唱状态响应</summary>
    <label className="control-row"><span>关联歌手</span><select value={current?.id??''} onChange={e=>change(e.target.value?{inactive:current?.inactive??.38,transition:current?.transition??.2,id:e.target.value}:undefined)}>
      <option value="">无</option>{roster.map(singer=><option key={singer.id} value={singer.id}>{singer.name}</option>)}</select></label>
    {current&&<><label className="control-row"><span>未演唱不透明度</span><input type="number" min="0" max="1" step=".05"
      value={current.inactive} onChange={e=>change({...current,inactive:Math.min(1,Math.max(0,Number(e.target.value)))})}/></label>
      <label className="control-row"><span>过渡秒数</span><input type="number" min="0" max="3" step=".05"
        value={current.transition} onChange={e=>change({...current,transition:Math.min(3,Math.max(0,Number(e.target.value)))})}/></label></>}
  </details>;
}
