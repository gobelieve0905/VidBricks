import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {exportClients,registerPersonal,claudeBundle} from '../src/client-plugins.mjs';
import {execFileSync} from 'node:child_process';
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
test('personal marketplace preserves unrelated entries and resolves the app bridge across reinstalls',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'studio client '));t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const index=path.join(home,'.agents/plugins/marketplace.json');fs.mkdirSync(path.dirname(index),{recursive:true});
 const other={name:'unrelated',source:{source:'local',path:'./example'}};
 fs.writeFileSync(index,JSON.stringify({name:'mine',plugins:[other]}));
 const dir=exportClients(path.join(home,'.remotion-studio-agent/client-plugins'));
 registerPersonal(dir,home);registerPersonal(dir,home);
 const catalog=read(index);assert.equal(catalog.plugins.length,2);assert.deepEqual(catalog.plugins[0],other);
 const root=path.join(home,catalog.plugins[1].source.path);
 const server=read(path.join(root,'.mcp.json')).mcpServers.studio;
 assert.deepEqual(server.args.slice(1),['mcp','--app','--stdio']);
 assert(fs.existsSync(path.join(root,'skills/studio-editor/SKILL.md')));
 if(process.platform==='darwin'){
  const file=claudeBundle(dir);const manifest=JSON.parse(execFileSync('/usr/bin/unzip',['-p',file,'manifest.json']));assert.equal(manifest.server.entry_point,'server.cjs');
 }
 fs.writeFileSync(index,'invalid');assert.throws(()=>registerPersonal(dir,home));assert.equal(fs.readFileSync(index,'utf8'),'invalid');
});
