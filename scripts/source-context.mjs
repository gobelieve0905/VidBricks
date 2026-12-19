// Static source lookup. Never import or execute the requested file.
import {readFileSync} from 'node:fs';
import {parse} from '@babel/parser';

function lookup(file,names){
  if(!file)throw Error('node scripts/source-context.mjs <file> [name[@line] ...]');
  const source=readFileSync(file,'utf8');
  const plugins=[];
  if(/\.[cm]?tsx?$/.test(file))plugins.push('typescript');
  if(!/\.[cm]?ts$/.test(file))plugins.push('jsx');
  const symbols=[];
  function visit(node){
    if(!node?.type)return;
    let name;
    if(node.type==='FunctionDeclaration'||node.type==='ClassDeclaration')name=node.id?.name;
    if(node.type==='VariableDeclarator'&&['ArrowFunctionExpression','FunctionExpression'].includes(node.init?.type))name=node.id.name;
    if(['ClassMethod','ObjectMethod'].includes(node.type)&&!node.computed)name=node.key.name;
    if(name)symbols.push({name,line:node.loc.start.line,node});
    for(const child of Object.values(node)){
      if(Array.isArray(child))child.forEach(visit);
      else if(child?.type)visit(child);
    }
  }
  visit(parse(source,{sourceType:'unambiguous',plugins}).program);
  const label=s=>s.name+'@'+s.line;
  if(!names.length)return symbols.map(s=>label(s)+'-'+s.node.loc.end.line).join('\n');
  return names.map(query=>{
    const matches=symbols.filter(s=>s.name===query||label(s)===query);
    if(!matches.length)throw Error('未找到 '+query);
    if(matches.length>1)throw Error('请指定 '+matches.map(label).join(' '));
    const {node}=matches[0];
    return source.slice(node.start,node.end);
  }).join('\n');
}
try{console.log(lookup(process.argv[2],process.argv.slice(3)));}
catch(error){console.error(error.message);process.exitCode=1;}
