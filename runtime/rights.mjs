import {legacyEngine} from '../src/legacy-identity.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import reviewed from './licenses/reviewed.json' with {type:'json'};

const root = path.resolve(import.meta.dirname,'..');
const read = file=>fs.readFileSync(file,'utf8');
const json = file=>JSON.parse(read(file));
const sha = text=>createHash('sha256').update(text).digest('hex');
const credits = new Map([
  ['@puppeteer/browsers',['src/main.ts','Copyright 2023 Google Inc.']],
  ['puppeteer-core',['src/index.ts','Copyright 2017 Google Inc.']]
]);

// The reviewed lock covers optional platform packages too. Every installed
// declaration must be present, byte-identical, and accounted for.
export function audit(scope,base=root) {
  const dir = path.join(base,scope);
  const pins = reviewed[scope];
  const isolated=fs.existsSync(path.join(dir,'node_modules'));
  const lock = read(isolated?path.join(dir,'package-lock.json'):path.join(base,'runtime/licenses',path.basename(scope)+'.lock'));
  // npm may hoist dependencies above the CLI package when installed in a project.
  function installedPath(file) {
    if (isolated) return path.join(dir,file);
    let here=base;
    for (;;) {
      const full=path.join(here,file);
      if (fs.existsSync(full) || path.dirname(here)===here) return full;
      here=path.dirname(here);
    }
  }
  assert.equal(sha(lock),pins.lock,scope+' 锁文件变化，请复核来源和许可');
  const {packages} = JSON.parse(lock);
  const pkg = json(path.join(dir,'package.json'));
  for (const field of ['dependencies','devDependencies','optionalDependencies','peerDependencies']) {
    assert.deepEqual(pkg[field],packages[''][field],scope+' '+field+' 与锁文件不符');
  }
  const declarations = new Map();
  for (const [file,digest] of Object.entries(pins.declarations)) {
    const declaration=installedPath(file);
    assert(fs.lstatSync(declaration,{throwIfNoEntry:false})?.isFile(),'缺少版权、LICENSE 或 NOTICE '+file);
    const text = read(declaration);
    assert.equal(sha(text),digest,'版权、LICENSE 或 NOTICE 变化 '+file);
    declarations.set(file,text);
  }
  const records = [], notices = new Map();
  for (const [key,entry] of Object.entries(packages)) {
    if (!key) continue;
    const name = key.split('node_modules/').at(-1);
    const folder = installedPath(key);
    const installed = fs.existsSync(folder);
    assert(!new RegExp(String.raw`^(${legacyEngine}$|@${legacyEngine}/)`).test(name),name);
    records.push({key,version:entry.version,license:entry.license,source:entry.resolved,installed});
    if (!installed) {
      assert(entry.optional && name.startsWith('@esbuild/') &&
        (!entry.cpu.includes(process.arch) || !entry.os.includes(process.platform)),'缺少依赖 '+key);
      continue;
    }
    const actual = json(path.join(folder,'package.json'));
    assert.deepEqual([actual.name,actual.version,actual.license],[name,entry.version,entry.license],key);
    const texts = [];
    for (const file of fs.readdirSync(folder).sort()) {
      if (!/^(licen[cs]e|copying|copyright|notice|third[-_ ]?party)/i.test(file)) continue;
      const text = declarations.get(key+'/'+file);
      assert(text,'待复核声明 '+key+'/'+file);
      texts.push(text);
    }
    if (name.startsWith('@esbuild/')) {
      assert.equal(entry.version,packages['node_modules/esbuild'].version);
      texts.push(declarations.get('node_modules/esbuild/LICENSE.md'));
    }
    if (credits.has(name)) {
      const [source,credit] = credits.get(name);
      assert(read(path.join(folder,source)).includes(credit),'缺少署名 '+name);
      const apache = read(path.join(base,'runtime/licenses/Puppeteer-Apache-2.0.txt'));
      assert.equal(sha(apache),'a27ca07269b3518550b2e83aed13eadd7d14d924b5864e14889b40cf227530ca');
      texts.push(credit+'\n'+apache);
    }
    assert(texts.length && texts.every(Boolean),'缺少许可 '+name);
    notices.set(key,name+'@'+entry.version+' · '+entry.license+'\n'+texts.join('\n'));
  }
  return {records,notices};
}

if (import.meta.main) {
  for (const scope of Object.keys(reviewed)) {
    const {records,notices} = audit(scope);
    console.log(scope,records.length,'locked,',notices.size,'installed and checked');
  }
}
