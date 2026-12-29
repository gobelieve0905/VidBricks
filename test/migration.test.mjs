import {legacyEngine,legacyRefine} from '../src/legacy-identity.mjs';
import {copyLegacyFixture} from '../runtime/test/legacy-fixture.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scanProject,migrateProject} from '../src/migration.mjs';
import {prepare} from '../runtime/host.mjs';

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'VidBricks 迁移 '));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root=path.join(dir,'原件'),copy=path.join(dir,'副本'),release=path.join(dir,'package.tgz');
  copyLegacyFixture(root);
  fs.writeFileSync(release,'placeholder');
  fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({scripts:{preinstall:'exit 1'},dependencies:{[legacyEngine]:'4'}}));
  return {dir,root,copy,options:{release}};
}
test('offline scan and copy keep original bytes and never reuse legacy packages or install scripts',async t=>{
  const {root,copy,options}=fixture(t);
  const before=scanProject(root);
  assert.equal(before.status,'convertible');
  assert.equal(before.dependencies[0].legacy,true);
  await assert.rejects(migrateProject(root,path.join(root,'child'),options),/独立目录/);
  const result=await migrateProject(root,copy,options);
  assert.equal(result.refinement,before.files['vidbricks-refine.json']);
  assert.deepEqual(scanProject(root),before);
  assert.equal(scanProject(copy).status,'current');
  assert.equal((await migrateProject(copy,root,options)).status,'current');
  await assert.rejects(migrateProject(root,copy,options),/独立目录/);
  const pkg=JSON.parse(fs.readFileSync(path.join(copy,'package.json')));
  assert.deepEqual(Object.keys(pkg.dependencies),['vidbricks']);
  assert(!pkg.scripts.preinstall);
  const one=await prepare({directory:copy}),two=await prepare({directory:copy});
  assert.deepEqual(one.job,two.job);
  assert.equal(one.job.scene.duration,90);
});

test('migration preserves the optional decomposition sidecar without making it a core import requirement',async t=>{
  const {root,copy,options}=fixture(t);
  const sidecar='{"schemaVersion":1,"task":"video-decomposition","status":"partial"}\n';
  fs.writeFileSync(path.join(root,'vidbricks-decomposition.json'),sidecar);
  const before=scanProject(root);
  const result=await migrateProject(root,copy,options);
  assert.equal(result.decompositionMetadata.status,'copied');
  assert.equal(result.decompositionMetadata.digest.length,64);
  assert.equal(fs.readFileSync(path.join(copy,'vidbricks-decomposition.json'),'utf8'),sidecar);
  assert.deepEqual(scanProject(root),before);
  assert.equal(scanProject(copy).status,'current');
  const report=JSON.parse(fs.readFileSync(path.join(copy,'migration-report.json'),'utf8'));
  assert.deepEqual(report.decompositionMetadata,result.decompositionMetadata);
});

test('invalid optional decomposition metadata is copied as-is and does not block migration',async t=>{
  const {root,copy,options}=fixture(t);
  const sidecar='{ this is retained for later repair }\n';
  fs.writeFileSync(path.join(root,'vidbricks-decomposition.json'),sidecar);
  const result=await migrateProject(root,copy,options);
  assert.equal(result.decompositionMetadata.status,'copied');
  assert.equal(fs.readFileSync(path.join(copy,'vidbricks-decomposition.json'),'utf8'),sidecar);
  assert.equal(scanProject(copy).status,'current');
});

