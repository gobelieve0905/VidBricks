import {projectBytes} from './project-size.mjs';
// A pure expression language parsed as JS syntax, never executed as JS.
// No host objects, imports, arbitrary property calls, ambient globals or filesystem.
import {Worker,parentPort,workerData,isMainThread} from 'node:worker_threads';
import {parseExpression} from '@babel/parser';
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
function evaluate({source,scene,settings}){
  const ast=parseExpression(source);
  function run(node,env){
    const ev=n=>run(n,env);
    const spread=items=>items.flatMap(n=>{
      if(n.type!=='SpreadElement')return [ev(n)];
      const array=ev(n.argument);
      if(!Array.isArray(array))throw Error('展开值必须是数组');
      return array;
    });
    const key=n=>{
      const k=String(n.computed?ev(n.property??n.key):(n.property??n.key).name??n.key.value);
      if(blocked.has(k))throw Error('禁止访问 '+k);
      return k;
    };
    switch(node.type){
      case 'Identifier':
        if(!Object.hasOwn(env,node.name))throw Error('未知变量 '+node.name);
        return env[node.name];
      case 'StringLiteral':case 'NumericLiteral':case 'BooleanLiteral':return node.value;
      case 'NullLiteral':return null;
      case 'TemplateLiteral':return node.quasis.map((q,i)=>q.value.cooked+(i<node.expressions.length?String(ev(node.expressions[i])):'')).join('');
      case 'OptionalMemberExpression':
      case 'MemberExpression':{
        if(node.object.name==='Math'&&node.property.name==='PI')return Math.PI;
        const value=ev(node.object),k=key(node);
        if(value==null||!Object.hasOwn(value,k))return null;
        return value[k];
      }
      case 'ArrayExpression':return spread(node.elements);
      case 'ObjectExpression':{
        const out=Object.create(null);
        for(const p of node.properties){
          if(p.type==='SpreadElement')Object.assign(out,ev(p.argument));
          else if(p.type==='ObjectProperty')out[key(p)]=ev(p.value);
          else throw Error('只支持数据属性');
        }
        return out;
      }
      case 'ConditionalExpression':return ev(node.test)?ev(node.consequent):ev(node.alternate);
      case 'LogicalExpression':
        if(node.operator==='&&')return ev(node.left)&&ev(node.right);
        if(node.operator==='??')return ev(node.left)??ev(node.right);
        if(node.operator==='||')return ev(node.left)||ev(node.right);
        break;
      case 'UnaryExpression':
        if(node.operator==='+')return +ev(node.argument);
        if(node.operator==='-')return -ev(node.argument);
        if(node.operator==='!')return !ev(node.argument);
        break;
      case 'BinaryExpression':
        if(Object.hasOwn(binary,node.operator))return binary[node.operator](ev(node.left),ev(node.right));
        break;
      case 'OptionalCallExpression':
      case 'CallExpression':{
        const target=node.callee,member=['MemberExpression','OptionalMemberExpression'].includes(target.type)&&!target.computed;
        const name=member?target.property.name:target.name;
        const plain=target.type==='Identifier';
        if(!plain&&!member||blocked.has(name))break;
        if(math.has(name)&&(plain||target.object.name==='Math'))return Math[name](...spread(node.arguments));
        const args=member?[target.object,...node.arguments]:node.arguments;
        if(member&&target.object.name==='Object'&&['keys','entries','values'].includes(name)){
          const [value]=spread(node.arguments);
          if(value==null)return null;
          if(typeof value!=='object')throw Error('Object.'+name+' 需要数据对象');
          return Object[name](value);
        }
        if(['slice','includes','indexOf','lastIndexOf','at','join','flat','startsWith','endsWith',
          'trim','toLowerCase','toUpperCase','split','substring'].includes(name)){
          const rows=ev(args[0]);
          if(rows==null)return null;
          const values=spread(args.slice(1));
          if(typeof rows==='string'&&!['join','flat'].includes(name))return rows[name](...values)??null;
          if(Array.isArray(rows)&&['slice','includes','indexOf','lastIndexOf','at','join','flat'].includes(name))
            return rows[name](...values)??null;
          throw Error(name+' 不支持该数据类型');
        }
        if(['map','filter','flatMap','find','findIndex','some','every','reduce'].includes(name)&&
          (args.length===2||name==='reduce'&&args.length===3)){
          const value=ev(args[0]),fn=args[1];
          if(value==null&&target.optional)return null;
          if(fn.type!=='ArrowFunctionExpression'||fn.params.some(p=>p.type!=='Identifier'||blocked.has(p.name)))throw Error('需要箭头表达式');
          const rows=Number.isSafeInteger(value)&&value>=0&&value<=120000?Array.from({length:value},(_,i)=>i):value;
          if(!Array.isArray(rows))throw Error('需要数组或有效的生成长度');
          const callback=(...values)=>run(fn.body,{...env,...Object.fromEntries(fn.params.map((p,k)=>[p.name,values[k]]))});
          return rows[name](callback,...args.slice(2).map(ev))??null;
        }
        break;
      }
    }
    throw Error('不支持的计算表达式 '+node.type+' '+source.slice(node.start,node.start+48)+'，请使用数据、条件、白名单数学函数或数组表达式');
  }
  return JSON.stringify(run(ast,{scene,settings,pi:Math.PI}),(_,v)=>{
    if(v===undefined||typeof v==='number'&&!Number.isFinite(v))throw Error('结果必须是有限 JSON 数据');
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
    description:'Sandboxed data expression (not arbitrary JS). Missing fields and absent .at() yield null, use ?? defaults. Supports string slice, includes, indexOf, startsWith, endsWith, split, trim, case conversion, Object.keys/entries/values. Supports Math.sin, max(...array), array.map/filter/flatMap/find/findIndex/some/every/reduce/slice/includes/indexOf/at/join/flat. Operates over scene and settings, pi, sin/cos/min/max/round, map(count or array,(v,i)=>expression), filter, flatMap, spread. No statements or host APIs. Return JSON. mode inspect previews data, append returns new layers, patch returns {patches,events}, replace returns entire scene. Example append: map(100,i=>({id:"dot-"+i,kind:"ellipse",size:[8,8],pivot:[i%10*20+10,floor(i/10)*20+10]})).',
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
      if(mode!=='replace'||!Array.isArray(value?.objects))throw Error('完整工作稿需包含 objects');
      return writer.execute(id,{path,content:output});
    }};
}
