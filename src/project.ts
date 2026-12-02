import {migrateLayers,normalizeSceneLayers,sceneSchemaVersion} from './canvas-model.ts';
import type {SettingsSlot} from './canvas-model.ts';
import {isLegacyStyle,normalizeVisual,visualStyles} from './spectrum-model.ts';
import type {SpectrumSettings,VisualStyle} from './spectrum-model.ts';
import {confirmedLyrics,parseCues} from './lyrics.ts';
import type {Cue} from './lyrics.ts';
import {defaultSingers,normalizeSingers} from './performers.ts';
import {normalizeLyricDesign} from './lyrics-design.ts';
import type {LyricDesign} from './lyrics-design.ts';
export {parseCues} from './lyrics.ts';

export const compositionId = 'MusicVisualizer';
export const studioName = 'Music Visualizer Studio';

export const songTextLabels = {
  title:'歌曲主标题', japaneseTitle:'歌曲副标题', artist:'歌手名称', originalArtist:'原唱信息',
  coverCredit:'AI Cover 标识或署名', headerText:'画面右上角', discSide:'唱片面标', discCaption:'唱片说明',
  lyricPlaceholderJa:'日文歌词占位文字', lyricPlaceholderZh:'中文字幕占位文字',
} as const;
export type SongTextKey = keyof typeof songTextLabels;
export const songTextKeys = Object.keys(songTextLabels) as SongTextKey[];

export const layers = {
  background: '背景', glow: '光晕', particles: '粒子', vinyl: '黑胶',
  cover: '封面', spectrum: '频谱', lyrics: '歌词', hud: '播放器', progress: '进度条',
  film: '胶片', transitions: '开场与淡出',
} as const;

export type Layer = keyof typeof layers;
export const filmPasses = {grain:'胶片颗粒', leak:'复古漏光', vignette:'暗角'} as const;
export type BuiltinRenderLayer=Layer|keyof typeof filmPasses|'full'|'srt';
export type RenderLayer=BuiltinRenderLayer|`node:${string}`;
export const renderLayers=['full',...Object.keys(layers),...Object.keys(filmPasses),'srt'] as BuiltinRenderLayer[];

export const defaults = {
  title: '曲名',
  japaneseTitle: '',
  artist: '',
  originalArtist: '',
  coverCredit: 'AI COVER',
  headerText: '音楽 / VISUALIZER',
  discSide: 'A',
  discCaption: 'STEREO · 33⅓',
  lyricPlaceholderJa: '日本語歌詞',
  lyricPlaceholderZh: '中文字幕 · 待确认',
  textVisible: Object.fromEntries(songTextKeys.map((key) => [key, true])) as Record<SongTextKey, boolean>,
  schemaVersion: sceneSchemaVersion,
  lyricVersion:2 as const,
  singers:defaultSingers(),
  sceneLayers: migrateLayers(),
  background: {file: 'background.jpg', zoom: 7, pan: 3, warmth: 22, saturation: 86, shade: 55},
  cover: {file: 'cover.jpg', x: 19.9, y: 47.6, size: 22},
  vinyl: {file: '', x: 31.1, y: 47.6, size: 26.2, rpm: 6.5},
  spectrum: {type: 'bars', count: 76, color: '#ffb994', x: 54.7, y: 58.7, width: 37.1,
    height: 7.2, thickness: 0.41, gain: 1.15, smoothing: 0.42} as SpectrumSettings,
  particles: {count: 0, size: 1.8, speed: 0.8},
  glow: {strength: 0.6},
  lyrics: {font: 'serif', x: 54.7, y: 66.9, size: 37, confirmed: false, cues: [] as Cue[]} as LyricsSettings,
  progress: {y: 10.2777777778, inset: 5.5729166667},
  film: {grain: 0.27, leak: 0.48, vignette: 0.38, warmth: 0, saturation: 100},
  transitions: {intro: 1.5, outro: 3.1},
  fps: 30 as 30 | 60,
};

export type Project = typeof defaults;
export type LyricsSettings={font:string;x:number;y:number;size:number;confirmed:boolean;cues:Cue[];design?:LyricDesign};
export type Field = [key: string, label: string, minimum: number, maximum: number, step: number];
export const fields: Partial<Record<Layer, Field[]>> = {
  background: [['zoom','缓慢推近',0,25,0.5],['pan','横移幅度',0,10,0.2],
    ['warmth','暖色调',0,85,1],['saturation','饱和度',0,170,1],['shade','暗部遮罩',0,95,1]],
  cover: [['x','水平位置',0,100,0.1],['y','垂直位置',0,100,0.1],['size','封面尺寸',5,55,0.1]],
  vinyl: [['x','水平位置',0,100,0.1],['y','垂直位置',0,100,0.1],['size','唱片尺寸',5,55,0.1],['rpm','转速 RPM',-18,36,0.1]],
  spectrum: [['count','频谱数量',12,96,1],['gain','灵敏度',0.1,3.5,0.05],['smoothing','平滑程度',0,0.95,0.01],
    ['width','整体宽度',5,98,0.1],['height','最高高度',1,38,0.1],['thickness','单条宽度',0.12,1,0.01],
    ['x','水平位置',0,100,0.1],['y','垂直位置',8,100,0.1]],
  particles: [['count','粒子数量',0,90,1],['size','粒子大小',0.4,7,0.1],['speed','漂移速度',0,4,0.05]],
  glow: [['strength','光晕强度',0,2,0.02]],
  lyrics: [['size','字号',15,95,1],['x','水平位置',0,100,0.1],['y','垂直位置',0,100,0.1]],
  progress: [['y','距画面底部',0,50,0.1],['inset','左右留边',0,35,0.1]],
  film: [['warmth','全局暖色调',0,70,1],['saturation','全局饱和度',0,170,1],['grain','胶片颗粒',0,1.25,0.01],['leak','漏光',0,1.6,0.02],['vignette','暗角',0,1,0.02]],
  transitions: [['intro','开场秒数',0,8,0.1],['outro','淡出秒数',0,12,0.1]],
};

