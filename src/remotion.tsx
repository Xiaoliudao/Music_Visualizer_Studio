import {Composition, registerRoot} from 'remotion';
import {compositionId} from './project.ts';
import {loadAnalysis} from './analysis.ts';
import {defaultProps, Visualizer} from './Visualizer.tsx';

function Root() {
  return <Composition id={compositionId} component={Visualizer} width={3840} height={2160}
    fps={30} durationInFrames={450} defaultProps={defaultProps}
    calculateMetadata={async ({props}) => {
      const {info} = await loadAnalysis(props.analysisRef);
      return {fps: props.project.fps, durationInFrames: Math.ceil(info.duration * props.project.fps) - props.startFrame};
    }} />;
}

registerRoot(Root);

