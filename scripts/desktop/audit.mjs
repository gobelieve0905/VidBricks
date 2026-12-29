import {adGuides} from '../../src/video-guide.mjs';
import {testTag} from './test-package.mjs';
import {legacyEngine} from '../../src/legacy-identity.mjs';
// Audit an extracted desktop build against its standalone distribution files.
// Use only archives produced by this workspace. The npm CLI may be hoisted
// differently in the independently installed template.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {sha,platforms} from './distribution.mjs';

const repo=path.resolve(import.meta.dirname,'../..');
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const own=json(path.join(repo,'package.json'));
const legacy=new RegExp(String.raw`^(?:${legacyEngine}$|@${legacyEngine}(?:/|$))`,'i');
const request=new RegExp(String.raw`(?:^|npm:|/)(?:${legacyEngine}(?=@|/|$)|@${legacyEngine}/)`,'i');
const executable=new RegExp(String.raw`(?:\bfrom\s*|\b(?:import|require)(?:\.resolve)?\s*\(?\s*|\b(?:execFile|execFileSync|spawn|spawnSync)\s*\(\s*)['"\x60](?:${legacyEngine}(?:['"\x60/])|@${legacyEngine}/)`);
const unwanted=new RegExp(String.raw`(?:^|/)(?:qa|scripts/p0|docs/vidbricks\.local|\.git|\.env|\.pi|\.(?:vidbricks|${legacyEngine}-agent)-[^/]*|credentials\.json|auth\.json|node_modules/(?:${legacyEngine}|@${legacyEngine}))(?:$|/)|(?:^|/)${legacyEngine}[-_]compositor`,'i');
const normalized=name=>name.replaceAll('\\','/');
const read=file=>fs.readFileSync(file);
const digest=file=>sha(read(file));
const win=process.platform==='win32';

function checkRequests(file,items) {
  for(const [name,value] of Object.entries(items??{})){
    assert(!legacy.test(name)&&!request.test(name)&&!request.test(String(value)),file+' '+name);
    if(value&&typeof value==='object')checkRequests(file+' '+name,value);
  }
}

function checkPackage(file,pkg) {
  assert(!legacy.test(pkg.name),file);
  for(const key of ['dependencies','devDependencies','optionalDependencies','peerDependencies','overrides','resolutions']){
    checkRequests(file+' '+key,pkg[key]);
  }
  for(const name of pkg.bundledDependencies||pkg.bundleDependencies||[])assert(!legacy.test(name),file);
  if(pkg.resolved)assert(!request.test(pkg.resolved),file+' '+pkg.resolved);
  for(const cmd of Object.values(pkg.scripts??{}))
    assert(!new RegExp(String.raw`(?:^|[\s/])(?:npx\s+)?(?:${legacyEngine}(?:$|\s)|@${legacyEngine}/)`).test(cmd),file+' '+cmd);
}

export function checkManifest(file) {
  const content=json(file);
  checkPackage(file,content);
  for(const [name,pkg] of Object.entries(content.packages??{})){
    assert(!legacy.test(name.split('node_modules/').at(-1)),file+' '+name);
    checkPackage(file+' '+name,pkg);
  }
  return Object.keys(content.packages??{}).length;
}

export function examine(base,label,installed=[]) {
  const record={label,files:0,checkedText:0,manifests:0,locked:0,embedded:[],native:[],links:0};
  function visit(dir) {
    for(const item of fs.readdirSync(dir,{withFileTypes:true})){
      const p=path.join(dir,item.name),name=normalized(path.relative(base,p));
      assert(!unwanted.test(name),'发行文件不应包含 '+name);
      if(item.isDirectory()){visit(p);continue;}
      if(item.isSymbolicLink()){
        const relative=path.relative(fs.realpathSync(base),fs.realpathSync(p));
        assert(!relative.startsWith('..')&&!path.isAbsolute(relative),'越界链接 '+name);
        record.links++;continue;
      }
      assert(item.isFile(),name);
      record.files++;
      if(/(?:^|\/)(?:package\.json|\.?package-lock\.json|dependency-lock\.json|runtime\.lock|render\.lock)$/.test(name)){
        record.locked+=checkManifest(p);record.manifests++;
      }
      if(/\.(?:[cm]?[tj]sx?|map|ps1|cmd|sh|swift|cs)$/.test(name)||['Pi.command','studio-agent'].includes(item.name)){
        let code=fs.readFileSync(p,'utf8');
        // A locally exported MCPB refers to this installation only. It is
        // never a portable release artifact.
        if(label==='Claude'&&name==='server.cjs')for(const location of installed) {
          const literal=JSON.stringify(location);
          assert(code.includes(literal),'插件未指向所选应用');
          code=code.replaceAll(literal,'"installed"');
        }
        assert(!executable.test(code)&&!/(?:vidbricks\.local\/|\/Users\/[^/\s]+\/|scripts\/p0\/|qa\/vidbricks-)/.test(code),name);
        record.checkedText++;
      }
      if(/\.(?:tgz|tar|tar\.gz|zip|mcpb)$/i.test(name))record.embedded.push({name,sha256:digest(p)});
      if(/\.(?:node|dylib|exe|dll|so)$/i.test(name)||/^(node|esbuild|encode-stream|VidBricks)$/.test(item.name))
        record.native.push({name,sha256:digest(p)});
    }
  }
  visit(base);
  return record;
}

