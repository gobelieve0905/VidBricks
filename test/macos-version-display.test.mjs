import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source=fs.readFileSync(new URL('../macos/Studio.swift',import.meta.url),'utf8');
const windows=fs.readFileSync(new URL('../windows/Updates.cs',import.meta.url),'utf8');

test('macOS 补丁状态使用完整测试包版本，整包更新仍比较基础版本',()=>{
  assert.match(source,/let baseVersion = Bundle\.main\.infoDictionary\?\["CFBundleShortVersionString"\]/);
  assert.match(source,/let packageVersion = displayVersion/);
  assert.match(source,/patchVersion = patch\.version, patchVersion != baseVersion/);
  assert.match(source,/else\s*\{\s*packageVersion\s*\}/);
  assert.match(source,/version\.compare\(baseVersion, options:\.numeric\)/);
});

test('Windows 补丁状态使用完整测试包版本，补丁版本仍单独显示',()=>{
  assert.match(windows,/var currentVersion=Workspace\.Json\.Deserialize<Reply>\(/);
  assert.match(windows,/String\.IsNullOrEmpty\(patch\.version\) \|\| patch\.version==currentVersion \? DisplayVersion\(\) : patch\.version/);
  assert.match(windows,/Language\.T\("补丁已是最新 v","Hotfix up to date · v"\)\+packageVersion/);
});
