// Creation budgets apply after expanding repeats and per-instance tracks.
// Keep the separate workspace byte and playback simulation budgets.
export const maxLayers=4096;
export const maxMotionKeys=120000;
export const maxSeconds=1800;
export const maxFrames=maxSeconds*60;
export const maxShotProbes=96;
// Same layout for the renderer, the editor crop and the visual reviewer.
export const reviewColumns=count=>count<=24?Math.min(4,count):Math.ceil(Math.sqrt(count));
