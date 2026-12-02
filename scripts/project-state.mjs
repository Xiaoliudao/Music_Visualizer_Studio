import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync, renameSync, statSync, writeFileSync, rmSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {defaultProject} from './runtime.mjs';
import {defaults,normalizeProject} from '../src/project.ts';
import {projectImageFiles,settingSlot} from '../src/canvas-model.ts';
import {visualFileName} from './audio-visual-cache.mjs';
import {visualAnalysisVersion} from '../src/audio-visual-format.ts';

const revisionOf=bytes=>createHash('sha256').update(bytes).digest('hex');

export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
export function writeJson(file, value) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    const bytes=JSON.stringify(value,null,2)+'\n';
    writeFileSync(temp,bytes,{flag:'wx'});
    renameSync(temp,file);
    return revisionOf(bytes);
  } finally { rmSync(temp, {force:true}); }
}

const require = createRequire(import.meta.url);
export function probeMedia(file) {
  let packaged;
  if (process.platform === 'win32' && process.arch === 'x64') {
    try {
      const manifest = require.resolve('@remotion/compositor-win32-x64-msvc/package.json');
      packaged = resolve(dirname(manifest), 'ffprobe.exe');
    } catch {}
  }
  for (const program of [process.env.FFPROBE_PATH, packaged, 'ffprobe'].filter(Boolean)) {
    const result = spawnSync(program, ['-v','error','-show_streams','-show_format','-of','json',file],
      {encoding:'utf8', windowsHide:true, maxBuffer:2*1024*1024});
    if (result.status === 0) return JSON.parse(result.stdout);
    if (!result.error) throw new Error(result.stderr.trim() || 'FFprobe 无法识别文件。');
  }
  throw new Error('找不到 FFprobe，请安装项目依赖或设置 FFPROBE_PATH。');
}

const legacyMetadata=new Map();
export function trackFor(pointer,ctx=defaultProject) {
  if (pointer === null) return null;
  if (pointer !== undefined && !/^[a-f0-9]{64}$/.test(pointer?.key ?? '')) {
    throw new Error('音频缓存标识无效。');
  }
  const managed = pointer !== undefined;
  const metadataFile = managed ? 'analysis-' + pointer.key + '.json' : 'analysis.json';
  const dataFile = managed ? 'analysis-' + pointer.key + '.bin' : 'analysis.bin';
  const file=ctx.media(metadataFile);
  if (!existsSync(file)) {
    if (!managed) return null;
    throw new Error('当前音频的分析文件缺失，请重新导入音频。');
  }
  let info = readJson(file);
  const waveform=statSync(ctx.media(dataFile));
  if (waveform.size !== info.frameCount * (info.bandCount + info.channels.length)) {
    throw new Error('当前音频的分析数据不完整。');
  }
  const source=ctx.audioPath(info.audioFile);
  const sourceStat=statSync(source);
  if (!managed) {
    const tag = String(sourceStat.mtimeMs) + ':' + sourceStat.size;
    let cached=legacyMetadata.get(source);
    if(cached?.tag!==tag) {
      const media=probeMedia(source);
      const audio=media.streams.find(stream=>stream.codec_type==='audio');
      cached={tag,format:'WAV',sourceSampleRate:Number(audio.sample_rate),sourceChannels:audio.channels,size:sourceStat.size};
      legacyMetadata.set(source,cached);
      if(legacyMetadata.size>64) legacyMetadata.delete(legacyMetadata.keys().next().value);
    }
    const {tag:_tag,...details}=cached;
    info = {...info, ...details};
  } else if (info.key !== pointer.key) {
    throw new Error('分析数据与当前音频不匹配。');
  }
  if (pointer?.name) info.audioLabel = pointer.name;
  const key = managed ? pointer.key : 'legacy-' + statSync(file).mtimeMs + '-' + sourceStat.mtimeMs;
  info={...info,analysisVersion:visualAnalysisVersion,visualFile:visualFileName(key)};
  return {key, metadataFile, dataFile, info};
}

export function projectState(ctx=defaultProject) {
  const source=existsSync(ctx.editableProjectFile)?ctx.editableProjectFile:ctx.projectFile;
  const bytes=existsSync(source)?readFileSync(source):Buffer.from('{}');
  const raw=JSON.parse(bytes.toString('utf8'));
  const pointer=raw.audio;
  const audio=trackFor(pointer,ctx);
  return {project:validateProject(raw,audio?.info.duration,ctx),pointer,audio,revision:revisionOf(bytes)};
}

export function validateProject(raw,duration,ctx=defaultProject) {
  const project = normalizeProject(raw, duration);
  for (const layer of ['background','cover','vinyl']) {
    const name=project[layer].file;
    if (!name || existsSync(ctx.media(name))) continue;
    if (name===defaults[layer].file) project[layer].file='';
  }
  for (const node of project.sceneLayers) {
    const slot=settingSlot(node);
    if (node.settings && (slot==='background'||slot==='cover'||slot==='vinyl') && 'file' in node.settings &&
        node.settings.file===defaults[slot].file && node.settings.file && !existsSync(ctx.media(node.settings.file))) {
      node.settings.file='';
    }
  }
  for (const name of projectImageFiles(project)) {
    if (!existsSync(ctx.media(name))) throw new Error('当前项目缺少图片 ' + name);
  }
  return project;
}

export function assertProjectRevision(expected,current) {
  if(expected!==current.revision) throw Object.assign(new Error('此项目已在另一页面更新。请刷新后再保存。'),{status:409});
}

export function assertProjectWritable(ctx) {
  const metadata=ctx.at('studio.project.json');
  if(existsSync(metadata)&&readJson(metadata).archivedAt) {
    throw Object.assign(new Error('此项目已归档，请先恢复项目。'),{status:409});
  }
}

export function saveProject(project,pointer,ctx=defaultProject) {
  return writeJson(ctx.editableProjectFile,{...project,audio:pointer});
}

