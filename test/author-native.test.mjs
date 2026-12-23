import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {nativeCapabilities,runNative} from '../src/author-native.mjs';

const available=nativeCapabilities();
const python={skip:!available.includes('python')};
const media={skip:!available.includes('ffmpeg')||!available.includes('ffprobe')};

function workspace(t){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vb-native-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3}));
  const root=path.join(tmp,process.platform==='win32'?'授权 “副本” (2)':'授权 "副本" (2)');
  for(const name of ['work','assets','project'])fs.mkdirSync(path.join(root,name),{recursive:true});
  fs.writeFileSync(path.join(tmp,'outside'),'outside');
  fs.writeFileSync(path.join(root,'assets','input'),'授权素材');
  fs.writeFileSync(path.join(root,'project','input'),'{"fps":30}');
  return root;
}
test('未支持的平台与未知运行时不可执行，不按传入命令或 PATH 查找替代品',async t=>{
  if(process.platform!=='darwin')assert.deepEqual(available,[]);
  const root=workspace(t);
  for(const language of ['sh','/bin/echo','node','__proto__',...['python','ffmpeg','ffprobe'].filter(v=>!available.includes(v))])
    await assert.rejects(runNative({root,language,source:'print(42)'}),/没有可隔离/);
});

test('本机 Python 在空环境读取授权副本，参数原样传递，只能写 work',python,async t=>{
  const root=workspace(t);
  const args=['--help','a b','中文','$(touch work/unexpected)'];
  const result=await runNative({root,language:'python',args,source:`
import sys,os,json,math,resource
from pathlib import Path
assert not os.environ
assert sys.flags.isolated and sys.flags.no_site and sys.flags.dont_write_bytecode
assert resource.getrlimit(resource.RLIMIT_FSIZE)[1]==64*1024*1024
assert resource.getrlimit(resource.RLIMIT_CPU)[1]<=30
src=Path("assets/input").read_text()
fps=json.loads(Path("project/input").read_text())["fps"]
Path("work/results").mkdir()
Path("work/results/result.txt").write_text(src+str(fps))
print(json.dumps(sys.argv[1:]))
print(os.getcwd(),file=sys.stderr)
`});
  assert.equal(result.code,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),args);
  assert.equal(result.stderr.trim(),'[workspace]');
  assert.equal(fs.readFileSync(path.join(root,'work/results/result.txt'),'utf8'),'授权素材30');
  assert.deepEqual(fs.readdirSync(path.join(root,'work')),['results']);
});

test('Python 无权访问其他文件、改输入、建链接、打开网络、派生或替换进程',python,async t=>{
  const root=workspace(t);
  const result=await runNative({root,language:'python',source:`
import os,sys,subprocess,socket
def denied(label,method):
    try: method()
    except PermissionError: return
    raise AssertionError(label)
denied("outside",lambda:open("../outside"))
denied("input",lambda:open("assets/input","w"))
denied("project",lambda:os.unlink("project/input"))
denied("create",lambda:open("assets/new","w"))
denied("parent",lambda:open("../unauthorized","w"))
denied("link",lambda:os.link("assets/input","work/hard"))
denied("symlink",lambda:os.symlink("../project/input","work/symbolic"))
denied("network",lambda:socket.create_connection(("127.0.0.1",1),timeout=0.1))
denied("subprocess",lambda:subprocess.run(["/bin/echo","unexpected"]))
denied("exec",lambda:os.execve(sys.executable,[sys.executable,"-I","-S","-c","print('unexpected')"],{}))
print("denied")
`});
  assert.equal(result.code,0,result.stderr);
  assert.equal(result.stdout.trim(),'denied');
  assert.equal(fs.readFileSync(path.join(root,'assets/input'),'utf8'),'授权素材');
  assert.equal(fs.readFileSync(path.join(root,'project/input'),'utf8'),'{"fps":30}');
  assert.deepEqual(fs.readdirSync(path.join(root,'work')),[]);
});

test('拒绝替换工作目录、子目录符号链接或预置外部硬链接',python,async t=>{
  const root=workspace(t);
  const run=()=>runNative({root,language:'python',source:'print("unexpected")'});
  const work=path.join(root,'work'),file=path.join(work,'alias');
  fs.linkSync(path.join(root,'../outside'),file);
  await assert.rejects(run(),/普通文件/);
  fs.unlinkSync(file);
  fs.symlinkSync(path.dirname(root),file);
  await assert.rejects(run(),/普通文件/);
  fs.unlinkSync(file);
  fs.rmdirSync(work);
  fs.symlinkSync(path.dirname(root),work);
  await assert.rejects(run(),/独立/);
});

test('子进程尚未正常退出时限制过量输出文件',python,async t=>{
  const root=workspace(t);
  await assert.rejects(runNative({root,language:'python',source:`
import time
for i in range(2049):
    open("work/f"+str(i),"wb").close()
time.sleep(10)
`}),/文件过多/);
});

test('运行中检查总量、终端输出和取消，不遗留脚本进程',python,async t=>{
  const root=workspace(t);
  const run=(source,signal)=>runNative({root,language:'python',source,signal});
  await assert.rejects(run('print("A"*1100000)'),/标准输出/);
  await assert.rejects(run('print(42)',AbortSignal.abort()),{name:'AbortError'});
  const controller=new AbortController();
  const marker=path.join(root,'work/pid');
  const task=run('import os,time;open("work/start","w").write(str(os.getpid()));os.rename("work/start","work/pid");time.sleep(15)',controller.signal);
  const stopped=assert.rejects(task,{name:'AbortError'});
  for(let i=0;i<200&&!fs.existsSync(marker);i++)await wait(20);
  controller.abort();
  await stopped;
  const pid=Number(fs.readFileSync(marker,'utf8'));
  assert(pid>0);
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
  await assert.rejects(run(`
import time
for i in range(3):
    with open("work/large"+str(i),"wb") as f:f.truncate(47*1024*1024)
time.sleep(15)
`),/工作目录超出容量/);
});

test('本机 FFmpeg 合成短片并用 ffprobe 读回，禁止覆盖输入和写到工作区外',media,async t=>{
  const root=workspace(t),run=(language,args)=>runNative({root,language,args});
  const make=file=>run('ffmpeg',['-f','lavfi','-i','color=blue:s=124x130:r=6','-frames:v','3','-c:v','mpeg4','-y',file]);
  const created=await make('work/preview.mp4');
  assert.equal(created.code,0,created.stderr);
  const probe=await run('ffprobe',['-of','json','-show_entries','stream=width,height,nb_frames','work/preview.mp4']);
  assert.equal(probe.code,0,probe.stderr);
  const [stream]=JSON.parse(probe.stdout).streams;
  assert.deepEqual([stream.width,stream.height,+stream.nb_frames],[124,130,3]);
  assert.notEqual((await make('../outside.mp4')).code,0);
  assert(!fs.existsSync(path.join(root,'../outside.mp4')));
  fs.copyFileSync(path.join(root,'work/preview.mp4'),path.join(root,'assets/source.mp4'));
  const prior=fs.readFileSync(path.join(root,'assets/source.mp4'));
  assert.notEqual((await make('assets/source.mp4')).code,0);
  assert(prior.equals(fs.readFileSync(path.join(root,'assets/source.mp4'))));
});
