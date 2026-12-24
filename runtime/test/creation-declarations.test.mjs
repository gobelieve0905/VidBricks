import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {declarationAccess} from '../../src/check-drawings.mjs';

for(const [platform,root] of [['win32','D:/build'],['posix','/build']]){
  test(platform+' 自绘类型检查允许标准库与已登记源码，拒绝相邻目录和越界引用',()=>{
    const paths=path[platform],project=paths.join(root,'project');
    const lib=root+'/node_modules/typescript/lib';
    const react=paths.join(root,'node_modules/@types/react');
    const read=declarationAccess(project,['src/scene.tsx'],[lib,react],paths);
    for(const file of [paths.join(lib,'lib.es2022.full.d.ts'),lib+'/lib.es5.d.ts',
      paths.join(react,'jsx-runtime.d.ts'),react+'/package.json',project+'/src/scene.tsx'])assert(read(file),file);
    for(const file of [lib+'-old/lib.d.ts',lib+'/../private.d.ts',lib+'/typescript.js',
      react+'/other-package.json',project+'/src/hidden.tsx',project+'/extra.d.ts'])assert(!read(file),file);
  });
}
