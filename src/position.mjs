// Positions in refinement data are composition pixels, not screen or local drawing pixels.
export const positionAttribute = 'data-remotion-agent-position';
export const isPositionId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,79}$/.test(value);

export function positionTarget(id) {
  if (!isPositionId(id)) throw new Error('Invalid refinement position ID');
  return {[positionAttribute]: id};
}

export function positionId(element) {
  const id = element?.getAttribute(positionAttribute);
  return isPositionId(id) ? id : undefined;
}

const zero = Object.freeze([0, 0]);
export function positionOffset(positions, id) {
  return positions && Object.hasOwn(positions, id) ? positions[id] : zero;
}

export function translatePoint(point, positions, id, pixelsPerUnit = 1) {
  const [x, y] = positionOffset(positions, id);
  return x || y ? {...point, x: point.x + x / pixelsPerUnit, y: point.y + y / pixelsPerUnit} : point;
}

export const positionContractVersion = 1;

// Place this marker on the full, axis-aligned composition surface in Studio.
export function positionPreview({width, height, version = positionContractVersion}) {
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new Error('Position preview requires positive composition dimensions');
  }
  if (![1, 2].includes(version)) throw Error('Unsupported position interface version');
  return {'data-remotion-agent-preview': '', 'data-remotion-agent-refine': JSON.stringify({version, width, height})};
}

// Call only from a Studio component, never from render or Player code.
export function subscribeToPositionDraft(listener, target = window) {
  const update = () => listener(target.__remotionAgentRefinement ?? null);
  target.addEventListener('remotion-agent:refine', update);
  update();
  return () => target.removeEventListener('remotion-agent:refine', update);
}
