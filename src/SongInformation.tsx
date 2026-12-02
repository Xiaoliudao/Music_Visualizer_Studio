import {songTextKeys,songTextLabels} from './project.ts';
import type {Project,SongTextKey} from './project.ts';

export function SongInformation({project,onText,onVisibility}:{
  project:Project; onText:(key:SongTextKey,text:string)=>void; onVisibility:(key:SongTextKey,visible:boolean)=>void;
}) {
  return <section className="song-info" aria-label="歌曲信息">
    <h2>歌曲信息</h2>
    {songTextKeys.map((key)=><div className="song-field" key={key}>
      <label><span>{songTextLabels[key]}</span>
        <input type="text" maxLength={80} value={project[key]} onChange={(event)=>onText(key,event.target.value)}/>
      </label>
      <label className="switch">
        <input type="checkbox" checked={project.textVisible[key]} aria-label={'显示'+songTextLabels[key]}
          onChange={(event)=>onVisibility(key,event.target.checked)}/><i aria-hidden="true"/>
      </label>
    </div>)}
  </section>;
}

