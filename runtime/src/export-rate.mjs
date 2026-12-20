// An absent override preserves the original timeline, including fractional rates.
export function exportRate(value){
  if(value!==undefined&&(!Number.isFinite(value)||value<1||value>120||Number(value.toFixed(3))!==value))
    throw Error('导出帧率应为 1–120，最多三位小数 / Enter 1–120 fps with up to three decimals');
  return value;
}

export function exportTiming({duration,fps},override){
  const output=exportRate(override)??fps;
  if(output===fps)return {fps,count:duration,frame:i=>i};
  // Cover the final partial frame. Never shorten the original soundtrack.
  const count=Math.max(1,Math.ceil(duration*output/fps-1e-9));
  return {fps:output,count,frame:i=>Math.min(duration-1,Math.floor(i*fps/output+1e-9))};
}
