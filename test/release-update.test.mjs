import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checkVersions,digest,redirect,serveCandidate,verifyDraft} from '../scripts/desktop/update-fixture.mjs';
import {loopbackTest} from './loopback.mjs';

test('stable release must advance numerically',()=>{
  checkVersions('v1.9.9','v1.10.0');
  checkVersions('v0.10.7','v1.0.0');
  for(const tag of ['v1.9.9','v1.8.10','test/x','v1.10.0-rc1'])assert.throws(()=>checkVersions('v1.9.9',tag));
});

for(const [win,client,suffix] of [[true,'windows/Updates.cs','win-x64-Setup.exe'],[false,'macos/Studio.swift','mac-arm64.dmg']]){
  loopbackTest(client+' can rehearse the next update without changing the shipped client',async t=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vb-rehearsal-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const tag='v1.2.3',name='VidBricks-1.2.3-'+suffix,file=path.join(dir,name);
    fs.writeFileSync(file,Buffer.from([0,255,19,133]));
    const server=await serveCandidate(file,tag,'owner/project');
    t.after(server.close);
    const source=fs.readFileSync(new URL('../'+client,import.meta.url),'utf8');
    const probe=redirect(source,win,server.origin);
    assert(probe.includes(server.origin+'/latest')&&probe.includes(server.origin+'/package'));
    assert(probe.includes('asset.browser_download_url')&&probe.includes('asset.digest'));
    assert.throws(()=>redirect(probe,win,server.origin));
    const metadata=await (await fetch(server.origin+'/latest')).json();
    assert.equal(metadata.tag_name,tag);
    const [asset]=metadata.assets;
    assert.equal(asset.browser_download_url,'https://github.com/owner/project/releases/download/'+tag+'/'+name);
    const response=await fetch(server.origin+'/package');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),fs.readFileSync(file));
    assert.deepEqual(server.requests,['latest','package']);
    assert.equal(asset.digest,digest(file));
    assert.equal((await fetch(server.origin+'/other')).status,404);
    const draft={...metadata,draft:true};
    asset.state='uploaded';
    verifyDraft(draft,tag,dir);
    assert.throws(()=>verifyDraft({...draft,assets:[]},tag,dir));
    assert.throws(()=>verifyDraft({...draft,draft:false},tag,dir));
    fs.writeFileSync(file,'abcd');
    assert.throws(()=>verifyDraft(draft,tag,dir));
  });
}
