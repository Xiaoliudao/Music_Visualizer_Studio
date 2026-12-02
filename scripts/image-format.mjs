import {closeSync,openSync,readSync} from 'node:fs';
import {extname} from 'node:path';

export function imageType(bytes) {
  if(bytes.length>=12&&bytes.toString('hex',0,8)==='89504e470d0a1a0a') return 'png';
  if(bytes.length>=3&&bytes.toString('hex',0,3)==='ffd8ff') return 'jpg';
  if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP') return 'webp';
  throw new Error('请选择有效的 JPEG、PNG 或 WebP 图片。');
}

export function checkImageFile(file) {
  const fd=openSync(file,'r');
  try {
    const header=Buffer.alloc(12);
    const format=imageType(header.subarray(0,readSync(fd,header)));
    let extension=extname(file).slice(1).toLowerCase();
    if(extension==='jpeg') extension='jpg';
    if(extension!==format) throw new Error('工程包中存在图像格式与扩展名不一致的文件。');
  } finally {closeSync(fd);}
}

