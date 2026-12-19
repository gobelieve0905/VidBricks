// A bounded expression tree is the editable source of a portable effect.
// No JavaScript evaluation, globals, file access, callbacks or loops.
const operations={
  add:(a,b)=>a+b,sub:(a,b)=>a-b,mul:(a,b)=>a*b,div:(a,b)=>b?a/b:0,
  min:Math.min,max:Math.max,pow:Math.pow,sin:Math.sin,cos:Math.cos,exp:Math.exp,abs:Math.abs,sqrt:Math.sqrt
};
const inputs=['p','t','width','height','strength','cycles','squash','pi'];
const bounds={x:[-10000,10000],y:[-10000,10000],scaleX:[-10,10],scaleY:[-10,10],
  rotate:[-36000,36000],opacity:[0,1],glow:[0,200],blur:[0,100]};
const outputs=Object.keys(bounds);
export function validateProgram(program){
  if(!program||typeof program!=='object'||!Object.keys(program).length)throw Error('缺少效果源码');
  let budget=512;
  function visit(v,depth){
    if(--budget<0||depth>24)throw Error('效果表达式过于复杂');
    if(Number.isFinite(v)||inputs.includes(v))return;
    if(!Array.isArray(v)||typeof v[0]!=='string'||!Object.hasOwn(operations,v[0])||
      v.length!==(v[0]==='min'||v[0]==='max'?2:operations[v[0]].length)+1)throw Error('无效的效果表达式');
    for(const child of v.slice(1))visit(child,depth+1);
  }
  for(const [name,v] of Object.entries(program)){
    if(!outputs.includes(name))throw Error('未知效果输出 '+name);
    visit(v,0);
  }
}
export function evaluateProgram(program,context){
  function compute(v){
    if(typeof v==='number')return v;
    if(typeof v==='string')return context[v];
    const n=operations[v[0]](...v.slice(1).map(compute));
    return Number.isFinite(n)?n:0;
  }
  const value=(k,initial)=>{
    const [min,max]=bounds[k];
    return Math.min(max,Math.max(min,program[k]===undefined?initial:compute(program[k])));
  };
  return {x:value('x',0),y:value('y',0),rotate:value('rotate',0),
    sx:value('scaleX',1),sy:value('scaleY',1),opacity:value('opacity',1),
    glow:value('glow',0),blur:value('blur',0)};
}

// Prove constant branches over the whole input range, never by sampling a
// few times. For an unknown range retain the input, including narrow pulses.
const ranges={strength:[0,10],squash:[0,1],cycles:[1,30],p:[0,1],t:[0,86400],
  width:[0,Infinity],height:[0,Infinity],pi:[Math.PI,Math.PI]};
export function programUses(program,key){
  const fixed=n=>[n,n,false];
  function visit(v){
    if(typeof v==='number')return fixed(v);
    if(typeof v==='string')return [...ranges[v],v===key];
    const [op,a,b]=v;
    const left=visit(a),right=b===undefined?fixed(0):visit(b);
    const [lo,hi,l]=left,[min,max,r]=right;
    if(lo===hi&&min===max){
      const n=operations[op](lo,min);
      return fixed(Number.isFinite(n)?n:0);
    }
    if(op==='min'&&hi<=min||op==='max'&&lo>=max)return left;
    if(op==='min'&&max<=lo||op==='max'&&min>=hi)return right;
    if(op==='sub'&&JSON.stringify(a)===JSON.stringify(b))return fixed(0);
    if((op==='mul'||op==='div')&&(lo===0&&hi===0||min===0&&max===0))return fixed(0);
    if(op==='pow'&&(min===0&&max===0||lo===1&&hi===1))return fixed(1);
    if(op==='abs')return [lo<=0&&hi>=0?0:Math.min(Math.abs(lo),Math.abs(hi)),Math.max(-lo,hi),l];
    if(op==='sin'||op==='cos')return [-1,1,l];
    if(op==='min'||op==='max')return [operations[op](lo,min),operations[op](hi,max),l||r];
    if(['add','sub','mul'].includes(op)){
      const fn=operations[op],ends=[fn(lo,min),fn(lo,max),fn(hi,min),fn(hi,max)];
      if(ends.every(Number.isFinite))return [Math.min(...ends),Math.max(...ends),l||r];
    }
    return [-Infinity,Infinity,l||r];
  }
  if(key==='color')return program.glow!==undefined&&visit(program.glow)[1]>0;
  return Object.entries(program).some(([name,expr])=>{
    const [lo,hi,reads]=visit(expr),[min,max]=bounds[name];
    return reads&&lo!==hi&&hi>min&&lo<max;
  });
}