export const spectrumTypes = Object.fromEntries(Object.entries(visualStyles).map(([id,style])=>[id,style.name])) as Record<VisualStyle,string>;
export const lyricFonts = {serif:'明朝体 / 宋体', sans:'黑体', mono:'等宽'} as const;
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export function clamp(n: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, n));
}
export function isMediaFileName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 240 &&
    !value.startsWith('.') && !value.endsWith('.') && value===value.trim() && !/[/\\:*?"<>|\u0000-\u001F]/.test(value) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)(?:\.|$)/i.test(value);
}

export const isImageFileName = (value: unknown): value is string =>
  isMediaFileName(value) && /\.(jpe?g|png|webp)$/i.test(value);

const mediaName = (value: unknown, fallback: string) => value === '' || isImageFileName(value) ? value : fallback;



function normalizeSettings(slot:SettingsSlot,value:unknown,duration:number):Project[SettingsSlot] {
  const source=object(value);
  const target=structuredClone(defaults[slot]);
  const record=object(target);
  for (const [field,,min,max,step] of fields[slot]??[]) {
    const raw=source[field];
    if(isNumber(raw)) record[field]=clamp(step===1?Math.round(raw):raw,min,max);
  }
  if(slot==='background'||slot==='cover'||slot==='vinyl') record.file=mediaName(source.file,defaults[slot].file);
  if(slot==='spectrum') {
    if(typeof source.color==='string' && /^#[0-9a-f]{6}$/i.test(source.color)) record.color=source.color;
    if(typeof source.type==='string' && Object.hasOwn(spectrumTypes,source.type)) record.type=source.type;
    const type=record.type as VisualStyle;
    if(source.visual||!isLegacyStyle(type)) record.visual=normalizeVisual(type,source.visual);
    if(isNumber(source.count)&&record.visual) record.count=clamp(Math.round(source.count),8,192);
  }
  if(slot==='lyrics') {
    if(typeof source.font==='string' && Object.hasOwn(lyricFonts,source.font)) record.font=source.font;
    const cues=parseCues(source.cues??[],duration,source.confirmed===true);
    record.cues=cues;
    record.confirmed=confirmedLyrics(cues);
    if(source.design) record.design=normalizeLyricDesign(source.design);
  }
  return target;
}

export function normalizeProject(input: unknown, duration = Infinity): Project {
  const raw = object(input);
  const result: Project = structuredClone(defaults);
  for (const key of songTextKeys) {
    const text = raw[key];
    if (typeof text === 'string') result[key] = text.trim().slice(0,80);
    const visible = object(raw.textVisible)[key];
    if (typeof visible === 'boolean') result.textVisible[key] = visible;
  }
  if(raw.lyricVersion!==undefined&&raw.lyricVersion!==1&&raw.lyricVersion!==2) throw new Error('当前工具无法读取此歌词版本。');
  result.singers=normalizeSingers(raw.singers,isImageFileName);
  result.fps = raw.fps === 60 ? 60 : 30;
  for (const key of Object.keys(layers) as Layer[]) {
    if(key!=='hud') Object.assign(result,{[key]:normalizeSettings(key,raw[key],duration)});
  }
  if(raw.schemaVersion!==undefined && raw.schemaVersion!==1 && raw.schemaVersion!==sceneSchemaVersion) {
    throw new Error('当前工具无法读取此配置版本。');
  }
  result.sceneLayers=raw.schemaVersion===sceneSchemaVersion
    ? normalizeSceneLayers(raw.sceneLayers,isImageFileName,(slot,value)=>normalizeSettings(slot,value,duration))
    : migrateLayers(object(raw.visible));
  return result;
}

export const frameAt = (seconds: number, fps: number) => Math.round(seconds * fps);
export function clock(seconds: number) {
  const whole = Math.floor(Math.max(0, seconds) + 0.00001);
  return `${Math.floor(whole / 60).toString().padStart(2, '0')}:${(whole % 60).toString().padStart(2, '0')}`;
}
