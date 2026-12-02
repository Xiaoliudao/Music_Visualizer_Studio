import type {Project,RenderLayer} from './project.ts';
import {sceneSettings} from './canvas-model.ts';

export type RenderEngineOptions = {
  pipeline:'auto'|'fast'|'remotion';
  mode:'auto'|'gpu'|'cpu'; graphics:'auto'|'default'|'angle'|'software';
  quality:'fast'|'balanced'|'high'; concurrency:number|null;
};

export function planExport({layer,height,fps,project,engine,still}:{
  layer:RenderLayer; height:number; fps:number; still?:boolean;
  project:Project;engine:RenderEngineOptions;
}):{pipeline:'fast'|'remotion'|'srt'; reason:string|null; blocked:boolean} {
  if (layer==='srt') return {pipeline:'srt',reason:null,blocked:false};
  if (engine.pipeline==='remotion') return {pipeline:'remotion',reason:null,blocked:false};
  let reason=null;
  if (still) reason='PNG 静帧使用兼容渲染。';
  else if (layer==='background') reason='背景 MP4 是独立图层导出。';
  else if (layer!=='full') reason='透明 MOV 分层素材需要保留 Alpha 通道。';
  else if ((height!==1080 && height!==2160) || (fps!==30 && fps!==60)) {
    reason='Fast GPU 支持 1080p 和 4K 的 30／60 FPS 成片。';
  } else if (project.sceneLayers.some(node=>node.slot==='particles' && node.visible && node.opacity>0 && sceneSettings(project,node,'particles').count>0)) {
    reason='粒子效果已启用，需保留完整画面。';
  } else if (engine.mode!=='auto' || !['auto','default'].includes(engine.graphics) || engine.concurrency!==null) {
    reason='手动设置的编码方式、图形后端或并发数由 Remotion 执行。';
  }
  return {pipeline:reason?'remotion':'fast',reason,blocked:reason!==null && engine.pipeline==='fast'};
}

