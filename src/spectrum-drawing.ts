import {clamp} from './project.ts';
import type {SpectrumSettings,VisualOptions} from './spectrum-model.ts';

type Point=[number,number];
type Ink='main'|'second'|'third'|'idle';
type Part={d:string;fill?:Ink;stroke?:Ink;width?:number;opacity?:number;round?:boolean};
type Signal={levels:number[];peaks:number[];wave?:{lows:number[];highs:number[];signed:number[]};pulse?:number[]};
const stroke=(d:string,width:number,stroke:Ink='main',opacity?:number,round=true):Part=>({d,stroke,width,opacity,round});
const fill=(d:string,fill:Ink='main',opacity?:number):Part=>({d,fill,opacity});
const precision=(x:number)=>Math.round(x*10)/10;
const xy=([x,y]:Point)=>precision(x)+' '+precision(y);
const line=(a:Point,b:Point)=>'M'+xy(a)+'L'+xy(b);
const rad=Math.PI/180;
const polar=(x:number,y:number,r:number,angle:number):Point=>[x+r*Math.cos(angle*rad),y+r*Math.sin(angle*rad)];
function circle(x:number,y:number,r:number) {
  return 'M'+xy([x-r,y])+'a'+precision(r)+' '+precision(r)+' 0 1 0 '+precision(2*r)+' 0a'+precision(r)+' '+precision(r)+' 0 1 0 '+precision(-2*r)+' 0Z';
}
function arc(x:number,y:number,r:number,start:number,sweep:number) {
  if(sweep>=359.99) return circle(x,y,r);
  return 'M'+xy(polar(x,y,r,start))+'A'+precision(r)+' '+precision(r)+' 0 '+(sweep>180?1:0)+' 1 '+xy(polar(x,y,r,start+sweep));
}
function rectangle(x:number,y:number,w:number,h:number,round=0) {
  const r=Math.min(round,w/2,h/2);
  if(!r) return 'M'+xy([x,y])+'h'+precision(w)+'v'+precision(h)+'h'+precision(-w)+'Z';
  return 'M'+xy([x+r,y])+'H'+precision(x+w-r)+'Q'+xy([x+w,y])+' '+xy([x+w,y+r])+
    'V'+precision(y+h-r)+'Q'+xy([x+w,y+h])+' '+xy([x+w-r,y+h])+'H'+precision(x+r)+'Q'+xy([x,y+h])+' '+xy([x,y+h-r])+
    'V'+precision(y+r)+'Q'+xy([x,y])+' '+xy([x+r,y])+'Z';
}
function trace(points:Point[],curve=0,closed=false) {
  const last=points.length-1;
  if(last<0) return '';
  let path='M'+xy(points[0]);
  if(!curve) return path+points.slice(1).map(p=>'L'+xy(p)).join('')+(closed?'Z':'');
  const index=(i:number)=>closed?(i+points.length)%points.length:clamp(i,0,last);
  for(let i=0;i<last+(closed?1:0);i++) {
    const a=points[index(i-1)],b=points[index(i)],c=points[index(i+1)],d=points[index(i+2)];
    const k=curve/6;
    path+='C'+xy([b[0]+(c[0]-a[0])*k,b[1]+(c[1]-a[1])*k])+' '+
      xy([c[0]-(d[0]-b[0])*k,c[1]-(d[1]-b[1])*k])+' '+xy(c);
  }
  return path+(closed?'Z':'');
}
function reordered(values:number[],count:number,order:VisualOptions['order']) {
  if(values.length===1) return new Array<number>(count).fill(values[0]);
  return Array.from({length:count},(_,i)=>{
    const t=i/(count-1);
    const progress=order==='mirror'?1-Math.abs(t*2-1):order==='reverse'?1-t:t;
    const source=progress*(values.length-1);
    const index=Math.floor(source),f=source-index;
    return values[index]*(1-f)+(values[Math.min(index+1,values.length-1)]??0)*f;
  });
}

const ledLayouts=new Map<string,{marks:string[][];idle:string}>();
function ledLayout(w:number,h:number,pad:number,weight:number,s:SpectrumSettings,o:VisualOptions) {
  const key=[w,h,pad,weight,s.count,o.rows,o.gap,o.mirrorY,o.cells,o.rounding].join('/');
  let layout=ledLayouts.get(key);
  if(layout) return layout;
  const spacing=(h-pad*2)/o.rows,cellH=spacing*(1-o.gap);
  const marks=Array.from({length:s.count},(_,column)=>{
    const x=w/s.count*(column+.5);
    return Array.from({length:o.rows},(_,row)=>{
      const y=o.mirrorY?pad+(row+.5)*spacing:h-pad-(row+.5)*spacing;
      return o.cells==='dot'?circle(x,y,Math.max(.15,Math.min(weight,cellH)/2)):
        rectangle(x-weight/2,y-cellH/2,weight,cellH,o.rounding);
    });
  });
  layout={marks,idle:marks.flat().join('')};
  ledLayouts.set(key,layout);
  if(ledLayouts.size>8) ledLayouts.delete(ledLayouts.keys().next().value!);
  return layout;
}

