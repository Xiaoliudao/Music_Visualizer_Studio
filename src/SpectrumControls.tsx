import {useEffect,useRef} from 'react';
import {Numeric} from './LayerInspector.tsx';
import {driveLabels,isLegacyStyle,optionChoices,responsePresets,visualDefaults,visualNumbers,visualStyles} from './spectrum-model.ts';
import type {Drive,SpectrumSettings,VisualOptions,VisualStyle} from './spectrum-model.ts';
import type {LayerStyle} from './canvas-model.ts';

const icons:Record<VisualStyle,string>={
  bars:'M20 72V52 M33 72V40 M46 72V49 M59 72V19 M72 72V29 M85 72V46 M98 72V58',
  mirror:'M20 53V43 M33 60V36 M46 56V40 M59 72V24 M72 66V30 M85 57V39 M98 53V43',
  line:'M12 65 25 51 38 57 49 35 62 48 74 20 87 44 106 56',
  dots:'M20 62h.1 M33 50h.1 M46 56h.1 M59 22h.1 M72 38h.1 M85 49h.1 M98 58h.1',
  radial:'M60 18V26 M78 24 73 30 M92 38 81 42 M94 50H81 M86 68 77 63 M77 76 71 68 M60 77V71 M41 75 49 67 M30 65 40 60 M42 50H33 M39 38 43 41 M47 30 42 23',
  circular:'M59 19 C72 16 74 29 94 34S103 63 90 68 77 76 61 72 43 83 32 62 17 37 40 32 42 22 59 19Z',
  waveform:'M9 49h10l3-9 3 20 4-37 4 53 5-64 4 75 5-54 3 39 4-29 3 9 8 0 4-17 4 33 4-47 5 58 5-46 5 31 6-17h12',
  led:'M18 67h6m7 0h6m7 0h6m7 0h6m7 0h6m7 0h6m7 0h6 M31 58h6m7 0h6m7 0h6m7 0h6m7 0h6 M31 49h6m13 0h-6m13 0h6m7 0h6m7 0h6 M44 40h6m7 0h6m7 0h6 M57 31h6m7 0h6 M57 22h6',
  arc:'M29 62 22 56 M33 52 24 38 M41 43 34 27 M51 39 48 19 M61 38 61 27 M72 39 75 21 M81 44 91 28 M89 52 99 43 M94 62 102 58',
  pulse:'M12 46a48 31 0 1 0 96 0a48 31 0 1 0-96 0 M25 46a35 22 0 1 0 70 0a35 22 0 1 0-70 0 M40 46a20 13 0 1 0 40 0a20 13 0 1 0-40 0',
  meter:'M12 66 A28 28 0 0 1 59 66 M62 66 A28 28 0 0 1 109 66 M35 66 44 42 M86 66 72 55',
};

export function SpectrumPicker({selected,onChoose,onClose}:{selected?:VisualStyle;onChoose:(s:VisualStyle)=>void;onClose:()=>void}) {
  const modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{modal.current?.showModal();},[]);
  return <dialog ref={modal} className="spectrum-picker" aria-labelledby="spectrum-picker-title"
    onCancel={event=>{event.preventDefault();onClose();}} onClick={event=>{if(event.target===event.currentTarget) onClose();}}>
    <div className="spectrum-picker-body">
      <header><div><h2 id="spectrum-picker-title">{selected?'切换可视化样式':'添加音频可视化'}</h2>
        <p>{selected?'保留图层的位置、尺寸和颜色。':'选择一种样式添加到自由画布。'}</p></div>
        <button type="button" className="icon-button" aria-label="关闭样式选择" onClick={onClose}>×</button></header>
      <div className="spectrum-style-grid">
        {(Object.keys(visualStyles) as VisualStyle[]).map(type=><button key={type} type="button" data-spectrum-type={type}
          aria-pressed={selected===type} onClick={()=>onChoose(type)}>
          <svg viewBox="0 0 120 88" aria-hidden="true">
            <path className="preset-axis" d="M9 73H111M9 46H111M9 19H111"/>
            <path className="preset-shape" d={icons[type]} strokeWidth={type==='dots'?6:type==='bars'||type==='mirror'?4:2.1}/>
          </svg>
          <strong>{visualStyles[type].name}</strong><small>{visualStyles[type].description}</small>
        </button>)}
      </div>
    </div>
  </dialog>;
}

