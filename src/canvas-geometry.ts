import {canvasFrame,sceneHeight,sceneWidth} from './canvas-model.ts';
import type {Point,Rect,SceneLayer} from './canvas-model.ts';
import {clamp} from './project.ts';
import type {Project} from './project.ts';

export const handles=['nw','n','ne','e','se','s','sw','w'] as const;
export type Handle=(typeof handles)[number];
export const handlePoint:Record<Handle,Point>={
  nw:{x:0,y:0},n:{x:.5,y:0},ne:{x:1,y:0},e:{x:1,y:.5},
  se:{x:1,y:1},s:{x:.5,y:1},sw:{x:0,y:1},w:{x:0,y:.5},
};
const rotate=(point:Point,degrees:number):Point=>{
  const angle=degrees*Math.PI/180;
  const cosine=Math.cos(angle),sine=Math.sin(angle);
  return {x:point.x*cosine-point.y*sine,y:point.x*sine+point.y*cosine};
};
export const fixedRatio=(node:SceneLayer)=>node.type==='vinyl'||node.style.shape==='circle';
export function worldPoint(node:SceneLayer,frame:Rect,point:Point):Point {
  const pivot={x:frame.width*node.origin.x,y:frame.height*node.origin.y};
  const p=rotate({x:(point.x*frame.width-pivot.x)*node.scale,y:(point.y*frame.height-pivot.y)*node.scale},node.rotation);
  return {x:frame.x+pivot.x+p.x,y:frame.y+pivot.y+p.y};
}
function localPoint(node:SceneLayer,frame:Rect,point:Point):Point {
  const center=worldPoint(node,frame,node.origin);
  const p=rotate({x:point.x-center.x,y:point.y-center.y},-node.rotation);
  return {x:p.x/node.scale+frame.width*node.origin.x,y:p.y/node.scale+frame.height*node.origin.y};
}
export function selectionBounds(project:Project,nodes:SceneLayer[]):Rect|null {
  const points=nodes.flatMap(node=>{
    const frame=canvasFrame(project,node);
    return (['nw','ne','se','sw'] as const).map(handle=>worldPoint(node,frame,handlePoint[handle]));
  });
  if(!points.length) return null;
  const x=Math.min(...points.map(p=>p.x)),y=Math.min(...points.map(p=>p.y));
  return {x,y,width:Math.max(...points.map(p=>p.x))-x,height:Math.max(...points.map(p=>p.y))-y};
}
export function pickable(node:SceneLayer) {
  return node.visible && node.opacity>0 && node.type!=='effect';
}
export function hitLayer(project:Project,point:Point) {
  return project.sceneLayers.slice().reverse().find(node=>{
    if (!pickable(node)) return false;
    const rect=canvasFrame(project,node);
    const p=localPoint(node,rect,point);
    if (p.x<0||p.y<0||p.x>rect.width||p.y>rect.height) return false;
    if (node.slot==='background') return Boolean(node.frame);
    if (node.slot==='hudFrame') return Math.min(p.x,p.y,rect.width-p.x,rect.height-p.y)<=13;
    if (node.type==='vinyl'||node.style.shape==='ellipse'||node.style.shape==='circle') {
      return (2*p.x/rect.width-1)**2+(2*p.y/rect.height-1)**2<=1;
    }
    if(node.style.shape==='line') return Math.abs(p.y-rect.height/2)<=Math.max(8,(node.style.strokeWidth??4)/2);
    return true;
  });
}

export function resizeLayer(node:SceneLayer,frame:Rect,handle:Handle,delta:Point,keep:boolean):Rect {
  const point=handlePoint[handle];
  const local=rotate({x:delta.x/node.scale,y:delta.y/node.scale},-node.rotation);
  let width=clamp(frame.width+(point.x===.5?0:(point.x===1?local.x:-local.x)),8,7680);
  let height=clamp(frame.height+(point.y===.5?0:(point.y===1?local.y:-local.y)),8,4320);
  if (keep || fixedRatio(node)) {
    const ratio=fixedRatio(node)?1:frame.width/frame.height;
    const changeWidth=point.y===.5||(point.x!==.5&&Math.abs(width/frame.width-1)>=Math.abs(height/frame.height-1));
    const widthTarget=changeWidth?width:height*ratio;
    width=clamp(widthTarget,Math.max(8,8*ratio),Math.min(7680,4320*ratio));
    height=width/ratio;
  }
  const anchor={x:1-point.x,y:1-point.y};
  const from=worldPoint(node,frame,anchor);
  const to=worldPoint(node,{x:0,y:0,width,height},anchor);
  return {x:clamp(from.x-to.x,-7680,7680),y:clamp(from.y-to.y,-4320,4320),width,height};
}
export function angleAround(center:Point,point:Point) {
  return Math.atan2(point.y-center.y,point.x-center.x)*180/Math.PI;
}
export function rotationAt(value:number,snap:boolean,force:boolean) {
  const normalized=((value+180)%360+360)%360-180;
  const target=Math.round(normalized/15)*15;
  return snap&&(force||Math.abs(normalized-target)<3)?target:normalized;
}
const positions=(rect:Rect,axis:'x'|'y')=>{
  const start=rect[axis],length=axis==='x'?rect.width:rect.height;
  return [start,start+length/2,start+length];
};
export const stageFrame={x:0,y:0,width:sceneWidth,height:sceneHeight};
export function snappedMove(targets:Rect[],bounds:Rect,delta:Point,tolerance:number) {
  const move={...delta};
  const guides:{axis:'x'|'y';value:number}[]=[];
  for(const axis of ['x','y'] as const) {
    let closest=tolerance;
    let match:number|null=null;
    let correction=0;
    for(const rect of targets) for(const target of positions(rect,axis)) for(const point of positions(bounds,axis)) {
      const distance=target-point-delta[axis];
      if(Math.abs(distance)<=closest) {closest=Math.abs(distance);match=target;correction=distance;}
    }
    if(match!==null) {move[axis]+=correction;guides.push({axis,value:match});}
  }
  return {move,guides};
}
export type Alignment='left'|'center'|'right'|'top'|'middle'|'bottom';
export function alignLayers(project:Project,ids:string[],alignment:Alignment):Project {
  const nodes=project.sceneLayers.filter(node=>ids.includes(node.id)&&!node.locked&&node.visible);
  if(!nodes.length) return project;
  const target=nodes.length>1?selectionBounds(project,nodes)!:stageFrame;
  const horizontal=alignment==='left'||alignment==='center'||alignment==='right';
  const axis=horizontal?'x':'y';
  const index=alignment==='left'||alignment==='top'?0:alignment==='center'||alignment==='middle'?1:2;
  return {...project,sceneLayers:project.sceneLayers.map(node=>{
    if(!nodes.includes(node)) return node;
    const rect=canvasFrame(project,node);
    const bounds=selectionBounds(project,[node])!;
    const delta=positions(target,axis)[index]-positions(bounds,axis)[index];
    const limit=axis==='x'?7680:4320;
    return Math.abs(delta)<.01?node:{...node,frame:{...rect,[axis]:clamp(rect[axis]+delta,-limit,limit)}};
  })};
}

