import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {cleanupStaleSession,cleanupStaleSessions,writeSessionMarker,removeSessionMarker} from '../src/session-cleanup.mjs';

test('启动时只清理已经退出进程的会话目录',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vidbricks-cleanup-'));
  try {
    const stale=path.join(root,'stale'),live=path.join(root,'live'),broken=path.join(root,'broken');
    writeSessionMarker(stale,{pid:111});
    writeSessionMarker(live,{pid:222});
    assert.equal(cleanupStaleSessions(root,{isAlive:pid=>pid===222}),1);
    assert.equal(fs.existsSync(stale),false);
    fs.mkdirSync(broken);fs.writeFileSync(path.join(broken,'.session.json'),'损坏的会话标记');
    assert.equal(cleanupStaleSession(broken),true);
    assert.equal(fs.existsSync(broken),false);
    assert.equal(fs.existsSync(live),true);
    removeSessionMarker(live);
    assert.equal(fs.existsSync(path.join(live,'.session.json')),false);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
