// Offline design examples only. No production authorisation or accounting.
import test from 'node:test';
import assert from 'node:assert/strict';

function decision(request, approval) {
  if (request.source === 'local') return 'local';
  if (!request.online || !request.authorized) return 'pause';
  for (const key of ['account','source','provider','model','unit','attachments','cap']) {
    if (!request[key] || request[key] !== approval[key]) return 'pause';
  }
  if (!Number.isSafeInteger(request.high) || !Number.isSafeInteger(request.low) ||
      request.low < 0 || request.low > request.high || !Number.isSafeInteger(request.cap) ||
      request.high > request.cap) return 'pause';
  if (request.source === 'own') return 'external';
  return request.source === 'official' && Number.isSafeInteger(request.available) &&
    request.available >= request.cap ? 'eligible' : 'pause';
}

test('本地工作独立，授权绑定账号、来源、附件和上限',()=>{
  const approved = Object.freeze({account:'A',source:'official',provider:'fixture',model:'M',
    unit:'sample',attachments:'none',cap:10});
  const draft = Object.freeze({...approved,online:true,authorized:true,low:2,high:8,available:10});
  assert.equal(decision(draft,approved),'eligible');
  for (const delta of [{online:false},{authorized:false},{account:'B'},{source:'own'},
    {provider:'other'},{model:'N'},{unit:'other'},{attachments:'image'},{high:11},
    {high:undefined},{cap:20},{available:9}]) {
    assert.equal(decision(Object.freeze({...draft,...delta}),approved),'pause');
  }
  assert.equal(decision({source:'local',online:false,authorized:false}),'local');
  const own = {...draft,source:'own',available:0};
  assert.equal(decision(own,own),'external');
});

// Compare synthetic statements in integer sample units. Never copy free text.
function checkReceipt({operation, outcome, proof, amount, refunds=[], closing}) {
  const result = {operation,outcome,status:'review'};
  if (!proof || !Number.isSafeInteger(amount) || amount<0 || amount>10) return result;
  const unique = new Map();
  for (const {id,value} of refunds) {
    if (!id || !Number.isSafeInteger(value) || value<=0 ||
        (unique.has(id) && unique.get(id)!==value)) return result;
    unique.set(id,value);
  }
  const credit = [...unique.values()].reduce((a,b)=>a+b,0);
  if (credit>amount || closing!==100-amount+credit || outcome==='disputed') return result;
  return {...result,status:'matched',proof,amount,refunds:[...unique.keys()],credit,closing};
}

test('固定单据核对失败、取消、超时、拒收、放弃与退款争议',()=>{
  const receipt = {operation:'O1',proof:'P1',amount:6,closing:94,prompt:'private'};
  for (const outcome of ['failed','cancelled','timeout','rejected','discarded']) {
    const row = {...receipt,outcome};
    assert.equal(checkReceipt({...row,proof:null}).status,'review');
    assert.equal(checkReceipt({...row,amount:0,closing:100}).status,'matched');
    const refund = {id:'R1',value:6};
    const paid = checkReceipt(row);
    assert.equal(paid.status,'matched');
    assert.ok(!JSON.stringify(paid).includes('private'));
    const refunded = {...row,refunds:[refund],closing:100};
    assert.deepEqual(checkReceipt({...refunded,refunds:[refund,refund]}),checkReceipt(refunded));
    assert.equal(checkReceipt(refunded).credit,6);
    for (const delta of [{closing:99},{outcome:'disputed'},{refunds:[refund,{id:'R2',value:1}]},
      {refunds:[refund,{id:'R1',value:4}]}]) {
      assert.equal(checkReceipt({...refunded,...delta}).status,'review');
    }
  }
});
