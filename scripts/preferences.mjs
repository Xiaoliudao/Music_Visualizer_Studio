import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {isAbsolute,normalize,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export const workspaceRoot=fileURLToPath(new URL('../',import.meta.url));
export const version=JSON.parse(readFileSync(resolve(workspaceRoot,'package.json'),'utf8')).version;
export const desktop=Boolean(process.env.VISUALIZER_DATA_ROOT);
export const dataRoot=desktop?resolve(process.env.VISUALIZER_DATA_ROOT):workspaceRoot;
export const cacheRoot=resolve(dataRoot,desktop?'cache':'.work');
export const preferenceFile=desktop?resolve(dataRoot,'settings','studio.settings.json'):resolve(workspaceRoot,'studio.settings.json');
export const preferenceDefaults=Object.freeze({
  height:2160,fps:30,quality:'balanced',pipeline:'auto',autosave:'draft',projectDirectory:'',exportDirectory:'',
});
export function readPreferences() {
  if(!existsSync(preferenceFile)) return {...preferenceDefaults};
  try {return normalizePreferences(JSON.parse(readFileSync(preferenceFile,'utf8')));}
  catch(error) {throw new Error('无法读取 studio.settings.json。可以备份该文件后恢复默认设置。'+error.message);}
}
function normalizePreferences(input) {
  const value={...preferenceDefaults,...input};
  for(const [key,choices] of Object.entries({height:[1080,2160],fps:[30,60],quality:['fast','balanced','high'],
    pipeline:['auto','fast','remotion'],autosave:['off','draft','project']})) {
    if(!choices.includes(value[key])) throw new Error('软件设置选项无效。');
  }
  for(const key of ['projectDirectory','exportDirectory']) {
    const raw=value[key];
    const label=key==='projectDirectory'?'项目目录':'导出目录';
    if(typeof raw!=='string'||raw.length>500||/[\u0000-\u001f]/.test(raw)||raw.trim()&&!isAbsolute(raw.trim())) {
      throw new Error(label+'必须是绝对路径。');
    }
    value[key]=raw.trim()?normalize(raw.trim()):'';
  }
  return Object.fromEntries(Object.keys(preferenceDefaults).map(key=>[key,value[key]]));
}
export function verifyWritable(directory) {
  const probe=resolve(directory,'.visualizer-write-'+randomUUID());
  writeFileSync(probe,'',{flag:'wx'});
  unlinkSync(probe);
}
export function writePreferences(input) {
  const prior=readPreferences();
  const value=normalizePreferences({...prior,...input});
  for(const key of ['projectDirectory','exportDirectory']) {
    if(prior[key]===value[key]||!value[key]) continue;
    if(key==='projectDirectory'&&normalize(value[key]).replace(/[\\/]+$/,'').toLowerCase()===
        normalize(workspaceRoot).replace(/[\\/]+$/,'').toLowerCase()) {
      throw new Error('请选择独立于程序根目录的项目文件夹。');
    }
    try {verifyWritable(value[key]);}
    catch(error) {throw new Error((key==='projectDirectory'?'项目':'导出')+'目录须已存在且可写（'+error.code+'）。');}
  }
  const temporary=preferenceFile+'.'+randomUUID()+'.tmp';
  try {
    writeFileSync(temporary,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
    renameSync(temporary,preferenceFile);
  } finally {if(existsSync(temporary)) unlinkSync(temporary);}
  return value;
}
