// NODE_PATH=$(npm root -g) node scripts/studio-input-smoke.mjs <disposable, initialized standard project>
// Uses Playwright's bundled Chromium and intercepts AI requests. No model account required.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

const {chromium, expect} = createRequire(import.meta.url)('@playwright/test');

async function checkPanelLayout(page, panel) {
  const placement = panel.getByLabel('面板位置');
  const divider = panel.getByRole('separator', {name:'调整侧栏宽度'});
  const shell = panel.locator('.shell');
  const timeline = page.locator('#agent-layers');
  const viewport = page.viewportSize();
  const drag = async (locator, dx, dy, cancel = false) => {
    const box = await locator.boundingBox();
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, {steps:4});
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
  };
  await expect(timeline).toBeVisible();
  await expect(placement).toHaveValue('right');
  const initial = await shell.boundingBox();
  assert.equal((await timeline.boundingBox()).width, initial.x);
  await drag(divider, -60, 0);
  assert.equal((await shell.boundingBox()).width, initial.width + 60);
  await placement.selectOption('left');
  await divider.press('ArrowRight');
  const left = await shell.boundingBox();
  assert.equal(left.x, 0);
  assert.equal(left.width, initial.width + 70);
  assert.equal((await timeline.boundingBox()).x, left.width);
  await panel.getByLabel('收起面板').click();
  assert.equal((await timeline.boundingBox()).width, viewport.width);
  await panel.locator('.toggle').click();
  assert.deepEqual(await shell.boundingBox(), left);
  await page.setViewportSize({width:900,height:550});
  await expect(placement).toHaveValue('float');
  assert.equal((await timeline.boundingBox()).width, 900);
  await page.setViewportSize(viewport);
  await expect(placement).toHaveValue('left');
  const title = panel.locator('.identity');
  await drag(title, 160, 50, true);
  assert.deepEqual(await shell.boundingBox(), left);
  await drag(title, 160, 50);
  await expect(placement).toHaveValue('float');
  await drag(title, 50, 20);
  const floating = await shell.boundingBox();
  assert.equal(floating.x, 210);
  assert.equal(floating.y, 70);
  await placement.selectOption('right');
  await placement.selectOption('float');
  assert.deepEqual(await shell.boundingBox(), floating);
}

