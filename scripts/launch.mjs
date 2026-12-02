import {createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {appendFileSync,existsSync,mkdirSync,readFileSync,readdirSync,statfsSync,unlinkSync,writeFileSync} from 'node:fs';
import {createServer as probeServer} from 'node:net';
import {resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {readPreferences,verifyWritable,version,workspaceRoot as root} from './preferences.mjs';

const {values}=parseArgs({options:{dev:{type:'boolean'},'no-open':{type:'boolean'},port:{type:'string'}}});
const node=process.versions.node.split('.').map(Number);
if(node[0]<22||node[0]===22&&node[1]<18) {
  console.error('请安装 Node.js 22.18 或更新版本。当前版本 '+process.versions.node+'。');
  process.exit(1);
}
const port=Number(values.port??5178);
if(!Number.isInteger(port)||port<1024||port>65535) throw new Error('端口必须在 1024–65535 之间。');
const url='http://127.0.0.1:'+port;
const instance=createHash('sha256').update(root.toLowerCase()).digest('hex');
const work=resolve(root,'.work');
const logDirectory=resolve(work,'logs');
const logFile=resolve(logDirectory,'studio.log');
const startupLock=resolve(work,'startup-'+port+'.lock');
const manifest=()=>JSON.parse(readFileSync(resolve(root,'package.json'),'utf8'));
const lock=()=>JSON.parse(readFileSync(resolve(root,'package-lock.json'),'utf8')).packages;
function log(message) {
  console.log(message);
  if(existsSync(logDirectory)) appendFileSync(logFile,new Date().toISOString()+' '+message+'\n','utf8');
}
function openStudio() {
  if(values['no-open']) return;
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command','Start-Process $env:VISUALIZER_OPEN_URL'],
    {windowsHide:true,stdio:'ignore',env:{...process.env,VISUALIZER_OPEN_URL:url+'/'}});
  child.on('error',()=>log('请在浏览器打开 '+url+'。'));child.unref();
}
async function existing() {
  try {
    const reply=await fetch(url+'/api/health',{signal:AbortSignal.timeout(1400)});
    if(!reply.ok||!reply.headers.get('content-type')?.includes('application/json')) return false;
    const health=await reply.json();
    if(health.app!=='music-visualizer-studio'||health.instance!==instance||health.stopping) return false;
    log('已打开运行中的工作台 '+url);openStudio();return true;
  } catch {return false;}
}
function portAvailable() {
  return new Promise(resolveAvailable=>{
    const socket=probeServer();
    socket.once('error',()=>resolveAvailable(false));
    socket.listen(port,'127.0.0.1',()=>socket.close(()=>resolveAvailable(true)));
  });
}
function acquireStartup() {
  try {writeFileSync(startupLock,String(process.pid),{flag:'wx'});return true;}
  catch(error) {
    if(error.code!=='EEXIST') throw error;
    let pid;
    try {pid=Number(readFileSync(startupLock,'utf8'));} catch {return false;}
    if(!Number.isSafeInteger(pid)||pid<=0) return false;
    try {process.kill(pid,0);}
    catch(problem) {if(problem.code==='ESRCH'){unlinkSync(startupLock);return acquireStartup();}}
    return false;
  }
}
function npm(args,capture=false) {
  return spawnSync(process.env.ComSpec||'cmd.exe',['/d','/s','/c','npm.cmd '+args.join(' ')],
    {cwd:root,stdio:capture?'pipe':'inherit',encoding:'utf8',windowsHide:true});
}
function dependenciesReady() {
  const app=manifest(), locked=lock();
  const packages=[...Object.keys(app.dependencies),...Object.keys(app.devDependencies)];
  if(process.platform==='win32'&&process.arch==='x64') packages.push('@remotion/compositor-win32-x64-msvc');
  return packages.every(name=>{
    try {
      const relative='node_modules/'+name;
      return locked[relative]?.version===JSON.parse(readFileSync(resolve(root,relative,'package.json'),'utf8')).version;
    } catch {return false;}
  })&&existsSync(resolve(root,'node_modules/vite/bin/vite.js'));
}
function buildFingerprint() {
  const hash=createHash('sha256');
  function add(path) {
    hash.update(path).update('\0').update(readFileSync(resolve(root,path))).update('\0');
  }
  for(const file of ['index.html','vite.config.mjs','package.json','package-lock.json','tsconfig.json']) add(file);
  for(const dir of ['src','scripts']) {
    for(const file of readdirSync(resolve(root,dir),{recursive:true,withFileTypes:true})
      .filter(item=>item.isFile()).map(item=>resolve(item.parentPath,item.name).slice(root.length).replaceAll('\\','/')).sort()) add(file);
  }
  return hash.digest('hex');
}
function ensureBuild() {
  const buildId=buildFingerprint();
  const ready=resolve(root,'dist','.studio-build-id');
  if(existsSync(resolve(root,'dist','index.html'))&&existsSync(ready)&&readFileSync(ready,'utf8').trim()===buildId) return;
  log('正在生成生产界面。');
  const result=spawnSync(process.execPath,[resolve(root,'node_modules/vite/bin/vite.js'),'build'],{cwd:root,stdio:'inherit'});
  if(result.status!==0) throw new Error('生产构建失败，请检查终端中的 Vite 错误。');
  writeFileSync(ready,buildId+'\n');
}
function checkDirectory(directory) {
  mkdirSync(directory,{recursive:true});
  try {verifyWritable(directory);}
  catch(error) {throw new Error('目录无法写入 '+directory+'（'+error.code+'）。');}
  try {
    const stats=statfsSync(directory);
    const bytes=stats.bavail*stats.bsize;
    if(bytes<512*1024**2) log('可用磁盘空间不足 512 MiB，请在导入或导出前释放空间。'+directory);
  } catch(error) {log('无法读取磁盘可用空间（'+error.code+'）。');}
}
async function start() {
  if(await existing()) return;
  if(!await portAvailable()) throw new Error('端口 '+port+' 被其他程序或其他目录的实例占用。可运行 start.bat --port 5179。');
  mkdirSync(logDirectory,{recursive:true});
  if(!acquireStartup()) {
    for(let attempt=0;attempt<120;attempt++) {
      if(await existing()) return;
      if(acquireStartup()) break;
      if(attempt===119) throw new Error('另一个启动器仍在准备软件。请在其窗口检查进度。');
      await delay(750);
    }
  }
  try {
    // Recheck after acquiring the lock in case the first launcher finished.
    if(await existing()) return;
    const npmVersion=npm(['--version'],true);
    if(npmVersion.status!==0) throw new Error('无法运行 npm。请修复 Node.js 安装并确认 npm.cmd 在 PATH 中。');
    const preferences=readPreferences();
    const library=resolve(root,process.env.VISUALIZER_LIBRARY_ROOT||(preferences.projectDirectory||'projects'));
    checkDirectory(work);checkDirectory(library);
    if(preferences.exportDirectory) checkDirectory(preferences.exportDirectory);
    log('Music Visualizer Studio '+version+' · Node '+process.versions.node+' · npm '+npmVersion.stdout.trim());
    const {findFfmpeg,browserExecutable}=await import('./runtime.mjs');
    try {log('FFmpeg '+findFfmpeg());}
    catch {log('未找到 FFmpeg。请设置 FFMPEG_PATH 或加入 PATH，再导入音频或导出视频。');}
    log(browserExecutable()?'已找到 Chrome 或 Edge。':'未找到 Chrome 或 Edge。请安装浏览器或设置 VISUALIZER_CHROME 来启用渲染。');
    if(!dependenciesReady()) {
      log('依赖缺失或版本与锁文件不匹配。正在执行 npm ci。');
      if(npm(['ci','--no-audit','--no-fund']).status!==0||!dependenciesReady()) {
        throw new Error('安装依赖失败。请检查 npm 注册表、网络或 node_modules 的写入权限。');
      }
    }
    if(!values.dev) ensureBuild();
    const {engineInfo,verifyNvenc}=await import('./render-engine.mjs');
    try {
      await verifyNvenc();
      const info=await engineInfo();
      log('GPU '+(info.gpu??'不可用')+' · NVENC '+(info.nvenc===true?'已通过验证':info.reason??'不可用'));
    } catch(error) {log('无法检测 GPU 编码。'+error.message);}
    process.env.VISUALIZER_MANAGED='1';
    process.env.VISUALIZER_MODE=values.dev?'development':'production';
    const vite=await import('vite');
    const access={host:'127.0.0.1',port,strictPort:true};
    const server=values.dev?await vite.createServer({server:access}):await vite.preview({preview:access});
    if(values.dev) await server.listen();
    process.once('visualizer-shutdown',()=>{
      log('工作台已退出。');
      if(values.dev) void server.close().then(()=>process.exit(0));
      else {
        server.httpServer.close(()=>process.exit(0));
        server.httpServer.closeIdleConnections();
      }
    });
    log('工作台 '+url+' · '+(values.dev?'开发模式':'正式运行')+'。请从设置页退出。');
    openStudio();
  } finally {unlinkSync(startupLock);}
}
start().catch(error=>{console.error(error.message);process.exitCode=1;});
