import {defineConfig,normalizePath} from 'vite';
import {projectApi} from './scripts/studio.mjs';
import {projectLibraryRoot,root,templateLibraryRoot} from './scripts/runtime.mjs';
import {isAbsolute,relative,resolve,sep} from 'node:path';

const local={host:'127.0.0.1',port:5178,strictPort:true};
const literalGlob=path=>normalizePath(path).replace(/([*?\[\]{}()!+@])/g,'\\$1');
const localLibraryDirectories=[projectLibraryRoot,templateLibraryRoot].filter(directory=>{
  const path=relative(root,directory);
  return path&&!isAbsolute(path)&&path!=='..'&&!path.startsWith('..'+sep);
});
const privateDirectories=new Set([...localLibraryDirectories,...['projects','templates','.work','audio-sources','tools','release','retained-exports']
  .map(directory=>resolve(root,directory))]);
const privateFiles=[...[...privateDirectories].map(directory=>literalGlob(directory)+'/**'),
  literalGlob(resolve(root,'studio.settings.json'))+'*',literalGlob(resolve(root,'studio.config.local.json'))];
export default defineConfig({
  publicDir:false,
  build:{license:true},
  plugins:[projectApi()],
  server:{...local,fs:{strict:true,allow:[root],deny:['.env','.env.*','*.{crt,pem}','**/.git/**',...privateFiles]},
    watch:{ignored:privateFiles}},
  preview:local,
});
