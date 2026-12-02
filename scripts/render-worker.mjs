import {bundle} from '@remotion/bundler';
import {renderMedia, renderStill, selectComposition} from '@remotion/renderer';
import {appendFileSync, copyFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {mediaDir, root} from './runtime.mjs';
import {ensureVisualCache,validVisualCache} from './audio-visual-cache.mjs';
import {compositionId} from '../src/project.ts';
import {lyricExportIssue,primaryLyrics,wantsVisualData} from '../src/canvas-model.ts';
import {probeMedia, readJson, writeJson} from './project-state.mjs';
import {ffmpegProgress} from './media-process.mjs';
import {autoConcurrency, chromiumOptions, encodingOptions, engineSpec, graphicsInfo, isNvencError, monitorResources, verifyNvenc} from './render-engine.mjs';
import {planExport} from '../src/export-plan.ts';
import {exportLyrics} from '../src/lyrics-formats.ts';
import {stageProgress} from './export-progress.mjs';

const folder = process.argv[2];
const status = resolve(folder,'progress.json');
const result = resolve(folder,'result.json');
const log = resolve(folder,'render.log');
const note = (line) => {
  try { appendFileSync(log,line+'\n','utf8'); } catch {}
};
process.on('uncaughtExceptionMonitor',(error)=>note(error.stack ?? error.message));
// The Windows guard starts the worker without a console.
for (const stream of [process.stdout,process.stderr]) {
  stream.write = (chunk,encoding,callback) => {
    note(typeof chunk==='string' ? chunk : Buffer.from(chunk).toString('utf8'));
    if (typeof encoding==='function') encoding();
    else if (typeof callback==='function') callback();
    return true;
  };
}
const {openStudioBrowser}=await import('./studio-browser.mjs');
const spec = readJson(resolve(folder,'snapshot.json'));
const {project,layer,fps,height,startFrame,frames,format,range,still} = spec;
const engine = spec.engine ? {pipeline:'remotion',...spec.engine} : engineSpec({pipeline:'remotion'},spec.concurrency);
const plan = spec.plan ?? planExport({...spec,engine});
const startedAt = performance.now();
const timings = {};
const secondsSince = (start) => (performance.now()-start)/1000;
const duration = frames / fps;
const delay = startFrame / fps;
const output = resolve(folder,'result.'+format.toLowerCase());
const publicDir = resolve(folder,'public');
const clip = {stage:'prepare',progress:0,renderedFrames:0,encodedFrames:0,speed:null,eta:null};
let lastWrite = 0;

function progress(values, force = false) {
  const changed=values.stage && values.stage!==clip.stage;
  if (changed) Object.assign(clip,{speed:null,eta:null});
  Object.assign(clip,values);
  const now = Date.now();
  if (!force && !changed && now-lastWrite < 420) return;
  lastWrite = now;
  try { writeJson(status,clip); }
  catch (error) {
    // A transient Windows file lock may delay a status update without stopping the render.
    if (!['EPERM','EBUSY','EACCES'].includes(error.code)) throw error;
  }
}

function subtitles() {
  const text=exportLyrics(primaryLyrics(project).cues,'srt',{from:delay,to:delay+duration});
  progress({stage:'write',progress:90},true);
  writeFileSync(output,text,'utf8');
}

async function openRenderBrowser(actual) {
  const open = (graphics) => openStudioBrowser({chromiumOptions:chromiumOptions[graphics]});
  const instance = await open(actual.graphics);
  actual.graphicsInfo = await graphicsInfo(instance);
  const devices = actual.graphicsInfo.devices;
  if (engine.graphics !== 'auto' || engine.mode === 'cpu' ||
      !devices?.some(device=>/NVIDIA/i.test(device)) ||
      (actual.graphicsInfo.hardware && /NVIDIA/i.test(actual.graphicsInfo.renderer))) return instance;
  let candidate;
  try {
    candidate=await open('angle');
    const info=await graphicsInfo(candidate);
    if (info.hardware && /NVIDIA/i.test(info.renderer)) {
      await instance.close({silent:true});
      Object.assign(actual,{graphics:'angle',graphicsInfo:info});
      return candidate;
    }
  } catch (error) { note('无法尝试 NVIDIA ANGLE。'+error.message); }
  await candidate?.close({silent:true});
  return instance;
}

async function renderAttempt(shared, actual, image, alpha, useGpu, concurrency) {
  const measure=stageProgress();
  let renderStarted=performance.now();
  let lastFrameAt=null;
  await renderMedia({
    ...shared, muted:true, concurrency, frameRange:[0,frames-1], outputLocation:image,
    ...(alpha ? {codec:'prores',proResProfile:'4444',pixelFormat:'yuva444p10le',imageFormat:'png'}
      : {codec:'h264',colorSpace:'bt709',imageFormat:'jpeg',jpegQuality:93,pixelFormat:'yuv420p',
        ...encodingOptions(engine.quality,height,fps,useGpu)}),
    onStart: ({resolvedConcurrency,parallelEncoding}) => {
      renderStarted=performance.now();
      timings.init=secondsSince(startedAt);
      Object.assign(actual,{concurrency:resolvedConcurrency,parallelEncoding});
      progress({...measure('render',0,frames),progress:8},true);
    },
    // Observe the actual encoder with the public callback and return the command unchanged.
    ffmpegOverride: ({args}) => {
      const index=args.indexOf('-c:v');
      const encoder=index<0 ? null : args[index+1];
      if (encoder && encoder !== 'copy') {
        actual.encoder=encoder;
        actual.hardwareEncoding=encoder==='h264_nvenc';
        progress({},true);
      }
      return args;
    },
    onProgress: ({progress:amount, renderedFrames, encodedFrames, renderedDoneIn, encodedDoneIn}) => {
      if (renderedFrames>=frames && lastFrameAt === null) lastFrameAt=performance.now();
      if (renderedDoneIn!==null) timings.remotionFrames=renderedDoneIn/1000;
      if (encodedDoneIn!==null) timings.remotionEncode=encodedDoneIn/1000;
      const stage=renderedFrames<frames ? 'render' : 'encode';
      const count=stage==='render'?renderedFrames:encodedFrames;
      progress({...measure(stage,count,frames),progress:Math.max(clip.progress,Math.min(93,Math.floor(8+amount*85))),
        renderedFrames,encodedFrames});
    },
  });
  timings.frames=((lastFrameAt ?? performance.now())-renderStarted)/1000;
  timings.encodeTail=lastFrameAt===null ? null : secondsSince(lastFrameAt);
  const stream=probeMedia(image).streams.find(stream=>stream.codec_type==='video');
  const reported=stream?.tags?.encoder;
  const encoder=reported?.match(/\b(?:h264_nvenc|libx264|prores_ks)\b/)?.[0] ?? actual.encoder;
  if (useGpu && encoder!=='h264_nvenc') throw new Error('NVENC 输出的编码器身份无法确认。');
  actual.encoder=encoder;
  actual.hardwareEncoding=encoder ? encoder==='h264_nvenc' : null;
}

async function muxVideo(image, browserEncoded = false) {
  const info = readJson(resolve(publicDir,'media/analysis.json'));
  const muxStart=performance.now();
  const measure=stageProgress();
  progress({stage:'mux',progress:94,renderedFrames:frames,encodedFrames:frames,speed:null,eta:null},true);
  await ffmpegProgress(['-i',image,'-ss',String(delay),'-i',resolve(publicDir,'media',info.audioFile),
    '-map','0:v:0','-map','1:a:0','-c:v','copy',
    // Keep the same SDR transfer tag as the compatibility pipeline for NLEs.
    ...(browserEncoded?['-bsf:v','h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
      '-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709']:[]),
    '-c:a','aac','-b:a','320k','-t',String(duration),'-movflags','+faststart',output],
  (seconds)=>progress({...measure('mux',seconds,duration),
    progress:Math.max(clip.progress,Math.min(98,94+Math.floor(seconds/duration*4)))}));
  timings.mux=secondsSince(muxStart);
}

async function browserVideo(pipeline) {
  const {renderInBrowser}=await import('./browser-render.mjs');
  const image=resolve(folder,'image.mp4');
  const measure=stageProgress();
  const actual={pipeline:pipeline==='canvas'?'canvas':'fast',mode:engine.mode,encoder:'WebCodecs H.264',
    hardwareEncoding:null,concurrency:1};
  progress({engine:actual},true);
  const stopMonitoring=monitorResources(telemetry=>{
    try { progress({telemetry}); } catch(error) { note(error.message); }
  });
  try {
    const details=await renderInBrowser({folder,spec:{project,width:spec.width,height,fps,frames,startFrame,range,pipeline,
      videoBitrate:Number.parseInt(encodingOptions(engine.quality,height,fps,true).videoBitrate,10)*1000000},output:image,note,
      onProgress:({stage,renderedFrames,encodedFrames},graphics,software)=>{
        actual.graphicsInfo=graphics;
        if (software) actual.hardwareEncoding=false;
        const count=stage==='render'?renderedFrames:encodedFrames;
        const timing=stage==='transfer' ? {stage,speed:null,eta:null} : measure(stage,count,frames);
        progress({...timing,renderedFrames,encodedFrames,progress:Math.min(93,8+Math.floor(85*encodedFrames/frames))});
      }});
    Object.assign(actual,{graphicsInfo:details.graphics,nativeCapture:details.nativeCapture,
      hardwareEncoding:false,webCodecs:details.encoder});
    Object.assign(timings,{browser:details.elapsed,browserSeconds:details.browser.browserSeconds});
    return image;
  } finally {stopMonitoring();}
}

async function video(fallback = null) {
  const alpha = format === 'MOV';
  const actual = {pipeline:'remotion',mode:engine.mode,graphics:engine.graphics==='auto'?'default':engine.graphics,
    graphicsInfo:null,encoder:null,hardwareEncoding:null,concurrency:null,parallelEncoding:null,fallback};
  progress({engine:actual},true);
  let hardware = false;
  let availableVramMiB = null;
  if (!alpha && !still && engine.mode !== 'cpu') {
    const probe = await verifyNvenc();
    hardware = probe.ok;
    availableVramMiB = probe.availableVramMiB ?? null;
    if (!hardware) {
      actual.fallback = [actual.fallback,probe.reason].filter(Boolean).join(' ');
      if (engine.mode === 'gpu') throw new Error('NVENC 验证失败。'+probe.reason);
    }
  }
  if (alpha && engine.mode==='gpu') actual.fallback=[actual.fallback,'透明 ProRes 4444 使用软件编码保留 Alpha。'].filter(Boolean).join(' ');

  const serveUrl = await bundle({entryPoint:resolve(root,'src/remotion.tsx'),publicDir,
    outDir:resolve(folder,'bundle'),onProgress:(percent)=>progress({progress:Math.min(7,Math.floor(percent*0.07))})});
  const instance = await openRenderBrowser(actual);
  const inputProps = {project,layer,startFrame,playAudio:false,preview:range === 'preview',
    acceleratedGraphics:actual.graphicsInfo.hardware===true};
  const stopMonitoring=monitorResources(telemetry=>{
    try { progress({telemetry}); } catch (error) { note(error.message); }
  });
  try {
    const composition = await selectComposition({serveUrl,id:compositionId,inputProps,puppeteerInstance:instance});
    const shared = {serveUrl,composition,inputProps,puppeteerInstance:instance,scale:height/2160};
    if (still) {
      progress({stage:'render',progress:8},true);
      await renderStill({...shared,frame:0,imageFormat:'png',output});
      return;
    }
    const image = layer === 'full' ? resolve(folder,'image.mp4') : output;
    const concurrency=engine.concurrency ?? autoConcurrency(height,availableVramMiB);
    try { await renderAttempt(shared,actual,image,alpha,hardware,concurrency); }
    catch (error) {
      if (!hardware || engine.mode!=='auto' || !isNvencError(error)) throw error;
      actual.fallback=[actual.fallback,'NVENC 失败，改用 CPU 重新生成。'+error.message].filter(Boolean).join(' ');
      actual.encoder=actual.hardwareEncoding=null;
      rmSync(image,{force:true});
      progress({stage:'prepare',progress:7,renderedFrames:0,encodedFrames:0,speed:null,eta:null},true);
      await renderAttempt(shared,actual,image,alpha,false,concurrency);
    }
    if (layer === 'full') await muxVideo(image);
  } finally {
    stopMonitoring();
    await instance.close({silent:true});
  }
}

try {
  const lyricIssue=lyricExportIssue(project,layer);
  if(lyricIssue) throw new Error(lyricIssue);
  progress({},true);
  if(wantsVisualData(project,layer)) {
    const info=readJson(resolve(publicDir,'media/analysis.json'));
    const destination=resolve(publicDir,'media',info.visualFile);
    if(!validVisualCache(destination)) {
      const cache=resolve(mediaDir,info.visualFile);
      await ensureVisualCache(resolve(publicDir,'media',info.audioFile),cache);
      copyFileSync(cache,destination);
    }
  }
  if (layer === 'srt') subtitles();
  else if (spec.prototype) await muxVideo(await browserVideo(spec.prototype),true);
  else if (plan.pipeline==='fast') {
    let image;
    try { image=await browserVideo('fast'); }
    catch(error) {
      if (engine.pipeline==='fast' || error.code==='ENOSPC') throw error;
      rmSync(resolve(folder,'image.mp4'),{force:true});
      progress({stage:'prepare',progress:0,renderedFrames:0,encodedFrames:0,speed:null,eta:null},true);
      await video('Fast GPU 切换至 Remotion。'+error.message);
    }
    if (image) await muxVideo(image,true);
  } else await video(plan.reason);
  progress({stage:'write',progress:99,speed:null,eta:null},true);
  if (!statSync(output).size) throw new Error('生成文件为空。');
  let measured = duration;
  if (['MP4','MOV'].includes(format)) {
    const media = probeMedia(output);
    const video=media.streams.find(stream=>stream.codec_type==='video');
    if (!video || (layer==='full' && !media.streams.some(stream=>stream.codec_type==='audio'))) {
      throw new Error('生成文件缺少所需的音视频轨。');
    }
    const [numerator,denominator]=video.r_frame_rate.split('/').map(Number);
    const frameCount=Number(video.nb_frames);
    if (video.width!==height*16/9 || video.height!==height || numerator!==fps*denominator ||
        (Number.isFinite(frameCount) && frameCount!==frames)) {
      throw new Error('生成文件的尺寸、帧率或帧数与任务快照不一致。');
    }
    measured = Number(media.format.duration) || duration;
  }
  writeJson(result,{success:true,duration:measured,engine:clip.engine,timings});
} catch (error) {
  note(error.stack ?? error.message);
  writeJson(result,{success:false,error:error.message,engine:clip.engine,timings});
  process.exitCode=1;
}

