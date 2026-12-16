import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initializeLanguage, ui} from '../src/language.mjs';

test('desktop preference applies to new Studio sessions and tab overrides survive reloads', t => {
  const store = new Map();
  globalThis.sessionStorage = {getItem:key=>store.get(key)};
  globalThis.document = {documentElement:{}};
  t.after(()=>{
    delete globalThis.sessionStorage;
    delete globalThis.document;
    delete globalThis.__vidbricksLanguage;
  });
  const first = initializeLanguage(undefined,'one');
  assert.equal(document.documentElement.lang,'zh-CN');
  assert.equal(ui('精修','Edit'),'精修');
  store.set(first.key,'en');
  assert.equal(initializeLanguage('zh','one').language,'en');
  assert.equal(ui('精修','Edit'),'Edit');
  assert.equal(document.documentElement.lang,'en');
  assert.equal(initializeLanguage('zh','two').language,'zh');
  store.set(first.key,'unknown');
  assert.equal(initializeLanguage('en','one').language,'en');
  store.set(first.key,'zh');
  assert.equal(initializeLanguage('en','one').language,'zh');
});
