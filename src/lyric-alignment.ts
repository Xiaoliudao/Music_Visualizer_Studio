import {cueTime} from './lyrics.ts';
import type {Cue,TimedCue} from './lyrics.ts';

export type AlignmentCandidate={id:string;status:'match'|'low'|'missing'|'confirmed';confidence:number;start?:number;end?:number};
const normal=(text:string)=>[...text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,'')].slice(0,140);
function similarity(left:string[],right:string[]) {
  if(!left.length||!right.length) return 0;
  let previous=Array.from({length:right.length+1},(_,i)=>i);
  for(let i=0;i<left.length;i++) {
    const row=[i+1];
    for(let j=0;j<right.length;j++) row.push(Math.min(row[j]+1,previous[j+1]+1,previous[j]+Number(left[i]!==right[j])));
    previous=row;
  }
  return 1-previous[right.length]/Math.max(left.length,right.length);
}
export function alignTranscript(cues:readonly Cue[],segments:readonly TimedCue[],experimentalConfirmed=false):AlignmentCandidate[] {
  const recognized=segments.slice(0,180).map(item=>({item,letters:normal(item.text)}));
  let next=0;
  return cues.map(cue=>{
    if(cue.confirmed&&!experimentalConfirmed) return {id:cue.id,status:'confirmed',confidence:0};
    const letters=normal(cue.text);
    let best=0,first=-1,last=-1;
    for(let i=next;i<recognized.length;i++){
      let candidate:string[]=[];
      for(let j=i;j<Math.min(i+3,recognized.length);j++){
        candidate=[...candidate,...recognized[j].letters];
        if(candidate.length>Math.max(8,letters.length*1.55)) break;
        const ratio=similarity(letters,candidate);
        if(ratio>best){best=ratio;first=i;last=j;}
      }
    }
    const confidence=Math.round(best*100)/100;
    if(first>=0&&best>=.74) {
      next=last+1;
      return {id:cue.id,status:'match',confidence,start:cueTime(recognized[first].item.start),end:cueTime(recognized[last].item.end)};
    }
    return {id:cue.id,status:best>=.38?'low':'missing',confidence};
  });
}

