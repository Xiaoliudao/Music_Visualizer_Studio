import {createHash} from 'node:crypto';
import {createReadStream, copyFileSync, statSync, writeFileSync} from 'node:fs';
import {extname, resolve} from 'node:path';
import {analysisParameters, analyzeSpectrum, decodeAnalysisSamples} from './audio-analysis.mjs';
import {analyzeVisualData,ensureVisualCache,visualFileName} from './audio-visual-cache.mjs';
import {audioPath,mediaDir} from './runtime.mjs';
import {visualAnalysisVersion} from '../src/audio-visual-format.ts';
import {ffmpegProgress} from './media-process.mjs';
import {probeMedia, readJson, trackFor, writeJson} from './project-state.mjs';

const folder = process.argv[2];
const report = (stage,progress = null) => console.log(JSON.stringify({stage,progress}));

try {
  const {name,file} = readJson(resolve(folder,'source.json'));
  report('metadata',0);
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part);
  const sourceHash = hash.digest('hex');
  const key = createHash('sha256').update(sourceHash).update(JSON.stringify(analysisParameters)).digest('hex');
  let cached;
  try { cached=trackFor({key,name}); } catch {}
  if (cached?.info.sourceHash===sourceHash) {
    report('analysis',50);
    await ensureVisualCache(audioPath(cached.info.audioFile),resolve(mediaDir,cached.info.visualFile));
    writeJson(resolve(folder,'result.json'),{info:{...cached.info,originalExtension:extname(name).toLowerCase()},reused:true});
    report('save',98);
  } else {
    await analyze(file,name,sourceHash,key);
  }
} catch (error) {
  writeJson(resolve(folder,'result.json'),{error:'无法读取或分析音频。'+error.message});
  process.exitCode=1;
}

async function analyze(file,name,sourceHash,key) {
  const media = probeMedia(file);
  const audio = media.streams.find((stream) => stream.codec_type === 'audio');
  if (!audio?.codec_name || !Number(audio.sample_rate) || !audio.channels) throw new Error('文件中没有可解码的音频轨。');
  const duration = Number(audio.duration) || Number(media.format.duration);
  const wav = resolve(folder,'playback.wav');
  report('decode',null);
  if (media.format.format_name === 'wav' && ['pcm_s16le','pcm_s24le','pcm_s32le','pcm_f32le'].includes(audio.codec_name)) {
    copyFileSync(file,wav);
  } else {
    await ffmpegProgress(['-i',file,'-map','0:a:0','-vn','-c:a','pcm_f32le',wav],
      (seconds)=>report('decode',duration>0 ? Math.min(48,Math.round(5+43*seconds/duration)) : null));
  }
  report('analysis',50);
  const samples=decodeAnalysisSamples(wav);
  const spectrum=analyzeSpectrum(samples,(fraction)=>report('analysis',Math.min(96,50+Math.round(46*fraction))));
  writeFileSync(resolve(folder,'visual.bin'),analyzeVisualData(samples));
  const format = media.format.format_name === 'aac' ? 'AAC'
    : media.format.format_name.includes('m4a') ? 'M4A' : media.format.format_name.split(',')[0].toUpperCase();
  const info={...spectrum.info,key,sourceHash,parameters:analysisParameters,analysisVersion:visualAnalysisVersion,
    visualFile:visualFileName(key),audioFile:'audio-'+key+'.wav',audioLabel:name,
    format,codec:audio.codec_name,sourceSampleRate:Number(audio.sample_rate),sourceChannels:audio.channels,
    size:statSync(file).size,originalExtension:extname(name).toLowerCase()};
  writeFileSync(resolve(folder,'data.bin'),spectrum.data);
  writeJson(resolve(folder,'result.json'),{info});
  report('save',98);
}

