import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {guardClaude, usableClaude} from '../src/windows-claude.cjs';

test('Studio skips Claude npm placeholders and rechecks cached launch paths without executing them', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Studio 路径 '));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  const shim = path.join(dir,'claude.cmd');
  const target = 'node_modules/@anthropic-ai/claude-code/bin/claude.exe';
  const binary = path.join(dir,target);
  fs.mkdirSync(path.dirname(binary), {recursive:true});
  fs.writeFileSync(shim, `@"%dp0%\\${target.replaceAll('/', '\\')}" %*`);
  assert.equal(usableClaude(shim), false);
  fs.writeFileSync(binary,'#!/bin/sh\necho missing platform package\n'.repeat(15));
  const other = path.join(dir,'codex.exe');
  const valid = path.join(dir,'claude.exe');
  const header = Buffer.alloc(256);
  header.write('MZ');
  header.writeUInt32LE(128,60);
  assert.equal(usableClaude(shim), false);
  fs.writeFileSync(valid,header);
  assert.equal(usableClaude(valid), false);
  header.write('PE',128);
  fs.writeFileSync(valid,header);
  const launched = [];
  const registry = {
    discoverAvailableCodingAgents: ({pathExists}) => [shim,other,valid].filter(pathExists),
    launchCodingAgent: ({codingAgent}) => {launched.push(codingAgent.id); return true;},
  };
  guardClaude(registry);
  assert.deepEqual(registry.discoverAvailableCodingAgents({pathExists:()=>true}), [other,valid]);
  const launch = () => registry.launchCodingAgent({codingAgent:{id:'claude-code',applicationPath:shim}});
  assert.equal(await launch(),false);
  fs.writeFileSync(binary,header);
  assert.equal(await launch(),true);
  fs.truncateSync(binary,0);
  assert.equal(await launch(),false);
  assert.deepEqual(launched,['claude-code']);
  fs.writeFileSync(shim,'@node "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*');
  assert.equal(usableClaude(shim),true);
});
