import {legacyEngine} from '../src/legacy-identity.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const read = file => fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
const {name,version} = JSON.parse(read('package.json'));

test('desktop application identity and plugin version match the release',()=>{
  const plist=read('macos/Info.plist');
  for(const key of ['CFBundleName','CFBundleDisplayName','CFBundleExecutable'])
    assert.ok(plist.includes('<key>'+key+'</key><string>VidBricks</string>'),key);
  assert.ok(plist.includes('<key>CFBundleShortVersionString</key><string>'+version+'</string>'));
  assert.ok(read('windows/Studio.manifest').includes('version="'+version+'.0" processorArchitecture="*" name="VidBricks.Library"'));
  const plugin=JSON.parse(read('plugins/'+name+'/.codex-plugin/plugin.json'));
  assert.equal(plugin.interface.displayName,'VidBricks');
  assert.equal(plugin.version,version);
  assert.ok(read('docs/releases/v'+version+'.md').startsWith('# VidBricks '+version));
});

test('macOS 更新状态保留完整测试包版本名',()=>{
  const source=read('macos/Studio.swift');
  assert.ok(source.includes('let packageVersion = displayVersion'));
  assert.ok(source.includes('patchVersion != baseVersion'));
  assert.ok(/else\s*\{\s*packageVersion\s*\}/.test(source));
  const windows=read('windows/Updates.cs');
  assert.ok(windows.includes('patch.version==currentVersion ? DisplayVersion() : patch.version'));
});

test('release links use the app, installer and Skill artifact names for this version',()=>{
  for(const file of ['README.md','README.en.md']){
    const guide=read(file);
    for(const suffix of ['mac-arm64.dmg','mac-arm64.zip','win-x64-Setup.exe','win-x64-Portable.zip'])
      assert.ok(guide.includes('/download/VidBricks-'+version+'-'+suffix),file+' '+suffix);
    assert.ok(guide.includes('/download/VidBricks-Skill-v'+version+'.zip'));
    assert.ok(guide.includes('VidBricks.app') && guide.includes('VidBricks.exe'));
  }
  for(const file of ['macos/build.sh','macos/package-release.sh','macos/Studio.swift','windows/Studio.cs',
    'windows/Studio.cmd','windows/build.ps1','.github/workflows/release.yml','README.md','README.en.md'])
    assert.doesNotMatch(read(file),new RegExp(legacyEngine+'|\\bStudio\\.exe','i'),file);
});

test('command line reports the current product and uses its public command in help',()=>{
  const cli=flag=>execFileSync(process.execPath,[fileURLToPath(new URL('../bin.mjs',import.meta.url)),flag],{encoding:'utf8'});
  assert.equal(cli('--version').trim(),'VidBricks '+version);
  const help=cli('--help');
  assert.match(help,/vidbricks studio/);
  assert.equal(name,'vidbricks');
});

test('desktop updaters follow the same repository across GitHub renames',()=>{
  for(const file of ['macos/Studio.swift','windows/Updates.cs']){
    const source=read(file);
    assert.ok(source.includes('https://api.github.com/repositories/1498777289/releases/latest'),file);
    assert.ok(source.includes('release.html_url') && source.includes('/releases/download/'),file);
    assert.doesNotMatch(source,/github\.com\/gobelieve0905\//i,file);
  }
  for(const file of ['src/client-plugins.mjs','README.md','README.en.md','plugins/'+name+'/.codex-plugin/plugin.json']){
    assert.ok(read(file).includes('https://github.com/gobelieve0905/VidBricks'),file);
    assert.ok(!read(file).includes('gobelieve0905/'+name),file);
  }
});
