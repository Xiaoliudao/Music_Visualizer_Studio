import {execFile} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {cpus, freemem, tmpdir, totalmem} from 'node:os';
import {dirname, resolve} from 'node:path';
import {promisify} from 'node:util';
import {cacheRoot,findFfmpeg} from './runtime.mjs';
import {probeMedia, readJson, writeJson} from './project-state.mjs';

const exec = promisify(execFile);
const require = createRequire(import.meta.url);
const probeFile = resolve(cacheRoot, 'nvenc.json');
const MiB = 1024 ** 2;
export const chromiumOptions = {
  default: {},
  angle: {gl:'angle',flags:{'use-angle':'d3d11',force_high_performance_gpu:true}},
  software: {gl:'swangle'},
};
const options = {
  pipeline: ['auto','fast','remotion'],
  mode: ['auto','gpu','cpu'],
  graphics: ['auto',...Object.keys(chromiumOptions)],
  quality: ['fast','balanced','high'],
};

export function engineSpec(raw = {}, concurrency) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('渲染引擎设置无效。');
  const engine = {};
  for (const [key,values] of Object.entries(options)) {
    const value = raw[key] ?? (key === 'quality' ? 'balanced' : 'auto');
    if (!values.includes(value)) throw new Error('渲染引擎设置无效。');
    engine[key] = value;
  }
  engine.concurrency = raw.concurrency ?? concurrency ?? null;
  if (engine.concurrency !== null && (!Number.isInteger(engine.concurrency) || engine.concurrency < 1 || engine.concurrency > 12)) {
    throw new Error('并发数必须介于 1 到 12。');
  }
  return engine;
}


export function autoConcurrency(height, availableVramMiB=null) {
  const availableGiB = freemem() / 1024 ** 3;
  const budget = height === 2160 ? 3 : 4;
  const limit = availableGiB<3 || (availableVramMiB!==null && availableVramMiB<1536) ? 1
    : availableGiB<5 || (availableVramMiB!==null && availableVramMiB<3072) ? 2
    : budget;
  return Math.max(1,Math.min(limit,Math.floor(cpus().length/2)));
}

function rendererFfmpeg() {
  if (process.platform !== 'win32' || process.arch !== 'x64') return null;
  const path = require.resolve('@remotion/compositor-win32-x64-msvc/package.json');
  return resolve(dirname(path),'ffmpeg.exe');
}

const number = (value) => /^\d+(?:\.\d+)?$/.test(value ?? '') ? Number(value) : null;
async function nvidia(fields, selected = false) {
  try {
    const {stdout} = await exec('nvidia-smi',[
      '--query-gpu='+fields.join(','),'--format=csv,noheader,nounits',...(selected ? ['-i','0'] : []),
    ], {windowsHide:true,timeout:2000});
    return stdout.trim().split(/\r?\n/).filter(Boolean).map(row=>row.split(',').map(s=>s.trim()));
  } catch { return []; }
}

function readNvenc(key) {
  try {
    const value = readJson(probeFile);
    if (value.key === key && Date.now()-value.checkedAt < (value.ok ? 24*3600000 : 5*60000)) return value;
  } catch {}
  return null;
}

const gpuIdentity = () => nvidia(['name','memory.total','memory.free','driver_version'],true);
const makeKey = (gpu,mediaProgram) => JSON.stringify([4,rendererFfmpeg(),mediaProgram,require('@remotion/renderer/package.json').version,gpu[0],gpu[3]]);

async function encodeProbe(program,mediaProgram) {
  const folder=mkdtempSync(resolve(tmpdir(),'visualizer-nvenc-'));
  const input=resolve(folder,'input.mp4');
  const output=resolve(folder,'output.mp4');
  const options={windowsHide:true,timeout:15000};
  try {
    await exec(mediaProgram,[
      '-v','error','-nostdin','-f','lavfi','-i','color=c=black:s=3840x2160:r=60',
      '-frames:v','12','-c:v','mpeg4','-q:v','3','-threads','2',input,
    ],options);
    await exec(program,['-v','error','-nostdin','-i',input,'-c:v','h264_nvenc','-b:v','65M',output],options);
    const video=probeMedia(output).streams.find(stream=>stream.codec_type==='video');
    const ok=video?.width===3840 && video.height===2160 && video.r_frame_rate==='60/1' &&
      Number(video.nb_frames)===12 && /\bh264_nvenc\b/.test(video.tags?.encoder ?? '');
    return {ok,reason:ok ? null : '未能确认 NVENC 生成的 4K60 测试视频。'};
  } catch(error) {
    return {ok:false,reason:error.stderr?.trim() || error.message};
  } finally {rmSync(folder,{recursive:true,force:true,maxRetries:3});}
}

