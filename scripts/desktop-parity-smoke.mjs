import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const mac = fs.readFileSync(new URL('macos/Studio.swift', root), 'utf8');
const windows = fs.readFileSync(new URL('windows/Studio.cs', root), 'utf8');
const theme = fs.readFileSync(new URL('windows/Theme.cs', root), 'utf8');

const macStatus = mac.slice(mac.indexOf('private final class Library:'), mac.indexOf('@Published var failed'));
const macHome = mac.slice(mac.indexOf('private struct Home: View'), mac.indexOf('private class Delegate'));
const windowsHome = windows.slice(windows.indexOf('internal Library(Preferences'), windows.indexOf('int LogicalWidth'));
const windowsHeader = theme.slice(theme.indexOf('internal static void Header'), theme.indexOf('internal static void Empty'));
const windowsEmpty = theme.slice(theme.indexOf('internal static void Empty'), theme.indexOf('internal static void Card'));
const windowsUpdate = theme.slice(theme.indexOf('internal sealed class UpdateSwitch'));

const sharedCopy = [
  'VidBricks',
  '拖入工程文件夹或工程清单',
  '最近使用',
  '开始制作第一条视频',
  '点「新建工程」从空白画布开始，或打开已有的工程文件夹。',
  '选择工程文件夹后，VidBricks 会在应用窗口中打开编辑器。',
  '插件与工具',
  '新建工程',
  '打开工程',
  '自动检查并安装 GitHub 最新稳定版',
  '检查更新',
];

for (const [platform, source] of [
  ['macOS', macStatus + macHome],
  ['Windows', windowsHeader + windowsEmpty + windowsHome + windowsUpdate],
]) {
  assert.ok(source.length > 0, `${platform} first-launch UI section could not be located`);
  for (const phrase of sharedCopy) {
    assert.ok(source.includes(phrase), `${platform} first-launch screen is missing shared copy: ${phrase}`);
  }
}

// Check the Windows bounds used in both header arrangements, independent
// of the order in which the button labels are assigned.
assert(macHome.indexOf('新建工程') < macHome.indexOf('打开工程'));
assert(macHome.indexOf('打开工程') < macHome.indexOf('最近使用'));
assert(macHome.indexOf('最近使用') < macHome.indexOf('插件与工具'));
function buttonPosition(name) {
  const field=windowsHome.match(new RegExp(name+'[.]Bounds=layout[.](\\w+);'))?.[1];
  assert(field,name);
  const bounds=theme.match(new RegExp(field+'=Box[(]width-(\\d+),(ActionsTop|\\d+),(\\d+),(\\d+)[)]'));
  assert(bounds,field);
  return {rightOffset:Number(bounds[1]),top:bounds[2],width:Number(bounds[3]),height:Number(bounds[4])};
}
const create=buttonPosition('newButton'),open=buttonPosition('openButton'),tools=buttonPosition('toolsButton');
const tops=theme.match(/ActionsTop=stacked\?(\d+):(\d+)/);
assert(tops&&create.top==='ActionsTop'&&open.top===create.top);
assert(create.rightOffset-create.width>open.rightOffset&&open.rightOffset>=open.width);
for(const top of tops.slice(1))assert(Number(tools.top)>Number(top)+Math.max(create.height,open.height));
assert(tools.rightOffset>=tools.width);

const dialogs=fs.readFileSync(new URL('windows/Dialogs.cs', root), 'utf8');
for(const phrase of ['将旧工程转换为可编辑副本？','原件保留在原位置，副本包含素材和转换报告。','另存副本…','信任并打开','准备离线渲染']) {
  assert(mac.includes(phrase)&&(windows+dialogs).includes(phrase),phrase);
}
assert(dialogs.includes('导入离线包'));

// Keep new-project presets in sync with the editable master canvas.
const editor=fs.readFileSync(new URL('runtime/src/editor/canvas-size.mjs',root),'utf8');
const presets=editor.match(/\b\d{3,4}x\d{3,4}\b/g);
assert(presets?.includes('640x360')&&presets.includes('1080x1920'));
const macCanvas=mac.slice(mac.indexOf('class CanvasFields:'),mac.indexOf('private final class Library:'));
const winCanvas=dialogs.slice(dialogs.indexOf('string ChooseCanvasSize()'),dialogs.indexOf('bool Confirm('));
assert.deepEqual(Array.from(macCanvas.matchAll(/\((\d{3,4}),\s*(\d{3,4})\)/g),m=>m[1]+'x'+m[2]),presets);
assert.deepEqual(winCanvas.match(/\b\d{3,4}x\d{3,4}\b/g),presets);
for(const label of ['画布尺寸','自定义','交换宽高']){
  assert([macCanvas,winCanvas,editor].every(s=>s.includes(label)),label);
}
assert(!windows.includes('registerRoot'));
console.log('PASS macOS and Windows first-launch content and primary actions match');

// Only an explicit reopen may create another editor, even when focus fails.
const focus = fs.readFileSync(new URL('macos/EditorFocus.swift',root),'utf8');
const resume = mac.slice(mac.indexOf('func resumeEditor('),mac.indexOf('private func returnToEditor('));
assert.match(resume,/guard reopen else \{returnToEditor\(/);
assert.match(resume,/if let data = response\?\.0[\s\S]*show\(u,worker:worker\)/);
assert.match(mac,/worker\.studio\s*\{\s*returnToEditor\(/);
const macFocus=mac.slice(mac.indexOf('private func returnToEditor('),mac.indexOf('func inspect(_ folder:'));
const windowsFocus=windows.slice(windows.indexOf('var handle=await Task.Run(()=>FindEditor(live.Url));'),windows.indexOf('var plan=await worker.Run("inspect",dir'));
assert.match(macFocus,/editor\.focus\(in:app\)/);
assert.doesNotMatch(macFocus+focus,/\.open\(|\bshow\(|\.launch\(|\.openApplication\(/);
assert.match(fs.readFileSync(new URL('macos/Info.plist',root),'utf8'),/NSAppleEventsUsageDescription/);
assert.match(windowsFocus,/FindEditor\(live.Url/);
assert.doesNotMatch(windowsFocus,/ShowStudio\(|Process\.Start\(/);
for(const source of [mac,windows])assert.ok(source.includes('"重新打开编辑器", "Reopen editor"'));
console.log('PASS macOS and Windows separate focus from explicit reopen');
