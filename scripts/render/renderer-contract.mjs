// One renderer/tool identity is shared by preview, review and export.
// Keep these values independent from the host platform so every entry can
// compare its pipeline before starting a render.
export const rendererContract = Object.freeze({
  version: 1,
  shell: Object.freeze({id: 'chrome-headless-shell', version: '159.0.8154.6'}),
  encoder: Object.freeze({
    darwin: Object.freeze({id: 'AVFoundation', version: 'native'}),
    win32: Object.freeze({id: 'FFmpeg', version: '9.1'}),
  }),
  pageModule: 'scripts/render/browser.mjs',
  pageEntry: 'withPage',
  captureModule: 'scripts/render/surface.mjs',
  captureEntry: 'seekAndCapture',
  streamModule: 'scripts/render/frame-pipeline.mjs',
  streamEntry: 'renderStream',
  audioModule: 'runtime/audio.mjs',
  audioEntry: 'mixChunks',
});

export function encoderContract(platform = process.platform) {
  const encoder = rendererContract.encoder[platform];
  if (!encoder) throw Error('视频编码支持 macOS 和 Windows x64');
  return {...encoder};
}

// Compare identities without relying on host-specific executable paths.
// The caller may omit an identity while preparing a non-rendering context.
export function assertRendererIdentity(expected, actual, label='渲染工具') {
  if (!expected || !actual) return actual;
  for (const key of ['id','version','sha256','probeSha256']) {
    if (expected[key] !== undefined && expected[key] !== null &&
        actual[key] !== expected[key])
      throw Error(label+'已变化 '+key+' '+String(expected[key])+' / '+String(actual[key]));
  }
  return actual;
}

export function assertUsableRendererIdentity(actual,label='渲染工具') {
  if(!actual?.available||typeof actual.version!=='string'||!actual.version||
      typeof actual.sha256!=='string'||!/^[a-f\d]{64}$/i.test(actual.sha256))
    throw Error(label+'不可用或缺少版本或 SHA-256');
  if(actual.probeSha256!==undefined&&!/^[a-f\d]{64}$/i.test(actual.probeSha256))
    throw Error(label+'缺少探测器 SHA-256');
  return actual;
}