export async function verifyNvenc() {
  const [gpu] = await gpuIdentity();
  if (!gpu || !rendererFfmpeg()) return {ok:false,reason:'未检测到可用的 NVIDIA 显卡或 Remotion Windows 编码器。'};
  let mediaProgram;
  try {mediaProgram=findFfmpeg();}
  catch(error) {return {ok:false,reason:error.message};}
  const key=makeKey(gpu,mediaProgram);
  const cached=readNvenc(key);
  const availableVramMiB=number(gpu[2]);
  if(cached) return {...cached,availableVramMiB};
  const result={...await encodeProbe(rendererFfmpeg(),mediaProgram),key,checkedAt:Date.now()};
  try {writeJson(probeFile,result);} catch {}
  return {...result,availableVramMiB};
}

async function ffmpegVersion(program) {
  try {
    const {stdout}=await exec(program,['-version'],{windowsHide:true,timeout:3000});
    return stdout.split(/\r?\n/)[0].split(' Copyright')[0];
  } catch { return null; }
}

let versions;
export async function engineInfo() {
  let mediaProgram;
  try {mediaProgram=findFfmpeg();} catch {}
  versions ??= Promise.all([ffmpegVersion(rendererFfmpeg()),mediaProgram?ffmpegVersion(mediaProgram):null]);
  const [rows,[rendererVersion,mediaVersion]]=await Promise.all([gpuIdentity(),versions]);
  const gpu=rows[0];
  const nvenc=gpu&&mediaProgram ? readNvenc(makeKey(gpu,mediaProgram)) : null;
  return {
    cpu:cpus()[0]?.model.trim() ?? null, threads:cpus().length, ramMiB:Math.round(totalmem()/MiB),
    availableRamMiB:Math.round(freemem()/MiB),
    gpu:gpu?.[0] ?? null, vramMiB:number(gpu?.[1]), availableVramMiB:number(gpu?.[2]), driver:gpu?.[3] ?? null,
    nvenc:gpu ? nvenc?.ok ?? null : false, reason:nvenc?.reason ?? null, rendererVersion, mediaVersion,
    recommended4kConcurrency:autoConcurrency(2160,number(gpu?.[2])),
  };
}

export async function graphicsInfo(browser) {
  try {
    const {value:{gpu}} = await browser.connection.send('SystemInfo.getInfo');
    const renderer = gpu.auxAttributes?.glRenderer || null;
    const compositing = gpu.featureStatus?.gpu_compositing ?? null;
    const rasterization = gpu.featureStatus?.rasterization ?? null;
    const hardware = renderer && compositing
      ? compositing.startsWith('enabled') && !/swiftshader|llvmpipe|software|basic render|warp/i.test(renderer)
      : null;
    return {renderer, hardware, compositing, rasterization, devices:gpu.devices.map(d=>d.deviceString).filter(Boolean)};
  } catch { return {renderer:null,hardware:null,compositing:null,rasterization:null}; }
}

function cpuTimes() {
  return cpus().reduce(([idle,total],{times})=>[
    idle+times.idle,total+Object.values(times).reduce((sum,value)=>sum+value,0),
  ],[0,0]);
}

export function monitorResources(report) {
  let previous=cpuTimes();
  let busy=false;
  let stopped=false;
  const timer=setInterval(async()=>{
    if (busy) return;
    busy=true;
    try {
      const [gpu]=await nvidia(['utilization.gpu','utilization.encoder','memory.used','memory.total'],true);
      if (stopped) return;
      const next=cpuTimes();
      const elapsed=next[1]-previous[1];
      const cpu=elapsed>0 ? Math.round(100*(1-(next[0]-previous[0])/elapsed)) : null;
      previous=next;
      report({cpu,gpu:number(gpu?.[0]),encode:number(gpu?.[1]),vramMiB:number(gpu?.[2]),vramTotalMiB:number(gpu?.[3]),
        ramMiB:Math.round((totalmem()-freemem())/MiB),ramTotalMiB:Math.round(totalmem()/MiB),sampledAt:Date.now()});
    } finally {busy=false;}
  },2000);
  timer.unref();
  return ()=>{stopped=true;clearInterval(timer);};
}

const presets = {
  fast:{crf:20,x264Preset:'veryfast',rate:14},
  balanced:{crf:17,x264Preset:'fast',rate:20},
  high:{crf:15,x264Preset:'medium',rate:34},
};
export function encodingOptions(quality, height, fps, gpu) {
  const {crf,x264Preset,rate} = presets[quality];
  if (!gpu) return {hardwareAcceleration:'disable',crf,x264Preset};
  const bitrate=Math.max(1,Math.round(rate*(height/2160)**1.7*(fps/60)**0.65));
  return {hardwareAcceleration:'required',videoBitrate:bitrate+'M'};
}

export function isNvencError(error) {
  return /nvenc|no capable devices|cannot load nvcuda|does not support hardware acceleration/i.test(error.message);
}

