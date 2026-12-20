import {parseExpression} from '@babel/parser';
import {motionTools} from './src/motion-tools.mjs';
import {sampleLayer} from '../src/layers.mjs';

// Interpret a small arithmetic grammar. No property access, JS execution or project imports.
const math=new Map(['sin','cos','abs','min','max','sqrt','pow','floor','ceil','round','atan2','hypot','tan','atan','asin','acos','trunc','sign','exp','log','log2','log10','cbrt'].map(k=>[k,Math[k]]));
for(const entry of Object.entries(motionTools))math.set(...entry);
const operators={'+':(a,b)=>a+b,'-':(a,b)=>a-b,'*':(a,b)=>a*b,'/':(a,b)=>a/b,'%':(a,b)=>a%b,
  '<':(a,b)=>Number(a<b),'>':(a,b)=>Number(a>b),'<=':(a,b)=>Number(a<=b),'>=':(a,b)=>Number(a>=b),
  '**':(a,b)=>a**b,'==':(a,b)=>Number(a===b),'!=':(a,b)=>Number(a!==b),
  '===':(a,b)=>Number(a===b),'!==':(a,b)=>Number(a!==b)};
export function formula(source,object,field,from){
  if(!object||Number.isFinite(source))return parse(source);
  function fail(error,frame){
    const expression=String(source??'').slice(0,240);
    const reason=String(error.message).slice(0,230);
    const fix='请修正 '+field+'，使用受支持的数值算式，或改用关键帧';
    const issue={code:'MOTION_EXPRESSION',object,field,expression,frame,reason,fix};
    throw Object.assign(Error(object+' '+field+' 第 '+frame+' 帧 '+reason),{issue,cause:error});
  }
  let fn;
  try{fn=parse(source);}catch(error){fail(error,from);}
  return env=>{
    try{return fn(env);}catch(error){fail(error,env.f);}
  };
}
function parse(source){
  if(Number.isFinite(source))return ()=>source;
  if(typeof source!=='string'||source.length>240)throw Error('运动表达式必须为数字或短算式');
  // Recognize the literal spelling only. No property lookup on user data.
  const mathName=n=>n.type==='MemberExpression'&&!n.computed&&n.object.type==='Identifier'&&
    n.object.name==='Math'&&n.property.type==='Identifier'?n.property.name:undefined;
  function compile(n){
    if(mathName(n)==='E')return ()=>Math.E;
    if(mathName(n)==='PI')return ()=>Math.PI;
    if(n.type==='NumericLiteral')return ()=>n.value;
    if(n.type==='Identifier'&&['t','i','pi','w','h','f','fps','time'].includes(n.name))return env=>env[n.name];
    if(n.type==='UnaryExpression'&&['+','-','!'].includes(n.operator)){
      const operand=compile(n.argument);
      return env=>n.operator==='!'?Number(!operand(env)):n.operator==='-'?-operand(env):operand(env);
    }
    if(n.type==='LogicalExpression'&&['&&','||'].includes(n.operator)){
      const left=compile(n.left),right=compile(n.right);
      return n.operator==='&&'?env=>left(env)&&right(env):env=>left(env)||right(env);
    }
    if(n.type==='ConditionalExpression'){
      const test=compile(n.test),yes=compile(n.consequent),no=compile(n.alternate);
      return env=>test(env)?yes(env):no(env);
    }
    if(n.type==='BinaryExpression'&&Object.hasOwn(operators,n.operator)){
      const left=compile(n.left),right=compile(n.right);
      return env=>operators[n.operator](left(env),right(env));
    }
    if(n.type==='CallExpression'&&n.callee.type==='Identifier'&&['objectX','objectY'].includes(n.callee.name)){
      const [ref,at]=n.arguments;
      if(n.arguments.length!==2||ref.type!=='StringLiteral')throw Error('对象查询需要 ID 字符串及绝对帧');
      const frame=compile(at),axis=n.callee.name==='objectX'?0:1;
      return env=>{
        const row=env.rows.get(ref.value),f=frame(env);
        if(!row||row.audio||!Number.isSafeInteger(f)||f<row.from||f>=row.to)
          throw Error('无法查询 '+ref.value+' 第 '+f+' 帧，请引用前面已定义的有效画面层');
        return row.pivot[axis]+sampleLayer(row,{},f,f)[axis?'y':'x'];
      };
    }
    if(n.type==='CallExpression'&&mathName(n.callee)&&math.has(mathName(n.callee))){
      const fn=math.get(mathName(n.callee)),args=n.arguments.map(compile);
      return env=>fn(...args.map(f=>f(env)));
    }
    if(n.type==='CallExpression'&&n.callee.type==='Identifier'&&math.has(n.callee.name)){
      const args=n.arguments.map(compile);
      return env=>math.get(n.callee.name)(...args.map(f=>f(env)));
    }
    throw Error('运动表达式不支持 '+source.slice(n.start,n.end)+'，仅限算术、比较、逻辑、条件、白名单函数及 t i pi w h f fps time');
  }
  const fn=compile(parseExpression(source));
  return env=>{
    const value=fn(env);
    if(!Number.isFinite(value*1000))throw Error('运动表达式结果无效 '+source);
    return Math.round(value*1000)/1000;
  };
}
