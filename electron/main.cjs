const {app,BrowserWindow,dialog,ipcMain,screen,session,shell}=require('electron');
const {spawn}=require('node:child_process');
const {randomBytes}=require('node:crypto');
const {closeSync,lstatSync,mkdirSync,openSync,readFileSync,writeFileSync,renameSync}=require('node:fs');
const {dirname,join,resolve}=require('node:path');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');

app.enableSandbox();
const renderPipe=app.commandLine.getSwitchValue('studio-render-pipe');
if(renderPipe) {
  if(!process.env.VISUALIZER_DESKTOP_SECRET||!/^\\\\\.\\pipe\\music-visualizer-[a-f0-9-]{36}$/.test(renderPipe)) app.exit(2);
  else {
    const port=Number(app.commandLine.getSwitchValue('studio-thumbnail-port'));
    void require('./render-window.cjs').runRenderWindows(renderPipe,
      port>0&&port<65536?'http://127.0.0.1:'+port:null);
  }
} else {
  // Only dedicated render processes may open a debugging endpoint.
  const inspection=process.env.VISUALIZER_LOCAL_INSPECTION==='1';
  if(!inspection) app.commandLine.removeSwitch('remote-debugging-port');
  for(const option of ['remote-debugging-pipe','inspect','inspect-brk',
    'no-sandbox','disable-gpu-sandbox','disable-web-security','allow-running-insecure-content','ignore-certificate-errors']) {
    app.commandLine.removeSwitch(option);
  }
  void start().catch(error=>{
    dialog.showErrorBox('Music Visualizer Studio',error.message);
    app.exit(1);
  });
}

