// Only project and working scene data files get the expanded limit, never scripts.
// Measure encoded UTF-8, including newlines.
export const projectBytes=24_000_000;
export const aiRequestBytes=projectBytes*3+100_000;
// Each UTF-16 code unit takes at most three UTF-8 bytes. Only measure
// borderline requests, after encoding every field including image data.
export function fitsUtf8(text,limit){
  return text.length<=limit/3||text.length<=limit&&new Blob([text]).size<=limit;
}
export const isProjectData=name=>name==='vidbricks-project.json'||name==='vidbricks-refine.json'||name==='scene.json'||name==='previous.json'||name==='vidbricks-checks.json'||name==='vidbricks-decomposition.json'||name==='vidbricks-decomposition-checks.json';
export const checkpointBytes=2*projectBytes+16_000_000;
