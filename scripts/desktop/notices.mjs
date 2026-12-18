import {engineFolder} from '../../src/legacy-identity.mjs';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {audit} from '../../runtime/rights.mjs';
import {sha,version,platforms,inno,check} from './distribution.mjs';

const root=path.resolve(import.meta.dirname,'../..');
const read=file=>fs.readFileSync(file,'utf8');
const json=file=>JSON.parse(read(file));
const text=file=>read(file).replaceAll('\r\n','\n');
const relative=(dir,file)=>path.relative(dir,file).split(path.sep).join('/');
const licenseFile=/^(?:licen[cs]e|copyright|copying|notice|third[-_ ]?party)(?:$|[. _-])/i;
const addenda={
  '@npmcli/agent@4.0.2':['ISC.txt','Author: GitHub Inc. / https://github.com/npm/agent/tree/db7852869c74ceb8985d7c36b291a2e7a866741c. The package declares ISC and contains no separate license file. The standard ISC text is included for reference.'],
  '@sigstore/verify@3.1.1':['Sigstore-Apache-2.0.txt','Copyright 2023 The Sigstore Authors. https://github.com/sigstore/sigstore-js/tree/c1dc7d4778a450787fc72b083f2490ad02b714c6'],
  'spdx-exceptions@2.5.0':['CC-BY-3.0.txt','SPDX exception identifiers. Copyright © 2010-2015 Linux Foundation and its Contributors. Licensed under the Creative Commons Attribution License 3.0 Unported. All other rights are expressly reserved. https://spdx.org/ • https://github.com/kemitchell/spdx-exceptions.json/tree/3aa64bec339abc6a3eca00c3436aaa7e154b8799 • Unmodified.'],
  'spdx-license-ids@3.0.23':['CC0-1.0.txt','Author: Shinnosuke Watanabe. https://github.com/jslicense/spdx-license-ids/tree/a2a975daf48bbc2afdc8e7c304405b44c656fd53']
};
const official=['MIT','Apache-2.0','ISC','BSD-2-Clause','BSD-3-Clause','CC0-1.0','CC-BY-3.0','BlueOak-1.0.0','Artistic-2.0'];
function children(dir) {
  if(!fs.existsSync(dir))return [];
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(item=>{
    if(item.name.startsWith('.'))return [];
    assert(item.isDirectory(),'Unexpected package entry '+item.name);
    const folder=path.join(dir,item.name);
    return item.name.startsWith('@')?children(folder):[folder];
  }).sort();
}
function packages(dir) {
  return children(path.join(dir,'node_modules')).flatMap(folder=>[folder,...packages(folder)]);
}

