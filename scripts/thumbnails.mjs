import {randomUUID} from 'node:crypto';
import {existsSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {openStudioBrowser} from './studio-browser.mjs';
import {assertProjectRevision,projectState} from './project-state.mjs';

const tickets=new Map();
let rendering=false;
export const thumbnailTicket=id=>tickets.get(id);
export async function captureThumbnail(port,{project,ctx,audio,time,mediaBase:templateMedia},write) {
  if(rendering) throw Object.assign(new Error('正在生成另一张封面，请稍后重试。'),{status:409});
  const id=randomUUID();
  rendering=true;
  const fps=project.fps;
  const frame=audio?Math.round(Math.min(Math.max(0,Number.isFinite(time)?time:0),Math.max(0,audio.info.duration-1/fps))*fps):0;
  const projectMedia=ctx?'/api/projects/'+ctx.id+'/media':undefined;
  const track=audio?{...audio,mediaBase:projectMedia}:undefined;
  tickets.set(id,{project,frame,track,mediaBase:templateMedia??projectMedia});
  let browser;
  try {
    browser=await openStudioBrowser({thumbnailPort:port,logLevel:'error'});
    const page=await browser.newPage({context:{getSourceMap:()=>null},logLevel:'error',indent:false,pageIndex:0,
      onLog:()=>{},onBrowserLog:()=>{}});
    await page.setViewport({width:640,height:360,deviceScaleFactor:1});
    await page.goto({url:'http://127.0.0.1:'+port+'/thumbnail-frame/'+id,timeout:25000,options:{waitUntil:'load'}});
    await page.evaluate(async()=>{
      for(let i=0;i<220;i++) {
        if(document.querySelector('.mv-stage[data-render-ready="true"]')) {
          await document.fonts.ready;
          await Promise.all([...document.images].map(image=>image.decode()));
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          return;
        }
        await new Promise(resolve=>setTimeout(resolve,70));
      }
      throw new Error('封面取帧等待超时。');
    });
    const {value}=await page._client().send('Page.captureScreenshot',{format:'jpeg',quality:84});
    return write(Buffer.from(value.data,'base64'));
  } finally {
    tickets.delete(id);
    rendering=false;
    if(browser) await browser.close({silent:true});
  }
}

export function writeThumbnail(path,bytes) {
  const staging=path+'.'+randomUUID()+'.tmp';
  try {writeFileSync(staging,bytes,{flag:'wx'});renameSync(staging,path);}
  finally {rmSync(staging,{force:true});}
}
export function projectThumbnail(port,ctx,input) {
  const state=projectState(ctx);
  assertProjectRevision(input.revision,state);
  return captureThumbnail(port,{...state,ctx,time:input.time},bytes=>{
    assertProjectRevision(input.revision,projectState(ctx));
    writeThumbnail(ctx.at('thumbnail.jpg'),bytes);
    return {captured:true};
  });
}

