import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const {version}=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
const name='vidbricks';
const description='Create and edit layered video in a selected VidBricks window. Inspect reference and draft frames, check audio and review changes before applying them to the undoable draft.';
const write=(file,obj)=>{
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
};
// Windows can keep the archive tool's working directory locked briefly
// after it exits. Keep cwd on the parent and pass only ASCII relative names
// to tar so Unicode output directories also work.
function archive(stage,output,entries) {
  const name='plugin.zip';
  if(process.platform==='win32') {
    const folder=path.basename(stage);
    execFileSync('tar.exe',['-a','-cf',folder+'/'+name,'-C',folder,...entries],
      {cwd:path.dirname(stage),windowsHide:true});
  } else {
    execFileSync('/usr/bin/zip',['-qX',name,...entries],{cwd:stage});
  }
  fs.renameSync(path.join(stage,name),output);
  return output;
}
function cleanup(stage) {
  fs.rmSync(stage,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
// Both the release ZIP and the desktop export use the same files as the GitHub marketplace.
export function codexBundle(dir,pluginVersion) {
  const source = path.join(root, 'plugins', name);
  const market = JSON.parse(fs.readFileSync(path.join(root, '.agents/plugins/marketplace.json'), 'utf8'));
  const entry = market.plugins.find(plugin => plugin.name === name);
  if (entry?.source?.path !== './plugins/' + name) throw Error('Codex 插件市场路径不匹配');
  const stage = fs.mkdtempSync(path.join(dir, 'codex-'));
  const output = path.join(dir, 'VidBricks-Codex.zip');
  try {
    // The ZIP itself is a plugin and, once extracted, a standalone local marketplace.
    write(path.join(stage, '.agents/plugins/marketplace.json'), {
      ...market, plugins:[{...entry, source:{source:'local', path:'./'}}],
    });
    const files = ['.codex-plugin/plugin.json', '.mcp.json', 'skills/studio-editor/SKILL.md', 'start.mjs', 'README.md'];
    for (const file of files) {
      const dest = path.join(stage, file);
      fs.mkdirSync(path.dirname(dest), {recursive:true});
      if(pluginVersion&&file==='.codex-plugin/plugin.json'){
        write(dest,{...JSON.parse(fs.readFileSync(path.join(source,file),'utf8')),version:pluginVersion});
      }else fs.copyFileSync(path.join(source, file), dest);
    }
    fs.copyFileSync(path.join(root, 'LICENSE'), path.join(stage, 'LICENSE'));
    const entries = ['.agents/plugins/marketplace.json', 'LICENSE', ...files];
    return archive(stage,output,entries);
  } finally {
    cleanup(stage);
  }
}

export function claudeBundle(dir){
  const stage=fs.mkdtempSync(path.join(dir,'bundle-'));
  const output=path.join(dir,'VidBricks.mcpb');
  try{
    const server={command:process.execPath,args:[path.join(root,'bin.mjs'),'mcp','--app','--stdio']};
    write(path.join(stage,'manifest.json'),{manifest_version:'0.3',name,version,display_name:'VidBricks',description,author:{name:'VidBricks'},server:{type:'node',entry_point:'server.cjs',mcp_config:{command:'node',args:['${__dirname}/server.cjs']}}});
    fs.writeFileSync(path.join(stage,'server.cjs'),`const {spawn}=require('node:child_process');\nconst child=spawn(${JSON.stringify(server.command)},${JSON.stringify(server.args)},{stdio:'inherit',windowsHide:true});\nchild.on('error',()=>{console.error('Open VidBricks and re-export the extension.');process.exitCode=1});\nchild.on('exit',code=>{process.exitCode=code??1});\nprocess.on('SIGTERM',()=>child.kill());\n`);
    return archive(stage,output,['manifest.json','server.cjs']);
  } finally {
    cleanup(stage);
  }
}
export function prepareClients(action){
  if (action === 'marketplace') return {
    clipboard:'https://github.com/gobelieve0905/VidBricks.git',
    message:'已复制 GitHub 地址。请在 Codex 添加此市场，再安装 VidBricks。',
  };
  if (action === 'mcp') {
    const args = [path.join(root,'bin.mjs'),'mcp','--app','--stdio'];
    return {
      clipboard:`[mcp_servers.studio]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(args)}\n`,
      message:'已复制 Codex TOML 配置。请合并到 config.toml，已使用插件时无需重复配置。',
    };
  }
  if (!['codex','claude'].includes(action)) throw Error('请选择要导出的插件格式。');
  const parent = path.join(os.homedir(), '.vidbricks', 'client-plugins');
  fs.mkdirSync(parent, {recursive:true});
  const dir = fs.mkdtempSync(path.join(parent, 'studio-' + version + '-'));
  if (action === 'claude') return {message:'双击 .mcpb 文件，用 Claude Desktop 安装。',directory:claudeBundle(dir)};
  return {message:'已导出 ZIP。解压到固定目录，按 README.md 在 Codex 添加本地市场并安装插件。', directory:codexBundle(dir)};
}
