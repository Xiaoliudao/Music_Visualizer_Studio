import {Player} from '@remotion/player';
import {useEffect,useState} from 'react';
import type {AudioTrack} from './analysis.ts';
import type {Project} from './project.ts';
import {api} from './studio-client.ts';
import {Visualizer} from './Visualizer.tsx';

export function ThumbnailView({ticket}:{ticket:string}) {
  const [input,set]=useState<{project:Project;frame:number;track?:AudioTrack;mediaBase?:string}>();
  useEffect(()=>{void api<typeof input>('thumbnail-frame/'+ticket).then(set).catch(()=>{});},[ticket]);
  if(!input) return null;
  return <div style={{position:'fixed',inset:0,background:'#171117'}}>
    <Player component={Visualizer} inputProps={{project:input.project,layer:'full',playAudio:false,preview:true,
      startFrame:input.frame,silentPreview:!input.track,analysisRef:input.track,mediaBase:input.mediaBase}}
      compositionWidth={640} compositionHeight={360} durationInFrames={2}
      fps={input.project.fps} style={{width:'100%',height:'100%'}}/>
  </div>;
}

