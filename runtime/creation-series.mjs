// Expand only the new positional wave shorthand. The existing compiler owns
// expression parsing, interpolation, bounds, timing and per-instance IDs.
export function expandSeries(program,settings){
  if(!Array.isArray(program?.objects))return program;
  let objects;
  for(const [index,row] of program.objects.entries()){
    // Shape opacity belongs to the animation channel, not the Shape schema.
    if(['ellipse','rectangle'].includes(row?.kind)&&!row.component&&!row.part&&!row.resourceId&&
      row.motion&&typeof row.motion==='object'&&!Array.isArray(row.motion)&&row.motion.opacity===undefined&&
      !row.keys&&Number.isFinite(row.props?.opacity)&&row.props.opacity>=0&&row.props.opacity<=100){
      const {opacity,...props}=row.props;
      objects??=program.objects.slice();
      objects[index]={...row,props,motion:{...row.motion,opacity}};
    }
    const current=objects?.[index]??row;
    const m=current?.motion;
    if(!m||(!Array.isArray(m.x)&&!Array.isArray(m.y)))continue;
    // Formula-based timing can vary between repeats. Check each instance
    // only after the compiler has resolved its actual frame span.
    if(typeof row.from==='string'||typeof row.to==='string')continue;
    const motion={...m};
    const span=(row.to??Math.round(settings?.seconds*settings?.fps))-(row.from??0)-1;
    let cycles=0;
    for(const axis of ['x','y']){
      const tuple=m[axis];
      if(!Array.isArray(tuple))continue;
      const [amplitude,turns,stride=0]=tuple;
      if(tuple.length<2||tuple.length>3||!tuple.every(Number.isFinite)||turns<=0||turns>45&&!(Math.min(span,m.steps??span)>=turns*8)||
        Math.abs(amplitude)>4096||Math.abs(stride)>1000)throw Error(row.id+' 周期位移应为 [振幅,周期数,相邻相位差]，周期数大于 0，超过 45 周期时每周期至少需要 8 步');
      motion[axis]=amplitude+'*sin(2*pi*'+turns+'*t+i*('+stride+'))';
      cycles=Math.max(cycles,turns);
    }
    motion.steps??=Math.max(32,Math.ceil(cycles*8));
    objects??=program.objects.slice();
    objects[index]={...current,motion};
  }
  return objects?{...program,objects}:program;
}
