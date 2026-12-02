import {createContext,memo,useContext,useEffect,useRef} from 'react';
import type {ComponentProps,CSSProperties,ReactNode} from 'react';
import {AbsoluteFill, Html5Audio, Img, useCurrentFrame, useDelayRender, useVideoConfig} from 'remotion';
import {mediaUrl,useAnalysis,valuesAt} from './analysis.ts';
import {SpectrumArt} from './SpectrumArt.tsx';
import {hasTime} from './lyrics.ts';
import type {TimedCue} from './lyrics.ts';
import {defaultSingerDisplay,matchesSingerFilter,singingActivity} from './performers.ts';
import {PerformerLyrics} from './PerformerLyrics.tsx';
import {LyricComposition} from './LyricComposition.tsx';
import {responseAt,useVisualData,waveformAt} from './spectrum-response.ts';
import {isLegacyStyle,visualDefaults} from './spectrum-model.ts';
import type {Analysis,AnalysisRef} from './analysis.ts';
import {clamp, clock, defaults, normalizeProject} from './project.ts';
import {addressedLayer,canvasFrame,lyricTracks,sceneHeight,sceneSettings,sceneWidth,sourceFrame,wantsVisualData} from './canvas-model.ts';
import type {LayerStyle,Rect,SceneLayer} from './canvas-model.ts';
import type {Project, RenderLayer, SongTextKey} from './project.ts';
import grainTexture from './assets/grain.png';
import './scene.css';

const WIDTH = sceneWidth;
const HEIGHT = sceneHeight;
const silentAnalysis:Analysis={info:{audioFile:'',duration:1,analysisRate:60,bandCount:96,frameCount:1,sampleRate:24000,
  fftSize:2048,previewStart:0,channels:['rms','bass','mid','treble','onset']},data:new Uint8Array(101)};
export type VisualizerProps = {
  project: Project; layer: Exclude<RenderLayer, 'srt'>; startFrame: number; playAudio: boolean; preview?: boolean;
  analysisRef?: AnalysisRef;
  mediaBase?:string;
  editorPreview?:boolean;
  lyricPlaceholders?:boolean;
  acceleratedGraphics?: boolean;
  silentPreview?: boolean;
};
export const defaultProps: VisualizerProps = {project: defaults, layer: 'full', startFrame: 0, playAudio: false};
const MediaContext=createContext<string|undefined>(undefined);
function SceneImage({file,...props}:Omit<ComponentProps<typeof Img>,'src'>&{file:string}) {
  return <Img {...props} src={mediaUrl(file,useContext(MediaContext))}/>;
}
const ease = (n: number) => { const t = clamp(n); return t * t * (3 - 2 * t); };
export const sceneFonts: Record<string, string> = {
  display: 'Georgia, "Yu Mincho", SimSun, serif',
  serif: '"Songti SC", "Yu Mincho", STSong, SimSun, serif',
  sans: '"Yu Gothic", "Microsoft YaHei", sans-serif',
  mono: 'Consolas, "MS Gothic", "Microsoft YaHei", monospace',
};

function titleSize(value: string) {
  const units=Array.from(value).reduce((width,character)=>{
    const glyph=/\s/.test(character) ? 0.35 : /[\u1100-\u11ff\u2e80-\uff60]/.test(character) ? 1 : 0.73;
    return width + glyph + 0.04;
  },0);
  return Math.min(137,Math.max(34,712/Math.max(1,units)));
}

function center(x: number, y: number, size: number): CSSProperties {
  return {left: WIDTH * x / 100, top: HEIGHT * y / 100, width: WIDTH * size / 100,
    height: WIDTH * size / 100, transform: 'translate(-50%, -50%)'};
}

