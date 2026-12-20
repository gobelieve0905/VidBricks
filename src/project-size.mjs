// Only project and working scene data files get the expanded limit, never scripts.
// Measure encoded UTF-8, including newlines.
export const projectBytes=24_000_000;
export const isProjectData=name=>name==='vidbricks-project.json'||name==='vidbricks-refine.json'||name==='scene.json'||name==='previous.json'||name==='vidbricks-checks.json';
export const checkpointBytes=2*projectBytes+16_000_000;
