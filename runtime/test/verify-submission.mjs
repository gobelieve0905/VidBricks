// Run with a standalone headless shell. No real submissions or external requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import {unpack} from '../src/resource-package.mjs';

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-submit-'));
process.env.VIDBRICKS_HOME=path.join(tmp,'home');
const {startEditor}=await import('../editor.mjs');
const directory=path.join(tmp,'sample');
const original=globalThis.fetch,posts=[];
let browser,editor;
try{
  fs.cpSync('starter',directory,{recursive:true});
  globalThis.fetch=async (url,opts)=>{
    assert.equal(url,'https://vidbrickslibrary.gobelievehub.top/api/v1/submissions');
    const body=JSON.parse(opts.body);
    assert.equal(body.confirmed,true);
    assert.equal(body.ext,'vbeffect');
    assert(unpack(Buffer.from(body.bytes,'base64')).items[0].effect);
    posts.push(body);
    return Response.json({ticket:'local-test'});
  };
  editor=await startEditor({directory});
  browser=await puppeteer.launch({executablePath:process.env.VIDBRICKS_SHELL,headless:'shell'});
  const page=await browser.newPage();
  await page.setViewport({width:1400,height:900});
  await page.goto(editor.url);
  await page.waitForSelector('[data-filter=effects]');
  await page.click('[data-filter=effects]');
  await page.waitForSelector('[data-portable=effect]');
  await page.click('[data-portable=effect]',{button:'right'});
  const entry='#resourceExport footer button:first-of-type';
  await page.waitForSelector(entry);
  await page.click(entry);
  const form='#librarySubmission ';
  const license=form+'[name=license]';
  assert.equal(await page.$eval(license,n=>n.value),'MIT');
  await page.click(form+'input[type=checkbox]');
  await page.focus(license);
  await page.keyboard.type('CC0-1.0');
  assert.equal(await page.$eval(form+'input[type=checkbox]',n=>n.checked),false);
  for(const field of ['author','source'])await page.type(form+'[name='+field+']','local test');
  await page.click(form+'button.primary');
  assert.equal(posts.length,0);
  await page.click(form+'input[type=checkbox]');
  await page.click(form+'button.primary');
  await page.waitForFunction(()=>document.querySelector('#librarySubmission output').textContent.includes('local-test'));
  assert.equal(posts.length,1);
  assert.equal(posts[0].license,'CC0-1.0');
  assert(!posts[0].manifest&&!posts[0].doc);
  console.log('export submission verified');
}finally{
  await browser?.close();await editor?.close();globalThis.fetch=original;
  fs.rmSync(tmp,{recursive:true,force:true});
}