function Spectrum({settings,bins,envelope,frame}: {settings:Project['spectrum'];bins:number[];envelope:number;frame?:Rect}) {
  const mirror=settings.type==='mirror';
  const width=frame?.width?? WIDTH*settings.width/100;
  const height=frame ? (mirror?frame.height/2:Math.max(1,frame.height-5)) : HEIGHT*settings.height/100;
  const spacing = width / bins.length;
  const weight = Math.max(1, spacing * settings.thickness);
  const levels = bins.map((bin) => 1 + (height - 1) * clamp(bin * settings.gain) ** 1.02);
  return <div className="mv-spectrum" style={{width, height: mirror ? height * 2 : height + 5,
    left: frame?.x??WIDTH*settings.x/100, top: frame?.y??(HEIGHT*settings.y/100-height), color: settings.color}}>
    {levels.map((level, i) => {
      const x = spacing * (i + 0.5);
      const y = height - level;
      const opacity = 0.33 + 0.52 * clamp(bins[i] * 1.65) + envelope * 0.15;
      if (settings.type === 'line') {
        if (!i) return null;
        const dy = levels[i - 1] - level;
        return <i key={i} style={{left: x - spacing, top: height - levels[i - 1], width: Math.hypot(spacing, dy) + weight / 2,
          height: weight, transform: 'rotate(' + Math.atan2(dy, spacing) + 'rad)', opacity: 0.78 + envelope * 0.2}} />;
      }
      const dots = settings.type === 'dots';
      return <i key={i} style={{left: x - weight / 2, top: y, width: weight,
        height: dots ? weight : mirror ? level * 2 : level, borderRadius: dots ? '50%' : undefined, opacity}} />;
    })}
  </div>;
}
const dust = Array.from({length: 90}, (_, i) => ({
  x: ((i + 1) * 0.6180339887) % 1, y: ((i + 1) * 0.7548776662) % 1,
  phase: i * 2.4, size: 0.55 + ((i * 13) % 17) / 19,
}));

function Particles({settings, time, bass, onset, treble}: {
  settings: Project['particles']; time: number; bass: number; onset: number; treble: number;
}) {
  return <AbsoluteFill>{dust.slice(0, settings.count).map((point, i) => {
    const shift = time * settings.speed;
    const x = (point.x * (WIDTH + 60) + shift * (4.4 + point.size * 2.5)) % (WIDTH + 60) - 30;
    const y = point.y * HEIGHT + Math.sin(shift * 0.19 + point.phase) * 16 * Math.min(1, settings.speed) - bass * 8 * point.size;
    const diameter = settings.size * point.size * (1.1 + bass * 0.45 + onset * 0.2);
    return <i className="mv-dust" key={i} style={{left: x, top: y, width: diameter, height: diameter,
      opacity: (0.1 + 0.32 * bass + 0.12 * onset + 0.11 * treble) * point.size}} />;
  })}</AbsoluteFill>;
}

const Background = memo(function Background({settings, pan, zoom}: {
  settings: Project['background']; pan:number; zoom:number;
}) {
  return <AbsoluteFill className={'mv-wall'+(!settings.file?' empty-media':'')}>
    {settings.file && <SceneImage className="mv-landscape" file={settings.file}
      style={{transform: 'translateX(' + pan + 'px) scale(' + zoom + ')',
        filter: 'saturate(' + settings.saturation + '%) sepia(' + settings.warmth * 0.45 + '%)'}} />}
    <AbsoluteFill className="mv-warmth" style={{opacity: settings.warmth / 85 * 0.21}} />
    <AbsoluteFill className="mv-shading" style={{opacity: settings.shade / 95}} />
  </AbsoluteFill>;
});

const DiscArtwork = memo(function DiscArtwork({file,subtitle,side,caption,style}: {
  file:string; subtitle:string; side:string; caption:string;style:LayerStyle;
}) {
  return file ? <SceneImage className="mv-disc-art" file={file} style={{objectFit:style.fit}} /> : <>
    {style.grooves!==false && <div className="mv-disc-grooves" style={{background:style.discColor?
      'repeating-radial-gradient(circle,'+style.discColor+' 0 1px,color-mix(in srgb,'+style.discColor+' 83%,white) 1.25px 2.1px,'+style.discColor+' 2.45px 4px)':undefined}} />}
    <div className="mv-disc-label">
      {subtitle && <span>{subtitle}</span>}
      {side && <b>{side}</b>}
      {caption && <small>{caption}</small>}
    </div>
    <div className="mv-disc-hole" />
  </>;
});

