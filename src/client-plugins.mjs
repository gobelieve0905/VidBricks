import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const {version}=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
const name='remotion-studio-agent';
const description='Inspect and edit live video layers in a selected Remotion Studio Agent window. Changes enter the undoable draft.';
const write=(file,obj)=>{
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
};
// Both the release ZIP and the desktop export use the same files as the GitHub marketplace.
export function codexBundle(dir) {
  const source = path.join(root, 'plugins', name);
  const market = JSON.parse(fs.readFileSync(path.join(root, '.agents/plugins/marketplace.json'), 'utf8'));
  const entry = market.plugins.find(plugin => plugin.name === name);
  if (entry?.source?.path !== './plugins/' + name) throw Error('Codex 插件市场路径不匹配');
  const stage = fs.mkdtempSync(path.join(dir, 'codex-'));
  const output = path.join(dir, name + '-codex.zip');
  try {
    // The ZIP itself is a plugin and, once extracted, a standalone local marketplace.
    write(path.join(stage, '.agents/plugins/marketplace.json'), {
      ...market, plugins:[{...entry, source:{source:'local', path:'./'}}],
    });
    const files = ['.codex-plugin/plugin.json', '.mcp.json', 'skills/studio-editor/SKILL.md', 'start.mjs', 'README.md'];
    for (const file of files) {
      const dest = path.join(stage, file);
      fs.mkdirSync(path.dirname(dest), {recursive:true});
      fs.copyFileSync(path.join(source, file), dest);
    }
    const entries = ['.agents/plugins/marketplace.json', ...files];
    const zip = path.join(stage, 'plugin.zip');
    if (process.platform === 'win32') {
      // Windows tar may replace non-ASCII characters in argv. Keep the parent in cwd.
      execFileSync('tar.exe', ['-a','-cf','plugin.zip',...entries], {cwd:stage, windowsHide:true});
    } else {
      execFileSync('/usr/bin/zip', ['-qX',zip,...entries], {cwd:stage});
    }
    fs.renameSync(zip, output);
    return output;
  } finally {
    fs.rmSync(stage, {recursive:true, force:true});
  }
}

export function claudeBundle(dir){
  const stage=fs.mkdtempSync(path.join(dir,'bundle-'));
  const output=path.join(dir,'Remotion-Studio-Agent.mcpb');
  try{
    const server={command:process.execPath,args:[path.join(root,'bin.mjs'),'mcp','--app','--stdio']};
    write(path.join(stage,'manifest.json'),{manifest_version:'0.3',name,version,display_name:'Remotion Studio Agent',description,author:{name:'Studio Agent'},server:{type:'node',entry_point:'server.cjs',mcp_config:{command:'node',args:['${__dirname}/server.cjs']}}});
    fs.writeFileSync(path.join(stage,'server.cjs'),`const {spawn}=require('node:child_process');\nconst child=spawn(${JSON.stringify(server.command)},${JSON.stringify(server.args)},{stdio:'inherit',windowsHide:true});\nchild.on('error',()=>{console.error('Open Studio Agent and re-export the extension.');process.exitCode=1});\nchild.on('exit',code=>{process.exitCode=code??1});\nprocess.on('SIGTERM',()=>child.kill());\n`);
    if(process.platform==='win32'){
      execFileSync('tar.exe',['-a','-cf','extension.zip','manifest.json','server.cjs'],{cwd:stage,windowsHide:true});
      fs.renameSync(path.join(stage,'extension.zip'),output);
    }else execFileSync('/usr/bin/zip',['-q',output,'manifest.json','server.cjs'],{cwd:stage});
    return output;
  }finally{fs.rmSync(stage,{recursive:true,force:true})}
}
export function prepareClients(action){
  if (action === 'marketplace') return {
    clipboard:'https://github.com/gobelieve0905/remotion-studio-agent.git',
    message:'已复制 GitHub 地址。请在 Codex 添加此市场，再安装 Remotion Studio Agent。',
  };
  if (action === 'mcp') {
    const args = [path.join(root,'bin.mjs'),'mcp','--app','--stdio'];
    return {
      clipboard:`[mcp_servers.studio]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(args)}\n`,
      message:'已复制 Codex TOML 配置。请合并到 config.toml，已使用插件时无需重复配置。',
    };
  }
  if (!['codex','claude'].includes(action)) throw Error('请选择要导出的插件格式。');
  const parent = path.join(os.homedir(), '.remotion-studio-agent', 'client-plugins');
  fs.mkdirSync(parent, {recursive:true});
  const dir = fs.mkdtempSync(path.join(parent, 'studio-' + version + '-'));
  if (action === 'claude') return {message:'双击 .mcpb 文件，用 Claude Desktop 安装。',directory:claudeBundle(dir)};
  return {message:'已导出 ZIP。解压到固定目录，按 README.md 在 Codex 添加本地市场并安装插件。', directory:codexBundle(dir)};
}
