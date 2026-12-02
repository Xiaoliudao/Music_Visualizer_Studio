// The original FFT/energy stride is unchanged. The v2 companion is little-endian.
export const visualAnalysisVersion=2;
export const visualAnalysisRate=60;
export const visualSampleRate=24000;
export const visualBlockSize=4;
export const visualHeaderSize=20;
export const visualMagic='MVS2';

export type VisualData={
  frameCount:number;
  samples:number;
  meters:DataView;
  peaks:Int8Array;
};
export function readVisualData(buffer:ArrayBuffer):VisualData {
  if(buffer.byteLength<visualHeaderSize) throw new Error('波形缓存缺少文件头。');
  const view=new DataView(buffer);
  const magic=String.fromCharCode(...new Uint8Array(buffer,0,4));
  const frameCount=view.getUint32(4,true),samples=view.getUint32(8,true);
  const rate=view.getUint32(12,true),hop=view.getUint32(16,true);
  const bandsStart=visualHeaderSize;
  const waveStart=bandsStart+frameCount*4;
  if(magic!==visualMagic||rate!==visualSampleRate||hop!==visualBlockSize||samples===0||
    frameCount!==Math.ceil(samples*visualAnalysisRate/visualSampleRate)||
    buffer.byteLength!==waveStart+Math.ceil(samples/visualBlockSize)*3) {
    throw new Error('波形与声道缓存格式或长度不正确。');
  }
  return {frameCount,samples,meters:new DataView(buffer,bandsStart,frameCount*4),peaks:new Int8Array(buffer,waveStart)};
}

