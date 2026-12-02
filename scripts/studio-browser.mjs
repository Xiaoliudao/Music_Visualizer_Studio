import {randomUUID} from 'node:crypto';
import {mkdtempSync} from 'node:fs';
import {createRequire} from 'node:module';
import {connect} from 'node:net';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {openBrowser} from '@remotion/renderer';
import {browserExecutable} from './runtime.mjs';

const require=createRequire(import.meta.url);
const desktopExecutable=process.env.VISUALIZER_DESKTOP_EXE;
function command(pipe,request) {
  return new Promise((done,reject)=>{
    const socket=connect(pipe,()=>socket.write(JSON.stringify(request)+'\n'));
    let answer='';
    socket.setEncoding('utf8');
    socket.setTimeout(15000,()=>socket.destroy(new Error('桌面渲染窗口响应超时。')));
    socket.on('data',chunk=>{answer+=chunk;});
    socket.on('error',reject);
    socket.on('end',()=>{
      try {
        const result=JSON.parse(answer);
        if(result.error) throw new Error(result.error);
        done({value:result});
      } catch(error) {reject(error);}
    });
  });
}

export async function openStudioBrowser({thumbnailPort,...options}={}) {
  if(!desktopExecutable) return openBrowser('chrome',{browserExecutable:browserExecutable(),...options});
  const {launchChrome}=require(resolve(require.resolve('@remotion/renderer/package.json'),'../dist/browser/Launcher.js'));
  const userDataDir=mkdtempSync(resolve(tmpdir(),'studio-render-'));
  const pipe='\\\\.\\pipe\\music-visualizer-'+randomUUID();
  const args=['--remote-debugging-port=0','--user-data-dir='+userDataDir,'--studio-render-pipe='+pipe,
    '--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--disable-background-timer-throttling','--disable-skia-graphite','--force-color-profile=srgb','--mute-audio','--studio-offscreen','--studio-render-parent='+process.pid];
  if(thumbnailPort) args.push('--studio-thumbnail-port='+thumbnailPort);
  if(options.chromiumOptions?.blinkFeatures?.CanvasDrawElement) args.push('--enable-blink-features=CanvasDrawElement','--disable-frame-rate-limit','--disable-gpu-vsync');
  if(options.chromiumOptions?.gl==='angle') args.push('--use-gl=angle','--use-angle=d3d11','--force_high_performance_gpu');
  if(options.chromiumOptions?.gl==='swangle') args.push('--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--studio-software-graphics');
  const browser=await launchChrome({executablePath:desktopExecutable,args,userDataDir,timeout:25000,
    defaultViewport:{width:1280,height:720,deviceScaleFactor:1},logLevel:options.logLevel??'error',indent:false});
  const original=browser.connection.send.bind(browser.connection);
  // Electron exposes CDP for its BrowserWindows, but their lifetime belongs to the main process.
  browser.connection.send=async(method,params,...rest)=>{
    if(method==='Target.createTarget') {
      const reply=await command(pipe,{action:'open'});
      const id=reply.value.targetId;
      if(!browser._targets.has(id)) await browser.waitForTarget(target=>target._targetId===id,{timeout:8000});
      return reply;
    }
    if(method==='Target.closeTarget') return command(pipe,{action:'close',targetId:params.targetId});
    if(method==='Browser.close') return command(pipe,{action:'quit'});
    return original(method,params,...rest);
  };
  return browser;
}
