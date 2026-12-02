import {useState} from 'react';
import type {ReactNode} from 'react';
import {canvasFrame,sceneHeight,sceneWidth,typeLabels} from './canvas-model.ts';
import type {LayerStyle,Rect,SceneLayer} from './canvas-model.ts';
import {fixedRatio} from './canvas-geometry.ts';
import type {Alignment} from './canvas-geometry.ts';
import {clamp} from './project.ts';
import type {Project} from './project.ts';

const alignments:[Alignment,string,string][]=[
  ['left','左对齐','⊣'],['center','水平居中','↔'],['right','右对齐','⊢'],
  ['top','顶对齐','⊥'],['middle','垂直居中','↕'],['bottom','底对齐','⊤'],
];
type Props={project:Project;nodes:SceneLayer[];patch:(id:string,changes:Partial<SceneLayer>)=>void;
  align:(direction:Alignment)=>void;details:(node:SceneLayer)=>ReactNode;styleChoice?:(node:SceneLayer)=>ReactNode};
export function LayerInspector({project,nodes,patch,align,details,styleChoice}:Props) {
  const node=nodes.length===1?nodes[0]:null;
  if(!nodes.length) return <div className="panel-empty">在画布或图层列表中选中元素。</div>;
  const editable=nodes.some(item=>!item.locked&&item.visible);
  const alignment=<div className="inspector-align" aria-label="对齐">
    {alignments.map(([value,label,icon])=><button key={value} type="button" className="icon-button"
      aria-label={label} title={label} disabled={!editable} onClick={()=>align(value)}>{icon}</button>)}
  </div>;
  if(!node) return <div className="layer-inspector"><h2>已选 {nodes.length} 个图层</h2>{alignment}</div>;
  const rect=canvasFrame(project,node);
  function frame(key:keyof Rect,value:number) {
    const item=node!;
    const next={...rect,[key]:value};
    if((key==='width'||key==='height')&&(item.keepRatio||fixedRatio(item))) {
      const ratio=fixedRatio(item)?1:rect.width/rect.height;
      next.width=clamp(key==='width'?value:value*ratio,Math.max(8,8*ratio),Math.min(7680,4320*ratio));
      next.height=next.width/ratio;
    }
    patch(item.id,{frame:next});
  }
  const explicit=Boolean(node.frame)||!node.slot;
  const reset=()=>patch(node.id,{rotation:0,scale:1,opacity:1,origin:{x:.5,y:.5},
    frame:node.slot?null:{...rect,x:(sceneWidth-rect.width)/2,y:(sceneHeight-rect.height)/2}});
  return <div className="layer-inspector">
    <div className="inspector-selection"><h2>{node.name}</h2><small>{node.locked?'已锁定':typeLabels[node.type]}</small></div>
    {alignment}
    <fieldset disabled={node.locked}>
      {styleChoice?.(node)}
      <h3>变换</h3>
      <div className="transform-grid">
        <Numeric label="X" value={rect.x} min={-7680} max={7680} onChange={n=>frame('x',n)}/>
        <Numeric label="Y" value={rect.y} min={-4320} max={4320} onChange={n=>frame('y',n)}/>
        <Numeric label="宽度" value={rect.width} min={8} max={7680} onChange={n=>frame('width',n)}/>
        <Numeric label="高度" value={rect.height} min={8} max={4320} onChange={n=>frame('height',n)}/>
        <Numeric label="旋转 °" value={node.rotation} min={-180} max={180} onChange={n=>patch(node.id,{rotation:n})}/>
        <Numeric label="缩放 %" value={node.scale*100} min={5} max={1200} onChange={n=>patch(node.id,{scale:n/100})}/>
        <Numeric label="不透明度 %" value={node.opacity*100} min={0} max={100} onChange={n=>patch(node.id,{opacity:n/100})}/>
        <label className="ratio-control"><input type="checkbox" checked={node.keepRatio||fixedRatio(node)} disabled={fixedRatio(node)}
          onChange={event=>patch(node.id,{keepRatio:event.target.checked})}/>锁定宽高比</label>
      </div>
      <div className="transform-footer">
        <label><span>变换原点</span><select value={node.origin.x+','+node.origin.y} onChange={event=>{
          const [x,y]=event.target.value.split(',').map(Number);patch(node.id,{origin:{x,y}});
        }}>
          <option value="0.5,0.5">居中</option><option value="0,0">左上</option><option value="1,0">右上</option>
          <option value="0,1">左下</option><option value="1,1">右下</option>
          {!['0.5,0.5','0,0','1,0','0,1','1,1'].includes(node.origin.x+','+node.origin.y)&&<option value={node.origin.x+','+node.origin.y}>自定义</option>}
        </select></label>
        <button type="button" className="compact" onClick={()=>patch(node.id,{rotation:0})}>角度归零</button>
        <button type="button" className="compact" onClick={reset}>重置变换</button>
      </div>
      {(node.slot==='background'||node.type==='effect')&&!explicit&&<small className="inspector-note">可在图层列表中选择后调整整幅效果。</small>}
      {details(node)}
    </fieldset>
  </div>;
}
export function Numeric({label,value,min,max,step=1,onChange}:{
  label:string;value:number;min:number;max:number;step?:number;onChange:(value:number)=>void;
}) {
  const [draft,setDraft]=useState<string|null>(null);
  const rounded=String(Number(value.toFixed(2)));
  return <label className="number-field"><span>{label}</span><input type="number" value={draft??rounded} min={min} max={max} step={step}
    onFocus={()=>setDraft(rounded)} onBlur={event=>{
      const n=event.currentTarget.valueAsNumber;
      if(Number.isFinite(n)&&n!==value) onChange(clamp(n,min,max));
      setDraft(null);
    }}
    onChange={event=>{
      setDraft(event.target.value);
      const n=event.target.valueAsNumber;
      if(Number.isFinite(n)&&n>=min&&n<=max&&n!==value) onChange(n);
    }}/></label>;
}

