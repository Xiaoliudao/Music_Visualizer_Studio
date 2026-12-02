import {createHash,randomUUID} from 'node:crypto';
import {copyFileSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,statSync} from 'node:fs';
import {extname} from 'node:path';
import {newSinger} from '../src/performers.ts';
import {defaults,normalizeProject,songTextKeys} from '../src/project.ts';
import {lyricTracks,migrateLayers,projectImageFiles,sceneSettings,settingSlot} from '../src/canvas-model.ts';
import {builtinTemplates} from './builtin-templates.mjs';
import {inside,itemId,root,projectContext,templateLibraryRoot} from './runtime.mjs';
import {projectState,readJson,validateProject,writeJson} from './project-state.mjs';
import {displayName} from './project-library.mjs';

const imageSlots=['background','cover','vinyl'];
const fallback=Object.fromEntries(songTextKeys.map(key=>[key,defaults[key]]));
function rewriteImages(project,replace) {
  for(const slot of imageSlots) if(project[slot].file) project[slot].file=replace(project[slot].file,slot);
  for(const node of project.sceneLayers) {
    const slot=settingSlot(node);
    if(node.style.file) node.style.file=replace(node.style.file,slot);
    if(imageSlots.includes(slot)&&node.settings?.file) node.settings.file=replace(node.settings.file,slot);
  }
  project.singers=project.singers.map(singer=>({...singer,avatar:singer.avatar?replace(singer.avatar,'avatar'):''}));
  return project;
}
export function cleanTemplate(raw,includeImages) {
  const project=normalizeProject(raw);
  const avatars=new Set(project.singers.map(singer=>singer.avatar).filter(Boolean));
  const phrases=[project.title,project.japaneseTitle,project.artist,project.originalArtist,project.coverCredit,
    ...project.singers.flatMap(singer=>[singer.name,singer.short]),
    ...lyricTracks(project).flatMap(({settings})=>settings.cues.flatMap(cue=>[cue.text,cue.translation??'',cue.reading??'']))].filter(value=>value.trim().length>=2);
  const clean=text=>phrases.reduce((part,phrase)=>part.replaceAll(phrase,''),text).trim();
  Object.assign(project,fallback);
  project.lyrics={...project.lyrics,cues:[],confirmed:false};
  project.singers=project.singers.map((singer,index)=>({...singer,name:newSinger(index,singer.id).name,
    short:newSinger(index,singer.id).short,role:'',avatar:''}));
  rewriteImages(project,file=>avatars.has(file)?'':file);
  for(const node of project.sceneLayers) {
    if(node.slot==='lyrics'&&node.settings) node.settings={...node.settings,cues:[],confirmed:false};
    if(node.style.text) node.style.text=clean(node.style.text);
    if(node.type==='vinyl') {
      if(node.style.subtitle) node.style.subtitle=clean(node.style.subtitle);
      if(node.style.caption) node.style.caption=clean(node.style.caption);
      if(node.style.label) node.style.label=clean(node.style.label);
    }
    node.name=clean(node.name)||migrateLayers().find(item=>item.slot===node.slot)?.name||node.type;
  }
  if(!includeImages) rewriteImages(project,()=> '');
  return project;
}
export function templateThumbnail(template) {
  const target=template.builtin?inside(root,'templates','builtin',template.id+'.jpg'):template.ctx.at('thumbnail.jpg');
  return existsSync(target)?target:null;
}
function customTemplate(id) {
  if(typeof id!=='string'||!itemId.test(id)) return null;
  const path=inside(templateLibraryRoot,id);
  if(!lstatSync(path,{throwIfNoEntry:false})?.isDirectory()) return null;
  const ctx=projectContext(path,id);
  if(!existsSync(ctx.at('studio.template.json'))) return null;
  const meta=readJson(ctx.at('studio.template.json'));
  if(meta.version!==1||meta.id!==id||meta.deletedAt) return null;
  return {...meta,builtin:false,ctx,project:validateProject(readJson(ctx.at('template.json')),undefined,ctx)};
}
export function getTemplate(id) {
  const builtin=builtinTemplates.find(item=>item.id===id);
  const found=builtin?{...builtin,builtin:true,createdAt:0}:customTemplate(id);
  if(!found) throw Object.assign(new Error('找不到这个视觉模板。'),{status:404});
  return found;
}
export function templateCard(template) {
  return {id:template.id,name:template.name,description:template.description,category:template.category??'自定义',
    builtin:template.builtin,createdAt:template.createdAt,hasImages:projectImageFiles(template.project).length>0,
    thumbnail:templateThumbnail(template)?'/api/templates/'+template.id+'/thumbnail':null};
}
export function listTemplates() {
  const extra=existsSync(templateLibraryRoot)?readdirSync(templateLibraryRoot,{withFileTypes:true})
    .filter(entry=>entry.isDirectory()&&itemId.test(entry.name))
    .flatMap(entry=>{try {const found=customTemplate(entry.name);return found?[found]:[];}catch{return [];}})
    .sort((a,b)=>b.createdAt-a.createdAt):[];
  return [...builtinTemplates.map(item=>({...item,builtin:true,createdAt:0})),...extra].map(templateCard);
}
function description(value) {
  if(value===undefined) return '';
  if(typeof value!=='string'||value.length>400) throw new Error('简介可填写最多 400 个字符。');
  return value.trim();
}
export async function installTemplate(name,summary,prepare) {
  name=displayName(name);summary=description(summary);
  const id=randomUUID();
  mkdirSync(templateLibraryRoot,{recursive:true});
  const pending=inside(templateLibraryRoot,'.install-'+randomUUID());
  mkdirSync(pending);
  const ctx=projectContext(pending,id);
  try {
    const visual=await prepare(ctx);
    writeJson(ctx.at('template.json'),cleanTemplate(validateProject(visual,undefined,ctx),true));
    writeJson(ctx.at('studio.template.json'),{version:1,id,name,description:summary,createdAt:Date.now()});
    renameSync(pending,inside(templateLibraryRoot,id));
    return templateCard(getTemplate(id));
  } finally {rmSync(pending,{recursive:true,force:true,maxRetries:3});}
}

