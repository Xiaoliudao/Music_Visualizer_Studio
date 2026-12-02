import {writeFileSync} from 'node:fs';
import {projectContext} from './runtime.mjs';
import {decodeAnalysisSamples,analysisParameters,analyzeSpectrum} from './audio-analysis.mjs';
import {analyzeVisualData,visualFileName} from './audio-visual-cache.mjs';
import {writeJson} from './project-state.mjs';
const ctx=projectContext(process.argv[2]);
const options=JSON.parse(process.argv[3]);
const samples=decodeAnalysisSamples(ctx.audioPath(options.playback));
const result=analyzeSpectrum(samples);
const suffix=options.key?'-'+options.key:'';
const metadata={...result.info,key:options.key??undefined,parameters:analysisParameters,audioFile:options.playback,
  audioLabel:options.label,format:'WAV',sourceSampleRate:options.media.sampleRate,sourceChannels:options.media.channels};
if(options.original) {
  metadata.originalExtension=options.original.slice(64);
  metadata.sourceHash=options.original.slice(0,64);
}
writeFileSync(ctx.media('analysis'+suffix+'.bin'),result.data);
writeJson(ctx.media('analysis'+suffix+'.json'),metadata);
if(options.key) writeFileSync(ctx.media(visualFileName(options.key)),analyzeVisualData(samples));