export function spectrumPaths(w:number,h:number,time:number,s:SpectrumSettings,o:VisualOptions,signal:Signal):Part[] {
  const cx=w/2,cy=h/2,n=s.count;
  const pad=Math.min(w,h,o.stroke)/2;
  const up=o.mirrorY?-1:1;
  if(s.type==='pulse') {
    const radii=signal.pulse??[signal.levels[0]??0];
    const max=Math.max(0,Math.min(cx,cy)-o.stroke*2);
    return radii.map((level,i)=>{
      const radius=Math.max(.2,max*clamp(o.radius+level*o.depth*.4+i*.033,.05,1));
      return stroke(circle(cx,cy,radius),o.stroke*(.55+.65*level),i%2===1&&o.paint!=='solid'?'second':'main',
        (.1+.85*level)*(1-o.fade*i/radii.length));
    });
  }
  if(s.type==='meter') {
    if(o.meterMode==='needle') {
      const pieces:Part[]=[];
      for(let channel=0;channel<2;channel++) {
        const middle=w*(.25+channel*.5);
        const base=h*.83;
        const radius=Math.min(w*.21,h*.66);
        const energy=signal.levels[channel]??0;
        pieces.push(stroke(arc(middle,base,radius,-155,130),o.stroke,'idle'));
        const ticks=Array.from({length:10},(_,i)=>{
          const a=-155+i*130/9;
          return line(polar(middle,base,radius*.88,a),polar(middle,base,radius,a));
        });
        pieces.push(stroke(ticks.join(''),o.stroke*.6,'main',.72));
        pieces.push(stroke(line([middle,base],polar(middle,base,radius*.85,-155+energy*130)),o.stroke,'main'));
        pieces.push(fill(circle(middle,base,o.stroke*1.15),'main'));
      }
      return pieces;
    }
    const parts:Part[]=[];
    const left=Math.max(pad,w*.065),width=w-left*2;
    const size=w*.014;
    for(let channel=0;channel<2;channel++) {
      const y=h*(.15+channel*.43),height=h*.24;
      const level=signal.levels[channel]??0,peak=signal.peaks[channel]??0;
      parts.push(fill(rectangle(left,y,width,height,o.rounding),'idle'));
      if(level>0) parts.push(fill(rectangle(left,y,width*level,height,o.rounding),'main'));
      if(o.hold>0&&peak>0) parts.push(fill(rectangle(left+Math.min(width-size,width*peak),y,size,height,1),'third'));
    }
    return parts;
  }
  if(s.type==='waveform'&&signal.wave) {
    const {lows,highs,signed}=signal.wave;
    const points=(values:number[],dir=up)=>reordered(values,n,o.order).map((value,i):Point=>[
      pad+(w-2*pad)*i/(n-1),cy-clamp(value*s.gain,-1,1)*cy*.94*dir,
    ]);
    const center=stroke(line([0,cy],[w,cy]),.75,'idle');
    if(o.waveMode==='trace') return [center,stroke(trace(points(signed),o.curve),o.stroke)];
    const top=points(o.waveMode==='mirror'?lows.map((lo,i)=>Math.max(Math.abs(lo),Math.abs(highs[i]))):highs);
    const bottom=(o.waveMode==='mirror'?points(lows.map((lo,i)=>Math.max(Math.abs(lo),Math.abs(highs[i]))),-up):points(lows)).reverse();
    const area=trace(top)+trace(bottom).replace(/^M/,'L')+'Z';
    return [center,fill(area,'main',o.fill?.32:.13),stroke(trace(top,o.curve),o.stroke),
      stroke(trace(bottom,o.curve),o.stroke)];
  }

  const levels=reordered(signal.levels,n,o.order);
  const peaks=reordered(signal.peaks,n,o.order);
  if(s.type==='radial'||s.type==='arc'||s.type==='circular') {
    const max=Math.max(.25,Math.min(cx,cy)-pad);
    const centerRadius=max*o.radius;
    const outer=max*Math.max(o.radius,o.outer);
    const a=o.from+((time*o.spin)%360);
    const signedAngle=up*o.sweep;
    if(s.type==='circular') {
      const closed=o.closed;
      const curve=levels.map((level,i):Point=>polar(cx,cy,centerRadius+(outer-centerRadius)*o.depth*level,a+signedAngle*i/(closed&&o.sweep===360?n:n-1)));
      const path=trace(curve,o.curve,closed);
      const parts=o.fill?[fill(path,'main',.24)]:[];
      if(o.hold) parts.push(stroke(trace(peaks.map((level,i)=>polar(cx,cy,
        centerRadius+(outer-centerRadius)*o.depth*level,a+signedAngle*i/(closed&&o.sweep===360?n:n-1))),o.curve,closed),
      o.stroke*.7,'second',.45));
      parts.push(stroke(path,o.stroke));
      return parts;
    }
    const width=Math.min(o.stroke*2,Math.max(.5,o.stroke*s.thickness*(1-o.gap)*2.7),
      Math.max(.5,Math.abs(signedAngle)*rad*centerRadius/n*(1-o.gap)));
    const len=max*o.depth;
    const paths=(values:number[],mark=false)=>values.map((level,i)=>{
      if(level===0) return '';
      const angle=a+signedAngle*(i+.5)/n;
      const length=level*len;
      const inner=o.extension==='out'?0:o.extension==='both'?length*.5:length;
      const outward=o.extension==='in'?0:o.extension==='both'?length*.5:length;
      const low=clamp(centerRadius-inner,0,max),high=clamp(centerRadius+outward,0,max);
      const endpoint=o.extension==='in'?low:high;
      return line(polar(cx,cy,mark?Math.max(0,endpoint-width*.53):low,angle),
        polar(cx,cy,mark?Math.min(max,endpoint+width*.53):high,angle));
    }).join('');
    const parts=[stroke(paths(levels),width,'main',undefined,o.rounding>0)];
    if(o.hold) parts.push(stroke(paths(peaks,true),width*.72,'second',.75,o.rounding>0));
    return parts;
  }

  const pitch=w/n;
  const weight=Math.max(.5,pitch*s.thickness*(1-o.gap));
  const levelY=(level:number)=>up===1?h-pad-level*(h-2*pad):pad+level*(h-2*pad);
  const x=(i:number)=>pitch*(i+.5);
  if(s.type==='led') {
    const {marks,idle}=ledLayout(w,h,pad,weight,s,o);
    const tracks={main:'',second:'',third:''};
    let caps='';
    const solid=o.paint==='solid';
    const upper=solid?o.rows:Math.floor(o.rows*.77)+1;
    const lower=solid?o.rows:Math.floor(o.rows*.45)+1;
    for(let col=0;col<n;col++) {
      const on=Math.min(o.rows,Math.ceil(levels[col]*o.rows));
      const peak=Math.ceil(peaks[col]*o.rows)-1;
      tracks.main+=marks[col].slice(0,Math.min(lower,on)).join('');
      tracks.second+=marks[col].slice(lower,Math.min(upper,on)).join('');
      tracks.third+=marks[col].slice(upper,on).join('');
      if(o.hold>0&&peak>=on) caps+=marks[col][peak]??'';
    }
    return [fill(idle,'idle'),fill(tracks.main),fill(tracks.second,'second'),fill(tracks.third,'third'),fill(caps,'third')];
  }
  const parts:Part[]=[];
  if(s.type==='line') parts.push(stroke(trace(levels.map((level,i)=>[x(i),levelY(level)]),o.curve),o.stroke));
  else {
    const marks=levels.map((level,i)=>{
      const y=levelY(level);
      if(s.type==='dots') return circle(x(i),clamp(y,pad,h-pad),Math.max(.35,weight/2));
      const distance=Math.max(.5,level*(s.type==='mirror'?h*.5-pad:h-pad*2));
      const top=s.type==='mirror'?cy-distance:up===1?h-pad-distance:pad;
      return rectangle(x(i)-weight/2,top,weight,s.type==='mirror'?distance*2:distance,o.rounding);
    });
    parts.push(fill(marks.join('')));
  }
  if(o.hold) {
    parts.push(stroke(peaks.map((value,i)=>{
      if(!value) return '';
      const at=s.type==='mirror'?cy-value*(cy-pad):levelY(value);
      return line([x(i)-weight/2,at],[x(i)+weight/2,at]);
    }).join(''),o.stroke*.52,'second',.7));
  }
  return parts;
}

