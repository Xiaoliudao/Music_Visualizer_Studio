import {useEffect,useRef,useState} from 'react';
import type {CSSProperties,PointerEvent,ReactNode} from 'react';
import {canvasFrame,sceneHeight,sceneWidth} from './canvas-model.ts';
import type {Point,Rect,SceneLayer} from './canvas-model.ts';
import {angleAround,handlePoint,handles,hitLayer,pickable,resizeLayer,rotationAt,selectionBounds,snappedMove,stageFrame,worldPoint} from './canvas-geometry.ts';
import type {Handle} from './canvas-geometry.ts';
import type {Project} from './project.ts';
import {clamp} from './project.ts';

type Guide={axis:'x'|'y';value:number};
type Gesture={
  pointer:number;kind:'move'|'resize'|'rotate'|'pan';start:Point;client:Point;initial:Project;pan:Point;
  selected:SceneLayer[];bounds:Rect|null;targets:Rect[];handle?:Handle;changed:boolean;clickSelection:string[]|null;
};
type Props={
  project:Project; ids:string[]; choose:(ids:string[])=>void; edit:(value:Project)=>void;
  begin:()=>void;finish:()=>void;cancel:()=>void;tool:'select'|'hand';editable:boolean;
  zoom:number|null;setZoom:(value:number|null)=>void;pan:Point;setPan:(point:Point)=>void;
  snapping:boolean;editText:()=>void;children:ReactNode;
};