const CoverArtwork = memo(function CoverArtwork({file,subtitle,title,artist,credit,fit}: {
  file:string; subtitle:string; title:string; artist:string; credit:string;fit?:LayerStyle['fit'];
}) {
  return <>
    {file && <SceneImage file={file} style={{objectFit:fit}} />}
    {(!file || file === defaults.cover.file) && <div className="mv-cover-print">
      <div className="mv-cover-rule" />
      {subtitle && <span>{subtitle}</span>}
      {title && <strong>{title}</strong>}
      {(artist || credit) && <small>{artist} {artist && credit && <i />} {credit}</small>}
    </div>}
  </>;
});

const SongTitle = memo(function SongTitle({subtitle, title, artist, credit, original}: {
  subtitle:string; title:string; artist:string; credit:string; original:string;
}) {
  return <>
    {subtitle && <div className="mv-ja" lang="ja">{subtitle}</div>}
    {title && <div className="mv-zh" lang="zh-CN" style={{fontSize:titleSize(title)}}>{title}</div>}
    {(artist || credit) && <div className="mv-artist"><i />{artist}{artist && credit && <span>×</span>}{credit}</div>}
    {original && <div className="mv-original-artist">原唱 {original}</div>}
  </>;
});

function layerTransform(node:SceneLayer):CSSProperties {
  return {opacity:node.opacity,transform:'rotate('+node.rotation+'deg) scale('+node.scale+')',
    transformOrigin:(node.origin.x*100)+'% '+(node.origin.y*100)+'%'};
}
function BuiltinTransform({project,node,children}:{project:Project;node:SceneLayer;children:ReactNode}) {
  if (!node.frame && node.rotation===0 && node.scale===1 && node.opacity===1) return children;
  const base=sourceFrame(project,node);
  const frame=canvasFrame(project,node);
  return <div style={{position:'absolute',left:frame.x,top:frame.y,width:frame.width,height:frame.height,...layerTransform(node)}}>
    <div style={{position:'absolute',width:WIDTH,height:HEIGHT,transformOrigin:'0 0',
      transform:'scale('+frame.width/base.width+','+frame.height/base.height+') translate('+(-base.x)+'px,'+(-base.y)+'px)'}}>
      {children}
    </div>
  </div>;
}
const imageStyle=(style:LayerStyle):CSSProperties=>({
  borderRadius:style.radius,borderWidth:style.strokeWidth,borderStyle:style.strokeWidth?'solid':undefined,
  borderColor:style.stroke,boxShadow:style.shadow===undefined?undefined:
    (style.shadow? '0 8px '+style.shadow+'px '+(style.shadowColor??'#170e14'):'none'),
});

function Vinyl({file,time,rpm,style,placement,subtitle,label,caption,acceleratedGraphics}:{
  file:string;time:number;rpm:number;style:LayerStyle;placement:CSSProperties;subtitle:string;label:string;caption:string;
  acceleratedGraphics?:boolean;
}) {
  return <div className="mv-disc" style={{...placement,background:style.discColor}}>
    <div className="mv-disc-spin" style={{transform:'rotate('+(time*rpm*6-18)+'deg)',background:style.discColor,
      willChange:acceleratedGraphics?'transform':undefined}}>
      <DiscArtwork file={file} subtitle={style.subtitle??subtitle} side={style.label??label} caption={style.caption??caption} style={style}/>
    </div>
    {style.reflections!==false && <div className="mv-disc-light" />}
  </div>;
}