// A project may carry a compressed copy of the reviewed offline CLI.
// Compare every entry with the installed template before accepting it.
export function checkOfflineCopy(template,unpacked){
  function entries(root){
    const result=[];
    function walk(dir){
      for(const file of fs.readdirSync(dir,{withFileTypes:true})){
        const name=path.join(dir,file.name),relative=normalized(path.relative(root,name));
        if(file.isDirectory()){result.push([relative,'directory']);walk(name);}
        else if(file.isSymbolicLink())result.push([relative,'link',fs.readlinkSync(name)]);
        else {assert(file.isFile(),name);result.push([relative,'file',digest(name)]);}
      }
    }
    walk(root);
    return result.sort(([a],[b])=>a<b?-1:a>b?1:0);
  }
  assert.deepEqual(fs.readdirSync(unpacked),['node_modules']);
  assert(fs.lstatSync(path.join(unpacked,'node_modules')).isDirectory());
  assert.deepEqual(entries(path.join(unpacked,'node_modules')),entries(template));
}

if(import.meta.main) {
  const [resources,release,out,...projects]=process.argv.slice(2).map(p=>path.resolve(p));
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-audit-'));
  const source=fs.realpathSync(path.join(resources,'agent'));
  const deployed=path.join(resources,'standard/node_modules',own.name);
  const archive=path.join(release,own.name+'-'+own.version+'.tgz');
  const expected=digest(archive);
  const report={version:own.version,testTag:json(path.join(source,'package.json')).vidbricksTestTag,sha256:expected,items:[],legacy:0};
  function check(root,label,project=false) {
    const entry=examine(root,label,[process.execPath,path.join(source,'bin.mjs')]);
    for(const nested of entry.embedded){
      if(project&&nested.name==='node_modules/vidbricks/runtime.tar.gz'){
        const loader=fs.readFileSync(path.join(resources,'project-cli.mjs'),'utf8');
        assert.equal(fs.readFileSync(path.join(root,'node_modules/vidbricks/bin.mjs'),'utf8'),
          loader.replace('__RUNTIME_SHA256__',nested.sha256));
        const copy=extract(path.join(root,nested.name),'Offline CLI');
        checkOfflineCopy(path.dirname(deployed),copy.dir);
      }else assert.equal(nested.sha256,expected,'未知的嵌套发行包 '+nested.name);
    }
    report.items.push(entry);
    return entry;
  }
  function extract(file,label) {
    const dir=fs.mkdtempSync(path.join(temp,'unpack-'));
    const input='input'+path.extname(file);
    fs.copyFileSync(file,path.join(dir,input));
    execFileSync(win?'tar.exe':'/usr/bin/tar',['-xf',input],{cwd:dir});
    fs.unlinkSync(path.join(dir,input));
    return {dir,record:check(dir,label)};
  }
  try {
    assert.equal(report.testTag,testTag());
    const template=json(path.join(resources,'standard/vidbricks-project.json'));
    assert(template.compositions.length>0&&template.compositions.every(scene=>scene.objects.length===0),'标准工程应从空场景开始');
    const cliVersion=execFileSync(process.execPath,[path.join(source,'bin.mjs'),'--version'],{encoding:'utf8'}).trim();
    assert.equal(cliVersion,'VidBricks '+own.version+(report.testTag?'-'+report.testTag:''));
    report.sourceLocks={};
    for(const name of ['package-lock.json','starter/dependency-lock.json','runtime/package-lock.json','scripts/render/package-lock.json'])
      report.sourceLocks[name]=checkManifest(path.join(repo,name));
    const desktop=check(resources,'desktop');
    assert.equal(desktop.embedded.length,2);
    if(fs.existsSync(path.join(resources,'runtime/node.exe'))) {
      assert.equal(desktop.links,0,'Windows archives should not depend on symlink privileges');
      const binaries=new Map(desktop.native.filter(f=>/\.(?:exe|dll|node|so|dylib)$/i.test(f.name)).map(f=>[f.name,f.sha256]));
      const tools=['agent','standard'].map(name=>name+'/node_modules/@esbuild/win32-x64/esbuild.exe');
      assert.deepEqual([...binaries.keys()].sort(),[
        'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','VidBricks.exe',
        'WebView2Loader.dll','runtime/node.exe',...tools
      ].sort());
      assert.equal(binaries.get('runtime/node.exe'),platforms['win-x64'].node);
      for(const name of tools)assert.equal(binaries.get(name),'ec02ee9b14ab332416fedd10614dfb80eed5304d94f67745067c011934a8c3c3');
      assert(fs.statSync(path.join(resources,'standard/node_modules/.bin/vidbricks.cmd')).isFile());
    }
    const cli=extract(archive,'CLI');
    const extracted=path.join(cli.dir,'package');
    // Compare each file to both installed CLI copies, including all assets.
    for(const name of fs.readdirSync(extracted,{recursive:true})) {
      const file=path.join(extracted,name);
      if(!fs.statSync(file).isFile())continue;
      for(const root of [source,deployed])assert.equal(digest(path.join(root,name)),digest(file),name);
    }
    const skill=extract(path.join(release,'VidBricks-Skill-v'+own.version+'.zip'),'Skill');
    assert.equal(skill.record.embedded.length,1);
    const skillRoot=path.join(skill.dir,fs.readdirSync(skill.dir)[0],'skills/vidbricks');
    for(const file of Object.values(adGuides))
      assert.equal(digest(path.resolve(skillRoot,'../..',file)),digest(path.join(source,file)),file);
    assert.equal(digest(path.join(skillRoot,'SKILL.md')),digest(path.join(source,'skills/vidbricks/SKILL.md')));
    for(const file of fs.readdirSync(path.join(source,'skills/vidbricks/references')))
      assert.equal(digest(path.join(skillRoot,'references',file)),digest(path.join(source,'skills/vidbricks/references',file)));
    // Open the actual ZIP scaffold with the shipped desktop code on both
    // platforms. No project dependencies or network access are required.
    const project=path.join(skillRoot,'assets/project');
    const plan=path.join(project,'vidbricks-project.json');
    const manifest=json(plan);
    assert.equal(manifest.runtimeVersion,1);
    const scene=manifest.compositions[0];
    // Exercise the blank scaffold and an actual editable layer from the
    // bundled authoring guide. No sample content is required at startup.
    assert.equal(scene.objects.length,0);
    const guide=fs.readFileSync(path.join(skillRoot,'references/authoring.md'),'utf8');
    const sample=[...guide.matchAll(/```json\s+([^]*?)```/g)].map(m=>JSON.parse(m[1])).find(s=>s.runtimeVersion===1&&s.compositions);
    const title=sample.compositions[0].objects.find(item=>item.component==='Title');
    manifest.componentVersions.Title=sample.componentVersions.Title;
    scene.objects.push({...title,pivot:[scene.width/2,scene.height/2],size:[scene.width*0.8,64],content:{...title.content,text:'导入验收'}});
    fs.writeFileSync(plan,JSON.stringify(manifest));
    const imported=JSON.parse(execFileSync(process.execPath,[path.join(resources,'workspace.mjs'),'inspect',project],{encoding:'utf8'}));
    assert.deepEqual(imported,{composition:scene.id,editable:true,install:false,migrate:false,
      layers:manifest.compositions.reduce((sum,c)=>sum+c.objects.length,0)});
    execFileSync(process.execPath,[path.join(source,'bin.mjs'),'check','--edits'],{cwd:project});
    const codex=extract(path.join(release,'VidBricks-Codex.zip'),'Codex');
    for(const name of ['.mcp.json','.codex-plugin/plugin.json','start.mjs','skills/studio-editor/SKILL.md'])
      assert.equal(digest(path.join(codex.dir,name)),digest(path.join(source,'plugins',own.name,name)),name);
    const {claudeBundle}=await import(pathToFileURL(path.join(source,'src/client-plugins.mjs')).href);
    const claude=extract(claudeBundle(temp),'Claude');
    assert.equal(json(path.join(claude.dir,'manifest.json')).version,own.version);
    for(const folder of projects)check(folder,path.basename(folder),true);
    fs.mkdirSync(path.dirname(out),{recursive:true});
    fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');
    console.table(report.items.map(({label,files,manifests,checkedText,locked,embedded})=>
      ({label,files,manifests,checkedText,locked,embedded:embedded.length})));
  } finally {fs.rmSync(temp,{recursive:true,force:true,maxRetries:4});}
}
