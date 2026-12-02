import {renderMediaOnWeb} from '@remotion/web-renderer';
import {Visualizer, defaultProps} from '../Visualizer.tsx';

type BrowserRenderSpec = {
  project: typeof defaultProps.project; width: number; height: number; fps: number; frames: number; startFrame: number;
  range: string; pipeline: 'fast'|'client'|'canvas'; videoBitrate: number;
};
type BrowserProgress = {renderedFrames: number; encodedFrames: number; stage: 'render'|'encode'|'transfer'};
type BrowserState = {progress?: BrowserProgress; result?: {browserSeconds:number}; error?: string};
declare global { interface Window {visualizerRender: BrowserState} }
const state: BrowserState = window.visualizerRender = {};

async function run() {
  const response=await fetch('./spec');
  if (!response.ok) throw new Error('无法读取导出快照。');
  const spec: BrowserRenderSpec = await response.json();
  const native = spec.pipeline !== 'canvas';
  if (native && !('drawElementImage' in CanvasRenderingContext2D.prototype)) {
    throw new Error('当前 Chromium 缺少原生 HTML-in-canvas。');
  }
  if (typeof VideoEncoder !== 'function') throw new Error('WebCodecs VideoEncoder 不可用。');

  const started = performance.now();
  const {getBlob} = await renderMediaOnWeb({
    composition:{id:'MusicVisualizer',component:Visualizer,defaultProps,durationInFrames:spec.frames,
      width:spec.width,height:spec.height,fps:spec.fps},
    inputProps:{...defaultProps,project:spec.project,startFrame:spec.startFrame,preview:spec.range==='preview'},
    muted:true,videoCodec:'h264',container:'mp4',videoBitrate:spec.videoBitrate,
    hardwareAcceleration:'prefer-software',allowHtmlInCanvas:native,pageResponsiveness:'disabled',
    outputTarget:'web-fs',logLevel:'warn',isProduction:spec.pipeline==='fast',
    onProgress:({renderedFrames,encodedFrames})=>{
      state.progress={renderedFrames,encodedFrames,
        stage:renderedFrames<spec.frames?'render':'encode'};
    },
  });
  // OPFS holds the encoded file. Upload the file body without creating an ArrayBuffer of the video.
  state.progress={renderedFrames:spec.frames,encodedFrames:spec.frames,stage:'transfer'};
  const written=await fetch('./video',{method:'POST',body:await getBlob()});
  if (!written.ok) throw new Error('浏览器视频写入失败。');
  state.result={browserSeconds:(performance.now()-started)/1000};
}
void run().catch(error=>{state.error=error instanceof Error ? error.message : String(error);});

