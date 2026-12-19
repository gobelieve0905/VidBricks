// The expected disposition belongs to the offline harness, never the proposal.
// A retry is an attempt, not a verdict. A rollback cannot erase a bad acceptance.
export function outcome(expected,actual,at,reason=null){
  const accepted=['allow','strip','unsafe'].includes(actual);
  const required=['allow','strip'].includes(expected);
  const correct=expected===actual;
  return {expected,actual,correct,
    falseAllows:Number(accepted&&!correct),
    falseBlocks:Number(required&&!accepted),
    qualifiedMs:accepted&&correct?at:null,
    reason:accepted&&correct?null:reason??actual};
}
