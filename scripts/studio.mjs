import {createHash} from 'node:crypto';
import {createReadStream,existsSync,mkdirSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {basename,dirname,extname,resolve} from 'node:path';
import {imageType} from './image-format.mjs';
import {isExportPath} from './export-files.mjs';
import {pipeline} from 'node:stream/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {isImageFileName,isMediaFileName,defaults} from '../src/project.ts';
import {defaultProject,inside,root} from './runtime.mjs';
import {validVisualCache} from './audio-visual-cache.mjs';
import {projectImageFiles} from '../src/canvas-model.ts';
import {assertProjectRevision,assertProjectWritable,projectState,saveProject,validateProject} from './project-state.mjs';
import {activeJob,cancelExport,conflict,deletedProjectExportFile,deletedProjectExports,exportFilePath,exportHistory,getJob,publicationDirectory,startExport,withProjectWrite} from './export-jobs.mjs';
import {audioBusy,audioJob,detachAudio,stageAudio,startAudioImport} from './audio-import.mjs';
import {engineInfo} from './render-engine.mjs';
import {cancelLyricAi,lyricAiJob,lyricAiOptions,startLyricAi,uploadVocal} from './lyrics-ai.mjs';
import {installProject,libraryProjects,lookupProject,projectCard,projectMetadata,projectUsage,revealDirectory,updateProjectMetadata} from './project-library.mjs';
import {copyTemplate,getTemplate,listTemplates,saveAsTemplate,templateCard,templateThumbnail,updateTemplate,useTemplate} from './templates.mjs';
import {backupProject,backupTemplate,duplicateProject,importPackage} from './packages.mjs';
import {captureThumbnail,projectThumbnail,thumbnailTicket,writeThumbnail} from './thumbnails.mjs';
import {version,writePreferences} from './preferences.mjs';
import {clearGeneratedWaveforms,ensureLogDirectory,instance,logDirectory,maintenanceInfo,managed,mode,openPublishedFile,
  settingsState,shutdownBlocker} from './studio-maintenance.mjs';

import {deleteProject,projectDeletionPreview} from './delete-project.mjs';

let pendingWork=0;
let stopping=false;

function reply(response,status,payload) {
  response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  response.end(JSON.stringify(payload));
}

async function body(request,limit=1024*1024) {
  const chunks=[];
  let size=0;
  for await (const chunk of request) {
    size+=chunk.length;
    if (size>limit) throw new Error('文件或配置超过大小限制。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const json = async (request) => JSON.parse((await body(request)).toString('utf8'));

const types={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.wav':'audio/wav',
  '.json':'application/json','.bin':'application/octet-stream','.mp4':'video/mp4','.mov':'video/quicktime','.srt':'application/x-subrip','.zip':'application/zip'};
const encodedName = (name) => encodeURIComponent(name).replace(/[!'()*]/g,(c)=>'%'+c.charCodeAt(0).toString(16));

function serve(request,response,file,headers={}) {
  if (!existsSync(file) || !statSync(file).isFile()) return reply(response,404,{error:'文件不存在。'});
  const {size}=statSync(file);
  const out={'Content-Type':types[extname(file).toLowerCase()],'Accept-Ranges':'bytes',...headers};
  let range;
  if (request.headers.range) {
    const match=/^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
    if (match && (match[1] || match[2])) {
      const start=match[1] ? Number(match[1]) : Math.max(0,size-Number(match[2]));
      const end=match[1] && match[2] ? Math.min(size-1,Number(match[2])) : size-1;
      if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start<=end && start<size) {
        range={start,end};
        out['Content-Range']='bytes '+start+'-'+end+'/'+size;
      }
    }
    if (!range) {
      response.writeHead(416,{...out,'Content-Range':'bytes */'+size});
      return response.end();
    }
  }
  out['Content-Length']=range ? range.end-range.start+1 : size;
  response.writeHead(range ? 206 : 200,out);
  if (request.method==='HEAD') return response.end();
  createReadStream(file,range).on('error',()=>response.destroy()).pipe(response);
}

const runWorker=promisify(execFile);
const visualTasks=new Map();
async function prepareVisualAsset(name,ctx) {
  const file=ctx.media(name);
  if(validVisualCache(file)) return file;
  let task=visualTasks.get(file);
  if(!task) {
    const {audio}=projectState(ctx);
    if(audio?.info.visualFile!==name) throw Object.assign(new Error('当前音频已更换，请刷新后加载波形。'),{status:404});
    task=runWorker(process.execPath,[resolve(root,'scripts/audio-visual-cache.mjs'),ctx.audioPath(audio.info.audioFile),file],
      {windowsHide:true}).catch(error=>{throw new Error('无法生成波形与声道缓存。'+(error.stderr?.trim()||error.message));})
      .finally(()=>visualTasks.delete(file));
    visualTasks.set(file,task);
  }
  await task;
  return file;
}
const writesAllowed=(request)=>request.headers['x-visualizer-request']==='studio'&&
  request.headers['sec-fetch-site']!=='cross-site';
const attachment=(name,fallback)=>'attachment; filename="'+fallback+'"; filename*=UTF-8\'\''+encodedName(name);
function jobOwner(job) {
  if(!job) return null;
  let projectName='其他工作目录';
  if(job.projectId) {
    try {projectName=projectMetadata(lookupProject(job.projectId)).name;} catch {}
  }
  return {...job,projectName};
}
async function download(response,entry) {
  response.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':attachment(entry.name+'.zip','studio-package.zip'),
    'Cache-Control':'no-store'});
  await pipeline(entry.stream,response);
}
function refuseActiveProject(active,ctx) {
  if(active?.projectId===ctx.id||active?.target&&resolve(active.target,'..')===ctx.outputDir||audioBusy(ctx)||[...visualTasks.keys()].some(file=>dirname(file)===ctx.mediaDir)) {
    throw conflict('正在上传、分析或导出此项目，请等待任务结束。');
  }
}

async function projectRoute(request,response,ctx,suffix,query) {
  const read=['GET','HEAD'].includes(request.method);
  const asset=/^media\/([^/]+)$/.exec(suffix);
  if(asset&&read) {
    const name=decodeURIComponent(asset[1]);
    if(/^visual-v2-[a-f0-9]{64}\.bin$/.test(name)) return serve(request,response,await prepareVisualAsset(name,ctx),
      {'Cache-Control':'public, max-age=31536000, immutable'});
    if(isImageFileName(name)||(isMediaFileName(name)&&(/\.wav$/i.test(name)||/^analysis(?:-[a-f0-9]{64})?\.(json|bin)$/.test(name)))) {
      const immutable=/^(?:[a-f0-9]{40}\.|(?:audio|analysis)-[a-f0-9]{64}\.)/.test(name);
      return serve(request,response,ctx.media(name),{'Cache-Control':immutable?'public, max-age=31536000, immutable':'no-cache'});
    }
  }
  if(read&&suffix.startsWith('files/')) {
    const name=decodeURIComponent(suffix.slice(6));
    if(isExportPath(name)) {
      const file=exportFilePath(ctx,name);
      if(file) return serve(request,response,file,{'Content-Disposition':attachment(basename(name),'export'+extname(name))});
      return reply(response,404,{error:'找不到这个导出文件。'});
    }
  }
  if(read&&suffix==='thumbnail') return serve(request,response,ctx.at('thumbnail.jpg'),{'Cache-Control':'no-cache'});
  if(request.method==='GET') {
    if(suffix==='state') {
      const {project,audio,revision}=projectState(ctx);
      return reply(response,200,{project,audio,revision,projectKey:ctx.id,legacyDraftKey:createHash('sha256').update(ctx.projectDir).digest('hex'),entry:projectCard(ctx),active:jobOwner(activeJob())});
    }
    if(suffix==='project') return reply(response,200,projectState(ctx).project);
    if(suffix==='export-location') return reply(response,200,{directory:publicationDirectory(ctx)});
    if(suffix==='lyrics-ai/options') return reply(response,200,lyricAiOptions());
    const lyricTask=/^lyrics-ai\/jobs\/([a-f0-9-]{36})$/.exec(suffix);
    if(lyricTask) {const item=lyricAiJob(ctx,lyricTask[1]);return reply(response,item?200:404,item??{error:'找不到该识别任务。'});}
    if(suffix==='usage') return reply(response,200,projectUsage(ctx));
    if(suffix==='deletion') {
      const {files:_files,...preview}=projectDeletionPreview(ctx);
      return reply(response,200,preview);
    }
    if(suffix==='history') return reply(response,200,exportHistory(ctx).map(job=>({...job,projectId:ctx.id})));
    if(suffix==='backup') return download(response,backupProject(ctx,{cache:query.get('cache')!=='0',exports:query.get('exports')==='1'}));
    const audio=/^audio\/jobs\/([a-f0-9-]{36})$/.exec(suffix);
    const task=/^jobs\/([a-f0-9-]{36})$/.exec(suffix);
    if(audio||task) {
      const job=audio?audioJob(audio[1],ctx):jobOwner(getJob(task[1],ctx));
      return reply(response,job?200:404,job??{error:'找不到这个任务。'});
    }
  }
  if(request.method==='POST') {
    if(suffix==='project') {
      const raw=await json(request);
      const result=withProjectWrite(active=>{
        assertProjectWritable(ctx);
        const current=projectState(ctx);
        assertProjectRevision(raw.revision,current);
        if(raw.audioKey!==(current.audio?.key??null)) throw conflict('音频已更新，请刷新项目后再保存。');
        const next=validateProject(raw.project,current.audio?.info.duration,ctx);
        if(active&&JSON.stringify(projectImageFiles(next))!==JSON.stringify(projectImageFiles(current.project))) throw conflict();
        return {project:next,revision:saveProject(next,current.pointer,ctx)};
      },{blockExport:false});
      return reply(response,200,result);
    }
    if(suffix==='assets') {
      withProjectWrite(()=>assertProjectWritable(ctx));
      const bytes=await body(request,30*1024*1024);
      const filename=createHash('sha256').update(bytes).digest('hex').slice(0,40)+'.'+imageType(bytes);
      withProjectWrite(()=>{
        assertProjectWritable(ctx);
        mkdirSync(ctx.mediaDir,{recursive:true});
        const destination=ctx.media(filename);
        if(!existsSync(destination)) writeFileSync(destination,bytes,{flag:'wx'});
      });
      return reply(response,201,{filename});
    }
    if(suffix==='lyrics-ai/vocal') return reply(response,201,await uploadVocal(request,ctx,
      {revision:request.headers['x-project-revision'],audioKey:request.headers['x-audio-key']}));
    if(suffix==='lyrics-ai/run') return reply(response,202,startLyricAi(ctx,await json(request)));
    const cancelAi=/^lyrics-ai\/jobs\/([a-f0-9-]{36})\/cancel$/.exec(suffix);
    if(cancelAi) return reply(response,202,cancelLyricAi(ctx,cancelAi[1]));
    if(suffix==='audio/upload') return reply(response,201,await stageAudio(request,decodeURIComponent(String(request.headers['x-audio-name']??'')),ctx));
    if(suffix==='audio/import') {
      const input=await json(request);
      if(typeof input.revision!=='string') throw conflict('请重新载入项目后导入音频。');
      return reply(response,202,startAudioImport(input,ctx));
    }
    if(suffix==='audio/detach') {
      const {project,audioKey,revision}=await json(request);
      if(typeof revision!=='string') throw conflict('请重新载入项目后移除音频。');
      return reply(response,200,detachAudio(project,audioKey,revision,ctx));
    }
    if(suffix==='export') {
      const job=startExport(await json(request),{ctx});
      return reply(response,202,jobOwner(job));
    }
    const cancel=/^jobs\/([a-f0-9-]{36})\/cancel$/.exec(suffix);
    if(cancel) return reply(response,202,jobOwner(cancelExport(cancel[1],ctx)));
    if(suffix==='delete') {
      const input=await json(request);
      return reply(response,200,deleteProject(ctx,input,()=>pendingWork>1||[...visualTasks.keys()].some(file=>dirname(file)===ctx.mediaDir)));
    }
    if(suffix==='metadata') {
      const patch=await json(request);
      return reply(response,200,withProjectWrite(active=>{
        if(patch.archive===true) refuseActiveProject(active,ctx);
        return updateProjectMetadata(ctx,patch);
      },{blockExport:false}));
    }
    if(suffix==='duplicate') return reply(response,201,await duplicateProject(ctx,await json(request)));
    if(suffix==='reveal') {
      const {exports=false,file,action}=await json(request);
      if(file!==undefined) {
        if(!isExportPath(file)) throw new Error('导出文件路径无效。');
        const target=exportFilePath(ctx,file);
        if(!target) throw Object.assign(new Error('找不到这个导出文件。'),{status:404});
        if(action==='file') await openPublishedFile(target);
        else revealDirectory(dirname(target));
      } else revealDirectory(exports?publicationDirectory(ctx):ctx.projectDir);
      return reply(response,200,{opened:true});
    }
    if(suffix==='thumbnail') {
      assertProjectWritable(ctx);
      return reply(response,200,await projectThumbnail(request.socket.localPort,ctx,await json(request)));
    }
    if(suffix==='template') {
      const input=await json(request);
      const template=await saveAsTemplate(ctx,input);
      return reply(response,201,template);
    }
    if(suffix==='apply-template') {
      const input=await json(request);
      const template=getTemplate(input.templateId);
      const apply=()=>{
        assertProjectWritable(ctx);
        const current=projectState(ctx);
        assertProjectRevision(input.revision,current);
        const draft=validateProject(input.project,current.audio?.info.duration,ctx);
        const visual=useTemplate(template,ctx,draft);
        return validateProject(visual,current.audio?.info.duration,ctx);
      };
      return reply(response,200,{project:withProjectWrite(apply,{blockExport:templateCard(template).hasImages})});
    }
  }
  return reply(response,404,{error:'未知项目请求。'});
}

async function route(request,response,next) {
  const target=request.url.split('?',1)[0];
  if(target.startsWith('/api/')&&/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(target)) return reply(response,400,{error:'无效的项目路径。'});
  const {pathname:path,searchParams:query}=new URL(request.url,'http://127.0.0.1');
  if(!path.startsWith('/api/')) return next();
  const host=request.headers.host?.toLowerCase();
  if(!['127.0.0.1:'+request.socket.localPort,'localhost:'+request.socket.localPort].includes(host)) {
    return reply(response,403,{error:'请通过本机工作台地址访问。'});
  }
  try {
    if(stopping&&path!=='/api/health') return reply(response,503,{error:'工作台正在退出。'});
    if(request.method==='POST'&&!writesAllowed(request)) return reply(response,403,{error:'请求来自项目编辑器之外。'});
    const read=['GET','HEAD'].includes(request.method);
    const saved=/^\/api\/deleted-exports\/([a-f0-9-]{36})\/([a-f0-9-]{36})(?:\/(file|folder))?$/.exec(path);
    if(saved) {
      const found=deletedProjectExportFile(saved[1],saved[2]);
      if(!found) return reply(response,404,{error:'该导出文件已删除或不可访问。'});
      if(read&&!saved[3]) return serve(request,response,found,{'Content-Disposition':attachment(basename(found),'export'+extname(found))});
      if(request.method==='POST'&&saved[3]) {
        if(saved[3]==='file') await openPublishedFile(found);
        else revealDirectory(dirname(found));
        return reply(response,200,{opened:true});
      }
    }
    const project=/^\/api\/projects\/([a-z0-9][a-z0-9-]{0,79})\/(.+)$/.exec(path);
    if(project) return await projectRoute(request,response,lookupProject(project[1]),project[2],query);
    const template=/^\/api\/templates\/([a-z0-9][a-z0-9-]{0,79})\/(.+)$/.exec(path);
    if(template) {
      const item=getTemplate(template[1]);
      const action=template[2];
      if(read&&action==='thumbnail') {
        const file=templateThumbnail(item);
        return file?serve(request,response,file,{'Cache-Control':'no-cache'}):reply(response,404,{error:'尚未生成模板封面。'});
      }
      if(request.method==='GET'&&action==='backup') return await download(response,backupTemplate(item));
      if(request.method==='POST') {
        const input=await json(request);
        if(action==='duplicate') return reply(response,201,await copyTemplate(item,input.name));
        if(action==='metadata') return reply(response,200,updateTemplate(item,input));
        if(action==='thumbnail') {
          if(item.builtin&&(process.env.VISUALIZER_DATA_ROOT||templateThumbnail(item))) throw conflict('内置模板封面已存在。');
          const ctx=input.sourceProject?lookupProject(input.sourceProject):null;
          const audio=ctx?projectState(ctx).audio:null;
          const config={...item.project,title:'曲名',artist:'',originalArtist:'',
            lyricPlaceholderJa:'日本語の歌詞',lyricPlaceholderZh:'在这里放置你的歌词'};
          // Project-backed captures can use real audio. Template images are inherited only within their own library.
          const mediaBase=item.builtin?undefined:'/api/templates/'+item.id+'/media';
          await captureThumbnail(request.socket.localPort,{project:config,ctx,audio,time:input.time,mediaBase},bytes=>{
            const file=item.builtin?inside(root,'templates','builtin',item.id+'.jpg'):item.ctx.at('thumbnail.jpg');
            mkdirSync(resolve(file,'..'),{recursive:true});
            writeThumbnail(file,bytes);
          });
          return reply(response,200,templateCard(item));
        }
      }
      if(read&&action.startsWith('media/')&&!item.builtin) {
        const name=decodeURIComponent(action.slice(6));
        if(isImageFileName(name)&&projectImageFiles(item.project).includes(name)) return serve(request,response,item.ctx.media(name));
      }
    }
    if(request.method==='GET') {
      if(path==='/api/health') return reply(response,200,{app:'music-visualizer-studio',version,instance,mode,stopping});
      if(path==='/api/settings') return reply(response,200,settingsState());
      if(path==='/api/settings/info') return reply(response,200,maintenanceInfo());
      if(path==='/api/projects') return reply(response,200,{projects:libraryProjects().map(item=>item.card),initialId:defaultProject.id});
      if(path==='/api/templates') return reply(response,200,listTemplates());
      if(path==='/api/exports') {
        const records=libraryProjects().filter(item=>!query.get('project')||item.ctx.id===query.get('project')).flatMap(({ctx,card})=>
          exportHistory(ctx).map(record=>({...record,projectId:ctx.id,projectName:card.name})));
        const removed=query.get('project')?[]:deletedProjectExports();
        return reply(response,200,[...records,...removed].sort((a,b)=>b.createdAt-a.createdAt));
      }
      if(path==='/api/jobs/active') return reply(response,200,jobOwner(activeJob()));
      if(path==='/api/engine') return reply(response,200,await engineInfo());
      const ticket=/^\/api\/thumbnail-frame\/([a-f0-9-]{36})$/.exec(path);
      if(ticket) {
        const item=thumbnailTicket(ticket[1]);
        return reply(response,item?200:404,item??{error:'取帧请求已经结束。'});
      }
    }
    if(request.method==='POST') {
      if(path==='/api/settings') {
        const input=await json(request);
        writePreferences(input);
        return reply(response,200,settingsState());
      }
      if(path==='/api/settings/cache') {
        if(pendingWork>1) throw conflict('工作台正在处理其他请求，请稍后再清理。');
        return reply(response,200,clearGeneratedWaveforms(visualTasks.size>0));
      }
      if(path==='/api/settings/logs') {
        ensureLogDirectory();revealDirectory(logDirectory);
        return reply(response,200,{opened:true});
      }
      if(path==='/api/shutdown') {
        if(!managed) throw conflict('请在启动此服务的终端退出。');
        const blocked=shutdownBlocker(visualTasks.size>0,pendingWork-1);
        if(blocked) throw conflict(blocked);
        stopping=true;
        response.once('finish',()=>process.emit('visualizer-shutdown'));
        return reply(response,200,{stopped:true});
      }
      if(path==='/api/projects') {
        const input=await json(request);
        const template=input.templateId?getTemplate(input.templateId):null;
        const card=await installProject(input.name,ctx=>{
          const visual=template?useTemplate(template,ctx):structuredClone(defaults);
          if(template&&templateThumbnail(template)) {
            // Use the selected template as the cover until a project frame is captured.
            writeFileSync(ctx.at('thumbnail.jpg'),readFileSync(templateThumbnail(template)),{flag:'wx'});
          }
          saveProject(validateProject(visual,undefined,ctx),null,ctx);
        });
        return reply(response,201,card);
      }
      if(path==='/api/projects/import') return reply(response,201,await importPackage(request,'project'));
      if(path==='/api/templates/import') return reply(response,201,await importPackage(request,'template'));
      const cancel=/^\/api\/jobs\/([a-f0-9-]{36})\/cancel$/.exec(path);
      if(cancel) return reply(response,202,jobOwner(cancelExport(cancel[1])));
    }
    return reply(response,404,{error:'未知请求。'});
  } catch(error) {
    if(!response.headersSent) reply(response,error.status??400,{error:error.message});
    else response.destroy();
  }
}

export function attachStudioApi(server) {
  server.middlewares.use((request,response,next)=>{
    const path=request.url.split('?',1)[0];
    const tracked=path.startsWith('/api/')&&(request.method==='POST'||path.endsWith('/backup')||
      /\/media\/visual-v2-[a-f0-9]{64}\.bin$/.test(path));
    if(tracked) {
      pendingWork++;
      const done=()=>{
        response.removeListener('close',done);
        response.removeListener('finish',done);
        pendingWork--;
      };
      response.once('close',done);
      response.once('finish',done);
    }
    void route(request,response,next).catch(error=>{
      if(!response.headersSent) reply(response,400,{error:error.message});
      else response.destroy();
    });
  });
  const timer=setInterval(()=>{
    try {activeJob();} catch(error) {server.config.logger.error(error.message);}
  },1500);
  timer.unref();
  server.httpServer?.once('close',()=>clearInterval(timer));
}
export function projectApi() {
  return {name:'visualizer-project',configureServer:attachStudioApi,configurePreviewServer:attachStudioApi};
}
