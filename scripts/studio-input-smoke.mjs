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
  assert.deepEqual(errors, []);
  console.log('PASS Studio chat and refinement input, Pi detection, focus and draft preservation');
} finally {
  clearTimeout(timer);
  await browser?.close();
  if (child.connected) child.disconnect();
  await closed;
  execFileSync(process.execPath, [cli, 'stop'], {env,cwd,stdio:'ignore'});
  fs.rmSync(temp,{recursive:true,force:true});
}