type StyleProps={node:SceneLayer;patch:(style:LayerStyle)=>void};
export function Appearance({node,patch}:StyleProps) {
  const s=node.style;
  const number=(key:keyof LayerStyle,label:string,value:number,min:number,max:number,step?:number)=>
    <Numeric label={label} value={(s[key] as number|undefined)??value} min={min} max={max} step={step} onChange={n=>patch({[key]:n})}/>;
  const color=(key:keyof LayerStyle,label:string,value:string)=><label className="control-row"><span>{label}</span>
    <input type="color" value={(s[key] as string||value)==='transparent'?'#000000':s[key] as string||value}
      onChange={event=>patch({[key]:event.target.value})}/></label>;
  const choice=(key:keyof LayerStyle,label:string,value:string,options:[string,string][])=>
    <label className="control-row"><span>{label}</span><select value={(s[key] as string|undefined)??value}
      onChange={event=>patch({[key]:event.target.value})}>{options.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>;
  const text=(key:keyof LayerStyle,label:string)=><label className="control-row"><span>{label}</span><input type="text"
    value={(s[key] as string|undefined)??''} onChange={event=>patch({[key]:event.target.value})}/></label>;
  const toggle=(key:keyof LayerStyle,label:string,value:boolean)=><label className="confirm">
    <input type="checkbox" checked={(s[key] as boolean|undefined)??value} onChange={event=>patch({[key]:event.target.checked})}/>{label}</label>;
  const align=()=>choice('align','对齐','left',[['left','左对齐'],['center','居中'],['right','右对齐']]);
  const shadow=()=> <>{color('shadowColor','阴影颜色','#170e14')}{number('shadow','阴影模糊',0,0,120)}</>;
  const stroke=()=> <>{color('stroke','描边颜色','#402730')}{number('strokeWidth','描边宽度',node.style.shape==='line'?4:0,0,80,.5)}</>;
  if(node.type==='text'&&!node.slot) return <>
    <h3>文字</h3>
    <label className="cue-editor"><span>内容</span><textarea data-layer-text rows={4} value={s.text??''}
      onChange={event=>patch({text:event.target.value})}/></label>
    {choice('font','字体','sans',[['sans','黑体'],['serif','明朝体 / 宋体'],['display','Georgia'],['mono','等宽']])}
    <div className="transform-grid">{number('fontSize','字号',60,8,500)}{number('weight','字重',500,100,900,100)}
      {number('letterSpacing','字间距',0,-10,80,.1)}{number('lineHeight','行高',1.18,.6,4,.05)}</div>
    {color('color','文字颜色','#fff0da')}{align()}{stroke()}{shadow()}
  </>;
  if(node.type==='image'||node.type==='cover') return <>
    <h3>图片样式</h3>
    {choice('fit','填充方式','cover',[['cover','裁切填满'],['contain','完整适应'],['fill','拉伸']])}
    {number('radius','圆角',0,0,1920)}{stroke()}{shadow()}
  </>;
  if(node.type==='shape'&&!node.slot) return <>
    <h3>形状</h3>
    {choice('shape','类型','rectangle',[['rectangle','矩形'],['circle','圆形'],['ellipse','椭圆'],['line','直线']])}
    {color('fill','填充','#b76e58')}<label className="confirm"><input type="checkbox" checked={s.fill==='transparent'}
      onChange={event=>patch({fill:event.target.checked?'transparent':'#b76e58'})}/>无填充</label>
    {number('radius','圆角',0,0,1920)}{stroke()}
  </>;
  if(node.type==='vinyl') return <>
    <h3>唱片样式</h3>{color('discColor','唱片颜色','#1b1718')}
    {text('subtitle','标签副标题')}{text('label','中心标签')}{text('caption','标签说明')}
    {toggle('grooves','显示唱片纹理',true)}{toggle('reflections','显示反光',true)}
  </>;

  if(node.type==='lyrics') return <>
    <h3>歌词排版</h3>{color('lyricsColor','主歌词颜色','#fff0da')}{color('translationColor','副歌词颜色','#f0bea3')}
    {number('lyricGap','主副间距',8,0,150)}{align()}
  </>;
  return null;
}