test('hand-drawn JSX can use nested TSX and static asset helpers without loading the old engine',async t=>{
  const {root,copy,options}=fixture(t);
  const art=path.join(root,'src/art.jsx');
  fs.writeFileSync(art,"import {Label} from './label';\n"+fs.readFileSync(art,'utf8').replace(/Title: .*\n.*\n/,'Title: Label,\n'));
  fs.writeFileSync(path.join(root,'src/label.tsx'),'export const Label=({text}:{text:string})=><span>{text}</span>');
  const result=await migrateProject(root,copy,options);
  assert.equal(result.kind,'drawing');
  assert(result.files['src/label.tsx']);
  assert(!fs.readFileSync(path.join(copy,'src/art.jsx'),'utf8').includes("from '"+legacyEngine+"'"));
  assert((await prepare({directory:copy})).inputs.includes('drawing:src/label.tsx'));
});
test('the scanner lists unresolved dependencies and missing media, never executes drawings',async t=>{
  const {root,copy,options}=fixture(t);
  fs.appendFileSync(path.join(root,'src/art.jsx'),"\nimport './effect';");
  fs.writeFileSync(path.join(root,'src/effect.tsx'),"import {useCurrentFrame as frame} from '"+legacyEngine+"'; import 'unknown'; throw Error('script ran');");
  fs.rmSync(path.join(root,'public/artwork/night.svg'));
  const report=scanProject(root);
  assert.equal(report.status,'blocked');
  assert(report.issues.some(i=>i.file==='src/effect.tsx'&&i.message.includes('useCurrentFrame')));
  assert(report.issues.some(i=>i.object==='scene:artwork'));
  await assert.rejects(migrateProject(root,copy,options),/unknown/);
  assert(!fs.existsSync(copy));
  assert(!JSON.stringify(report).includes('script ran'));
});
test('changes to a standard entry, version or Stage never get silently overwritten',t=>{
  const {root}=fixture(t);
  fs.appendFileSync(path.join(root,'src/Stage.jsx'),'// edited');
  fs.appendFileSync(path.join(root,'src/index.jsx'),'// edited');
  const report=scanProject(root);
  assert.equal(report.status,'blocked');
  assert(report.issues.some(i=>i.message.includes('入口')));
  assert(report.issues.some(i=>i.message.includes('Stage')));
  assert(report.imports.some(i=>i.file==='src/Stage.jsx'));
  const file=path.join(root,'vidbricks-project.json');
  const p=JSON.parse(fs.readFileSync(file));
  fs.writeFileSync(file,JSON.stringify({...p,runtimeVersion:83}));
  assert.match(scanProject(root).issues[0].message,/版本/);
});

test('migration rejects links in subfolders and never publishes a changing source',async t=>{
  const {root,copy,options}=fixture(t);
  const link=path.join(root,'public','linked');
  fs.symlinkSync(path.join(root,'src'),link,process.platform==='win32'?'junction':'dir');
  await assert.rejects(migrateProject(root,copy,options),/符号链接/);
  assert(!fs.existsSync(copy));
  fs.unlinkSync(link);
  await assert.rejects(migrateProject(root,copy,{npm:async(args,cwd,env)=>{
    const pkg=JSON.parse(fs.readFileSync(path.join(cwd,'package.json')));
    fs.writeFileSync(path.join(env.npm_config_pack_destination,pkg.name+'-'+pkg.version+'.tgz'),'package');
    fs.appendFileSync(path.join(root,'vidbricks-refine.json'),'\n');
  }}),/原件变化/);
  assert(!fs.existsSync(copy));
});

test('a matching Canvas entry name cannot bypass source verification',t=>{
  const {root}=fixture(t);
  const file=path.join(root,'vidbricks-project.json');
  const manifest=JSON.parse(fs.readFileSync(file));
  manifest.entry=legacyEngine+'/level1/index.jsx';
  manifest.publicDir=legacyEngine+'/public';
  manifest.compositions=manifest.compositions.slice(0,1);
  Object.assign(manifest.compositions[0],{id:'BubbleWordDropLevel1',layerEntry:legacyEngine+'/level1/Video.jsx'});
  fs.mkdirSync(path.join(root,manifest.publicDir),{recursive:true});
  fs.mkdirSync(path.dirname(path.join(root,manifest.entry)),{recursive:true});
  fs.writeFileSync(path.join(root,manifest.entry),'throw Error("untrusted")');
  fs.writeFileSync(file,JSON.stringify(manifest));
  const result=scanProject(root);
  assert.equal(result.status,'blocked');
  assert.equal(result.kind,'legacy-canvas');
  assert.match(result.issues.at(-1).message,/缺少文件/);
});

test('reviewed Canvas project preserves edits and renders from a separate copy',
  {skip:!process.env.VIDBRICKS_LEVEL_FIXTURE},async t=>{
    const {copy,options}=fixture(t);
    const source=path.resolve(process.env.VIDBRICKS_LEVEL_FIXTURE);
    const before=scanProject(source);
    assert.equal(before.kind,'legacy-canvas');
    assert.equal(before.status,'convertible');
    await migrateProject(source,copy,options);
    assert.deepEqual(scanProject(source).files,before.files);
    const after=scanProject(copy);
    assert.equal(after.status,'current');
    assert.deepEqual(after.compositions[0].ids,before.compositions[0].ids);
    assert.equal(after.files['vidbricks-refine.json'],before.files[legacyRefine]??before.files['vidbricks-refine.json']);
    const {still}=await import('../runtime/host.mjs');
    const snapshot=await prepare({directory:copy,mode:'export'});
    assert.deepEqual(snapshot.job.manifest.resources.components.LetterBubble.assets,['level1/bubble.png']);
    assert.ok((await still(snapshot,380)).length>1000);
    assert.match(snapshot.script,/staticBase:/);
    const painter=path.join(copy,'src/paintFrame.js');
    fs.appendFileSync(painter,'\n// customized painter\n');
    assert.doesNotMatch((await prepare({directory:copy})).script,/staticBase:/);
  });
