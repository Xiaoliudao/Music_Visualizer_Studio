import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {closeSync,constants,copyFileSync,existsSync,lstatSync,mkdirSync,openSync,readSync,readdirSync,realpathSync,
  statSync,unlinkSync} from 'node:fs';
import {basename,dirname,extname,isAbsolute,relative,resolve,sep} from 'node:path';
import {audioBusy} from './audio-import.mjs';
import {conflict,withProjectDeletion} from './export-jobs.mjs';
import {projectMetadata} from './project-library.mjs';
import {cacheRoot,dataRoot,inside,projectLibraryRoot,root,templateLibraryRoot} from './runtime.mjs';

export const retainedRoot=resolve(dataRoot,'retained-exports');
const insidePath=(parent,path)=>{
  const child=relative(parent,path);
  return child!==''&&!isAbsolute(child)&&child!=='..'&&!child.startsWith('..'+sep);
};
function sensitive(path) {
  return [root,dataRoot,templateLibraryRoot,retainedRoot,cacheRoot].some(protectedPath=>
    relative(path,protectedPath)===''||insidePath(path,protectedPath));
}
function checkedPath(ctx) {
  const directory=inside(projectLibraryRoot,ctx.id);
  if(relative(directory,ctx.projectDir)!==''||relative(dirname(directory),projectLibraryRoot)!==''||
      sensitive(directory)||!lstatSync(directory,{throwIfNoEntry:false})?.isDirectory()) {
    throw new Error('删除范围必须是项目库中的一个独立项目文件夹。');
  }
  projectMetadata(ctx);
  if(relative(realpathSync.native(projectLibraryRoot),dirname(realpathSync.native(directory)))!==''||
      relative(directory,realpathSync.native(directory))!=='') throw new Error('项目路径经过目录联接或重解析点。');
  return directory;
}
const video=/\.(mp4|mov)$/i;
function recycleMessage(detail) {
  if(/0x(?:8027002[78]|80070020)/i.test(detail)) return '文件正在被占用。关闭使用项目文件的程序后重试。 '+detail;
  if(/0x(?:8027002[12]|80070005)/i.test(detail)) return '当前账户没有移动此项目的权限。 '+detail;
  if(/0x8027003[5678a]/i.test(detail)) return '回收站无法接收此项目。 '+detail;
  return detail;
}
export function projectDeletionPreview(ctx) {
  const directory=checkedPath(ctx),meta=projectMetadata(ctx);
  const sizes={audio:0,assets:0,configuration:0,cache:0,exports:0,other:0,total:0};
  const files=[];
  const pending=[directory];
  const digest=createHash('sha256').update(directory);
  while(pending.length) {
    const parent=pending.pop();
    for(const entry of readdirSync(parent,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
      const target=inside(directory,relative(directory,parent),entry.name);
      const stat=lstatSync(target);
      const parts=relative(directory,target).split(sep);
      const name=entry.name;
      if(stat.isDirectory()) {
        if(relative(target,realpathSync.native(target))!=='') throw new Error('项目内含目录联接。');
        if(existsSync(resolve(target,'studio.project.json'))||
          existsSync(resolve(target,'project.json'))&&existsSync(resolve(target,'public','media','analysis.json'))) {
          throw new Error('此目录内含另一个项目，无法删除。');
        }
        pending.push(target);continue;
      }
      if(!stat.isFile()) throw new Error('项目内含无法安全处理的文件。'+relative(directory,target));
      const category=parts[0]==='exports'||video.test(name)?'exports':
        /^(analysis(?:-|\.)|visual-v\d+-)/i.test(name)?'cache':
        /\.(wav|mp3|flac|m4a|aac|ogg)$/i.test(name)?'audio':
        /\.(png|jpe?g|webp|gif|svg)$/i.test(name)?'assets':
        /\.(json|srt|vtt|lrc|txt)$/i.test(name)?'configuration':'other';
      sizes[category]+=stat.size;sizes.total+=stat.size;
      digest.update(JSON.stringify([parts,stat.size,stat.mtimeMs,stat.ino]));
      if(parts[0]==='exports'||video.test(name)) files.push({path:target,name:relative(directory,target).split(sep).slice(parts[0]==='exports'?1:0).join('/'),size:stat.size});
    }
  }
  return {name:meta.name,directory,sizes,videoCount:files.filter(file=>video.test(file.name)).length,confirmation:digest.digest('hex'),files};
}
function fileHash(file) {
  const fd=openSync(file,'r'),digest=createHash('sha256'),buffer=Buffer.alloc(1024*1024);
  try {let n;while((n=readSync(fd,buffer,0,buffer.length,null))>0)digest.update(buffer.subarray(0,n));}
  finally {closeSync(fd);}
  return digest.digest('hex');
}
function stageVideos(ctx,files) {
  if(!files.length) return {directory:null,retained:new Map()};
  mkdirSync(retainedRoot,{recursive:true});
  const directory=inside(retainedRoot,ctx.id+'-'+randomUUID());
  mkdirSync(directory);
  const retained=new Map();
  for(const file of files) {
    const extension=extname(file.name),stem=basename(file.name,extension).slice(0,175);
    let destination=inside(directory,stem+extension),n=2;
    while(existsSync(destination)) {
      destination=inside(directory,stem+' ('+n+')'+extension);n++;
    }
    try {
      copyFileSync(file.path,destination,constants.COPYFILE_EXCL);
      if(statSync(destination).size!==file.size||fileHash(destination)!==fileHash(file.path)) {
        unlinkSync(destination);
        throw new Error('写入后的文件校验失败。');
      }
    } catch(error) {throw new Error('无法保留成片 '+file.name+'。'+error.message+' 已写入的副本在 '+directory+'。');}
    retained.set(file.path,destination);
  }
  return {directory,retained};
}
export function deleteProject(ctx,input,blocked) {
  if(process.platform!=='win32') throw new Error('此系统没有可用的 Windows 回收站，项目仍在原目录。');
  return withProjectDeletion(ctx,(history,saveHistory)=>{
    if(blocked()||audioBusy(ctx)) throw conflict('此项目仍在处理音频或媒体，请等待任务结束。');
    const plan=projectDeletionPreview(ctx);
    if(input?.confirmation!==plan.confirmation) throw conflict('项目文件已发生变化。请重新打开删除确认窗口。');
    const {directory,retained}=stageVideos(ctx,input.keepVideos===true?plan.files.filter(file=>video.test(file.name)):[]);
    const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',
      resolve(root,'scripts/recycle-project.ps1'),'-Library',projectLibraryRoot,'-Target',plan.directory],
      {encoding:'utf8',windowsHide:true,maxBuffer:1024*1024});
    if(result.error||result.status!==0||existsSync(plan.directory)) {
      throw new Error('无法将项目移入回收站。'+recycleMessage(result.stderr?.trim()||result.error?.message||'项目仍在原目录。')+
        (directory?'已验证的成片副本保存在 '+directory+'。':''));
    }
    const represented=new Set(history.map(job=>job.target?.toLowerCase()));
    const movements=plan.files.filter(file=>/\.(mp4|mov|srt|png)$/i.test(file.name)&&!represented.has(file.path.toLowerCase())).map(file=>({
      id:randomUUID(),name:file.name,filename:basename(file.name),target:file.path,format:extname(file.name).slice(1).toUpperCase(),
      createdAt:Date.now(),size:file.size,width:null,height:null,fps:null,duration:null,status:'complete',
    }));
    saveHistory(plan.name,[...history,...movements].map(({target,...job})=>{
      const kept=retained.get(target);
      const actual=kept??(target&&!insidePath(plan.directory,target)&&existsSync(target)?target:null);
      if(job.status!=='complete') return {...job,filename:null,outputDirectory:null};
      return actual?{...job,status:'complete',filename:basename(actual),outputDirectory:dirname(actual),target:actual}:
        {...job,status:'deleted',filename:null,outputDirectory:null};
    }));
    return {id:ctx.id,projectKey:ctx.id,legacyDraftKey:createHash('sha256').update(ctx.projectDir).digest('hex'),directory:plan.directory,
      removed:true,kept:retained.size,retainedDirectory:directory};
  });
}
