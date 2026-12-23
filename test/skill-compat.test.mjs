import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {inspect} from '../macos/workspace.mjs';
import {checkDesktopProject,migrateProject,scanProject} from '../src/migration.mjs';
import {legacyPlan,legacyRefine} from '../src/legacy-identity.mjs';
import {openProject,saveProject} from '../runtime/src/project.mjs';
import {schema} from '../runtime/src/schema.mjs';
import {prepare} from '../runtime/host.mjs';

const repo=path.resolve(import.meta.dirname,'..');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
function temporary(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'VidBricks 兼容 '));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  return dir;
}

test('Skill 文档中的原生清单可直接打开、精修并重开，不依赖工程内 CLI 版本',async t=>{
  const root=temporary(t);
  const guide=fs.readFileSync(path.join(repo,'skills/vidbricks/references/authoring.md'),'utf8');
  const manifest=[...guide.matchAll(/```json\s+([^]*?)```/g)].map(m=>JSON.parse(m[1])).find(s=>s.runtimeVersion===1&&s.compositions);
  assert(manifest,'原生清单示例缺失');
  fs.writeFileSync(path.join(root,'vidbricks-project.json'),JSON.stringify(manifest));
  fs.writeFileSync(path.join(root,'vidbricks-refine.json'),'{"positions":{},"landings":{}}');
  fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({dependencies:{vidbricks:'file:vendor/vidbricks-0.5.1.tgz'}}));
  assert.equal(inspect(root).migrate,false);
  assert.equal(checkDesktopProject(root,{edits:true}).count,1);
  const registry=schema(manifest);
  const {revision,values}=openProject(root,registry);
  values.content={title:{text:'重开后保留'}};
  saveProject(root,registry,{revision,values});
  assert.equal(inspect(root).editable,true);
  assert.deepEqual((await prepare({directory:root})).job.values,values);
  manifest.runtimeVersion=99;
  fs.writeFileSync(path.join(root,'vidbricks-project.json'),JSON.stringify(manifest));
  assert.throws(()=>inspect(root),/未知运行时/);
  assert.throws(()=>checkDesktopProject(root),/未知运行时/);
});

test('Skill CLI 和工程库同时拦截桌面不支持的画面依赖',t=>{
  const root=temporary(t);
  fs.cpSync(path.join(repo,'starter'),root,{recursive:true,filter:source=>path.basename(source)!=='.vidbricks'});
  fs.appendFileSync(path.join(root,'src/art.tsx'),"\nexport const lazy=()=>import('./components/Ribbon');\n");
  assert.throws(()=>inspect(root),/动态导入/);
  const check=spawnSync(process.execPath,[path.join(repo,'bin.mjs'),'check','--edits'],{cwd:root,encoding:'utf8'});
  assert.equal(check.status,1);
  assert.match(check.stderr,/动态导入/);
});

// Read the actual released templates. The release workflow checks out all
// tags on both platforms. Source archives can still run the tests above.
test('历次发布的分层样板均可导入、保存、重开，迁移不改原件',async t=>{
  const tags=spawnSync('git',['tag','--list','v*'],{cwd:repo,encoding:'utf8'});
  const releases=(tags.stdout??'').split(/\r?\n/).filter(tag=>/^v\d+\.\d+\.\d+$/.test(tag));
  if(process.env.VIDBRICKS_REQUIRE_HISTORY){
    for(const tag of ['v0.3.4','v0.3.5','v0.3.6','v0.4.0','v0.4.1','v0.4.2','v0.5.0','v0.5.1'])
      assert.ok(releases.includes(tag),tag);
  }else if(!releases.length)return t.skip('本地没有历史标签');
  for(const tag of releases)await t.test(tag,async t=>{
    const dir=temporary(t),source=path.join(dir,'starter'),release=path.join(dir,'local.tgz');
    const archive=execFileSync('git',['archive','--format=tar',tag,'starter'],{cwd:repo});
    execFileSync(process.platform==='win32'?'tar.exe':'tar',['-xf','-'],{cwd:dir,input:archive});
    fs.writeFileSync(release,'unused offline package');
    const legacy=fs.existsSync(path.join(source,legacyPlan));
    const original=read(path.join(source,legacy?legacyPlan:'vidbricks-project.json'));
    const first=original.compositions[0];
    const title=first.objects.find(n=>n.component==='Title');
    const refine=path.join(source,legacy?legacyRefine:'vidbricks-refine.json');
    const edits=read(refine);
    edits.positions[title.id]=[12,6];
    (edits.content??={})[title.id]={text:'历史精修'};
    fs.writeFileSync(refine,JSON.stringify(edits));
    const before=scanProject(source);
    const migrate=tag.startsWith('v0.3.')||tag.startsWith('v0.4.')||tag==='v0.5.0';
    assert.equal(inspect(source).migrate,migrate);
    const root=migrate?path.join(dir,'转换副本'):source;
    if(migrate){
      assert.equal((await migrateProject(source,root,{release})).status,'converted');
      assert.deepEqual(scanProject(source),before);
      assert.deepEqual(fs.readFileSync(path.join(root,'vidbricks-refine.json')),fs.readFileSync(refine));
    }
    assert.equal(inspect(root).migrate,false);
    assert.ok(checkDesktopProject(root,{edits:true}).count>=first.objects.length);
    const manifest=read(path.join(root,'vidbricks-project.json'));
    const scene=manifest.compositions[0];
    assert.deepEqual(scene.objects.map(n=>n.id),before.compositions[0].ids);
    if(migrate){
      const tile=scene.objects.find(n=>n.id==='cards:a:tile');
      assert.equal(tile.eventId,'cards:highlight');
      assert.deepEqual(tile.size,[52,46]);
      assert.equal(tile.props.tint,'#ffc45e');
    }
    const registry=schema(manifest);
    const {revision,values}=openProject(root,registry);
    assert.deepEqual(values,edits);
    values.positions[title.id]=[2,-3];
    saveProject(root,registry,{revision,values});
    assert.equal(inspect(root).editable,true);
    const {job}=await prepare({directory:root});
    assert.deepEqual(job.values,values);
    assert.equal(job.scene.fps,first.fps??30);
    assert.equal(job.scene.duration,first.duration??first.timing.duration);
    if(tag==='v0.4.1'){
      fs.appendFileSync(path.join(source,'src/index.jsx'),'// customized');
      assert.throws(()=>inspect(source),/手写入口/);
    }
  });
});