function CustomLayer({project,node,children}:{project:Project;node:SceneLayer;children?:ReactNode}) {
  const frame=canvasFrame(project,node);
  const {style,type}=node;
  const round=style.shape==='ellipse'||style.shape==='circle';
  const line=style.shape==='line';
  const shadow=style.shadow?'0 4px '+style.shadow+'px '+(style.shadowColor??'#160d13'):undefined;
  const content=type==='text' ? <div className="mv-custom-text" style={{
    color:style.color??'#fff0da',fontFamily:sceneFonts[style.font??'sans'],fontSize:style.fontSize??60,
    fontWeight:style.weight??500,letterSpacing:style.letterSpacing,lineHeight:style.lineHeight??1.18,
    textAlign:style.align??'left',WebkitTextStroke:style.strokeWidth?style.strokeWidth+'px '+(style.stroke??'#201419'):undefined,
    textShadow:shadow,
  }}>{style.text??''}</div> : type==='image' ? <div className="mv-custom-image" style={imageStyle(style)}>
    {style.file && <SceneImage file={style.file} style={{width:'100%',height:'100%',objectFit:style.fit??'cover',display:'block'}}/>}
  </div> : type==='shape' ? <div style={line ? {
    position:'absolute',left:0,top:'50%',width:'100%',height:style.strokeWidth??4,transform:'translateY(-50%)',
    background:style.stroke??style.fill??'#b76e58',borderRadius:style.radius,boxShadow:shadow,
  } : {width:'100%',height:'100%',...imageStyle(style),borderRadius:round?'50%':style.radius,
    background:style.fill??'#b76e58'}}/> : children;
  return <div style={{position:'absolute',left:frame.x,top:frame.y,width:frame.width,height:frame.height,...layerTransform(node)}}>{content}</div>;
}

