import {Numeric} from './LayerInspector.tsx';
import {lyricDesign,lyricEasings,lyricLayouts,lyricMotions} from './lyrics-design.ts';
import type {LyricDesign} from './lyrics-design.ts';

export function LyricStylePanel({design,change}:{design?:LyricDesign;change:(design:LyricDesign|undefined)=>void}) {
  const active=design??lyricDesign();
  const update=(patch:Partial<LyricDesign>)=>change({...active,...patch});
  const num=(key:'gap'|'lineHeight'|'boxWidth'|'mask'|'stroke'|'shadow'|'enter'|'exit'|'travel',label:string,
    min:number,max:number,step:number)=><Numeric label={label} value={active[key]} min={min} max={max} step={step}
    onChange={n=>update({[key]:n})}/>;
  const select=(label:string,value:string,values:Record<string,string>,onChange:(value:string)=>void)=><label className="control-row">
    <span>{label}</span><select value={value} onChange={event=>onChange(event.target.value)}>
      {Object.entries(values).map(([key,name])=><option value={key} key={key}>{name}</option>)}</select></label>;
  const color=(label:string,value:string,change:(value:string)=>void)=><label className="control-row">
    <span>{label}</span><input type="color" value={value} onChange={event=>change(event.target.value)}/></label>;
  return <>
    {select('歌词样式',design?.layout??'legacy',{legacy:'原版双语',...lyricLayouts},
      value=>change(value==='legacy'?undefined:lyricDesign(value as LyricDesign['layout'])))}
    {design&&<>
      {select('歌词动画',active.motion,lyricMotions,value=>update({motion:value as LyricDesign['motion']}))}
      {select('文字对齐',active.align,{left:'左对齐',center:'居中',right:'右对齐'},value=>update({align:value as LyricDesign['align']}))}
      <label className="confirm"><input type="checkbox" checked={active.wrap} onChange={event=>update({wrap:event.target.checked})}/>自动换行</label>
      <div className="transform-grid">{num('boxWidth','默认宽度',180,1800,1)}{num('gap','段间距',0,80,1)}
        {num('lineHeight','行高',1,2.5,.05)}{num('mask','底板不透明度',0,1,.01)}</div>
      {active.mask>0&&color('底板颜色',active.maskColor,value=>update({maskColor:value}))}
      {(['main','translation','reading'] as const).map((key,index)=>{
        const spec=active[key];
        const patch=(fields:Partial<LyricDesign['main']>)=>update({[key]:{...spec,...fields}});
        return <details className="visual-advanced" key={key}><summary>{['原文','翻译','罗马音或注音'][index]}</summary>
          <label className="confirm"><input type="checkbox" checked={spec.visible} onChange={event=>patch({visible:event.target.checked})}/>显示此行</label>
          {select('字体',spec.font,{inherit:'跟随图层',serif:'明朝 / 宋体',sans:'黑体',mono:'等宽',display:'标题字体'},value=>patch({font:value as typeof spec.font}))}
          <div className="transform-grid">
            <Numeric label="字号" value={spec.size} min={10} max={180} onChange={size=>patch({size})}/>
            <Numeric label="字重" value={spec.weight} min={100} max={900} step={100} onChange={weight=>patch({weight})}/>
            <Numeric label="字间距" value={spec.spacing} min={-3} max={28} step={.1} onChange={spacing=>patch({spacing})}/>
          </div>
          {color('颜色',spec.color,value=>patch({color:value}))}
          <label className="confirm"><input type="checkbox" checked={!!spec.gradient}
            onChange={event=>patch({gradient:event.target.checked?'#f39c87':''})}/>渐变</label>
          {spec.gradient&&color('渐变末色',spec.gradient,value=>patch({gradient:value}))}
        </details>;
      })}
      <details className="visual-advanced"><summary>动画与特效参数</summary>
        <div className="transform-grid">
          {num('stroke','描边宽度',0,12,.1)}{num('shadow','阴影半径',0,65,1)}
          {num('enter','入场秒数',0,3,.01)}{num('exit','退场秒数',0,3,.01)}{num('travel','动画幅度',0,180,1)}
        </div>
        {active.stroke>0&&color('描边',active.strokeColor,value=>update({strokeColor:value}))}
        {active.shadow>0&&color('阴影颜色',active.shadowColor,value=>update({shadowColor:value}))}
        {select('动画缓动',active.easing,lyricEasings,value=>update({easing:value as LyricDesign['easing']}))}
        {(active.motion==='typing'||active.motion==='karaoke')&&<label className="confirm">
          <input type="checkbox" checked={active.estimate} onChange={event=>update({estimate:event.target.checked})}/>
          缺少逐词时间戳时按整句均匀推进（估算）</label>}
        {active.motion==='karaoke'&&<>
          {color('高亮色',active.activeColor,value=>update({activeColor:value}))}
          {color('未演唱颜色',active.inactiveColor,value=>update({inactiveColor:value}))}
        </>}
      </details>
    </>}
  </>;
}

