import {randomUUID} from 'node:crypto';
import {createReadStream, createWriteStream, mkdirSync, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {extname, resolve, sep} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {openStudioBrowser} from './studio-browser.mjs';
import {build} from 'esbuild';
import {root} from './runtime.mjs';
import {graphicsInfo} from './render-engine.mjs';

const mime={'.js':'text/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg',
  '.jpeg':'image/jpeg','.svg':'image/svg+xml','.json':'application/json','.bin':'application/octet-stream'};

async function taskServer(folder, spec, output, bundle) {
  const prefix='/'+randomUUID();
  const media=resolve(folder,'public','media');
  let uploaded=false;
  const server=createServer(async (req,res)=>{
    try {
      res.setHeader('Referrer-Policy','no-referrer');
      const path=new URL(req.url,'http://localhost').pathname;
      if (!path.startsWith(prefix+'/')) {res.writeHead(404).end();return;}
      const route=decodeURIComponent(path.slice(prefix.length+1));
      if (req.method==='POST' && route==='video' && !uploaded) {
        uploaded=true;
        await pipeline(req,createWriteStream(output,{flags:'wx'}));
        res.writeHead(201).end();
        return;
      }
      if (req.method!=='GET') {res.writeHead(405).end();return;}
      if (!route) {
        res.setHeader('Content-Type','text/html; charset=utf-8');
        res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="client.css"><script>window.remotion_staticBase='+JSON.stringify(prefix)+'</script><script type="module" src="client.js"></script>');
        return;
      }
      if (route==='spec') {
        res.setHeader('Content-Type','application/json');
        res.end(JSON.stringify(spec));
        return;
      }
      const isMedia=route.startsWith('media/');
      const base=isMedia?media:bundle;
      const name=isMedia ? route.slice(6) : route;
      const file=resolve(base,name);
      if (!file.startsWith(base+sep) || !name || /[\\\/:\u0000]/.test(name) || !mime[extname(file).toLowerCase()]) {
        res.writeHead(404).end();return;
      }
      res.writeHead(200,{'Content-Type':mime[extname(file).toLowerCase()],'Content-Length':statSync(file).size});
      await pipeline(createReadStream(file),res);
    } catch {
      if (!res.headersSent) res.writeHead(404).end();
      else res.destroy();
    }
  });
  await new Promise((done,reject)=>server.listen(0,'127.0.0.1',done).once('error',reject));
  return {url:'http://127.0.0.1:'+server.address().port+prefix+'/',close:()=>{server.close();server.closeAllConnections();}};
}

function observeEncoder(page) {
  return page.evaluateOnNewDocument(()=>{
    const details={configs:[],outputs:0};
    window.visualizerEncoder=details;
    if (typeof VideoEncoder !== 'function') return;
    const Native=VideoEncoder;
    window.VideoEncoder=class extends Native {
      constructor(init) {super({...init,output:(chunk,metadata)=>{details.outputs++;init.output(chunk,metadata);}});}
      configure(config) {details.configs.push(config);return super.configure(config);}
    };
  });
}


export async function renderInBrowser({folder,spec,output,onProgress,note}) {
  const begin=performance.now();
  const bundle=resolve(folder,'web-bundle');
  mkdirSync(bundle,{recursive:true});
  await build({absWorkingDir:root,entryPoints:{client:'src/web-render/client.tsx'},outdir:bundle,
    bundle:true, format:'esm', platform:'browser', target:'chrome140',jsx:'automatic',minify:true,
    loader:{'.png':'file'},define:{'process.env.NODE_ENV':'"production"'}});
  const host=await taskServer(folder,spec,output,bundle);
  let browser;
  const nativeRequired=spec.pipeline!=='canvas';
  let nativeCapture=false;
  let nativeError;
  try {
    browser=await openStudioBrowser({
      chromeMode:'chrome-for-testing',chromiumOptions:{blinkFeatures:{CanvasDrawElement:true}},logLevel:'error'});
    const graphics=await graphicsInfo(browser);
    if (nativeRequired && !graphics.hardware) throw new Error('当前浏览器未启用 GPU 合成。');
    const page=await browser.newPage({context:{getSourceMap:()=>null},logLevel:'error',indent:false,pageIndex:0,
      onBrowserLog:log=>{
        note(log.text);
        if (log.text.includes('Using Chromium experimental HTML-in-canvas')) nativeCapture=true;
        if (log.text.includes('falling back to the built-in DOM composer')) nativeError=log.text;
      },onLog:()=>{}});
    await observeEncoder(page);
    await page.goto({url:host.url,timeout:30000,options:{waitUntil:'load'}});
    let changed=performance.now();
    let position=-1;
    for (;;) {
      const state=await page.evaluate(()=>({status:window.visualizerRender,encoder:window.visualizerEncoder}));
      if (state.status?.error) throw new Error(state.status.error);
      if (nativeRequired && nativeError) throw new Error('原生 HTML-in-canvas 失败。'+nativeError);
      const observed=state.status?.progress;
      if (observed) {
        if (observed.encodedFrames!==position) {
          changed=performance.now();
          position=observed.encodedFrames;
        }
        const software=state.encoder?.configs?.some(config=>config.hardwareAcceleration==='prefer-software');
        onProgress(observed,graphics,software);
      }
      if (state.status?.result) {
        if (nativeRequired && !nativeCapture) throw new Error('无法确认任务使用了原生 HTML-in-canvas。');
        if (state.encoder?.outputs!==spec.frames) throw new Error('WebCodecs 编码帧数与任务快照不一致。');
        if (!state.encoder.configs.length || !state.encoder.configs.every(config=>config.hardwareAcceleration==='prefer-software')) {
          throw new Error('无法确认 WebCodecs 正在使用软件编码配置。');
        }
        return {graphics,nativeCapture,browser:state.status.result,encoder:state.encoder,
          elapsed:(performance.now()-begin)/1000};
      }
      if (performance.now()-changed>60000) throw new Error('浏览器渲染超过 60 秒没有提交新的帧。');
      await sleep(250);
    }
  } finally {
    host.close();
    await browser?.close({silent:true});
  }
}

