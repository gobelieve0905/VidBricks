// Loaded only in the Windows Studio CLI child. Remotion 4 lists commands by
// existence alone, including npm's shell-script placeholder named claude.exe.
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');

function usableClaude(command) {
  let file = command;
  try {
    if (/\.cmd$/i.test(command)) {
      const shim = fs.readFileSync(command, 'utf8').replaceAll('\\', '/');
      const target = 'node_modules/@anthropic-ai/claude-code/bin/claude.exe';
      if (!shim.toLowerCase().includes(target)) return true; // Legacy JS or custom launcher.
      file = path.join(path.dirname(command), target);
    }
    const fd = fs.openSync(file, 'r');
    try {
      const header = Buffer.alloc(64);
      if (fs.readSync(fd, header, 0, 64, 0) !== 64 || header.toString('latin1', 0, 2) !== 'MZ') return false;
      const offset = header.readUInt32LE(60);
      return offset >= 64 && fs.readSync(fd, header, 0, 4, offset) === 4 && header.readUInt32LE(0) === 0x4550;
    } finally { fs.closeSync(fd); }
  } catch { return false; }
}

function guardClaude(registry) {
  const discover = registry.discoverAvailableCodingAgents;
  if (typeof discover !== 'function') return;
  registry.discoverAvailableCodingAgents = context => discover({
    ...context,
    pathExists(file) {
      if (!context.pathExists(file)) return false;
      if (!/(?:^|[\\/])claude\.(?:exe|cmd)$/i.test(file) || usableClaude(file)) return true;
      console.warn('已跳过无效的 Claude Code 启动文件，请修复 Windows 版 Claude Code 后重新打开工程。');
      return false;
    },
  });
  // The candidate list is cached. npm can replace the file while Studio is open.
  const launch = registry.launchCodingAgent;
  if (typeof launch === 'function') registry.launchCodingAgent = async options => {
    const agent = options.codingAgent;
    if (agent.id === 'claude-code' && !usableClaude(agent.applicationPath)) return false;
    return launch(options);
  };
}

if (process.platform === 'win32' && process.argv[1] && process.argv[2] === 'studio') {
  try {
    const server = createRequire(path.resolve(process.argv[1])).resolve('@remotion/studio-server');
    guardClaude(require(path.join(path.dirname(server), 'helpers/coding-agent-registry.js')));
  } catch (error) {
    // Older Studio versions do not have this optional integration.
    if (error.code !== 'MODULE_NOT_FOUND') console.warn('无法检查 Claude Code 兼容性：', error.message);
  }
}
module.exports = {guardClaude, usableClaude};