async function start() {
  app.setName('Music Visualizer Studio');
  app.setAppUserModelId('studio.musicvisualizer.windows');
  const resources=process.resourcesPath;
  const data=join(dirname(process.execPath),'data');
  try {
    for(const name of ['', 'projects','templates','exports','cache','logs','settings','ai','settings/electron']) {
      const path=join(data,name);
      mkdirSync(path,{recursive:true});
      if(lstatSync(path).isSymbolicLink()) throw new Error('用户数据目录不能使用目录联接。');
    }
    const probe=join(data,'settings','.write-'+randomBytes(8).toString('hex'));
    writeFileSync(probe,'',{flag:'wx'});
    require('node:fs').unlinkSync(probe);
  } catch(error) {throw new Error('软件目录无法写入。请将完整解压目录移到可写的位置。\n'+data+'\n'+error.message);}
  app.setPath('userData',join(data,'settings','electron'));
  app.setPath('sessionData',join(data,'cache','electron'));
  if(!app.requestSingleInstanceLock()) return app.quit();
  let window;
  let server;
  let origin;
  let closing=false;
  let stopped=false;
  const secret=randomBytes(32).toString('hex');
  const stateFile=join(data,'settings','window.json');
  const icon=join(__dirname,'icon.png');
  function focus() {
    if(!window) return;
    if(window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }
  app.on('second-instance',focus);
  await app.whenReady();
  const studio=join(resources,'studio');
  const node=join(resources,'node','node.exe');
  const ffmpeg=join(resources,'media','ffmpeg.exe');
  const ffprobe=join(resources,'media','ffprobe.exe');
  const log=openSync(join(data,'logs','desktop.log'),'a');
  const windows=process.env.SystemRoot??'C:\\Windows';
  const env={...process.env};
  for(const key of Object.keys(env)) {
    if(/^(?:VISUALIZER_|REMOTION_|ELECTRON_|NODE_|PATH$|FFMPEG_PATH$|FFPROBE_PATH$)/i.test(key)) delete env[key];
  }
  Object.assign(env,{VISUALIZER_DATA_ROOT:data,VISUALIZER_DESKTOP_EXE:process.execPath,VISUALIZER_DESKTOP_SECRET:secret,
    VISUALIZER_MANAGED:'1',VISUALIZER_MODE:'desktop',FFMPEG_PATH:ffmpeg,FFPROBE_PATH:ffprobe,
    PATH:[join(windows,'System32'),windows,join(windows,'System32','WindowsPowerShell','v1.0')].join(';')});
  try {server=spawn(node,[join(studio,'scripts','desktop-server.mjs')],{
    cwd:studio,env,windowsHide:true,stdio:['ignore',log,log,'ipc'],
  });} finally {closeSync(log);}
  const exited=once(server,'exit');
  exited.catch(()=>{});
  server.once('exit',(code)=>{
    stopped=true;
    if(!window) return;
    if(!closing&&code!==0) {
      dialog.showErrorBox('Music Visualizer Studio','本地后台服务已退出（'+code+'）。请查看 data/logs/desktop.log。');
    }
    app.quit();
  });
  try {
    origin=await new Promise((done,reject)=>{
      const startup=setTimeout(()=>reject(new Error('后台服务启动超时。请查看 data/logs/desktop.log。')),15000);
      const clear=()=>clearTimeout(startup);
      server.once('error',error=>{clear();reject(error);});
      server.once('exit',()=>{clear();reject(new Error('后台服务启动失败。请查看 data/logs/desktop.log。'));});
      server.once('message',message=>{
        clear();
        if(message.type!=='ready'||!Number.isInteger(message.port)) reject(new Error('后台服务握手失败。'));
        else done('http://127.0.0.1:'+message.port);
      });
    });
  } catch(error) {if(!stopped) server.kill();throw error;}
  const browser=session.defaultSession;
  browser.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  browser.setPermissionCheckHandler(()=>false);
  browser.webRequest.onBeforeSendHeaders({urls:[origin+'/*']},(details,callback)=>{
    const headers=details.requestHeaders;
    if(details.webContentsId===window?.webContents.id&&new URL(details.url).origin===origin) headers['X-Studio-Session']=secret;
    callback({requestHeaders:headers});
  });
  ipcMain.handle('studio:choose-directory',async event=>{
    if(event.sender!==window?.webContents||new URL(event.senderFrame.url).origin!==origin) throw new Error('Invalid sender.');
    const chosen=await dialog.showOpenDialog(window,{properties:['openDirectory','createDirectory']});
    return chosen.canceled?null:chosen.filePaths[0];
  });
  const bounds=windowBounds(stateFile);
  window=new BrowserWindow({...bounds,show:false,minWidth:800,minHeight:590,title:'Music Visualizer Studio',
    backgroundColor:'#191515',icon,autoHideMenuBar:true,
    webPreferences:{preload:join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,
      nodeIntegration:false,devTools:false,webviewTag:false}});
  window.removeMenu();
  const local=url=>{try {return new URL(url).origin===origin;} catch {return false;}};
  const external=url=>{
    if(/^https?:\/\//i.test(url)&&!local(url)) void shell.openExternal(url).catch(()=>{});
  };
  window.webContents.setWindowOpenHandler(({url})=>{external(url);return {action:'deny'};});
  window.webContents.on('will-navigate',(event,url)=>{if(!local(url)){event.preventDefault();external(url);}});
  window.webContents.on('will-redirect',(event,url)=>{if(!local(url))event.preventDefault();});
  window.webContents.on('will-attach-webview',event=>event.preventDefault());
  window.on('page-title-updated',event=>event.preventDefault());
  window.once('ready-to-show',()=>{if(bounds.maximized) window.maximize();window.show();});
  function remember() {
    const file=stateFile+'.tmp';
    try {
      writeFileSync(file,JSON.stringify({...window.getNormalBounds(),maximized:window.isMaximized()}));
      renameSync(file,stateFile);
    } catch(error) {console.error(error.message);}
  }
  const request=(path,post=false)=>fetch(origin+path,{method:post?'POST':'GET',
    headers:{'X-Studio-Session':secret,'X-Visualizer-Request':'studio'},signal:AbortSignal.timeout(12000)});
  async function quit() {
    if(closing||stopped) return;
    closing=true;
    try {
      let shutdown=await request('/api/shutdown',true);
      if(shutdown.status===409) {
        const {error}=await shutdown.json();
        const active=await (await request('/api/jobs/active')).json();
        if(!active?.busy) {
          await dialog.showMessageBox(window,{type:'info',message:error,buttons:['留在工作台']});
          return;
        }
        const {response}=await dialog.showMessageBox(window,{type:'warning',message:error,
          buttons:['继续等待','取消导出并退出'],defaultId:0,cancelId:0});
        if(response!==1) return;
        const cancelled=await request('/api/jobs/'+active.id+'/cancel',true);
        if(!cancelled.ok&&cancelled.status!==404) throw new Error((await cancelled.json()).error);
        while((await (await request('/api/jobs/active')).json())?.busy) await delay(500);
        shutdown=await request('/api/shutdown',true);
      }
      if(!shutdown.ok) throw new Error((await shutdown.json()).error);
      await exited;
      app.quit();
    } catch(error) {
      if(!stopped) await dialog.showMessageBox(window,{type:'error',message:error.message,buttons:['留在工作台']});
    } finally {if(!stopped) closing=false;}
  }
  window.on('close',event=>{remember();if(!stopped){event.preventDefault();void quit();}});
  app.on('before-quit',event=>{if(!stopped){event.preventDefault();void quit();}});
  app.on('window-all-closed',()=>app.quit());
  await window.loadURL(origin);
}

function windowBounds(file) {
  const main=screen.getPrimaryDisplay().workArea;
  let saved;
  try {saved=JSON.parse(readFileSync(file,'utf8'));} catch {}
  if(saved&&['x','y','width','height'].every(key=>Number.isInteger(saved[key]))&&
      saved.width>=800&&saved.height>=590) {
    const area=screen.getDisplayMatching(saved).workArea;
    const width=Math.min(saved.width,area.width);
    const height=Math.min(saved.height,area.height);
    return {x:Math.max(area.x,Math.min(saved.x,area.x+area.width-width)),
      y:Math.max(area.y,Math.min(saved.y,area.y+area.height-height)),width,height,maximized:saved.maximized===true};
  }
  return {width:Math.min(main.width,1440),height:Math.min(main.height,1000)};
}
