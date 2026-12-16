// The Studio bundler injects the panel before Remotion evaluates its UI modules.
// Only translate interface literals. Project text, IDs and saved edits stay untouched.
export function ui(chinese, english) {
  return globalThis.__vidbricksLanguage === 'en' ? english : chinese;
}

export function initializeLanguage(preference, session) {
  const key = 'vidbricks.language.' + session;
  const saved = sessionStorage.getItem(key);
  const language = saved === 'en' || saved === 'zh' ? saved : preference === 'en' ? 'en' : 'zh';
  globalThis.__vidbricksLanguage = language;
  document.documentElement.lang = ui('zh-CN', 'en');
  return {key, language};
}
