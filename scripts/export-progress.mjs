// Counters use frames during render/encode and output seconds during mux.
export function stageProgress(now = () => performance.now()) {
  let stage, sampledAt, sampledUnits;
  let speed=null;
  return (next,units,total) => {
    const time=now();
    if (next!==stage || units<sampledUnits) {
      stage=next;
      sampledAt=time;
      sampledUnits=units;
      speed=null;
    } else if (time-sampledAt>=300) {
      const instant=(units-sampledUnits)*1000/(time-sampledAt);
      speed=instant>0 ? (speed===null ? instant : 0.7*speed + 0.3*instant) : null;
      sampledAt=time;
      sampledUnits=units;
    }
    const left=Math.max(0,total-units);
    return {stage,speed,eta: speed!==null && left>0 ? left/speed : null};
  };
}

