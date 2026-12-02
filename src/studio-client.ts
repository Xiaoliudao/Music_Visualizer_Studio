import type {AudioTrack} from './analysis.ts';
import type {Project} from './project.ts';

export type {RenderEngineOptions} from './export-plan.ts';
export type RenderHardware = {
  cpu:string|null; threads:number; ramMiB:number; availableRamMiB:number;
  gpu:string|null; vramMiB:number|null; availableVramMiB:number|null; driver:string|null;
  nvenc:boolean|null; reason:string|null; rendererVersion:string|null; mediaVersion:string|null;
};
export type ExportStatus = 'running'|'cancelling'|'complete'|'failed'|'cancelled'|'deleted';
export type ExportRecord = {
  id:string; name:string; filename:string|null; status:ExportStatus; createdAt:number; size:number|null;
  width:number|null; height:number|null; fps:number|null; duration:number|null; format:string; error?:string|null;
  projectId?:string|null; projectName?:string; removedProject?:string; outputDirectory?:string|null; engine?:{pipeline?:'fast'|'remotion';encoder?:string|null};
};
export type ExportJob = ExportRecord & {
  stage:string; progress:number; renderedFrames:number; encodedFrames:number; totalFrames:number;
  speed:number|null; eta:number|null; elapsed:number; busy:boolean;
  engine?:{
    pipeline?:'fast'|'remotion';
    encoder:string|null; hardwareEncoding:boolean|null; concurrency:number|null; fallback:string|null;
    graphicsInfo:{renderer:string|null; hardware:boolean|null}|null;
  };
  telemetry?:{
    cpu:number|null; gpu:number|null; encode:number|null; vramMiB:number|null; vramTotalMiB:number|null;
    ramMiB:number; ramTotalMiB:number; sampledAt:number;
  };
};
export type ProjectEntry={
  id:string;name:string;song:string|null;duration:number|null;createdAt:number;updatedAt:number;
  archivedAt:number|null;thumbnail:string|null;state:'ready'|'draft'|'archived'|'unavailable';issue?:string;
};
export type TemplateEntry={
  id:string;name:string;description:string;category:string;builtin:boolean;createdAt:number;thumbnail:string|null;hasImages:boolean;
};
export type Workspace = {project:Project;audio:AudioTrack|null;revision:string};
export type StudioState = Workspace & {active:ExportJob|null;projectKey:string;legacyDraftKey:string;entry:ProjectEntry};
export type Route = 'home'|'templates'|'exports'|`editor/${string}`;
export const editorRoute=(id:string):`editor/${string}`=>`editor/${id}`;
export const projectRequest=(id:string,path:string)=>'projects/'+encodeURIComponent(id)+'/'+path;
export const projectMedia=(id:string)=>'/api/'+projectRequest(id,'media');
export const projectApi=<T,>(id:string,path:string,input?:object|File)=>api<T>(projectRequest(id,path),input);

export class StudioError extends Error {
  constructor(message:string, readonly status:number) {super(message);}
}
export async function api<T>(path:string,input?:object | File):Promise<T> {
  const options:RequestInit=input===undefined ? {} : {method:'POST',headers:{'X-Visualizer-Request':'studio'},
    body:input instanceof File ? input : JSON.stringify(input)};
  let response:Response;
  try { response=await fetch('/api/'+path,options); }
  catch { throw new Error('无法连接本机工作台。'); }
  const result=await response.json();
  if (!response.ok) throw new StudioError(result.error ?? '请求失败。',response.status);
  return result;
}
export const message = (error:unknown) => error instanceof Error ? error.message : '操作失败。';

export function formatBytes(size:number|null|undefined) {
  if (size==null) return '—';
  if (size<1024) return size+' B';
  if (size<1024**2) return (size/1024).toFixed(1)+' KiB';
  if (size<1024**3) return (size/1024**2).toFixed(1)+' MiB';
  return (size/1024**3).toFixed(2)+' GiB';
}
