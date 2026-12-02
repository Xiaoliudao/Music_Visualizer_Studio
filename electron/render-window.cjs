const {app,BrowserWindow,session}=require('electron');
const {createServer}=require('node:net');

exports.runRenderWindows=async function runRenderWindows(pipe,thumbnailOrigin) {
  await app.whenReady();
  const windows=new Map();
  const offscreen=app.commandLine.hasSwitch('studio-offscreen');
  const useSharedTexture=!app.commandLine.hasSwitch('studio-software-graphics')&&
    app.getGPUFeatureStatus().gpu_compositing?.startsWith('enabled');
  const parent=Number(app.commandLine.getSwitchValue('studio-render-parent'));
  if(Number.isInteger(parent)&&parent>0) {
    const lifetime=setInterval(()=>{
      try {process.kill(parent,0);} catch(error) {if(error.code==='ESRCH') app.quit();}
    },1000);
    lifetime.unref();
  }
  const policy=session.defaultSession;
  policy.setPermissionCheckHandler(()=>false);
  policy.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  policy.webRequest.onBeforeRequest((details,callback)=>{
    const url=new URL(details.url);
    callback({cancel:!['about:','blob:','data:'].includes(url.protocol)&&
      (url.protocol!=='http:'||!['127.0.0.1','localhost'].includes(url.hostname))});
  });
  if(thumbnailOrigin) policy.webRequest.onBeforeSendHeaders({urls:[thumbnailOrigin+'/*']},(details,callback)=>{
    const headers=details.requestHeaders;
    if(new URL(details.url).origin===thumbnailOrigin) headers['X-Studio-Session']=process.env.VISUALIZER_DESKTOP_SECRET;
    callback({requestHeaders:headers});
  });
  async function createWindow() {
    const win=new BrowserWindow({show:false,useContentSize:true,width:1280,height:720,
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,
        offscreen:offscreen?{useSharedTexture}:false}});
    if(offscreen) {
      win.webContents.setFrameRate(120);
      win.webContents.on('paint',({texture})=>texture?.release());
    }
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    await win.loadURL('about:blank');
    win.webContents.debugger.attach('1.3');
    try {
      const {targetInfo}=await win.webContents.debugger.sendCommand('Target.getTargetInfo');
      windows.set(targetInfo.targetId,win);
      win.once('closed',()=>windows.delete(targetInfo.targetId));
      return targetInfo.targetId;
    } catch(error) {
      win.destroy();
      throw error;
    } finally {if(!win.isDestroyed()) win.webContents.debugger.detach();}
  }
  app.on('window-all-closed',()=>{});
  const broker=createServer(socket=>{
    socket.setTimeout(12000,()=>socket.destroy());
    socket.on('error',()=>{});
    let payload='';
    socket.on('data',async data=>{
      payload+=data;
      if(payload.length>256) return socket.destroy();
      if(!payload.endsWith('\n')) return;
      socket.pause();
      try {
        const {action,targetId}=JSON.parse(payload);
        if(action==='open') socket.end(JSON.stringify({targetId:await createWindow()}));
        else if(action==='close') {
          windows.get(targetId)?.destroy();
          socket.end(JSON.stringify({success:true}));
        } else if(action==='quit') {
          socket.end('{}');
          app.quit();
        } else throw new Error('Invalid render window action.');
      } catch(error) {socket.end(JSON.stringify({error:error.message}));}
    });
  });
  broker.on('error',error=>{console.error(error.message);app.exit(1);});
  broker.listen(pipe,async()=>{
    try {
      const targetId=await createWindow();
      await windows.get(targetId).loadURL('data:text/html,Music%20Visualizer%20Studio');
    } catch(error) {console.error(error.message);app.exit(1);}
  });
};
