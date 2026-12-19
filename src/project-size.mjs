// Only the two native data files get the expanded limit, never scripts or
// model-authored workspace files. Measure encoded UTF-8, including newlines.
export const projectBytes=24_000_000;
export const isProjectData=name=>name==='vidbricks-project.json'||name==='vidbricks-refine.json';
export const checkpointBytes=2*projectBytes+16_000_000;
