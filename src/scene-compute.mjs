import {projectBytes} from './project-size.mjs';
// A data language parsed as JS syntax, never executed as JS.
// No host objects, imports, arbitrary property calls, ambient globals or filesystem.
import {Worker,parentPort,workerData,isMainThread} from 'node:worker_threads';
import {parse,parseExpression} from '@babel/parser';
import {readLocal} from '../runtime/trial.mjs';
import pathModule from 'node:path';
import {Type} from 'typebox';
import {readWorkspace} from './project-workspace.mjs';
import {hash} from './files.mjs';
import {scopedPage} from './creation-query.mjs';

const math=new Set('sin cos tan atan2 abs sqrt hypot min max floor ceil round pow exp log sign trunc'.split(' '));
const blocked=new Set(['__proto__','prototype','constructor']);
const binary={'+':(a,b)=>a+b,'-':(a,b)=>a-b,'*':(a,b)=>a*b,'/':(a,b)=>a/b,'%':(a,b)=>a%b,'**':(a,b)=>a**b,
  '<':(a,b)=>a<b,'>':(a,b)=>a>b,'<=':(a,b)=>a<=b,'>=':(a,b)=>a>=b,'==':(a,b)=>a==b,'!=':(a,b)=>a!=b,'===':(a,b)=>a===b,'!==':(a,b)=>a!==b};
