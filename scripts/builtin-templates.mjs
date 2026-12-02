import {defaults,normalizeProject} from '../src/project.ts';
import {createSceneLayer} from '../src/canvas-model.ts';
import {visualDefaults} from '../src/spectrum-model.ts';

const frame=(x,y,width,height)=>({x,y,width,height});
const shape=(id,x,y,width,height,fill,style={})=>({...createSceneLayer('shape',id),name:'装饰',
  frame:frame(x,y,width,height),style:{shape:'rectangle',fill,...style}});
const word=(id,text,x,y,width,height,fontSize,style={})=>({...createSceneLayer('text',id),name:text,
  frame:frame(x,y,width,height),style:{text,font:'sans',fontSize,color:'#e8bcaa',letterSpacing:5,...style}});

function make({slots,paint,design=[],layers={},spectrum={},film={},cover={},lyrics={}}) {
  const project=structuredClone(defaults);
  project.background={...project.background,file:'',shade:0,warmth:0};
  project.cover={...project.cover,...cover,file:''};
  project.spectrum={...project.spectrum,...spectrum};
  project.lyrics={...project.lyrics,...lyrics};
  project.film={...project.film,grain:.06,leak:0,vignette:.14,...film};
  project.transitions={intro:.7,outro:1.2};
  project.sceneLayers=[
    ...project.sceneLayers.filter(n=>n.slot==='background').map(n=>({...n,visible:true})),
    ...(slots.includes('background')?[]:[shape('template-canvas',0,0,1920,1080,paint)]),
    ...design,
    ...project.sceneLayers.filter(n=>n.slot!=='background').map(n=>({...n,visible:slots.includes(n.slot),...layers[n.slot]})),
  ];
  return normalizeProject(project);
}
function spec(type,color,params={},visual={}) {
  return {...defaults.spectrum,type,color,...params,visual:{...visualDefaults(type),...visual}};
}
const sub=(text,opts={})=>word('template-kicker',text,112,92,950,48,23,opts);

export const builtinTemplates=[
  {id:'retro-vinyl',name:'复古黑胶',category:'暖调 · 黑胶',description:'暖调唱片封面、经典柱形频谱和细线进度。',project:make({
    slots:['vinyl','cover','hud','hudFrame','progress','spectrum','film','transitions'],
    paint:'#211517',design:[shape('warm-panel',0,0,840,1080,'#392123'),sub('RETRO VINYL')],
    spectrum:{color:'#ffae82'},layers:{hud:{frame:frame(990,294,790,270)}},
  })},
  {id:'minimal-waveform',name:'极简波形',category:'留白 · 时域',description:'把真实波形留在画面中央，曲目信息落在下方。',project:make({
    slots:['hud','spectrum','progress','transitions'],paint:'#151c22',
    design:[shape('sound-rule',240,636,1440,2,'#365353'),
      word('template-kicker','WAVEFORM',244,259,810,48,28,{font:'mono',color:'#8fb7af'})],
    spectrum:spec('waveform','#8ed6bf',{count:148,gain:1.7,smoothing:.18},{stroke:2.7,windowMs:130}),
    layers:{spectrum:{frame:frame(240,380,1440,220)},hud:{frame:frame(246,740,500,185)}},
  })},
  {id:'circular-spectrum',name:'环形频谱',category:'居中 · 放射',description:'专辑封面居中，渐变频谱沿外圆展开。',project:make({
    slots:['cover','spectrum','hud','progress','transitions'],paint:'#1c1629',
    design:[shape('circular-halo',560,92,800,800,'#2e213c',{shape:'circle'}),
      word('template-kicker','CIRCULAR',106,123,520,46,23,{color:'#dab0d7'})],
    spectrum:spec('radial','#efa5d6',{count:105},{paint:'duo',color2:'#e1bfa0',radius:.69,depth:.3,rounding:5,stroke:6,glow:2}),
    layers:{cover:{frame:frame(760,302,400,400),style:{radius:30}},spectrum:{frame:frame(555,96,810,810)},
      hud:{frame:frame(1465,775,357,164)}},
  })},
  {id:'vintage-hifi',name:'复古音响',category:'监听 · 电平',description:'LED 能量柱与独立双声道指针组合成音响面板。',project:make({
    slots:['hud','progress','film','transitions'],paint:'#29201b',
    design:[shape('face-plate',95,213,1730,627,'#393028',{radius:32,stroke:'#645242',strokeWidth:2}),
      sub('HI-FI  /  STEREO'),word('meter-caption','STEREO LEVEL',125,749,460,45,22,{font:'mono',color:'#c5a88b'}),
      ...[['hifi-meter',frame(164,398,590,296),spec('meter','#f0c88e',{count:18,gain:1.18},{meterMode:'needle',stroke:4,idle:'#8e6844'})],
        ['hifi-led',frame(840,436,830,270),spec('led','#d47758',{count:32},{rows:17,gap:.16,hold:135,idle:'#503229'})]]
        .map(([id,rect,settings])=>({...createSceneLayer('spectrum',id),frame:rect,settings}))],
    layers:{hud:{frame:frame(872,260,775,148)}},film:{grain:.12},
  })},
  {id:'cinematic-japanese',name:'日系电影',category:'电影 · 双语',description:'横幅构图、右下双语歌词，留出全屏背景替换位。',project:make({
    slots:['background','hud','lyrics','progress','spectrum','film','transitions'],paint:'#35252b',
    design:[shape('cine-top',0,0,1920,101,'#171219'),shape('cine-bottom',0,981,1920,99,'#171219'),
      shape('cine-panel',90,126,1740,816,'transparent',{stroke:'#78545a',strokeWidth:1}),sub('映像と音楽')],
    spectrum:{type:'line',count:62,color:'#e8b5a4',thickness:.26},
    layers:{hud:{frame:frame(169,333,820,250)},lyrics:{frame:frame(1080,753,696,85)},
      spectrum:{frame:frame(1123,682,600,32)},progress:{frame:frame(158,948,1605,22)}},film:{grain:.24,leak:.23,vignette:.32},
  })},
  {id:'lyric-focus',name:'纯净歌词',category:'阅读 · 低调',description:'高对比歌词区为中心，低调频谱和细线分隔辅助阅读。',project:make({
    slots:['hud','lyrics','spectrum','progress','transitions'],paint:'#171e20',
    design:[shape('lyric-page',290,230,1340,592,'#203034',{radius:14}),
      shape('lyric-marker',397,498,8,157,'#a6c7bc'),
      word('template-kicker','LYRIC FOCUS',394,337,780,44,24,{color:'#a6c7bc'})],
    lyrics:{size:61,font:'serif'},spectrum:{type:'dots',color:'#76a491',count:49,thickness:.23},
    layers:{hud:{frame:frame(394,132,500,115)},lyrics:{frame:frame(437,530,1088,158),style:{lyricsColor:'#f6efe1',
      translationColor:'#acd1c4',lyricGap:17}},spectrum:{frame:frame(435,706,1045,35)},progress:{frame:frame(291,928,1338,24)}},
  })},
];

