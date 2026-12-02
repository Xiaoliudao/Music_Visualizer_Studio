import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {existsSync,lstatSync,mkdirSync,readdirSync,renameSync,rmSync,statSync} from 'node:fs';
import {inside,itemId,projectContext,projectLibraryRoot} from './runtime.mjs';
import {projectState,readJson,writeJson} from './project-state.mjs';
import {projectExportFiles} from './export-jobs.mjs';

export function displayName(value) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>90||/[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error('名称需要 1–90 个可显示字符。');
  }
  return value.trim().normalize('NFC');
}

function directoryNotFound() {return Object.assign(new Error('找不到这个项目。'),{status:404});}
export function lookupProject(id) {
  if(typeof id!=='string'||!itemId.test(id)) throw directoryNotFound();
  const path=inside(projectLibraryRoot,id);
  if(!lstatSync(path,{throwIfNoEntry:false})?.isDirectory()) throw directoryNotFound();
  const ctx=projectContext(path,id);
  if(![ctx.projectFile,ctx.editableProjectFile,ctx.at('studio.project.json')].some(existsSync)) throw directoryNotFound();
  return ctx;
}

export function projectMetadata(ctx) {
  const file=ctx.at('studio.project.json');
  if(existsSync(file)) {
    const m=readJson(file);
    if(m.version!==1||m.id!==ctx.id) throw new Error('项目元数据版本或标识无效。');
    return m;
  }
  const stat=statSync(ctx.projectDir);
  return {version:1,id:ctx.id,name:ctx.id,
    createdAt:stat.birthtimeMs,archivedAt:null};
}

export function projectCard(ctx) {
  const data=projectMetadata(ctx);
  const config=[ctx.projectFile,ctx.editableProjectFile,ctx.at('studio.project.json')]
    .filter(existsSync).map(file=>statSync(file).mtimeMs);
  const base={id:ctx.id,name:data.name,createdAt:data.createdAt,
    updatedAt:Math.max(data.createdAt,...config),archivedAt:data.archivedAt??null,
    thumbnail:existsSync(ctx.at('thumbnail.jpg'))?'/api/projects/'+ctx.id+'/thumbnail?v='+statSync(ctx.at('thumbnail.jpg')).mtimeMs:null};
  try {
    const state=projectState(ctx);
    return {...base,song:state.audio?state.project.title:null,duration:state.audio?.info.duration??null,
      state:base.archivedAt?'archived':state.audio?'ready':'draft'};
  } catch(error) {
    return {...base,song:null,duration:null,state:'unavailable',issue:error.message};
  }
}

export function libraryProjects() {
  if(!existsSync(projectLibraryRoot)) return [];
  inside(projectLibraryRoot);
  return readdirSync(projectLibraryRoot,{withFileTypes:true})
    .filter(entry=>entry.isDirectory()&&itemId.test(entry.name))
    .flatMap(entry=>{
      try {const ctx=lookupProject(entry.name);return [{ctx,card:projectCard(ctx)}];}
      catch {return [];}
    }).sort((a,b)=>b.card.updatedAt-a.card.updatedAt);
}

export async function installProject(name,prepare,{id=randomUUID(),createdAt=Date.now()}={}) {
  name=displayName(name);
  if(!itemId.test(id)) throw new Error('无效的项目目录标识。');
  mkdirSync(projectLibraryRoot,{recursive:true});
  const output=inside(projectLibraryRoot,id);
  const pending=inside(projectLibraryRoot,'.install-'+randomUUID());
  mkdirSync(pending);
  const ctx=projectContext(pending,id);
  try {
    await prepare(ctx);
    writeJson(ctx.at('studio.project.json'),{version:1,id,name,createdAt,archivedAt:null});
    projectState(ctx);
    if(existsSync(output)) throw new Error('项目标识已存在。');
    renameSync(pending,output);
    return projectCard(lookupProject(id));
  } finally {
    rmSync(pending,{recursive:true,force:true,maxRetries:3});
  }
}

export function updateProjectMetadata(ctx,patch) {
  const prior=projectMetadata(ctx);
  const name=patch.name===undefined?prior.name:displayName(patch.name);
  const archivedAt=patch.archive===undefined?prior.archivedAt:patch.archive===true?Date.now():null;
  writeJson(ctx.at('studio.project.json'),{...prior,name,archivedAt});
  return projectCard(ctx);
}
function volume(directory,ext) {
  if(!existsSync(directory)) return {bytes:0,count:0};
  const list=readdirSync(directory,{withFileTypes:true}).filter(e=>e.isFile()&&(!ext||ext.test(e.name)));
  return {bytes:list.reduce((n,e)=>n+statSync(inside(directory,e.name)).size,0),count:list.length};
}
export function projectUsage(ctx) {
  const assets=volume(ctx.mediaDir,/\.(?:png|jpe?g|webp|wav)$/i);
  const originals=volume(ctx.at('audio-sources'));
  const exports=projectExportFiles(ctx);
  return {directory:ctx.projectDir,mediaBytes:assets.bytes+originals.bytes,exportCount:exports.size,
    exportBytes:[...exports.values()].reduce((n,file)=>n+statSync(file).size,0)};
}

export function revealDirectory(path) {
  if(process.platform!=='win32') throw new Error('在资源管理器中打开目录需要 Windows。');
  if(!statSync(path,{throwIfNoEntry:false})?.isDirectory()) throw new Error('这个目录尚未创建。');
  const child=execFile('explorer.exe',[path],{windowsHide:false},()=>{});
  child.unref();
}

