import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fileURLToPath} from 'node:url';
import {serveMcp} from '../src/mcp.mjs';
import {createWorkspace} from '../src/project-workspace.mjs';

const text = result => result.content?.filter(c=>c.type==='text').map(c=>c.text).join('\n');
test('MCP HTTP initializes, lists tools, stages nested source, applies, undoes and blocks unsafe paths',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'remotion-mcp-test-'));
  const listener=await serveMcp({root,port:0});
  const port=listener.address().port;
  const {url}=JSON.parse(fs.readFileSync(path.join(root,`.remotion-agent-mcp-${port}.json`),'utf8'));
  const client=new Client({name:'integration-test',version:'1.0.0'});
  t.after(async()=>{await client.close();await new Promise(resolve=>{listener.close(resolve);listener.closeAllConnections();});fs.rmSync(root,{recursive:true,force:true});});
  assert.equal((await fetch(`http://127.0.0.1:${port}/mcp/not-the-token`)).status,404);
  assert.equal((await fetch(url,{headers:{Origin:'https://malicious.invalid'}})).status,403);
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  const tools=await client.listTools();
  assert.ok(tools.tools.some(tool=>tool.name==='video_stage'&&tool.annotations.readOnlyHint===false));
  const guide=await client.callTool({name:'video_guide',arguments:{document:'skill'}});
  assert.match(text(guide),/VidBricks/);assert.match(text(guide),/runtimeVersion/);
  const call=(name,args={})=>client.callTool({name,arguments:args});
  assert.equal((await call('video_stage',{path:'scenes/three-dimensional.jsx',content:'export const durationInFrames = 30 * 60 * 60;'})).isError,undefined);
  assert.equal(fs.existsSync(path.join(root,'scenes/three-dimensional.jsx')),false);
  assert.match(text(await call('video_read',{path:'scenes/three-dimensional.jsx'})),/60 \* 60/);
  assert.equal((await call('video_stage',{path:'../escape.jsx',content:'unsafe'})).isError,true);
  fs.symlinkSync(os.tmpdir(),path.join(root,'symlink'),'junction');
  assert.equal((await call('video_stage',{path:'symlink/escape.jsx',content:'unsafe'})).isError,true);
  assert.equal((await call('video_stage',{path:'.env',content:'KEY=unsafe'})).isError,true);
  const proposal=JSON.parse(text(await call('video_proposal')));
  assert.equal(proposal.length,1);
  await call('video_apply');
  assert.match(fs.readFileSync(path.join(root,'scenes/three-dimensional.jsx'),'utf8'),/durationInFrames/);
  await call('video_undo');
  assert.equal(fs.existsSync(path.join(root,'scenes/three-dimensional.jsx')),false);
});

test('MCP stdio transport is supported without leaking diagnostics to JSON-RPC stdout',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'remotion-mcp-stdio-'));
  const client=new Client({name:'stdio-test',version:'1.0.0'});
  const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../bin.mjs',import.meta.url)),'mcp',root,'--stdio']});
  t.after(async()=>{await client.close();fs.rmSync(root,{recursive:true,force:true});});
  await client.connect(transport);
  assert.ok((await client.listTools()).tools.some(tool=>tool.name==='video_apply'));
});

test('workspace conflict guards preserve concurrent user edits',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'remotion-workspace-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'title.txt'),'before');
  const workspace=createWorkspace(root);
  workspace.stage('title.txt','AI');
  fs.writeFileSync(path.join(root,'title.txt'),'user edit');
  assert.throws(()=>workspace.apply(),/File changed/);
  assert.equal(fs.readFileSync(path.join(root,'title.txt'),'utf8'),'user edit');
});
