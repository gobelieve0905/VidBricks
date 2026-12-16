import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
import loader from '../src/studio-zh-loader.cjs';

const render = (source, context={}) => vm.runInNewContext(loader.localize(source), context);

test('Studio Chinese labels preserve action IDs, props, conditions and project-supplied text',()=>{
  const result=render(`const renderLabel = mode==='video'?'Render':'Render in browser';
    ({id:'File',label:'File',key:'Render',value:'Play',children:['Assets',user.title,renderLabel],
      'aria-label': playing?'Pause':'Play',placeholder:'Search...',onClick:()=>user.id})`,
    {mode:'video',playing:false,user:{title:'Render',id:'File'}});
  assert.equal(result.id,'File');assert.equal(result.label,'文件');assert.equal(result.onClick(),'File');
  assert.equal(result.key,'Render');assert.equal(result.value,'Play');
  assert.equal(result['aria-label'],'播放');assert.equal(result.placeholder,'搜索…');
  assert.deepEqual([...result.children],['素材','Render','渲染']);
});

test('Studio templates preserve dynamic composition names, renderer choices and keybindings',()=>{
  const result=render('const shortcut=(name,id)=>({name,id}); const colorSpaceOptions=["default"].map(option=>({label:option,value:option}));\n'+
    '({title:`Render ${name} ${readOnly ? "via CLI" : "on the server"}`, children:`Render ${renderMode}`, colorSpaceOptions, hotkey:shortcut("Reset zoom","resetZoom")})',
    {readOnly:false,name:'File',renderMode:'sequence'});
  assert.equal(result.title,'渲染 File （服务端）');assert.equal(result.children,'渲染图片序列');
  assert.equal(result.colorSpaceOptions[0].label,'默认');assert.equal(result.colorSpaceOptions[0].value,'default');
  assert.equal(result.hotkey.name,'重置缩放');assert.equal(result.hotkey.id,'resetZoom');
});

test('Studio warning is localized without overwriting arbitrary diagnostics',()=>{
  const message=reason=>render("({message:`Can't save default props: ${reason}.`})",{reason}).message;
  assert.equal(message('Cannot update Root file if not using TypeScript'),'无法保存默认参数：只有使用 TypeScript 才能更新根文件。');
  assert.equal(message('custom: Render'),'无法保存默认参数：custom: Render。');
});

test('unrecognized Studio syntax falls back to the original source with a warning',()=>{
  let warnings=0;
  const original='new-feature ???';
  assert.equal(loader.call({addDependency(){},emitWarning(){warnings++;}},original),original);
  assert.equal(warnings,1);
});

test('English Studio keeps original labels, template expressions and action identifiers',()=>{
  const source = 'const shortcut=(name,id)=>({name,id}); const colorSpaceOptions=["default"].map(option=>({label:option,value:option}));\n'+
    '({title:`Render ${name} ${readOnly ? "via CLI" : "on the server"}`,children:`Render ${renderMode}`,label:"File",colorSpaceOptions,hotkey:shortcut("Reset zoom","resetZoom")})';
  const values={__vidbricksLanguage:'en', name:'中文工程', renderMode:'sequence', readOnly:false};
  assert.equal(JSON.stringify(render(source,values)),JSON.stringify(vm.runInNewContext(source,{...values})));
});