const cwd = path.resolve(process.argv[2]);
const cli = fileURLToPath(new URL('../bin.mjs', import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-input-'));
const server = net.createServer().listen(0, '127.0.0.1');
await once(server, 'listening');
const endpoint = 'http://127.0.0.1:' + server.address().port;
const env = {...process.env, REMOTION_AGENT_HOME: temp, REMOTION_AGENT_PORT: String(server.address().port)};
await new Promise(resolve => server.close(resolve));
const child = spawn(process.execPath, [cli, 'studio', 'src/index.jsx', '--no-open'],
  {env, cwd, stdio: ['ignore', 'pipe', 'inherit', 'ipc']});
const closed = once(child, 'exit');
const timer = setTimeout(() => child.disconnect(), 90000);
let browser;
try {
  let url;
  for await (const line of createInterface({input:child.stdout})) {
    if (line.startsWith('Remotion Agent Studio: ')) {
      url = new URL(line.split(' ').at(-1));
      url.pathname = '/LayeredScene';
      break;
    }
  }
  assert.ok(url);
  browser = await chromium.launch();
  const page = await browser.newPage({viewport:{width:1466, height:715}});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let checks = 0, submissions = 0;
  const selected = {id:'fixture', provider:'local'};
  await page.route(endpoint + '/models', async route => {
    checks++;
    if (checks === 1) return route.fulfill({json:{models:[], source:'未启用 Pi'}});
    if (checks === 2) return route.fulfill({status:500, json:{error:'模拟检测失败'}});
    await new Promise(resolve => setTimeout(resolve, 800));
    return route.fulfill({json:{models:[selected],selected}});
  });
  await page.route(endpoint + '/submit', route => {
    submissions++;
    assert.equal(route.request().postDataJSON().instruction, '输入测试 abc\n下一行');
    return route.fulfill({status:500, json:{error:'模拟发送失败'}});
  });
  await page.goto(url.href);
  const panel = page.locator('#remotion-agent-panel');
  await panel.locator('.toggle').click();
  await expect(panel.locator('.identity strong')).toHaveText('VidBricks');
  await expect(panel.locator('.shell')).toHaveAttribute('aria-label', 'VidBricks');
  if (process.env.VIDBRICKS_PREVIEW === '1') {
    const picker = panel.locator('select.language');
    for (const lang of ['zh', 'en']) {
      await expect(picker).toHaveValue(lang);
      await expect(panel.getByLabel(lang === 'zh' ? 'AI 精修要求' : 'AI edit instructions')).toBeVisible();
      await expect(page.locator('#agent-layers')).toBeVisible();
      await expect(page.getByText(lang === 'zh' ? '文件' : 'File', {exact:true}).first()).toBeVisible();
      await page.screenshot({path:path.join(process.env.RUNNER_TEMP, 'studio-preview-' + lang + '.png'), animations:'disabled'});
      page.once('dialog', dialog => dialog.accept());
      await Promise.all([page.waitForEvent('load', {timeout:15000}), picker.selectOption(lang === 'zh' ? 'en' : 'zh')]);
      await panel.locator('.toggle').click();
    }
    await expect(picker).toHaveValue('zh');
  }
  const refine = panel.getByLabel('AI 精修要求');
  const chat = panel.getByLabel('修改要求', {exact:true});
  const check = panel.getByRole('button', {name:'检测 Pi 与刷新模型'});
  const generate = panel.getByText('生成精修提议', {exact:true});
  const send = panel.getByText('发送给 Pi', {exact:true});
  await refine.click();
  await page.keyboard.insertText('移动标题');
  await page.keyboard.type(' 20px');
  await expect(refine).toHaveValue('移动标题 20px');
  await expect(generate).toBeDisabled();
  await panel.getByText('对话', {exact:true}).click();
  await chat.click();
  await page.keyboard.insertText('输入测试');
  await page.keyboard.type(' abc');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('下一行');
  await checkPanelLayout(page, panel);
  await page.waitForTimeout(1100);
  assert.equal(checks, 0);
  await expect(chat).toHaveValue('输入测试 abc\n下一行');
  await expect(send).toBeDisabled();
  await check.click();
  await expect(panel.locator('.composer [role=status]')).toContainText('未启用 Pi');
  await expect(chat).toBeEditable();
  await expect(send).toBeDisabled();
  await check.click();
  await expect(panel.locator('.shell > .error')).toHaveText('模拟检测失败');
  await expect(chat).toHaveValue('输入测试 abc\n下一行');
  await panel.locator('nav').getByText('精修').click();
  await expect(refine).toHaveValue('移动标题 20px');
  await check.click();
  const loading = panel.getByRole('progressbar', {name:'正在处理请求'});
  await expect(loading).toBeVisible();
  await refine.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('。');
  await expect(generate).toBeEnabled();
  await expect(loading).toBeHidden();
  await expect(refine).toBeFocused();
  await expect(refine).toHaveValue('移动标题 20px。');
  await panel.getByText('对话', {exact:true}).click();
  await expect(send).toBeEnabled();
  assert.equal(submissions, 0);
  await send.click();
  await expect(panel.locator('.shell > .error')).toHaveText('模拟发送失败');
  await expect(chat).toHaveValue('输入测试 abc\n下一行');
  assert.equal(submissions, 1);
  const floating = await panel.locator('.shell').boundingBox();
  await page.reload();
  await panel.locator('.toggle').click();
  assert.deepEqual(await panel.locator('.shell').boundingBox(), floating);
  await panel.getByLabel('面板位置').selectOption('reset');
  await expect(panel.getByLabel('面板位置')).toHaveValue('right');
  assert.deepEqual(errors, []);
  console.log('PASS Studio panel layout, chat and refinement input, Pi detection, focus and draft preservation');
} finally {
  clearTimeout(timer);
  await browser?.close();
  if (child.connected) child.disconnect();
  await closed;
  execFileSync(process.execPath, [cli, 'stop'], {env,cwd,stdio:'ignore'});
  fs.rmSync(temp,{recursive:true,force:true});
}