export function CanvasViewport({project,ids,choose,edit,begin,finish,cancel,tool,editable,
    zoom,setZoom,pan,setPan,snapping,editText,children}:Props) {
  const host=useRef<HTMLDivElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const gesture=useRef<Gesture|null>(null);
  const raf=useRef(0);
  const pending=useRef<{client:Point;alt:boolean;shift:boolean}|null>(null);
  const [viewport,setViewport]=useState({width:800,height:510});
  const [guides,setGuides]=useState<Guide[]>([]);
  const [dragging,setDragging]=useState(false);
  const selected=project.sceneLayers.filter(node=>ids.includes(node.id)&&node.visible);
  const fit=Math.min(Math.max(1,viewport.width-32)/sceneWidth,Math.max(1,viewport.height-32)/sceneHeight);
  const factor=zoom??fit;

  useEffect(()=>{
    const element=host.current!;
    const observer=new ResizeObserver(([entry])=>setViewport({width:entry.contentRect.width,height:entry.contentRect.height}));
    observer.observe(element);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    const element=host.current!;
    function wheel(e:WheelEvent) {
      if ((!e.ctrlKey&&!e.metaKey)||gesture.current) return;
      e.preventDefault();
      const next=clamp(factor*Math.exp(-e.deltaY*.0015),.1,3);
      const box=element.getBoundingClientRect();
      const point={x:e.clientX-box.left-box.width/2,y:e.clientY-box.top-box.height/2};
      setPan({x:point.x-(point.x-pan.x)*next/factor,y:point.y-(point.y-pan.y)*next/factor});
      setZoom(next);
    }
    element.addEventListener('wheel',wheel,{passive:false});
    return ()=>element.removeEventListener('wheel',wheel);
  },[factor,pan,setPan,setZoom]);
  useEffect(()=>()=>cancelAnimationFrame(raf.current),[]);

  const toScene=(point:Point):Point=>{
    const box=stage.current!.getBoundingClientRect();
    return {x:(point.x-box.left)/factor,y:(point.y-box.top)/factor};
  };
  function pointerDown(event:PointerEvent<HTMLDivElement>) {
    if (event.button!==0&&event.button!==1) return;
    if(!editable && tool==='select' && event.button===0) return;
    const focused=document.activeElement;
    if(focused instanceof HTMLElement && focused!==host.current) focused.blur();
    host.current?.focus({preventScroll:true});
    const client={x:event.clientX,y:event.clientY};
    const point=toScene(client);
    const control=(event.target as HTMLElement).closest<HTMLElement>('[data-canvas-handle]')?.dataset.canvasHandle;
    const panning=tool==='hand'||event.button===1;
    const kind=panning?'pan':control==='rotate'?'rotate':control?'resize':'move';
    let list=selected;
    let selection=ids;
    let clickSelection:string[]|null=null;
    if (kind==='move') {
      const onStage=point.x>=0&&point.x<=sceneWidth&&point.y>=0&&point.y<=sceneHeight;
      let target=onStage?hitLayer(project,point):undefined;
      if (!target && !event.shiftKey) {
        const selectedBackground=selected.find(node=>node.slot==='background');
        if (selectedBackground && onStage && !selectedBackground.locked) {target=selectedBackground;clickSelection=[];}
      }
      selection=event.shiftKey ? (target ? (ids.includes(target.id)?ids.filter(id=>id!==target!.id):[...ids,target.id]):ids)
        : (target?(ids.includes(target.id)?ids:[target.id]):[]);
      if(target && !event.shiftKey && clickSelection===null && selection.length>1) clickSelection=[target.id];
      choose(target?.locked&&clickSelection!==null?clickSelection:selection);
      if(!target || (event.shiftKey && !selection.includes(target.id)) || target.locked) return;
      list=project.sceneLayers.filter(node=>selection.includes(node.id)&&node.visible);
    }
    const moving=list.filter(node=>!node.locked);
    if (kind!=='pan' && (!moving.length||(kind!=='move'&&moving.length!==1))) return;
    if(kind!=='pan') begin();
    const targets=[stageFrame,...project.sceneLayers.filter(node=>pickable(node)&&node.slot!=='hudFrame'&&node.slot!=='background'&&
      !selection.includes(node.id)).map(node=>selectionBounds(project,[node])!)];
    gesture.current={pointer:event.pointerId,kind,start:point,client,initial:project,pan,selected:moving,
      bounds:selectionBounds(project,moving),targets,handle:control as Handle|undefined,changed:false,clickSelection};
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    event.preventDefault();
  }
  function apply() {
    raf.current=0;
    const input=pending.current;
    const active=gesture.current;
    if(!input||!active) return;
    pending.current=null;
    if(!active.changed && Math.hypot(input.client.x-active.client.x,input.client.y-active.client.y)<2) return;
    active.changed=true;
    if (active.kind==='pan') {
      setPan({x:active.pan.x+input.client.x-active.client.x,y:active.pan.y+input.client.y-active.client.y});
      return;
    }
    const point=toScene(input.client);
    const delta={x:point.x-active.start.x,y:point.y-active.start.y};
    const sn=snapping&&!input.alt;
    const adjusted=active.kind==='move'&&sn ? snappedMove(active.targets,active.bounds!,delta,7/factor):{move:delta,guides:[]};
    setGuides(adjusted.guides);
    edit({...active.initial,sceneLayers:active.initial.sceneLayers.map(node=>{
      if(!active.selected.includes(node)) return node;
      const frame=canvasFrame(active.initial,node);
      if(active.kind==='resize') return {...node,frame:resizeLayer(node,frame,active.handle!,delta,node.keepRatio||input.shift)};
      if(active.kind==='rotate') {
        const pivot=worldPoint(node,frame,node.origin);
        return {...node,rotation:rotationAt(node.rotation+angleAround(pivot,point)-angleAround(pivot,active.start),sn,input.shift)};
      }
      return {...node,frame:{...frame,x:clamp(frame.x+adjusted.move.x,-7680,7680),y:clamp(frame.y+adjusted.move.y,-4320,4320)}};
    })});
  }
  function pointerMove(event:globalThis.PointerEvent) {
    if(gesture.current?.pointer!==event.pointerId) return;
    pending.current={client:{x:event.clientX,y:event.clientY},alt:event.altKey,shift:event.shiftKey};
    if(!raf.current) raf.current=requestAnimationFrame(apply);
  }
  function release(pointer:number,aborted=false) {
    const active=gesture.current;
    if(active?.pointer!==pointer) return;
    if(raf.current) cancelAnimationFrame(raf.current);
    if(!aborted) apply();
    raf.current=0;
    gesture.current=null;
    pending.current=null;
    setGuides([]);
    setDragging(false);
    if(active.kind!=='pan') {
      if(aborted) cancel();
      else {finish();if(!active.changed&&active.clickSelection!==null) choose(active.clickSelection);}
    }
    else if(aborted) setPan(active.pan);
  }
  const pointerCallbacks=useRef({pointerMove,release});
  pointerCallbacks.current={pointerMove,release};
  useEffect(()=>{
    const move=(event:globalThis.PointerEvent)=>pointerCallbacks.current.pointerMove(event);
    const up=(event:globalThis.PointerEvent)=>pointerCallbacks.current.release(event.pointerId);
    const abort=(event:globalThis.PointerEvent)=>pointerCallbacks.current.release(event.pointerId,true);
    const blur=()=>{if(gesture.current) pointerCallbacks.current.release(gesture.current.pointer,true);};
    window.addEventListener('pointermove',move);
    window.addEventListener('pointerup',up);
    window.addEventListener('pointercancel',abort);
    window.addEventListener('blur',blur);
    return ()=>{
      window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);
      window.removeEventListener('pointercancel',abort);window.removeEventListener('blur',blur);
    };
  },[]);
  function outline(node:SceneLayer) {
    const frame=canvasFrame(project,node);
    const anchor=worldPoint(node,frame,{x:0,y:0});
    const style:CSSProperties={left:anchor.x*factor,top:anchor.y*factor,width:frame.width*node.scale*factor,
      height:frame.height*node.scale*factor,transform:'rotate('+node.rotation+'deg)',transformOrigin:'0 0'};
    return <div className={'canvas-selection'+(node.locked?' locked':'')} key={node.id} style={style}>
      {selected.length===1 && !node.locked && tool==='select' && <>
        {handles.map(handle=><button key={handle} type="button" aria-label={'缩放 '+handle} tabIndex={-1}
          className={'canvas-handle '+handle} data-canvas-handle={handle}/>)}
        <i className="rotation-stem"/>
        <button type="button" tabIndex={-1} className="canvas-handle rotation" aria-label="旋转图层" data-canvas-handle="rotate"/>
      </>}
    </div>;
  }

  return <div ref={host} className={'canvas-viewport '+tool+(dragging?' dragging':'')} aria-label="自由画布" tabIndex={0}
    onDoubleClick={tool==='select'&&editable?editText:undefined}
    onPointerDown={pointerDown}>
    <div ref={stage} className="canvas-space" style={{width:sceneWidth*factor,height:sceneHeight*factor,
      left:'calc(50% + '+pan.x+'px)',top:'calc(50% + '+pan.y+'px)'}}>
      {children}
      {editable && <div className="canvas-overlay" aria-label="画布编辑辅助层">
        {selected.map(outline)}
        {guides.map(({axis,value})=><i key={axis} className={'canvas-guide '+axis} style={{[axis==='x'?'left':'top']:value*factor}}/>)}
      </div>}
    </div>
  </div>;
}

