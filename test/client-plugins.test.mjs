import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {codexBundle, prepareClients, claudeBundle} from '../src/client-plugins.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'studio 插件 '));
  t.after(() => fs.promises.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200}));
  return dir;
}
function pluginRoot(dir) {
  const catalog = read(path.join(dir,'.agents/plugins/marketplace.json'));
  assert.equal(catalog.name,'vidbricks');
  assert.equal(catalog.interface.displayName,'VidBricks');
  const entry = catalog.plugins.find(p => p.name === 'vidbricks');
  assert.equal(entry.source.source,'local');
  return path.resolve(dir,entry.source.path);
}

test('GitHub marketplace and standalone ZIP expose the same portable Codex plugin', async t => {
  const temp = tempDir(t);
  const source = pluginRoot(root);
  const zip = codexBundle(temp);
  assert.equal(path.basename(zip),'VidBricks-Codex.zip');
  const dir = path.join(temp,'extracted');
  fs.mkdirSync(dir);
  if (process.platform === 'win32') execFileSync('tar.exe',['-xf',path.basename(zip),'-C','extracted'],{cwd:temp});
  else execFileSync('unzip',['-q',zip,'-d',dir]);
  assert.equal(pluginRoot(dir),dir);
  const manifest = read(path.join(dir,'.codex-plugin/plugin.json'));
  assert.equal(manifest.name,'vidbricks');
  assert.equal(manifest.interface.displayName,'VidBricks');
  assert.equal(manifest.version,read(path.join(root,'package.json')).version);
  for (const file of ['.codex-plugin/plugin.json',manifest.mcpServers,manifest.skills+'studio-editor/SKILL.md','start.mjs','README.md']) {
    assert.deepEqual(fs.readFileSync(path.join(source,file)),fs.readFileSync(path.join(dir,file)));
  }
  const server = read(path.join(dir,manifest.mcpServers)).mcpServers.studio;
  assert.deepEqual(server,{command:'node',args:['./start.mjs'],cwd:'.'});
  // Emulate a portable installation in a non-default directory with spaces.
  const app = path.join(temp,'VidBricks App');
  fs.mkdirSync(path.join(app,'runtime'),{recursive:true});
  fs.symlinkSync(root,path.join(app,'agent'),'junction');
  fs.copyFileSync(process.execPath,path.join(app,'runtime',process.platform === 'win32' ? 'node.exe' : 'node'));
  const client = new Client({name:'codex-zip-test',version:'1.0.0'});
  try {
    await client.connect(new StdioClientTransport({...server, cwd:dir,
      env:{PATH:process.env.PATH,VIDBRICKS_APP_DIR:app,VIDBRICKS_HOME:temp}}));
    const {tools}=await client.listTools();
    assert.deepEqual(tools.map(tool=>tool.name).sort(),
      ['project_assets','project_context','project_list','project_read','project_search',
       'studio_apply','studio_guide','studio_layers','studio_preview','studio_projects','studio_selection','studio_task',
       'video_append','video_apply','video_assets','video_audio','video_begin','video_check','video_compute','video_context',
       'video_discard','video_frames','video_guide','video_image','video_patch','video_pick','video_proposal','video_read','video_resources','video_run','video_stage_file','video_task','video_verify','video_workspace','video_write']);
    const inputs=name=>tools.find(tool=>tool.name===name).inputSchema.properties;
    for(const field of ['ticket','tool','args'])assert.ok(inputs('studio_task')[field],field);
    for(const name of ['studio_layers','studio_preview','studio_apply','video_frames','video_pick','video_audio','video_workspace','video_run','video_read','video_task','video_context','video_check','video_verify']){
      assert.ok(inputs(name).candidate,name);
    }
    for(const field of ['scope','operations','layers','components','drawings'])assert.ok(inputs('studio_preview')[field],field);
    const guide = await client.callTool({name:'studio_guide',arguments:{}});
    assert.match(guide.content[0].text,/VidBricks 精细化编辑协议/);
    assert.match(guide.content[0].text,/candidate/);
    assert.match(guide.content[0].text,/local\.opacity/);
    for(const [,snippet] of guide.content[0].text.matchAll(/```json\n([^`]+)\n```/g))JSON.parse(snippet);
  } finally {
    // Windows keeps the working directory locked until the plugin exits.
    await client.close();
  }
});

test('Codex setup copies a GitHub source or app-scoped TOML and never auto-registers', () => {
  assert.equal(prepareClients('marketplace').clipboard,'https://github.com/gobelieve0905/VidBricks.git');
  const {clipboard} = prepareClients('mcp');
  const [table, command, args] = clipboard.trim().split('\n');
  assert.equal(table,'[mcp_servers.studio]');
  assert.equal(JSON.parse(command.slice('command = '.length)),process.execPath);
  assert.deepEqual(JSON.parse(args.slice('args = '.length)),[path.join(root,'bin.mjs'),'mcp','--app','--stdio']);
  assert.throws(()=>prepareClients('register'),/导出/);
});

test('existing desktop extension export remains separate', t => {
  const file = claudeBundle(tempDir(t));
  assert.equal(path.basename(file),'VidBricks.mcpb');
  const manifest = JSON.parse(process.platform === 'win32'
    ? execFileSync('tar.exe',['-xOf',path.basename(file),'manifest.json'],{cwd:path.dirname(file)})
    : execFileSync('/usr/bin/unzip',['-p',file,'manifest.json']));
  assert.equal(manifest.server.entry_point,'server.cjs');
  assert.equal(manifest.display_name,'VidBricks');
});

test('repeated exports in one Unicode directory leave only the completed archives',t=>{
  const target=tempDir(t);
  for(let i=0;i<3;i++) {
    const zip=codexBundle(target);
    const extension=claudeBundle(target);
    assert.deepEqual(fs.readdirSync(target).sort(),[path.basename(zip),path.basename(extension)].sort());
    for(const file of [zip,extension])assert.equal(fs.readFileSync(file).toString('hex',0,4),'504b0304');
  }
});