type Basic={count?:number;gain?:number;smoothing?:number;color?:string;thickness?:number};
type Props={s:SpectrumSettings;style:LayerStyle;
  patch:(basic:Basic,visual?:Partial<VisualOptions>,frequency?:Pick<LayerStyle,'minHz'|'maxHz'>)=>void;
  extraStatus?:string};
export function SpectrumControls({s,style,patch,extraStatus}:Props) {
  const t=s.type;
  const o=s.visual??visualDefaults(t);
  const wave=t==='waveform',meter=t==='meter',pulse=t==='pulse',led=t==='led';
  const circular=t==='circular',rays=t==='radial'||t==='arc',polar=rays||circular;
  const allowsSpacing=!wave&&!meter&&!pulse&&!circular&&t!=='line';
  const showsStroke=!['bars','mirror','dots','led'].includes(t)||o.hold>0;
  const drives=Object.keys(driveLabels).filter(value=>value!=='pcm'&&(!pulse||value!=='fft')) as Drive[];
  const fft=o.driver==='fft'&&!meter&&!wave&&!pulse;
  const minHz=style.minHz??38,maxHz=style.maxHz??11500;
  const num=(key:keyof typeof visualNumbers,label:string,step?:number)=>{
    const [,min,max]=visualNumbers[key];
    return <Numeric key={key} label={label} value={o[key]} min={min} max={max} step={step}
      onChange={value=>patch({},{[key]:value})}/>;
  };
  const choose=<K extends keyof typeof optionChoices>(key:K,label:string,items:Record<string,string>)=>
    <label className="control-row"><span>{label}</span><select value={o[key]} onChange={event=>patch({},{[key]:event.target.value})}>
      {Object.entries(items).map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select></label>;
  const color=(label:string,value:string,change:(color:string)=>void)=>
    <label className="control-row"><span>{label}</span><input type="color" value={value} onChange={event=>change(event.target.value)}/></label>;
  const check=(key:'fill'|'closed'|'mirrorY',label:string)=><label className="confirm">
    <input type="checkbox" checked={o[key]} onChange={event=>patch({},{[key]:event.target.checked})}/>{label}
  </label>;
  function preset(key:keyof typeof responsePresets) {
    const value=responsePresets[key];
    const driver=pulse?('driver' in value?value.driver:'rms'):'fft';
    patch({gain:value.gain,smoothing:value.smoothing},{attack:value.attack,release:value.release,hold:value.hold,driver},
      {minHz:fft||!pulse?value.from:undefined,maxHz:fft||!pulse?value.to:undefined});
  }
  return <>
    <h3>外观</h3>
    {color('主色',s.color,value=>patch({color:value}))}
    {choose('paint','配色',{solid:'单色',duo:'双色渐变',trio:'三色渐变'})}
    {o.paint!=='solid'&&color('渐变色 2',o.color2,value=>patch({},{color2:value}))}
    {o.paint==='trio'&&color('渐变色 3',o.color3,value=>patch({},{color3:value}))}
    {(led||meter||wave)&&color(led?'未点亮颜色':'底线颜色',o.idle,value=>patch({},{idle:value}))}
    {!pulse&&!meter&&<Numeric label={wave?'路径采样点':led?'LED 列数':'元素数量'} value={s.count}
      min={s.visual?8:12} max={192} onChange={count=>patch({count},(!s.visual&&count>96)?{}:undefined)}/>}
    {showsStroke&&num('stroke',meter?'刻度及指针宽度':'描边宽度',.1)}
    {allowsSpacing&&<Numeric label="元素宽度比例" value={s.thickness} min={.12} max={1} step={.01}
      onChange={thickness=>patch({thickness},s.visual?{}:undefined)}/>}
    <div className="transform-grid">
      {allowsSpacing&&num('gap','元素间距比例',.01)}
      {((allowsSpacing&&t!=='dots')||(meter&&o.meterMode==='bars'))&&(!led||o.cells==='rect')&&num('rounding','圆角',.5)}
      {led&&num('rows','LED 行数')}
      {pulse&&num('rings','光环数量')}
      {polar||pulse?num('radius',circular?'内半径比例':'半径比例',.01):null}
      {circular&&num('outer','外半径比例',.01)}
      {(polar||pulse)&&num('depth','形变强度',.01)}
      {wave&&num('windowMs','窗口 ms')}
      {pulse&&num('fade','层间衰减',.01)}
    </div>
    {wave&&choose('waveMode','波形模式',{trace:'连续波形',mirror:'上下镜像',peaks:'峰值包络'})}
    {led&&choose('cells','灯珠形状',{rect:'矩形',dot:'圆点'})}
    {rays&&choose('extension','延伸方向',{out:'向外',in:'向内',both:'双向'})}
    {meter&&choose('meterMode','电平表外观',{bars:'双声道条形',needle:'复古指针'})}
    {meter&&<small className="inspector-note">左右声道独立 RMS · 相对满幅显示 · 视觉电平表</small>}
    {extraStatus&&<p className="visual-data-status" role="status">{extraStatus}</p>}
    <h3>音频响应</h3>
    {!wave&&!meter&&choose('driver','驱动数据',Object.fromEntries(drives.map(key=>[key,driveLabels[key]])))}
    {wave&&<small className="inspector-note">使用真实 PCM 时域采样窗口</small>}
    {!wave&&<label className="control-row"><span>响应预设</span><select value="" onChange={event=>{
      const key=event.target.value as keyof typeof responsePresets;if(key) preset(key);
    }}><option value="">选择预设</option>{Object.entries(responsePresets).map(([key,value])=><option key={key} value={key}
      disabled={meter&&(key==='bass'||key==='voice'||key==='treble')}>{value.label}</option>)}</select></label>}
    <div className="transform-grid">
      <Numeric label={wave?'振幅增益':'增益 Gain'} value={s.gain} min={.1} max={3.5} step={.05} onChange={gain=>patch({gain})}/>
      <Numeric label="平滑" value={s.smoothing} min={0} max={.95} step={.01} onChange={smoothing=>patch({smoothing})}/>
      {fft&&<><Numeric label="最低 Hz" value={minHz} min={38} max={Math.min(11000,maxHz-1)}
        onChange={value=>patch({},undefined,{minHz:value,maxHz})}/>
      <Numeric label="最高 Hz" value={maxHz} min={Math.max(39,minHz+1)} max={11500}
        onChange={value=>patch({},undefined,{minHz,maxHz:value})}/></>}
    </div>
    {fft&&s.count>96&&<small className="inspector-note">超过 96 个显示元素时使用插值。分析仍为 96 个频段。</small>}
    <details className="visual-advanced"><summary>高级参数</summary>
      <div className="transform-grid">
        {polar&&num('from','起始角度 °')}
        {polar&&num('sweep','角度跨度 °')}
        {t==='arc'&&<Numeric label="结束角度 °" value={o.from+(o.mirrorY?-o.sweep:o.sweep)}
          min={o.from+(o.mirrorY?-360:5)} max={o.from+(o.mirrorY?-5:360)}
          onChange={end=>patch({},{sweep:Math.abs(end-o.from)})}/>}
        {polar&&num('spin','自转速度 °/s')}
        {(circular||wave||t==='line')&&num('curve','几何曲线平滑',.01)}
        {num('shadow','阴影',.5)}{num('glow','光晕',.5)}
        {!wave&&<>
          {num('attack','Attack ms')}{num('release','Release ms')}
          {num('floor','最小振幅',.01)}{num('ceiling','最大振幅',.01)}
          {num('range','动态范围',.01)}{num('response','响应曲线',.01)}
          {(!meter||o.meterMode==='bars')&&num('hold','Peak Hold ms')}
        </>}
      </div>
      {circular&&check('closed','闭合路径')}
      {(circular||(wave&&o.waveMode!=='trace'))&&check('fill','填充')}
      {!pulse&&!meter&&(!wave||o.waveMode!=='mirror')&&check('mirrorY',polar?'逆时针绘制':'垂直镜像')}
      {!pulse&&!meter&&choose('order','排列',{normal:'正向',reverse:'反向',mirror:'镜像'})}
      {isLegacyStyle(t)&&s.visual&&<small className="inspector-note">已启用此图层的扩展绘制。</small>}
    </details>
  </>;
}

