export const visualStyles = {
  bars:{name:'柱形',description:'经典竖向柱体'},
  mirror:{name:'双向柱形',description:'沿中线向上下延展'},
  line:{name:'连线',description:'用折线连接频段能量'},
  dots:{name:'点阵',description:'用单点标记频段能量'},
  radial:{name:'圆形放射',description:'沿圆周向内或向外排列柱体'},
  circular:{name:'环形曲线',description:'连续曲线描出能量轮廓'},
  waveform:{name:'真实波形',description:'描绘时域采样或峰值包络'},
  led:{name:'LED 矩阵',description:'分段电平与峰值回落'},
  arc:{name:'弧形频谱',description:'在指定角度内排列频段'},
  pulse:{name:'音频脉冲光环',description:'随能量呼吸的同心光环'},
  meter:{name:'音频电平表',description:'独立左右声道 · 指针或条形'},
} as const;
export type VisualStyle=keyof typeof visualStyles;
export type Drive='fft'|'rms'|'bass'|'mid'|'treble'|'onset'|'left'|'right'|'pcm';
export type SpectrumSettings={
  type:VisualStyle;count:number;color:string;x:number;y:number;width:number;height:number;
  thickness:number;gain:number;smoothing:number;visual?:VisualOptions;
};

export const optionChoices={
  paint:['solid','duo','trio'], order:['normal','reverse','mirror'],
  extension:['out','in','both'], waveMode:['trace','mirror','peaks'],
  cells:['rect','dot'], meterMode:['needle','bars'],
  driver:['fft','rms','bass','mid','treble','onset','left','right','pcm'],
} as const;
const choices={
  paint:'solid',order:'normal',extension:'out',waveMode:'trace',cells:'rect',meterMode:'bars',driver:'fft',
} as const;
export const visualNumbers={
  gap:[.16,0,.85],rounding:[0,0,40],stroke:[3,.5,32],glow:[0,0,24],shadow:[0,0,18],
  radius:[.57,.06,.95],outer:[.92,.12,1],depth:[.8,0,1], curve:[.7,0,1],
  from:[-90,-360,360],sweep:[360,5,360],spin:[0,-120,120],
  rows:[13,3,36],windowMs:[95,8,500],rings:[3,1,8],fade:[.48,.05,.95],
  attack:[18,0,240],release:[145,0,625],floor:[0,0,1],ceiling:[1,.01,1],
  range:[1,.1,1],response:[1,.25,4],hold:[0,0,480],
} as const;
type Choices={ -readonly [K in keyof typeof optionChoices]: (typeof optionChoices)[K][number] };
type Numbers={ -readonly [K in keyof typeof visualNumbers]:number };
export type VisualOptions=Choices & Numbers & {
  color2:string;color3:string;idle:string;fill:boolean;closed:boolean;mirrorY:boolean;
};
const switches={fill:false,closed:true,mirrorY:false};
const colors={color2:'#df837e',color3:'#f8ddaa',idle:'#352941'};
export function visualDefaults(type:VisualStyle):VisualOptions {
  const numbers=Object.fromEntries(Object.entries(visualNumbers).map(([key,[value]])=>[key,value])) as Numbers;
  return {...numbers,...choices,...switches,...colors,
    ...(type==='arc'?{from:-155,sweep:130}:{}),
    ...(type==='led'?{hold:130,paint:'trio' as const}:{}),
    ...(type==='pulse'?{driver:'bass' as const}:{}),
    ...(type==='waveform'?{driver:'pcm' as const}:{})};
}
export const isLegacyStyle=(type:VisualStyle)=>type==='bars'||type==='mirror'||type==='line'||type==='dots';
export function normalizeVisual(type:VisualStyle,raw:unknown):VisualOptions {
  const o=raw && typeof raw==='object'?raw as Record<string,unknown>:{};
  const visual=visualDefaults(type);
  for (const key of Object.keys(optionChoices) as (keyof Choices)[]) {
    const value=o[key];
    if(typeof value==='string'&&(optionChoices[key] as readonly string[]).includes(value)) Object.assign(visual,{[key]:value});
  }
  for(const key of Object.keys(visualNumbers) as (keyof Numbers)[]) {
    const value=o[key];const [,min,max]=visualNumbers[key];
    if(typeof value==='number'&&Number.isFinite(value)) visual[key]=Math.min(max,Math.max(min,key==='rows'||key==='rings'?Math.round(value):value));
  }
  for(const key of Object.keys(switches) as (keyof typeof switches)[]) if(typeof o[key]==='boolean') visual[key]=o[key];
  for(const key of Object.keys(colors) as (keyof typeof colors)[]) {
    const value=o[key];if(typeof value==='string'&&/^#[\da-f]{6}$/i.test(value)) visual[key]=value;
  }
  visual.ceiling=Math.max(visual.floor,visual.ceiling);
  if(type==='waveform') visual.driver='pcm';
  else if(type==='meter') visual.driver='fft'; // Meters always take the measured left and right channels.
  else if(visual.driver==='pcm') visual.driver=visualDefaults(type).driver;
  if(type==='pulse'&&visual.driver==='fft') visual.driver='rms';
  return visual;
}
export function needsVisualData(settings:SpectrumSettings) {
  return settings.type==='meter'||settings.type==='waveform'||settings.visual?.driver==='left'||settings.visual?.driver==='right';
}
export const driveLabels:Record<Drive,string>={
  fft:'FFT 频谱',rms:'整体能量 RMS',bass:'低频 Bass',mid:'中频 Mid',treble:'高频 Treble',
  onset:'瞬态 Onset',left:'左声道 RMS',right:'右声道 RMS',pcm:'PCM 时域波形',
};
export const responsePresets={
  soft:{label:'柔和',gain:.85,smoothing:.7,attack:44,release:260,hold:0,from:38,to:11500},
  balanced:{label:'均衡',gain:1.15,smoothing:.42,attack:18,release:145,hold:0,from:38,to:11500},
  beat:{label:'强节奏',gain:1.7,smoothing:.18,attack:3,release:110,hold:110,from:38,to:11500},
  bass:{label:'低频增强',gain:1.35,smoothing:.42,attack:10,release:175,hold:0,from:38,to:180,driver:'bass'},
  voice:{label:'人声频段',gain:1.3,smoothing:.55,attack:24,release:175,hold:0,from:220,to:3800,driver:'mid'},
  treble:{label:'高频响应',gain:1.42,smoothing:.25,attack:8,release:95,hold:0,from:2200,to:11500,driver:'treble'},
} as const;

