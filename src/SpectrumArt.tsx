import type {Rect} from './canvas-model.ts';
import type {SpectrumSettings,VisualOptions} from './spectrum-model.ts';
import {spectrumPaths} from './spectrum-drawing.ts';

export function SpectrumArt({id,frame,time,settings,options,signal}:{
  id:string;frame:Rect;time:number;settings:SpectrumSettings;options:VisualOptions;
  signal:Parameters<typeof spectrumPaths>[5];
}) {
  const {x,y,width,height}=frame;
  const gradient='spectrum-'+id;
  const palette={
    main:options.paint==='solid'?settings.color:'url(#'+gradient+')',
    second:options.paint==='solid'?settings.color:options.color2,
    third:options.paint==='solid'?settings.color:options.paint==='duo'?options.color2:options.color3,
    idle:options.idle,
  };
  // Use explicit CSS shadows instead of a per-cell SVG filter.
  const filters=[
    options.shadow?'drop-shadow(0px '+Math.max(1,options.shadow/4)+'px '+options.shadow+'px #1a0f1ad0)':'',
    options.glow?'drop-shadow(0px 0px '+options.glow+'px '+settings.color+'90)':'',
  ].filter(Boolean);
  return <svg data-audio-visual={settings.type} viewBox={'0 0 '+width+' '+height} width={width} height={height}
    style={{position:'absolute',left:x,top:y,display:'block',overflow:'visible',filter:filters.join(' ')||undefined}}
    aria-hidden="true">
    {options.paint!=='solid'&&<defs>
      <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1={0} y1={height} x2={width} y2={0}>
        <stop offset="0" stopColor={settings.color}/>
        {options.paint==='trio'&&<stop offset=".54" stopColor={options.color2}/>}
        <stop offset="1" stopColor={options.paint==='trio'?options.color3:options.color2}/>
      </linearGradient>
    </defs>}
    {spectrumPaths(width,height,time,settings,options,signal).map((part,i)=>part.d&&<path key={i} d={part.d}
      fill={part.fill?palette[part.fill]:'none'} stroke={part.stroke?palette[part.stroke]:undefined} strokeWidth={part.width}
      strokeLinecap={part.round?'round':'butt'} strokeLinejoin={part.round?'round':'miter'} opacity={part.opacity}/>)}
    {settings.type==='meter'&&[0,1].map(channel=><text key={'channel-'+channel} fill={options.paint==='solid'?settings.color:options.color3}
      x={options.meterMode==='needle'?width*(.25+.5*channel):width*.005}
      y={options.meterMode==='needle'?height*.98:height*(.3+.43*channel)}
      textAnchor={options.meterMode==='needle'?'middle':'start'} fontSize={Math.max(3,Math.min(24,height*.11,width*.05))}
      fontFamily="Consolas, monospace">{channel===0?'L':'R'}</text>)}
  </svg>;
}