export function Visualizer({project:input,layer,startFrame,playAudio,preview,analysisRef,mediaBase,acceleratedGraphics,silentPreview,editorPreview=false,lyricPlaceholders=false}: VisualizerProps) {
  const relativeFrame=useCurrentFrame();
  const {fps,width}=useVideoConfig();
  const {delayRender,continueRender,cancelRender}=useDelayRender();
  const loaded=useAnalysis(silentPreview?null:analysisRef);
  const analysis=silentPreview?silentAnalysis:loaded.analysis;
  const project=input.sceneLayers?input:normalizeProject(input,analysis?.info.duration);
  const needsExtra=!silentPreview&&wantsVisualData(project,layer);
  const extraState=useVisualData(needsExtra?analysis?.info.visualFile:undefined,analysisRef?.mediaBase??mediaBase);
  const extra=extraState?.data;
  const lacksExtras=needsExtra&&analysis&&!analysis.info.visualFile;
  const waitForExtra=needsExtra&&!extra&&!lacksExtras;
  const error=loaded.error??extraState?.error;
  const token=useRef<number|null>(null);
  if((!analysis||waitForExtra)&&token.current===null&&!error) token.current=delayRender('Loading audio visualization data');
  useEffect(()=>{
    if((error||lacksExtras)&&!analysisRef) {
      cancelRender(error??new Error('当前任务缺少波形与声道缓存。'));
    }
    if(analysis&&(!waitForExtra||error)&&token.current!==null) {
      continueRender(token.current);
      token.current=null;
    }
  },[analysis,analysisRef,error,lacksExtras,waitForExtra,cancelRender,continueRender]);
  if(!analysis) return null;
  const isolated=addressedLayer(project,layer);
  const pass=isolated?.slot??layer;
  const time=(relativeFrame+startFrame)/fps;
  const {duration}=analysis.info;
  const lastFrameTime=(Math.ceil(duration*fps)-1)/fps;
  const film=project.sceneLayers.find(node=>node.slot==='film'&&node.visible&&node.opacity>0);
  const colorGrade=film?sceneSettings(project,film,'film'):null;
  const gradeOpacity=film?.opacity??1;
  const grading=colorGrade && pass!=='film' && (colorGrade.warmth || colorGrade.saturation!==100)
    ? 'saturate('+(100+(colorGrade.saturation-100)*gradeOpacity)+'%) sepia('+(colorGrade.warmth*gradeOpacity)+'%)' : undefined;
  const ambient=valuesAt(analysis,time,0,0);
  const transition=project.sceneLayers.find(node=>node.slot==='transitions'&&node.visible&&node.opacity>0);
  const timing=transition?sceneSettings(project,transition,'transitions'):project.transitions;
  const entry=!silentPreview&&timing.intro?ease(time/timing.intro):1;
  const introMotion=transition ? (1-entry)*19 : 0;
  const camera=ease(time/duration);
  const progress=(time/Math.max(lastFrameTime,1/fps))*100;
  const text=(key:SongTextKey)=>project.textVisible[key]?project[key]:'';
  const artist=text('artist');
  const credit=text('coverCredit');
  const spectra=new Map<string,number[]>();
  const advancedSignals=new Map<string,ReturnType<typeof responseAt>>();
  const waves=new Map<string,ReturnType<typeof waveformAt>>();

  function spectrum(node:SceneLayer,frame?:Rect) {
    const s=sceneSettings(project,node,'spectrum');
    const {minHz=38,maxHz=11500}=node.style;
    if(s.visual||!isLegacyStyle(s.type)) {
      const options=s.visual??visualDefaults(s.type);
      const layout=frame??sourceFrame(project,node);
      const read=(at:number)=>{
        const drive=s.type==='meter'?'stereo':options.driver;
        const key=[drive,at,s.count,s.smoothing,s.gain,minHz,maxHz,options.attack,options.release,options.hold,
          options.floor,options.ceiling,options.range,options.response].join('/');
        let response=advancedSignals.get(key);
        if(!response) {
          response=responseAt(analysis!,extra,at,s,options,minHz,maxHz);
          advancedSignals.set(key,response);
        }
        return response;
      };
      if(s.type==='waveform') {
        const key=[s.count,s.smoothing,options.windowMs].join('/');
        let wave=waves.get(key);
        if(!wave) {
          wave=waveformAt(extra,time,s.count,options.windowMs,s.smoothing);
          waves.set(key,wave);
        }
        return <SpectrumArt id={node.id} frame={layout} time={time} settings={s} options={options} signal={{levels:[],peaks:[],wave}}/>;
      }
      const signal=read(time);
      const pulse=s.type==='pulse'?Array.from({length:options.rings},(_,i)=>{
        const response=i===0?signal:read(time-i*.055);
        return Math.max(response.levels[0],response.peaks[0]*.8);
      }):undefined;
      return <SpectrumArt id={node.id} frame={layout} time={time} settings={s} options={options} signal={{...signal,pulse}}/>;
    }
    const key=[s.count,s.smoothing,minHz,maxHz].join('/');
    let bins=spectra.get(key);
    if(!bins) {
      bins=valuesAt(analysis!,time,s.count,s.smoothing,minHz,maxHz).bins;
      spectra.set(key,bins);
    }
    return <Spectrum settings={s} bins={bins} frame={frame} envelope={ambient.mid*.6+ambient.onset*.4}/>;
  }
  const responseTracks=project.sceneLayers.some(node=>node.singerResponse)?lyricTracks(project).flatMap(track=>track.settings.cues):[];
  function renderNode(node:SceneLayer) {
    const response=node.singerResponse;
    if(response&&project.singers.some(singer=>singer.id===response.id)) {
      const activity=singingActivity(responseTracks,response.id,time,response.transition,editorPreview);
      node={...node,opacity:node.opacity*(response.inactive+(1-response.inactive)*activity)};
    }
    const slot=node.slot;
    const style=node.style;
    if(!slot) {
      const rect=canvasFrame(project,node);
      const settings=sceneSettings(project,node,'vinyl');
      return <CustomLayer key={node.id} project={project} node={node}>
        {node.type==='spectrum'&&spectrum(node,{x:0,y:0,width:rect.width,height:rect.height})}
        {node.type==='vinyl'&&<Vinyl file={style.file??settings.file} time={time} rpm={settings.rpm}
          style={style} subtitle="" label="A" caption="" placement={{width:'100%',height:'100%'}} acceleratedGraphics={acceleratedGraphics}/>}
      </CustomLayer>;
    }
    let body:ReactNode;
    switch(slot) {
      case 'background': {
        const s=sceneSettings(project,node,slot);
        const pan=(camera*2-1)*s.pan*WIDTH/100;
        const zoom=Math.max(1.015+s.pan/100+s.zoom/100*(.2+.8*camera),1+Math.abs(pan)*2/WIDTH);
        body=<Background settings={s} pan={pan} zoom={zoom}/>;
        break;
      }
      case 'glow':
        body=<AbsoluteFill className="mv-glow" style={{opacity:clamp(sceneSettings(project,node,slot).strength*
          (.13+ambient.bass*.37+ambient.rms*.11+ambient.onset*.08))}}/>;
        break;
      case 'particles':
        body=<Particles settings={sceneSettings(project,node,slot)} time={time} bass={ambient.bass} onset={ambient.onset} treble={ambient.treble}/>;
        break;
      case 'vinyl': {
        const s=sceneSettings(project,node,slot);
        body=<Vinyl file={s.file} time={time} rpm={s.rpm} style={style} placement={center(s.x,s.y+introMotion/11,s.size)}
          subtitle={text('japaneseTitle')} label={text('discSide')} caption={text('discCaption')} acceleratedGraphics={acceleratedGraphics}/>;
        break;
      }
      case 'cover': {
        const s=sceneSettings(project,node,slot);
        body=<div className="mv-cover" style={{...center(s.x,s.y+introMotion/11,s.size),...imageStyle(style)}}>
          <CoverArtwork file={s.file} subtitle={text('japaneseTitle')} title={text('title')} artist={artist} credit={credit} fit={style.fit}/>
        </div>;
        break;
      }
      case 'hudFrame': body=<div className="mv-frame" />;break;
      case 'hudHeader': body=<header className="mv-header"><span>{credit&&<><i/>{credit}</>}</span><span>{text('headerText')}</span></header>;break;
      case 'hud':
        body=<div className="mv-title" style={{transform:'translateY('+introMotion+'px)'}}>
          <SongTitle subtitle={text('japaneseTitle')} title={text('title')} artist={artist} credit={credit} original={text('originalArtist')}/>
        </div>;
        break;
      case 'progress': {
        const s=sceneSettings(project,node,slot);
        body=<footer className="mv-transport" style={{bottom:HEIGHT*s.y/100,left:WIDTH*s.inset/100,right:WIDTH*s.inset/100}}>
          <span>{clock(time)}</span>
          <div className="mv-progress"><div style={{width:progress+'%'}}/><i style={{left:clamp(progress,0,100)+'%'}}/></div>
          <span>{clock(duration)}</span>
        </footer>;
        break;
      }
      case 'spectrum': {
        const s=sceneSettings(project,node,slot);
        if(s.visual||!isLegacyStyle(s.type)) {
          const {x,y,width,height}=canvasFrame(project,node);
          return <div key={node.id} style={{position:'absolute',left:x,top:y,width,height,...layerTransform(node)}}>
            {spectrum(node,{x:0,y:0,width,height})}
          </div>;
        }
        body=spectrum(node);
        break;
      }
      case 'lyrics': {
        const s=sceneSettings(project,node,slot);
        const active=s.cues.filter((cue):cue is TimedCue=>hasTime(cue)&&(editorPreview||cue.confirmed)&&cue.start<=time&&cue.end>time&&matchesSingerFilter(cue,node.performers));
        const cue=active[0];
        if(active.length>1||active.some(line=>line.singerIds?.length)||node.performers?.mode==='highlight'&&project.singers.length) {
          const {x,y,width,height}=canvasFrame(project,node);
          return <div key={node.id} style={{position:'absolute',left:x,top:y,width,height,...layerTransform(node)}}>
            <PerformerLyrics cues={active} settings={s} style={style} display={node.performers??defaultSingerDisplay}
              roster={project.singers} time={time} preview={editorPreview} fonts={sceneFonts} media={file=>mediaUrl(file,mediaBase)}/>
          </div>;
        }
        const placeholder=editorPreview&&lyricPlaceholders&&!s.cues.length;
        if(cue&&s.design) {
          const {x,y,width,height}=canvasFrame(project,node);
          return <div key={node.id} style={{position:'absolute',left:x,top:y,width,height,...layerTransform(node)}}>
            <LyricComposition cue={cue} cues={s.cues} time={time} d={s.design} preview={editorPreview} fonts={sceneFonts} inherit={s.font}/>
          </div>;
        }
        if(!cue && !(placeholder && (text('lyricPlaceholderJa')||text('lyricPlaceholderZh')))) return null;
        body=<section className="mv-lyrics" style={{left:WIDTH*s.x/100,top:HEIGHT*s.y/100,
          fontFamily:sceneFonts[s.font],fontSize:s.size,textAlign:style.align}}>
          {cue ? <><div lang={cue.language} style={{color:style.lyricsColor}}>{cue.text}</div>
            {cue.translation&&<div lang={cue.translationLanguage==='zh'?'zh-CN':cue.translationLanguage}
              style={{color:style.translationColor,marginTop:style.lyricGap}}>{cue.translation}</div>}</> :
            <>{text('lyricPlaceholderJa')&&<div lang="ja" style={{color:style.lyricsColor}}>{text('lyricPlaceholderJa')}</div>}
            {text('lyricPlaceholderZh')&&<div lang="zh-CN" style={{color:style.translationColor,marginTop:style.lyricGap}}>{text('lyricPlaceholderZh')}</div>}</>}
        </section>;
        break;
      }
      case 'film': {
        const s=sceneSettings(project,node,slot);
        body=<>
          {(pass==='full'||pass==='film'||pass==='vignette')&&<AbsoluteFill className="mv-vignette" style={{opacity:s.vignette}}/>}
          {(pass==='full'||pass==='film'||pass==='leak')&&<AbsoluteFill className="mv-leak" style={{
            opacity:clamp(s.leak*(.19+.08*Math.sin(time*.31)+ambient.onset*.12))}}/>}
          {(pass==='full'||pass==='film'||pass==='grain')&&<AbsoluteFill className="mv-grain" style={{
            backgroundImage:'url('+grainTexture+')',opacity:s.grain*.21,
            backgroundPosition:(-Math.floor(time*12)*137%256)+'px '+(-Math.floor(time*12)*61%256)+'px'}}/>}
        </>;
        break;
      }
      case 'transitions': {
        if(silentPreview) return null;
        const s=sceneSettings(project,node,slot);
        const inOpacity=s.intro?ease(time/s.intro):1;
        const outOpacity=s.outro?ease((lastFrameTime-time)/s.outro):1;
        body=<AbsoluteFill style={{backgroundColor:'#110e10',opacity:1-inOpacity*outOpacity}}/>;
        break;
      }
    }
    return <BuiltinTransform key={node.id} project={project} node={node}>{body}</BuiltinTransform>;
  }

  return <MediaContext.Provider value={mediaBase??analysisRef?.mediaBase}><AbsoluteFill style={{overflow:'hidden'}}>
    {playAudio&&layer==='full'&&<Html5Audio src={mediaUrl(analysis.info.audioFile,analysisRef?.mediaBase??mediaBase)} trimBefore={startFrame}/>}
    <div className="mv-stage" data-render-ready={!waitForExtra&&!error&&!lacksExtras} style={{transform:'scale('+width/WIDTH+')',filter:grading}}>
      {project.sceneLayers.map(node=>{
        if(node.opacity===0) return null;
        if(layer==='full') return node.visible?renderNode(node):null;
        if(isolated) return node===isolated?renderNode(node):null;
        const slot=node.slot;
        if(slot===layer || (layer==='hud'&&(slot==='hudFrame'||slot==='hudHeader')) ||
            (slot==='film'&&(layer==='grain'||layer==='vignette'||layer==='leak'))) return renderNode(node);
        return null;
      })}
    </div>
  </AbsoluteFill></MediaContext.Provider>;
}
