import {isPositionId} from './position.mjs';

export const timingVersion = 1;
export const maxTimingOffset = Number.MAX_SAFE_INTEGER;
const bounded = (value, min, max) => Math.min(max, Math.max(min, value));
export function eventFrame(values, {id, base, min, max}, legacyOffset = 0) {
  const offset = values?.timing && Object.hasOwn(values.timing, id) ? values.timing[id] : legacyOffset;
  return bounded(base + (Number.isInteger(offset) ? offset : 0), min, max);
}
export function validateTiming({duration, events} = {}) {
  if (!Number.isSafeInteger(duration) || duration < 1 || !Array.isArray(events)) throw Error('时间接口需要合成总帧数和事件列表');
  const seen = new Set();
  for (const event of events) {
    const {id, name, base, min, max, range, context, legacyKey} = event ?? {};
    if (!isPositionId(id) || seen.has(id) || typeof name !== 'string' || !name.trim() ||
      ![base,min,max].every(Number.isSafeInteger) || min < 0 || min > base || base > max || max >= duration ||
      (context !== undefined && typeof context !== 'string') || (legacyKey !== undefined && !isPositionId(legacyKey)) ||
      (range !== undefined && (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isSafeInteger) || range[0] < 0 || range[0] > min || range[1] < max || range[1] >= duration))) throw Error(`无效时间事件：${id}`);
    seen.add(id);
  }
  return {duration, events};
}
export function timingPreview(config) {
  return {'data-remotion-agent-timing': JSON.stringify({version:timingVersion,...validateTiming(config)})};
}
export function timingTarget(id) {
  if (!isPositionId(id)) throw Error('无效时间事件 ID');
  return {'data-remotion-agent-event':id};
}
