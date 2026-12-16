const {parse} = require('acorn');
const words = require('./studio-zh.cjs');
const fields = new Set(['children','label','title','aria-label','ariaLabel','tooltip','tooltipLabel','placeholder','quickSwitcherLabel','confirmLabel','cancelLabel','defaultLabel','genericSubmitLabel','buttonLabel','description','message','tag','name','hintText','sectionTitle']);
const displayVars = /^(?:accessibilityLabel|renderLabel|moreActionsTitle|tooltip|label|placeholder|buttonLabel|title|tabLabel|actionLabel|defaultLabel|previewLabel|defaultAppName)\d*$/;
const optionLabels = {
  effectBackendOptions: {auto:'自动'}, colorSpaceOptions:{default:'默认'},
  hardwareAccelerationValues:{disable:'禁用', 'if-possible':'可用时启用',required:'必须启用'},
  chromeModeOptions:{'headless-shell':'无头浏览器内核', 'chrome-for-testing':'测试版 Chrome'},
};
const returns = new Set(['Fit','Trace','Verbose','Info','Warn','Error','Lossless','Automatic']);
const prefix = new Map([
  ['Open in ','打开方式：'],['Open project in ','打开工程：'],['Open composition in ','打开合成：'],['Open component in ','打开组件：'],['Show in ','显示位置：'],['Show asset in ','显示素材：'],['Show asset folder in ','显示素材文件夹：'],['Show folder in ','显示文件夹：'],['Component: Open in ','组件打开方式：'],['Composition: Open in ','合成打开方式：'],['Close ','关闭 '],['Render ','渲染 '],['Rendered from ','渲染自 '],['Default (','默认（'],['Use default (','使用默认值（'],['Replace ','替换 '],['Could not open file: ','无法打开文件：'],['Could not copy: ','复制失败：'],['Cannot update default props: ','无法更新默认参数：'],['Match timeline (','匹配时间轴（'],['Match current time (','匹配当前时间（']
]);
function translate(value){
  const key=value.trim();
  if(Object.hasOwn(words,key))return value.replace(key,()=>words[key]);
  const base=key.replace(/(?:\.\.\.|…)$/,'');
  if(base!==key&&Object.hasOwn(words,base))return value.replace(key,()=>words[base]+'…');
  return value;
}
// Only transform presentation expressions in @remotion/studio, never project modules,
// HTML, user input or the DOM. Do not follow condition tests, enum values or IDs.
function localize(source){
  const tree=parse(source,{ecmaVersion:'latest',sourceType:'module',allowReturnOutsideFunction:true});
  const edits=[];
  // Retain the original English expression, including dynamic values. A template
  // quasi needs an interpolation because its range excludes the backticks.
  const change=(node,text)=>{
    const quasi=node.type==='TemplateElement';
    const original=quasi?JSON.stringify(node.value.cooked):raw(node);
    const translated=quasi?JSON.stringify(text):text;
    const choice=`(globalThis.__vidbricksLanguage==="en"?${original}:${translated})`;
    edits.push([node.start,node.end,quasi?'${'+choice+'}':choice]);
  };
  const raw=node=>source.slice(node.start,node.end);
  function template(n){
    const [head,...tail]=n.quasis.map(q=>q.value.cooked);
    const expressions=n.expressions.map(raw);
    if(!tail.length){const text=translate(head);if(text!==head)change(n,JSON.stringify(text));return;}
    if(head==="Can't save default props: " && tail.length===1){
      change(n,`((reason)=>'无法保存默认参数：'+(reason==='Cannot update Root file if not using TypeScript'?'只有使用 TypeScript 才能更新根文件':reason)+'。')(${expressions[0]})`);return;
    }
    if(head===''&&tail.length===2&&tail[0]===' '&&tail[1]===' sidebar'&&expressions[1]==='side'&&/expanded\s*\?/.test(expressions[0])){
      change(n,`((expanded?'收起':'展开')+(side==='left'?'左侧栏':'右侧栏'))`);return;
    }
    if(head===''&&tail[0]===' compositions'&&/expanded\s*\?/.test(expressions[0])){change(n,`(expanded?'关闭合成列表':'打开合成列表')`);return;}
    if(head==='Render ' && expressions[0]==='renderMode' && tail.length===1){
      change(n,`('渲染'+({video:'视频',audio:'音频',still:'静帧',sequence:'图片序列'}[renderMode]??renderMode))`);return;
    }
    if(head==='' && tail[0]===' Hz (default)'){change(n.quasis[1],' Hz（默认）');return;}
    if(head==='' && [' ',' children of '].includes(tail[0]) && n.expressions[0]?.type==='ConditionalExpression'){
      walk(n.expressions[0],true);
      if(tail[0]===' children of ')change(n.quasis[1],'子项：');
      return;
    }
    if(!prefix.has(head))return;
    change(n.quasis[0],prefix.get(head));
    const endings={' in the browser':'（浏览器）',' tab':' 标签页',')':'）'};
    const last=tail.at(-1);
    if(Object.hasOwn(endings,last))change(n.quasis.at(-1),endings[last]);
    for(const e of n.expressions){
      if(e.type!=='ConditionalExpression')continue;
      for(const v of [e.consequent,e.alternate]){
        if(v.value==='via CLI')change(v,'"（命令行）"');
        if(v.value==='on the server')change(v,'"（服务端）"');
      }
    }
  }
  function walk(n,display=false,scope=''){
    if(!n || !n.type)return;
    if(n.type==='Literal'){
      if(display && typeof n.value==='string'){
        const text=translate(n.value);if(text!==n.value)change(n,JSON.stringify(text));
      }
      return;
    }
    if(n.type==='TemplateLiteral') {if(display)template(n);return;}
    if(n.type==='VariableDeclarator'){
      const id=n.id.name??'';
      walk(n.init,displayVars.test(id),id);return;
    }
    if(n.type==='Property'){
      const key=n.key.name??n.key.value;
      if(key==='label' && Object.hasOwn(optionLabels,scope) && n.value.type==='Identifier' && ['backend','option'].includes(n.value.name)){
        const id=n.value.name;
        change(n.value,`(${JSON.stringify(optionLabels[scope])}[${id}]??${id})`);return;
      }
      const unit = key==='suffix' && n.value.value==='sec';
      walk(n.value, unit||fields.has(key)||scope==='fieldLabels'||scope==='settingsTabLabels',scope);return;
    }
    if(n.type==='ReturnStatement'){
      walk(n.argument,scope==='inspectorTitle'||scope==='labelx264Preset'||returns.has(n.argument?.value),scope);return;
    }
    if(n.type==='CallExpression'){
      const callee=n.callee.name??n.callee.property?.name;
      walk(n.callee,false,scope);
      // Studio uses this translated accessible name as a selector for annotations too.
      if(callee==='closest' && n.arguments[0]?.value==='[aria-label="Inspector source location"]'){
        change(n.arguments[0],JSON.stringify(`[aria-label="${words['Inspector source location']}"]`));return;
      }
      n.arguments.forEach((arg,i)=>{
        const label = i===0 && ['shortcut','fixedShortcut','showNotification'].includes(callee);
        walk(arg,label || (i===2 && callee==='fixedShortcut'),scope);
      });return;
    }
    for(const key of Object.keys(n)){
      const child=n[key];
      if(!child||typeof child!=='object')continue;
      if(Array.isArray(child)){for(const item of child)walk(item,display&&n.type==='ArrayExpression',scope);continue;}
      const pass=n.type==='ConditionalExpression'&&key!=='test'||n.type==='LogicalExpression'&&key==='right'||n.type==='BinaryExpression'&&n.operator==='+';
      walk(child,display&&pass,scope);
    }
  }
  walk(tree);
  if(!edits.length)return source;
  let i=0;const out=[];
  for(const [start,end,value] of edits.sort((a,b)=>a[0]-b[0])){out.push(source.slice(i,start),value);i=end;}
  out.push(source.slice(i));return out.join('');
}
module.exports=function studioChinese(source){
  this.addDependency(require.resolve('./studio-zh.cjs'));
  try{return localize(source);}
  catch{this.emitWarning(new Error('未能识别此版本的 Studio 界面，已保留英文。'));return source;}
};
module.exports.localize=localize;