const maxItems=120000;
function parseSource(source){
  // Keep the original expression grammar, including bare object literals.
  try{return parseExpression(source);}
  catch(first){
    try{
      const program=parse(source,{sourceType:'script',allowReturnOutsideFunction:true}).program;
      if(program.body.length===1&&program.body[0].type==='ExpressionStatement')return program.body[0].expression;
      return program;
    }
    catch(second){
      const error=second.pos>=first.pos?second:first;
      const pos=error.pos??source.length;
      const excerpt=source.slice(Math.max(0,pos-74),pos)+'⟦此处⟧'+source.slice(pos,pos+48);
      throw Error(error.message+' · '+excerpt+' · 请检查括号和逗号。可用局部 const 复用数据或分批 append，失败的批次未写入。');
    }
  }
}
function evaluate({source,scene,settings}){
  const ast=parseSource(source);
  // Only values built here are mutable. A shallow copy never grants access
  // to mutate an input through a nested reference, parameter or callback.
  const owned=new WeakSet(),functions=new WeakMap();
  let budget=5_000_000,depth=0;
  function step(n=1){
    if((budget-=n)<0)throw Error('本地计算超出步骤预算，请检查循环终止条件或分批生成');
  }
  function checkSize(n){
    if(!Number.isSafeInteger(n)||n<0||n>maxItems)throw Error('数组或生成长度需为 0 到 '+maxItems+' 的整数');
    return n;
  }
  function local(value){
    if(Array.isArray(value))checkSize(value.length);
    owned.add(value);
    return value;
  }
  function scalar(value){
    if(value!==null&&typeof value==='object')throw Error('此处需要数字、字符串、布尔值或 null');
    return value;
  }
  function operation(op,left,right){
    if(!Object.hasOwn(binary,op))throw Error('不支持的运算 '+op);
    if(!['===','!=='].includes(op)&&!(['==','!='].includes(op)&&(left==null||right==null))){
      scalar(left);scalar(right);
    }
    const value=binary[op](left,right);
    if(typeof value==='string'&&value.length>projectBytes)throw Error('计算字符串过长');
    return value;
  }
  function safeKey(value){
    const key=String(scalar(value));
    if(blocked.has(key))throw Error('禁止访问 '+key);
    return key;
  }
  function key(node,env){
    const k=node.property??node.key;
    return safeKey(node.computed?run(k,env):k.name??k.value);
  }
  const scope=parent=>({parent,bindings:new Map()});
  function lookup(env,name){
    for(let e=env;e;e=e.parent)if(e.bindings.has(name))return e.bindings.get(name);
  }
  function bind(env,pattern,value,mutable){
    if(pattern.type==='Identifier'){
      const name=safeKey(pattern.name);
      if(env.bindings.has(name))throw Error('重复声明 '+name);
      env.bindings.set(name,{value:value??null,mutable});
    }else if(pattern.type==='AssignmentPattern'){
      bind(env,pattern.left,value===undefined?run(pattern.right,env):value,mutable);
    }else if(pattern.type==='ArrayPattern'&&Array.isArray(value)){
      pattern.elements.forEach((p,i)=>{if(p)bind(env,p,value[i],mutable);});
    }else if(pattern.type==='ObjectPattern'&&value&&typeof value==='object'){
      for(const item of pattern.properties){
        if(item.type!=='ObjectProperty'||item.computed)throw Error('解构只支持普通数据属性');
        const k=key(item,env);
        bind(env,item.value,Object.hasOwn(value,k)?value[k]:undefined,mutable);
      }
    }else throw Error('请使用变量名或数据解构');
  }
  // An opaque token is the only representation visible to the interpreter.
  // Neither the AST nor the captured environment is a script property.
  function closure(node,env){
    if(node.async||node.generator)throw Error('只支持同步局部函数');
    const token=Object.create(null);
    if(node.type==='FunctionExpression'&&node.id){
      env=scope(env);
      bind(env,node.id,token,false);
    }
    functions.set(token,{node,env});
    return token;
  }
  function invoke(fn,values){
    const def=functions.get(fn);
    if(!def)throw Error('只支持调用本地定义的同步函数');
    if(++depth>96)throw Error('局部函数调用层级超过 96，请检查递归条件');
    const {node}=def,env=scope(def.env);
    node.params.forEach((p,i)=>bind(env,p,values[i],true));
    const result=node.body.type==='BlockStatement'?block(node.body,env)?.value??null:run(node.body,env);
    depth--;
    return result;
  }
  function declare(node,env){
    if(!['let','const'].includes(node.kind))throw Error('请使用 let 或 const 声明局部变量');
    for(const d of node.declarations)bind(env,d.id,d.init?run(d.init,env):null,node.kind==='let');
  }
  function block(node,env){
    for(const s of node.body)if(s.type==='FunctionDeclaration')bind(env,s.id,closure(s,env),false);
    for(const s of node.body){
      if(s.type==='FunctionDeclaration')continue;
      const flow=statement(s,env);
      if(flow)return flow;
    }
  }
  function statement(node,env){
    step();
    switch(node.type){
      case 'BlockStatement':return block(node,scope(env));
      case 'VariableDeclaration':return declare(node,env);
      case 'ExpressionStatement':run(node.expression,env);return;
      case 'EmptyStatement':return;
      case 'ReturnStatement':return {type:'return',value:node.argument?run(node.argument,env):null};
      case 'BreakStatement':return {type:'break'};
      case 'ContinueStatement':return {type:'continue'};
      case 'IfStatement':{
        const branch=run(node.test,env)?node.consequent:node.alternate;
        if(branch)return statement(branch,env);
        return;
      }
      case 'ForOfStatement':{
        const {left}=node,rows=run(node.right,env);
        if(left.type!=='VariableDeclaration'||!['let','const'].includes(left.kind)||node.await)
          throw Error('for...of 需要 let 或 const 声明');
        if(!Array.isArray(rows)&&typeof rows!=='string')throw Error('for...of 需要数组或字符串');
        for(const row of rows){
          const current=scope(env);
          bind(current,left.declarations[0].id,row,left.kind==='let');
          const flow=statement(node.body,current);
          if(flow?.type==='return')return flow;
          if(flow?.type==='break')break;
        }
        return;
      }
      case 'WhileStatement':
      case 'ForStatement':{
        let current=scope(env);
        if(node.init?.type==='VariableDeclaration')declare(node.init,current);
        else if(node.init)run(node.init,current);
        while(!node.test||run(node.test,current)){
          const flow=statement(node.body,current);
          if(flow?.type==='return')return flow;
          if(flow?.type==='break')break;
          // for(let ...) gives closures a distinct binding per iteration.
          if(current.bindings.size){
            const next=scope(env);
            for(const [name,entry] of current.bindings)next.bindings.set(name,{...entry});
            current=next;
          }
          if(node.update)run(node.update,current);
        }
        return;
      }
      default:throw Error('不支持的计算语句 '+node.type+'，请使用 const、let、function、if、for、while 和 return');
    }
  }
  function reference(node,env){
    if(node.type==='Identifier'){
      const entry=lookup(env,node.name);
      if(!entry?.mutable)throw Error('只能对局部 let 变量赋值，不能修改 '+node.name);
      return {value:entry.value,set:value=>entry.value=value};
    }
    if(node.type!=='MemberExpression')throw Error('赋值目标需要局部变量、数组下标或对象字段');
    const value=run(node.object,env),k=key(node,env);
    if(!owned.has(value))throw Error('只能修改局部数据，scene 和 settings 为只读，请先复制目标');
    if(Array.isArray(value)){
      const i=Number(k);
      if(!Number.isInteger(i)||String(i)!==k||i<0||i>value.length||i>=maxItems)
        throw Error('数组下标越界或不是连续索引');
    }
    return {value:Object.hasOwn(value,k)?value[k]:null,set:v=>value[k]=v};
  }
  // A single native flat/flatMap can otherwise materialize a product of two
  // large arrays before the worker has another chance to charge the budget.
  function flatten(out,value,levels){
    step();
    if(levels>0&&Array.isArray(value)){
      for(const part of value)flatten(out,part,levels-1);
    }else{
      checkSize(out.length+1);
      out.push(value);
    }
  }
  function run(node,env){
    step();
    const ev=n=>run(n,env);
    const spread=items=>{
      const values=[];
      for(const n of items){
        if(!n)throw Error('数组请用 null 填充空位');
        if(n.type!=='SpreadElement')values.push(ev(n));
        else{
          const array=ev(n.argument);
          if(!Array.isArray(array))throw Error('展开值必须是数组');
          checkSize(values.length+array.length);
          step(array.length);
          for(const v of array)values.push(v);
        }
      }
      return values;
    };
    switch(node.type){
      case 'Identifier':{
        const entry=lookup(env,node.name);
        if(!entry){
          const near=source.slice(Math.max(0,node.start-48),node.start)+'⟦'+node.name+'⟧'+source.slice(node.end,node.end+30);
          const hint=['f','t','time'].includes(node.name)?
            '逐帧公式应写成字符串放进 motion，例如 motion:{opacity:"50+50*sin(f/12)"}。计算时可拼接局部常量。':
            '请检查函数参数与局部 const、let 的作用域。';
          throw Error('未知变量 '+node.name+' · '+near+' · '+hint+'本次未写入。');
        }
        return entry.value;
      }
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':return closure(node,env);
      case 'AssignmentExpression':{
        const ref=reference(node.left,env),op=node.operator;
        if(op==='=')return ref.set(ev(node.right));
        if(op==='??=')return ref.value??ref.set(ev(node.right));
        if(op==='||=')return ref.value||ref.set(ev(node.right));
        if(op==='&&=')return ref.value&&ref.set(ev(node.right));
        return ref.set(operation(op.slice(0,-1),ref.value,ev(node.right)));
      }
      case 'UpdateExpression':{
        const ref=reference(node.argument,env),previous=ref.value;
        if(typeof previous!=='number')throw Error('递增、递减需要局部数字');
        const next=ref.set(previous+(node.operator==='++'?1:-1));
        return node.prefix?next:previous;
      }
      case 'StringLiteral':case 'NumericLiteral':case 'BooleanLiteral':return node.value;
      case 'NullLiteral':return null;
      case 'TemplateLiteral':{
        let result='';
        for(const [i,q] of node.quasis.entries()){
          result+=q.value.cooked;
          if(i<node.expressions.length)result+=String(scalar(ev(node.expressions[i])));
          if(result.length>projectBytes)throw Error('计算字符串过长');
        }
        return result;
      }
      case 'OptionalMemberExpression':
      case 'MemberExpression':{
        if(!node.computed&&node.object.name==='Math'&&node.property.name==='PI')return Math.PI;
        const value=ev(node.object),k=key(node,env);
        if(value==null||!Object.hasOwn(value,k))return null;
        return value[k];
      }
      case 'ArrayExpression':return local(spread(node.elements));
      case 'ObjectExpression':{
        const out=Object.create(null);
        for(const p of node.properties){
          if(p.type==='SpreadElement'){
            const value=ev(p.argument);
            if(typeof value==='string')checkSize(value.length);
            if(value!=null)for(const k of Object.keys(value)){step();out[safeKey(k)]=value[k];}
          }
          else if(p.type==='ObjectProperty')out[key(p,env)]=ev(p.value);
          else throw Error('只支持数据属性');
        }
        return local(out);
      }
      case 'ConditionalExpression':return ev(node.test)?ev(node.consequent):ev(node.alternate);
      case 'LogicalExpression':
        if(node.operator==='&&')return ev(node.left)&&ev(node.right);
        if(node.operator==='??')return ev(node.left)??ev(node.right);
        if(node.operator==='||')return ev(node.left)||ev(node.right);
        break;
      case 'UnaryExpression':
        if(node.operator==='+')return +scalar(ev(node.argument));
        if(node.operator==='-')return -scalar(ev(node.argument));
        if(node.operator==='!')return !ev(node.argument);
        break;
      case 'BinaryExpression':
        if(Object.hasOwn(binary,node.operator))return operation(node.operator,ev(node.left),ev(node.right));
        break;
      case 'OptionalCallExpression':
      case 'CallExpression':{
        const target=node.callee,member=['MemberExpression','OptionalMemberExpression'].includes(target.type)&&!target.computed;
        const name=member?target.property.name:target.name;
        const plain=target.type==='Identifier';
        if(blocked.has(name))throw Error('禁止访问 '+name);
        if((plain&&lookup(env,name))||['ArrowFunctionExpression','FunctionExpression','CallExpression'].includes(target.type))
          return invoke(ev(target),spread(node.arguments));
        if(!plain&&!member)break;
        if(plain&&['String','Number'].includes(name)&&node.arguments.length===1){
          const value=scalar(ev(node.arguments[0]));
          return name==='String'?String(value):Number(value);
        }
        if(member&&['push','pop'].includes(name)){
          const rows=ev(target.object);
          if(!Array.isArray(rows)||!owned.has(rows))throw Error(name+' 只能用于局部数组，scene 和 settings 为只读');
          if(name==='pop')return rows.pop()??null;
          const values=spread(node.arguments);
          checkSize(rows.length+values.length);
          for(const value of values)rows.push(value);
          return rows.length;
        }
        if(member&&['sort','toSorted','reverse','toReversed'].includes(name)){
          const value=ev(target.object);
          if(!Array.isArray(value))throw Error(name+' 需要数组');
          const [fn]=node.arguments;
          step(value.length);
          if(name==='reverse'||name==='toReversed')return local(value.toReversed());
          if(!fn)return local(value.map(scalar).toSorted());
          const compare=ev(fn);
          return local(value.toSorted((a,b)=>{
            const order=invoke(compare,[a,b]);
            if(!Number.isFinite(order))throw Error('排序表达式需要返回有限数字');
            return order;
          }));
        }
        if(member&&name==='concat'){
          const value=ev(target.object),extra=spread(node.arguments);
          if(Array.isArray(value)){
            const total=extra.reduce((sum,v)=>sum+(Array.isArray(v)?v.length:1),value.length);
            step(checkSize(total));
            return local(value.concat(...extra));
          }
          if(typeof value==='string')return extra.reduce((s,v)=>operation('+',s,v),value);
          throw Error('concat 需要数组或字符串');
        }
        if(member&&target.object.name==='Array'&&name==='isArray')return !!node.arguments.length&&Array.isArray(ev(node.arguments[0]));
        if(member&&target.object.name==='Array'&&name==='from'){
          const [data,fn]=node.arguments;
          if(!data)throw Error('Array.from 需要数组或带 length 的对象');
          const value=ev(data);
          const n=checkSize(value?.length),callback=fn&&ev(fn);
          step(n);
          return local(Array.from({length:n},(_,i)=>{
            const item=Object.hasOwn(value,i)?value[i]:null;
            return fn?invoke(callback,[item,i]):item;
          }));
        }
        if(math.has(name)&&(plain||target.object.name==='Math'))return Math[name](...spread(node.arguments).map(scalar));
        const args=member?[target.object,...node.arguments]:node.arguments;
        if(member&&target.object.name==='Object'&&name==='fromEntries'){
          const [pairs]=spread(node.arguments);
          if(!Array.isArray(pairs))throw Error('Object.fromEntries 需要键值对数组');
          step(pairs.length);
          const out=local(Object.create(null));
          for(const pair of pairs){
            if(!Array.isArray(pair)||pair.length<2)throw Error('每个键值对需包含键和值');
            out[safeKey(pair[0])]=pair[1];
          }
          return out;
        }
        if(member&&target.object.name==='Object'&&['keys','entries','values'].includes(name)){
          const [value]=spread(node.arguments);
          if(value==null)return null;
          if(typeof value!=='object')throw Error('Object.'+name+' 需要数据对象');
          const rows=local(Object[name](value));
          step(rows.length);
          if(name==='entries')for(const row of rows)local(row);
          return rows;
        }
        if(['slice','includes','indexOf','lastIndexOf','at','join','flat','startsWith','endsWith',
          'trim','toLowerCase','toUpperCase','split','substring','padStart','padEnd'].includes(name)&&args.length){
          const rows=ev(args[0]);
          if(rows==null)return null;
          const values=spread(args.slice(1));
          if(typeof rows==='string'&&!['join','flat'].includes(name)){
            values.forEach(scalar);
            if(name==='split'){
              const limit=values.length>1?values[1]>>>0:maxItems+1;
              return local(rows.split(values[0],Math.min(limit,maxItems+1)));
            }
            if(name==='padStart'||name==='padEnd')checkSize(values[0]);
            return rows[name](...values)??null;
          }
          if(Array.isArray(rows)){
            if(name==='flat'){
              const levels=values.length?Number(scalar(values[0])):1;
              if(!Number.isInteger(levels)||levels<0||levels>96)throw Error('flat 深度需为 0 到 96 的整数');
              const out=local([]);
              flatten(out,rows,levels+1);
              return out;
            }
            if(name==='join'){
              const separator=values.length?String(scalar(values[0])):',';
              let size=separator.length*Math.max(0,rows.length-1);
              for(const v of rows)size+=String(scalar(v)??'').length;
              if(size>projectBytes)throw Error('计算字符串过长');
              step(rows.length);
              return rows.join(separator);
            }
            if(name==='slice'){
              const out=local(rows.slice(...values.map(scalar)));
              step(out.length);
              return out;
            }
            if(name==='at')return rows.at(scalar(values[0]))??null;
            if(['includes','indexOf','lastIndexOf'].includes(name)){
              if(values.length>1)scalar(values[1]);
              return rows[name](...values);
            }
          }
          throw Error(name+' 不支持该数据类型');
        }
        if(['map','filter','flatMap','find','findIndex','some','every','reduce','forEach'].includes(name)&&
          (args.length===2||name==='reduce'&&args.length===3)){
          const value=ev(args[0]);
          if(value==null&&target.optional)return null;
          const fn=ev(args[1]);
          if(!functions.has(fn))throw Error('需要局部函数或箭头表达式');
          const rows=typeof value==='number'?Array.from({length:checkSize(value)},(_,i)=>i):value;
          if(!Array.isArray(rows))throw Error('需要数组或有效的生成长度');
          step(rows.length);
          const callback=(...values)=>invoke(fn,values);
          if(name==='flatMap'){
            const out=local([]);
            rows.forEach((item,i)=>flatten(out,invoke(fn,[item,i,rows]),1));
            return out;
          }
          const result=rows[name](callback,...args.slice(2).map(ev))??null;
          return name==='map'||name==='filter'?local(result):result;
        }
        break;
      }
    }
    throw Error('不支持的计算表达式 '+node.type+' '+source.slice(node.start,node.start+48)+'，请使用数据、条件、白名单数学函数或数组表达式');
  }
  const root=scope();
  for(const [name,value] of Object.entries({scene,settings,pi:Math.PI}))root.bindings.set(name,{value,mutable:false});
  const result=ast.type==='Program'?block(ast,scope(root))?.value:run(ast,root);
  if(result===undefined)throw Error('多行脚本请用 return 返回 JSON 数据，本次未写入');
  // Bound repeated references before allocating the entire encoded output.
  let remaining=projectBytes;
  return JSON.stringify(result,function(k,v){
    if(functions.has(v))throw Error('局部函数不能作为结果，请调用函数并返回 JSON 数据');
    if(v===undefined||typeof v==='number'&&!Number.isFinite(v))throw Error('结果必须是有限 JSON 数据');
    if(k&&!Array.isArray(this))remaining-=Buffer.byteLength(k)+3;
    remaining-=typeof v==='string'?Buffer.byteLength(v)+2:1;
    if(remaining<0)throw Error('计算结果超过工程场景容量，请分批生成');
    return v;
  });
}
if(!isMainThread&&workerData?.vidbricksCompute){
  try{
    const output=evaluate(workerData);
    if(Buffer.byteLength(output)>projectBytes)throw Error('计算结果超过工程场景容量，请分批生成');
    parentPort.postMessage({output});
  }catch(e){parentPort.postMessage({error:e.message});}
}
async function compute(data,signal){
  signal?.throwIfAborted();
  if(typeof data.source!=='string'||!data.source.trim())throw Error('请传入计算表达式或用 return 返回结果的脚本');
  if(Buffer.byteLength(data.source)>projectBytes)throw Error('计算脚本超过工程场景容量，请分批生成');
  const worker=new Worker(new URL(import.meta.url),{workerData:{vidbricksCompute:true,...data},execArgv:[],env:{},
    resourceLimits:{maxOldGenerationSizeMb:96,maxYoungGenerationSizeMb:16,stackSizeMb:3}});
  let timer,abort;
  try{
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason);
      signal?.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>reject(Error('本地计算超时，分段计算后重试')),5000);
      worker.once('error',reject);
      worker.once('exit',()=>reject(Error('本地计算中止，请缩小单批计算量')));
      worker.once('message',m=>m.error?reject(Error(m.error)):resolve(m.output));
    });
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);await worker.terminate();}
}
export function computeTool(root,writer,append,patch){
  return {name:'video_compute',label:'Batch scene computation',
    description:'Sandboxed data computation over read-only scene and settings. Set expression to one expression or a multiline script with return. JSON only, no host APIs. Supports const/let, local function or arrow helpers, destructuring, if, for, for...of, while, break/continue, ++, += and assignment to local object fields/array indices. Copy inputs before editing. Missing fields yield null, use ??. Supports math (pi, sin, Math.max), String/Number, split/trim/slice/includes/at/indexOf/padStart, Object.keys/entries/values, Array.from, spread, map(count or array,fn), arrays push/pop/forEach/map/filter/flatMap/reduce/find/some/every/concat/join/flat, sort/reverse (return copies). Bounded steps. Scene objects: [from,to) in absolute frames, keys[].f strictly increasing, x/y ±4096 px, scale 0–400%, opacity and volume 0–100% (1 means 1%). Optional editGroup links instances across intervals without reparenting. mode inspect previews data, append returns new layers, patch returns {patches,events}, replace returns entire scene. Example append: const a=[]; for(let i=0;i<100;i++) a.push({id:"dot-"+i,kind:"ellipse",size:[8,8],pivot:[10+i%10*20,10+floor(i/10)*20]}); return a;',
    parameters:Type.Object({expression:Type.String(),mode:Type.Union(['inspect','append','patch','replace'].map(m=>Type.Literal(m))),page:Type.Optional(Type.Integer({minimum:1})),revision:Type.Optional(Type.String())}),
    async execute(id,{expression,mode,page,revision},signal){
      const path='scene.json',raw=(writer.read?writer.read():readWorkspace(root,path)),scene=JSON.parse(raw??'{"objects":[]}');
      const current=hash(raw??'');
      if(revision&&revision!==current)throw Error('工作稿已变化，请重新查询');
      const output=await compute({source:expression,scene,settings:writer.settings??readLocal(pathModule.join(root,'.studio.json'),{}).settings??{}},signal);
      signal?.throwIfAborted();
      if((writer.read?writer.read():readWorkspace(root,path))!==raw)throw Error('计算期间工作稿已变化，请按新版本重算');
      if(mode==='inspect')return {content:[{type:'text',text:scopedPage(root,output,page)}],details:{revision:current,inspect:true}};
      const value=JSON.parse(output);
      if(mode==='append')return append.execute(id,{objects:value});
      if(mode==='patch')return patch.execute(id,value);
      if(mode!=='replace'||!Array.isArray(value?.objects)&&!Array.isArray(value?.compositions))throw Error('完整工作稿需包含 objects，返回 {"objects":[...]}');
      return writer.execute(id,{path,content:output});
    }};
}
