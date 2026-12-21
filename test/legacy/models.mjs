export function turnModel(turn) {
  return turn.resolvedModel ?? (turn.requestedModel ? undefined : turn.model);
}

export function sessionModel(session) {
  return session?.turns.findLast(turn => turnModel(turn)) && turnModel(session.turns.findLast(turn => turnModel(turn)));
}

export function formatModel(model) {
  if (!model) return '';
  const provider = ['openai-codex','codex'].includes(model.provider) ? `ChatGPT / Codex (${model.provider})` : model.provider === 'openai' ? 'OpenAI (openai)' : model.provider;
  return [model.name || model.id, provider].filter(Boolean).join(' · ');
}
