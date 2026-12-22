import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const vidbricksMcpServer='vidbricks';
const launcher=fileURLToPath(new URL('../bin.mjs',import.meta.url));

// Build a per-turn MCP descriptor without editing a user's global client
// configuration. The native client owns the child process lifecycle.
export function vidbricksMcpConfig(root) {
  const cwd=path.resolve(root);
  return {mcp_servers:{[vidbricksMcpServer]:{
    command:process.execPath,
    args:[launcher,'mcp',cwd,'--stdio'],
    cwd
  }}};
}

export function agentMcpInjection(entry,root) {
  const protocol=entry?.protocol;
  if(protocol==='codex')return {
    server:vidbricksMcpServer,
    protocol,
    status:'configured',
    transport:'stdio',
    config:vidbricksMcpConfig(root)
  };
  return {server:vidbricksMcpServer,protocol,status:'bridge-only',transport:'task-channel',config:null};
}
