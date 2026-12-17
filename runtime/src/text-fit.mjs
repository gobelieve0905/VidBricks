// Measure rich text after the actual font has loaded. Keep the chosen size
// on the DOM node only. A different machine may need different font metrics.
const fitted=new WeakMap();
export const overflows=node=>node.scrollHeight>node.clientHeight+1||node.scrollWidth>node.clientWidth+1;

export function autoSize(scene,row) {
  const size=scene.localeFit?.[row.id];
  if(!Number.isFinite(size)||size<4||size>1024||size!==row.typography?.style?.fontSize||
    row.disabled||row.typography.runs.some(run=>run.style.fontSize!==undefined))return;
  return size;
}

export function fitText(box,size,signature) {
  const variable='--vidbricks-fit-size';
  if(signature&&fitted.get(box)===signature)return;
  fitted.delete(box);
  box.style.removeProperty(variable);
  if(!size||!box.clientWidth||!box.clientHeight)return;
  // Bound automatic reduction to the same 64% floor as the language editor.
  // If the minimum still overflows, preflight must continue to flag it.
  if(overflows(box)) {
    const set=tenths=>box.style.setProperty(variable,tenths/10+'px');
    let lo=Math.max(40,Math.ceil(size*6.4)),hi=Math.round(size*10);
    set(lo);
    if(!overflows(box)) {
      while(hi-lo>1) {
        const mid=Math.floor((lo+hi)/2);
        set(mid);
        if(overflows(box))hi=mid;else lo=mid;
      }
      set(lo);
    }
  }
  if(signature)fitted.set(box,signature);
}
