import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const vidbricksMcpServer='vidbricks';
const launcher=fileURLToPath(new URL('../bin.mjs',import.meta.url));

// Build a per-turn MCP descriptor without editing a user's global client
// configuration. The native client owns the child process lifecycle.
export function vidbricksMcpConfig(root,ticket) {
  const cwd=path.resolve(root);
  return {mcp_servers:{[vidbricksMcpServer]:{
    command:process.execPath,
    args:[launcher,'mcp',cwd,'--stdio'],
    ...(ticket?{env:{VIDBRICKS_TASK_TICKET:ticket}}:{}),
    cwd
  }}};
}

export function agentMcpInjection(entry,root,ticket) {
  const protocol=entry?.protocol;
  // The Windows launcher and its Node binary aren't Linux executables.
  // The shared task channel already has a client-native path.
  if(protocol==='codex'&&!entry.wsl)return {
    server:vidbricksMcpServer,
    protocol,
    status:'configured',
    transport:'stdio',
    config:vidbricksMcpConfig(root,ticket)
  };
  return {server:vidbricksMcpServer,protocol,status:'bridge-only',transport:'task-channel',config:null};
}
