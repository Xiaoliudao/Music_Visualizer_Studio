import {spawnSync} from 'node:child_process';
import {existsSync,lstatSync,readFileSync,readdirSync} from 'node:fs';
import {basename,dirname,isAbsolute,relative,resolve,sep} from 'node:path';
import {cacheRoot,dataRoot,desktop,readPreferences,workspaceRoot} from './preferences.mjs';
import {isMediaFileName} from '../src/project.ts';

export const root=workspaceRoot;
export {cacheRoot,dataRoot,desktop};
const configPath=resolve(root,'studio.config.json');
const settings=existsSync(configPath)?JSON.parse(readFileSync(configPath,'utf8')):{};
const selection=process.env.VISUALIZER_PROJECT||settings.project;

export function inside(base,...names) {
  const file=resolve(base,...names);
  const parts=relative(base,file);
  if(isAbsolute(parts)||parts==='..'||parts.startsWith('..'+sep)) throw new Error('路径超出项目目录。');
  let current=base;
  for (const part of ['',...parts.split(sep).filter(Boolean)]) {
    current=resolve(current,part);
    if(lstatSync(current,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error('项目路径包含符号链接或目录联接。');
  }
  return file;
}

export function projectContext(directory,id=null) {
  const projectDir=resolve(directory);
  const at=(...parts)=>inside(projectDir,...parts);
  const media=(name)=>at('public','media',name);
  const publicDir=at('public'),mediaDir=at('public','media');
  const outputDir=at('exports'),projectFile=at('project.json');
  return Object.freeze({id,projectDir,publicDir,mediaDir,outputDir,projectFile,at,media,
    editableProjectFile:at('project.v2.json'),analysisFile:media('analysis.json'),
    output:(name)=>at('exports',name),
    audioPath(file) {
      if(!isMediaFileName(file)||!/\.wav$/i.test(file)) throw new Error('请指定有效的 WAV 文件名。');
      return media(file);
    },
  });
}

export const projectLibraryRoot=resolve(dataRoot,process.env.VISUALIZER_LIBRARY_ROOT||(readPreferences().projectDirectory||'projects'));
export const templateLibraryRoot=resolve(dataRoot,process.env.VISUALIZER_TEMPLATES_ROOT??'templates');
export const itemId=/^[a-z0-9][a-z0-9-]{0,79}$/;
export const projectIdFor=dir=>dirname(dir).toLowerCase()===projectLibraryRoot.toLowerCase()&&itemId.test(basename(dir))?basename(dir):null;
const knownProjects=existsSync(projectLibraryRoot)?readdirSync(projectLibraryRoot,{withFileTypes:true})
  .filter(entry=>entry.isDirectory()&&itemId.test(entry.name)&&['studio.project.json','project.json','project.v2.json']
    .some(name=>existsSync(inside(projectLibraryRoot,entry.name,name)))):[];
const configured=typeof selection==='string'&&selection.trim()?resolve(root,selection):null;
const explicit=process.env.VISUALIZER_PROJECT?configured:
  configured&&existsSync(configured)&&projectIdFor(configured)?configured:null;
const initialDirectory=explicit??(knownProjects.length===1?inside(projectLibraryRoot,knownProjects[0].name):null);
export const defaultProject=projectContext(initialDirectory??resolve(cacheRoot,'no-selected-project'),
  initialDirectory?projectIdFor(initialDirectory):null);
export function requireSelectedProject() {
  if(!initialDirectory) throw new Error('请先在工作台新建项目。命令行可使用 VISUALIZER_PROJECT 指定项目目录。');
}
export const {projectDir,publicDir,mediaDir,outputDir,projectFile,analysisFile,audioPath}=defaultProject;

export function findFfmpeg() {
  const candidates = [
    process.env.FFMPEG_PATH,
    process.platform === 'win32' ? resolve(root, 'tools', 'ffmpeg', 'ffmpeg.exe') : null,
    process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
  ].filter(Boolean);
  for (const command of candidates) {
    const result = spawnSync(command, ['-version'], {windowsHide: true});
    if (result.status === 0) return command;
  }
  throw new Error('找不到 FFmpeg。请安装项目依赖、将 FFmpeg 加入 PATH，或设置 FFMPEG_PATH。');
}

export function runFfmpeg(args, capture = false) {
  const result = spawnSync(findFfmpeg(), args, {
    maxBuffer: 128 * 1024 * 1024,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    windowsHide: true,
  });
  if (result.error?.code === 'ENOBUFS') throw new Error('解码后的音频太长，超出了当前 FFT 分析缓冲。');
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr?.toString().trim() || 'FFmpeg 执行失败。');
  return result.stdout;
}

export function browserExecutable() {
  if(desktop) return process.env.VISUALIZER_DESKTOP_EXE??null;
  const candidates = [process.env.VISUALIZER_CHROME];
  if (process.platform === 'win32') {
    for (const folder of [process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]) {
      if (!folder) continue;
      candidates.push(
        resolve(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        resolve(folder, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      );
    }
  }
  return candidates.find((candidate) => candidate && existsSync(candidate)) ?? null;
}

