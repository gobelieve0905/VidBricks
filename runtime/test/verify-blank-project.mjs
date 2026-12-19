import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {startEditor} from '../editor.mjs';
import {withPage} from '../../scripts/render/browser.mjs';
import {checkDesktopProject} from '../../src/migration.mjs';

const repo=path.resolve(import.meta.dirname,'../..');
const out=fs.mkdtempSync(path.join(os.tmpdir(),'vb-blank-'));
process.env.VIDBRICKS_HOME=out;
const directory=path.join(out,'project');
try {
  const archive=execFileSync('npm',['pack','--silent','--ignore-scripts','--pack-destination',out],{cwd:repo,encoding:'utf8'}).trim();
  const release=path.join(out,archive);
  execFileSync('tar',['-xzf',release,'-C',out]);
  assert(!fs.existsSync(path.join(out,'package/starter/public')));
  execFileSync(process.execPath,[path.join(out,'package/bin.mjs'),'init',directory,'--package',release]);
  for(const dir of ['public','src'])assert.deepEqual(fs.readdirSync(path.join(directory,dir)),[]);
  const scene=()=>JSON.parse(fs.readFileSync(path.join(directory,'vidbricks-project.json'),'utf8')).compositions[0];
  assert.deepEqual(scene().objects,[]);
  assert.deepEqual(scene().timing.events,[]);
  checkDesktopProject(directory);
  const editor=await startEditor({directory});
  try {
    await withPage({script:'window.seekFrame=async()=>{}',job:{scene:{width:1470,height:810}}},async({page})=>{
      page.setDefaultTimeout(5000);
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      try {
        await page.goto(editor.url);
        await page.waitForFunction(()=>window.vidbricks);
        assert.equal(await page.evaluate(()=>window.vidbricks.sequences().length),0);
        await page.click('#filters [data-filter=texts]');
        await page.click('#insertText');
        await page.waitForFunction(()=>window.vidbricks.sequences().length===1);
        await page.click('#save');
        await page.waitForFunction(()=>document.querySelector('#status').textContent==='已保存');
        await page.reload();
        await page.waitForFunction(()=>window.vidbricks?.sequences().length===1);
      }finally{assert.deepEqual(errors,[]);}
    });
    assert.equal(scene().objects.length,1);
    checkDesktopProject(directory);
  }finally{await editor.close();}
  console.log('PASS blank project');
}finally{fs.rmSync(out,{recursive:true,force:true});}
