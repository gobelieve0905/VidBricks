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