export function saveAsTemplate(ctx,input) {
  const project=cleanTemplate(validateProject(input.project??projectState(ctx).project,undefined,ctx),input.images===true);
  return installTemplate(input.name,input.description,destination=>{
    const files=projectImageFiles(project);
    if(files.length) mkdirSync(destination.mediaDir,{recursive:true});
    for(const file of files) copyFileSync(ctx.media(file),destination.media(file));
    return project;
  });
}

export function copyTemplate(template,name) {
  return installTemplate(name,template.description,destination=>{
    const project=structuredClone(template.project);
    const files=projectImageFiles(project);
    if(files.length) mkdirSync(destination.mediaDir,{recursive:true});
    for(const file of files) copyFileSync(template.ctx.media(file),destination.media(file));
    const thumbnail=templateThumbnail(template);
    if(thumbnail) copyFileSync(thumbnail,destination.at('thumbnail.jpg'));
    return project;
  });
}

export function updateTemplate(template,input) {
  if(template.builtin) throw new Error('内置模板可复制后编辑。');
  const meta=readJson(template.ctx.at('studio.template.json'));
  if(input.delete===true) {
    writeJson(template.ctx.at('studio.template.json'),{...meta,deletedAt:Date.now()});
    return null;
  }
  writeJson(template.ctx.at('studio.template.json'),{...meta,name:displayName(input.name),
    description:input.description===undefined?meta.description:description(input.description)});
  return templateCard(getTemplate(template.id));
}

export function useTemplate(template,target,current) {
  const visual=structuredClone(template.project);
  const names=new Map();
  for(const file of projectImageFiles(visual)) {
    const from=template.ctx.media(file);
    if(statSync(from).size>30*1024*1024) throw new Error('模板图片超过 30 MiB。');
    const name=createHash('sha256').update(readFileSync(from)).digest('hex').slice(0,40)+extname(file).toLowerCase();
    const destination=target.media(name);
    mkdirSync(target.mediaDir,{recursive:true});
    if(!existsSync(destination)) copyFileSync(from,destination);
    names.set(file,name);
  }
  rewriteImages(visual,file=>names.get(file)??'');
  if(!current) return visual;
  const song=Object.fromEntries(songTextKeys.map(key=>[key,current[key]]));
  const roster=[...current.singers],mapping=new Map(),usedSingers=new Set();
  visual.singers.forEach((role,index)=>{
    let target=roster.find(singer=>singer.id===role.id&&!usedSingers.has(singer.id));
    if(!target&&!usedSingers.has(roster[index]?.id)) target=roster[index];
    if(!target) {
      const id=roster.some(singer=>singer.id===role.id)?randomUUID():role.id;
      target={...role,id,avatar:''};roster.push(target);
    }
    usedSingers.add(target.id);mapping.set(role.id,target.id);
  });
  const independent=current.sceneLayers.filter(node=>node.slot==='lyrics'&&node.settings&&node.performers?.source!=='project');
  const used=new Set();
  const rootLyrics={...visual.lyrics,cues:current.lyrics.cues,confirmed:current.lyrics.confirmed};
  const sceneLayers=visual.sceneLayers.map(input=>{
    const node={...input};
    if(node.performers) node.performers={...node.performers,ids:node.performers.ids.flatMap(id=>mapping.has(id)?[mapping.get(id)]:[])};
    if(node.singerResponse) {
      const id=mapping.get(node.singerResponse.id);
      node.singerResponse=id?{...node.singerResponse,id}:undefined;
    }
    if(node.slot!=='lyrics'||!node.settings||node.performers?.source==='project') return node;
    const previous=independent.find(item=>item.id===node.id&&!used.has(item.id))??
      independent.find(item=>!used.has(item.id));
    if(!previous) return node;
    used.add(previous.id);
    const {cues,confirmed}=sceneSettings(current,previous,'lyrics');
    return {...node,settings:{...sceneSettings(visual,node,'lyrics'),cues,confirmed}};
  });
  // Retain every independent track even when the applied layout has fewer lyric layers.
  const ids=new Set(sceneLayers.map(node=>node.id));
  for(const node of independent) if(!used.has(node.id)) sceneLayers.push({...node,visible:false,
    id:ids.has(node.id)?randomUUID():node.id});
  return {...visual,...song,textVisible:current.textVisible,lyrics:rootLyrics,singers:roster,sceneLayers};
}
