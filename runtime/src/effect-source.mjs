// A bounded expression tree is the editable source of a portable effect.
// No JavaScript evaluation, globals, file access, callbacks or loops.
const operations={
  add:(a,b)=>a+b,sub:(a,b)=>a-b,mul:(a,b)=>a*b,div:(a,b)=>b?a/b:0,
  min:Math.min,max:Math.max,pow:Math.pow,sin:Math.sin,cos:Math.cos,exp:Math.exp,abs:Math.abs,sqrt:Math.sqrt
};
const inputs=['p','t','width','height','strength','cycles','squash','pi'];
const outputs=['x','y','scaleX','scaleY','rotate','opacity','glow','blur'];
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
  const value=(k,initial,min,max)=>Math.min(max,Math.max(min,program[k]===undefined?initial:compute(program[k])));
  return {x:value('x',0,-10000,10000),y:value('y',0,-10000,10000),rotate:value('rotate',0,-36000,36000),
    sx:value('scaleX',1,-10,10),sy:value('scaleY',1,-10,10),opacity:value('opacity',1,0,1),
    glow:value('glow',0,0,200),blur:value('blur',0,0,100)};
}
