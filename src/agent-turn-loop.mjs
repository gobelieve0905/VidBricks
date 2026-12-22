export const TURN_LOOP_SCHEMA='vidbricks.agent-turn-loop.v1';

export function normalizeTurnLoop(value){
  if(value===undefined||value===null||value===false)return;
  if(typeof value!=='object'||Array.isArray(value))throw Error('Agent 多轮策略无效');
  const maxTurns=value.maxTurns===undefined?3:value.maxTurns;
  if(!Number.isSafeInteger(maxTurns)||maxTurns<1||maxTurns>8)throw Error('Agent 多轮次数无效');
  if(value.observe!==undefined&&typeof value.observe!=='function')throw Error('Agent 观察回调无效');
  if(value.revise!==undefined&&typeof value.revise!=='function')throw Error('Agent 修订回调无效');
  return {schema:TURN_LOOP_SCHEMA,maxTurns,observe:value.observe,revise:value.revise};
}

export async function nextTurn({policy,turn,result,snapshot,context,profile}={}){
  if(!policy)return;
  const observed=policy.observe?await policy.observe({turn,result,snapshot,context,profile}):undefined;
  if(turn>=policy.maxTurns)return;
  if(observed===false||observed?.done===true)return;
  const decision=policy.revise?await policy.revise({turn,result,snapshot,context,profile,observation:observed}):observed;
  if(decision===false||decision?.done===true)return;
  const prompt=typeof decision==='string'?decision:decision?.prompt;
  if(typeof prompt!=='string'||!prompt.trim())return;
  return {prompt,observation:observed};
}
