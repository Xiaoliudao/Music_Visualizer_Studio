import {timingSafeEqual} from 'node:crypto';
import {createReadStream,lstatSync,readFileSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {extname,resolve} from 'node:path';
import {attachStudioApi} from './studio.mjs';
import {dataRoot,inside,root} from './runtime.mjs';

const token=Buffer.from(process.env.VISUALIZER_DESKTOP_SECRET??'');
if(token.length!==64||!process.send) throw new Error('请使用 Music Visualizer Studio.exe 启动。');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.woff2':'font/woff2'};
const security={
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
};
let handler;
const dist=resolve(root,'dist');
function staticFile(request,response) {
  if(!['GET','HEAD'].includes(request.method)) return response.writeHead(405).end();
  const path=new URL(request.url,'http://127.0.0.1').pathname;
  const name=/^\/assets\/[A-Za-z0-9_.-]+$/.test(path)?path.slice(1):
    /^\/(?:|templates|exports|editor\/[a-z0-9][a-z0-9-]{0,79}|thumbnail-frame\/[a-f0-9-]{36})$/.test(path)?'index.html':null;
  if(!name) return response.writeHead(404).end();
  const file=inside(dist,name);
  const stat=lstatSync(file,{throwIfNoEntry:false});
  const type=types[extname(file)];
  if(!type||!stat?.isFile()) return response.writeHead(404).end();
  response.writeHead(200,{'Content-Type':type,'Content-Length':stat.size,
    'Cache-Control':name==='index.html'?'no-store':'private, max-age=3600'});
  if(request.method==='HEAD') return response.end();
  createReadStream(file).on('error',()=>response.destroy()).pipe(response);
}

const server=createServer((request,response)=>{
  for(const [name,value] of Object.entries(security)) response.setHeader(name,value);
  const host='127.0.0.1:'+request.socket.localPort;
  const supplied=Buffer.from(request.headers['x-studio-session']??'');
  if(request.headers.host!==host||!request.url?.startsWith('/')||request.url.startsWith('//')||
    supplied.length!==token.length||!timingSafeEqual(supplied,token)||
    (request.headers.origin&&request.headers.origin!=='http://'+host)) {
    response.writeHead(403,{'Content-Type':'text/plain; charset=utf-8'}).end('此工作台仅接受桌面应用的本机会话。');
    return;
  }
  handler(request,response,()=>staticFile(request,response));
});
attachStudioApi({httpServer:server,middlewares:{use:callback=>{handler=callback;}},config:{logger:console}});
process.once('visualizer-shutdown',()=>{
  // The workbench has already checked its tracked tasks. Close any remaining
  // read-only preview connections once the shutdown response has been sent.
  const finish=setTimeout(()=>server.closeAllConnections(),250);
  finish.unref();
  server.close(()=>{
    clearTimeout(finish);
    if(process.connected) process.disconnect();
  });
});
process.once('disconnect',()=>{server.close();server.closeAllConnections();});
const portFile=inside(dataRoot,'settings','server.port');
const ready=()=>{
  const port=server.address().port;
  writeFileSync(portFile,String(port));
  process.send({type:'ready',port});
};
let preferred=0;
try {
  const value=Number(readFileSync(portFile,'utf8'));
  if(Number.isInteger(value)&&value>1023&&value<65536) preferred=value;
} catch {}
server.on('error',error=>{
  if(error.code!=='EADDRINUSE'||!preferred) throw error;
  preferred=0;
  server.listen(0,'127.0.0.1',ready);
});
server.listen(preferred,'127.0.0.1',ready);