export function inventory(resources,platform) {
  const npm=path.join(resources,'npm'),cli=path.join(resources,'agent'),standard=path.join(resources,'standard');
  const credit=path.join(resources,'licenses');
  const node=text(path.join(credit,'Node-LICENSE.txt'));
  const copies=new Map(),entries=[];
  function note(file) {
    const body=text(file);
    assert(body.trim().length>40,'缺少许可正文 '+file);
    const hash=sha(body);
    copies.set(hash,body);
    return {path:relative(resources,file),hash};
  }
  assert(platforms[platform]);
  const original=json(path.join(credit,'sources.json'))[0];
  assert.equal(original.sha256,platforms[platform].archive);
  const nodeHash=sha(node);
  assert.equal(nodeHash,'5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace','Node license');
  const locks=json(path.join(root,'package-lock.json')).packages;
  const host=json(path.join(root,'package.json'));
  const locksDigest=sha(JSON.stringify(locks));
  for(const [key,item] of Object.entries(locks)) {
    if(!key)continue;
    assert(!engineFolder.test(key),key);
    assert(/^https:\/\/registry.npmjs.org\//.test(item.resolved)&&item.integrity&&official.includes(item.license),key);
  }
  const installed=new Map();
  function describe(base,folder) {
    const pkg=json(path.join(folder,'package.json'));
    const id=pkg.name+'@'+pkg.version;
    if(pkg.name===host.name) {
      assert.equal(pkg.version,host.version);
      assert.equal(folder,path.join(standard,'node_modules',host.name));
      return;
    }
    const key=relative(base,folder);
    const license=pkg.license??(id==='qrcode-terminal@0.12.0'&&pkg.licenses?.[0].type==='Apache 2.0'?'Apache-2.0':null);
    assert(official.includes(license),'待复核许可 '+id+' '+license);
    const entry={id,license,path:relative(resources,folder),source:original.url,notices:[]};
    if(base!==npm){
      const locked=locks[key];
      assert(locked&&locked.version===pkg.version&&locked.license===license&&key.split('node_modules/').at(-1)===pkg.name,
        '未锁定的依赖 '+id+' '+key);
      entry.source=locked.resolved;
      entry.integrity=locked.integrity;
      installed.set(base,1+(installed.get(base)??0));
    }
    function files(here){
      for(const e of fs.readdirSync(here,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)) {
        const p=path.join(here,e.name);
        if(e.isDirectory()&&e.name!=='node_modules')files(p);
        if(e.isFile()&&licenseFile.test(e.name)&&!e.name.endsWith('.js'))entry.notices.push(note(p));
      }
    }
    files(folder);
    if(pkg.name.startsWith('@esbuild/'))entry.notices.push(note(path.join(base,'node_modules/esbuild/LICENSE.md')));
    if(['puppeteer-core','@puppeteer/browsers'].includes(pkg.name)){
      entry.attribution='Copyright '+(pkg.name==='puppeteer-core'?2017:2023)+' Google Inc.';
      entry.notices.push(note(path.join(cli,'runtime/licenses/Puppeteer-Apache-2.0.txt')));
    }
    if(addenda[id]) {
      const [filename,words]=addenda[id];
      entry.attribution=words;
      entry.notices.push(note(path.join(credit,filename)));
    }
    assert(entry.notices.length,'未找到许可 '+id);
    entries.push(entry);
  }
  describe(npm,npm);
  for(const dir of [npm,cli,standard])for(const item of packages(dir))describe(dir,item);
  const wanted=Object.entries(locks).filter(([key,p])=>key&&(!p.optional||p.cpu?.includes(platform==='win-x64'?'x64':'arm64')&&
    p.os?.includes(platform==='win-x64'?'win32':'darwin'))).length;
  for(const dir of [cli,standard])assert.equal(installed.get(dir),wanted,dir);
  if(platform===(process.platform==='win32'?'win-x64':'darwin-arm64')) {
    audit('runtime',cli);audit('scripts/render',cli);
  }
  // Group identical license texts once and give every component a stable index.
  const positions=new Map([...copies.keys()].map((digest,i)=>[digest,i+1]));
  const express=item=>item.notices.map(n=>'['+positions.get(n.hash)+']').join(' ');
  const windows=[];
  if(platform==='win-x64') {
    const license=path.join(credit,inno[0]);
    check(license,inno[2]);
    windows.push('The Windows installer is built with Inno Setup (https://jrsoftware.org/isinfo.php). See licenses/'+inno[0]+'.',
      'The optional Windows renderer obtains FFmpeg 9.1 essentials separately from https://github.com/GyanD/codexffmpeg/releases/tag/9.1. Its original LICENSE and README.txt are retained in the tool cache.');
  }
  const notices=[
    'VidBricks · Third-party software','Node.js '+version+' · '+original.url,
    'The following components are included as supplied. Native executables in the macOS app may carry an ad-hoc signature. No third-party source changes.',
    'The independent rendering browser is obtained separately. Its ABOUT and LICENSE.headless_shell files remain beside the executable.',
    ...windows,'Node.js and bundled components',node,
    ...entries.map(e=>[e.path+' · '+e.id+' · '+e.license+' '+express(e),e.attribution].filter(Boolean).join('\n')),
    ...[...copies].map(([digest,body])=>'['+positions.get(digest)+']\n'+body)
  ].join('\n\n')+'\n';
  const approvals={locks:locksDigest,node:nodeHash};
  for(const group of ['npm','agent','standard']) {
    const subset=entries.filter(e=>e.path.split('/')[0]===group).map(e=>[
      e.id.replace(/^@esbuild\/[^@]+@/,'@esbuild/platform@'),e.license,e.notices.map(n=>n.hash),e.attribution
    ]).sort((a,b)=>a[0]<b[0]?-1:1);
    approvals[group]=sha(JSON.stringify(subset));
  }
  return {approvals,notices,report:{platform,node:version,inputs:json(path.join(credit,'sources.json')),entries}};
}

if(import.meta.main) {
  const [location,platform,action]=process.argv.slice(2),resources=path.resolve(location);
  const {report,approvals,notices}=inventory(resources,platform);
  if(action==='review')console.log(JSON.stringify(approvals,null,2));
  else {
    const expected=json(path.join(import.meta.dirname,'reviewed.json'));
    assert.deepEqual(approvals,expected,'发行依赖或声明有变化，需逐项复核');
    const output=path.join(resources,'THIRD_PARTY_NOTICES.txt');
    const records=path.join(resources,'licenses','inventory.json');
    if(action==='verify') {
      assert.equal(sha(read(output)),sha(notices));
      assert.deepEqual(json(records),report);
    } else {
      fs.writeFileSync(output,notices);
      fs.writeFileSync(records,JSON.stringify(report,null,2)+'\n');
    }
    console.log(platform,report.entries.length,'dependency records and third-party notices checked');
  }
}
