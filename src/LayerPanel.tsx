import {useEffect,useState} from 'react';
import type {MouseEvent} from 'react';
import {typeLabels} from './canvas-model.ts';
import type {AddableLayer,SceneLayer,SceneType} from './canvas-model.ts';

export const addActions:[AddableLayer,string,string][]=[
  ['lyrics','≡','歌词'],
  ['text','T','文字'],['image','▧','图片'],['shape','◈','形状'],['spectrum','▥','频谱'],['vinyl','◉','黑胶'],
];
const icons:Record<SceneType,string>={background:'▱',image:'▧',cover:'▣',vinyl:'◉',text:'T',
  spectrum:'▥',lyrics:'≡',progress:'━',shape:'◈',effect:'✦'};
type Action='duplicate'|'delete'|'rename'|'visibility'|'show'|'hide'|'lock'|'lockAll'|'unlockAll'|'up'|'down'|'top'|'bottom';
type Props={nodes:SceneLayer[];ids:string[];choose:(ids:string[])=>void;collapsed:boolean;collapse:()=>void;
  add:(type:AddableLayer)=>void;action:(action:Action,ids:string[])=>void;reorder:(source:string,target:string,above:boolean)=>void;
  rename:(id:string,name:string)=>void};

export function LayerPanel({nodes,ids,choose,collapsed,collapse,add,action,reorder,rename}:Props) {
  const [menu,setMenu]=useState<{x:number;y:number;ids:string[]}|null>(null);
  const [renaming,setRenaming]=useState<string|null>(null);
  const [drop,setDrop]=useState<{id:string;above:boolean}|null>(null);
  useEffect(()=>{
    if(!menu) return;
    const close=()=>setMenu(null);
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape') close();};
    window.addEventListener('pointerdown',close);
    window.addEventListener('keydown',escape);
    window.addEventListener('resize',close);
    return ()=>{window.removeEventListener('pointerdown',close);window.removeEventListener('keydown',escape);window.removeEventListener('resize',close);};
  },[menu]);
  const select=(event:MouseEvent,id:string)=>choose(event.shiftKey?ids.includes(id)?ids.filter(value=>value!==id):[...ids,id]:[id]);
  function invoke(value:Action,selected:string[]) {
    if(value==='rename') setRenaming(selected[0]);
    else action(value,selected);
    setMenu(null);
  }
  const buttons:[Action,string][]=[['rename','重命名'],['duplicate','复制图层'],['delete','删除图层'],
    ['show','显示所选'],['hide','隐藏所选'],['lockAll','锁定所选'],['unlockAll','解锁所选'],
    ['up','上移一层'],['down','下移一层'],
    ['top','置于顶层'],['bottom','置于底层']];
  return <aside className={'scene-layer-panel'+(collapsed?' folded':'')} aria-label="图层管理">
    <div className="editor-panel-head">
      {!collapsed&&<h2>图层 <small>{nodes.length}</small></h2>}
      <button type="button" className="icon-button" aria-label={collapsed?'展开图层面板':'折叠图层面板'} onClick={collapse}>{collapsed?'›':'‹'}</button>
    </div>
    {!collapsed && <>
      <details className="layer-add"><summary>＋ 添加图层</summary><div>
        {addActions.map(([type,icon,label])=><button type="button" key={type} onClick={event=>{event.currentTarget.closest('details')!.open=false;add(type);}}>
          <span aria-hidden="true">{icon}</span>{label}</button>)}
      </div></details>
      <div className="scene-layer-list" aria-label="图层列表">
        {[...nodes].reverse().map(node=><div key={node.id} data-layer-id={node.id}
          className={'scene-layer-row'+(ids.includes(node.id)?' active':'')+(!node.visible?' hidden-layer':'')+
            (drop?.id===node.id?(drop.above?' drop-above':' drop-below'):'')} draggable={!node.locked&&renaming!==node.id}
          onDragStart={event=>{event.dataTransfer.setData('application/x-visualizer-layer',node.id);event.dataTransfer.effectAllowed='move';}}
          onDragEnd={()=>setDrop(null)}
          onDragOver={event=>{
            if(!event.dataTransfer.types.includes('application/x-visualizer-layer'))return;
            event.preventDefault();
            const box=event.currentTarget.getBoundingClientRect();
            setDrop({id:node.id,above:event.clientY<box.top+box.height/2});
          }}
          onDrop={event=>{
            const source=event.dataTransfer.getData('application/x-visualizer-layer');
            if(!source) return;
            event.preventDefault();
            const box=event.currentTarget.getBoundingClientRect();
            reorder(source,node.id,event.clientY<box.top+box.height/2);
            setDrop(null);
          }}
          onContextMenu={event=>{
            event.preventDefault();
            const picked=ids.includes(node.id)?ids:[node.id];
            choose(picked);
            setMenu({x:Math.max(4,Math.min(event.clientX,window.innerWidth-170)),
              y:Math.max(4,Math.min(event.clientY,window.innerHeight-334)),ids:picked});
          }}>
          {renaming===node.id?<input autoFocus className="layer-rename" aria-label="图层名称" defaultValue={node.name}
            onBlur={event=>{rename(node.id,event.currentTarget.value);setRenaming(null);}}
            onKeyDown={event=>{
              if(event.key==='Enter') event.currentTarget.blur();
              if(event.key==='Escape') {event.currentTarget.value=node.name;event.currentTarget.blur();}
            }}/>:
            <button type="button" className="layer-select" aria-pressed={ids.includes(node.id)}
              onClick={event=>select(event,node.id)} onDoubleClick={()=>{if(!node.locked)setRenaming(node.id);}} title={node.name+' · '+typeLabels[node.type]}>
              <span aria-hidden="true">{icons[node.type]}</span><b>{node.name}</b>
            </button>}
          <button type="button" className="icon-button layer-small" aria-label={(node.visible?'隐藏':'显示')+' '+node.name}
            title={node.visible?'隐藏':'显示'} onClick={()=>action('visibility',[node.id])}>{node.visible?'◉':'○'}</button>
          <button type="button" className="icon-button layer-small" aria-label={(node.locked?'解锁':'锁定')+' '+node.name}
            title={node.locked?'解锁':'锁定'} onClick={()=>action('lock',[node.id])}>{node.locked?'▣':'◇'}</button>
        </div>)}
        {!nodes.length&&<p className="panel-empty">添加图层开始编辑</p>}
      </div>
      <div className="layer-commands" aria-label="图层操作">
        {([['up','↑','上移一层'],['down','↓','下移一层'],['duplicate','▣','复制图层'],['delete','×','删除图层']] as const)
          .map(([value,icon,label])=><button key={value} type="button" className="icon-button" disabled={!ids.length}
            title={label} aria-label={label} onClick={()=>invoke(value,ids)}>{icon}</button>)}
        {ids.length>1&&<span>{ids.length} 个已选</span>}
      </div>
      {menu&&<div role="menu" className="layer-menu" style={{left:menu.x,top:menu.y}} onPointerDown={event=>event.stopPropagation()}>
        {buttons.map(([value,label])=><button type="button" role="menuitem" key={value}
          disabled={value==='rename'&&(menu.ids.length!==1||nodes.find(node=>node.id===menu.ids[0])?.locked)}
          onClick={()=>invoke(value,menu.ids)}>{label}</button>)}
      </div>}
    </>}
  </aside>;
}
