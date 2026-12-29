import test from 'node:test';
import assert from 'node:assert/strict';
import {createSessionSupervisor} from '../src/session-supervisor.mjs';

test('会话监督器按逆序幂等关闭并隔离失败资源',async()=>{
  const order=[],supervisor=createSessionSupervisor({timeoutMs:20});
  supervisor.add(()=>order.push('页面'));
  supervisor.add(async()=>{order.push('进程');throw Error('模拟失败');});
  supervisor.add(()=>order.push('目录'));
  await Promise.all([supervisor.close(),supervisor.close()]);
  assert.deepEqual(order,['目录','进程','页面']);
  assert.equal(supervisor.closed,true);
});
