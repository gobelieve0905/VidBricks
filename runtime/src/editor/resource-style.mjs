// Kept with the panel so older theme patches cannot remove its layout.
export const resourceStyle=`#effectBatch{width:min(560px,94vw)}
#effectBatch .dialogBody{display:grid;gap:10px;overflow:auto}
#effectBatch .publicList{max-height:30vh;overflow:auto}
#effectBatch .publicList span{flex:1;overflow-wrap:anywhere}
#effectBatch .formField{display:grid;grid-template-columns:150px 1fr;align-items:center}
#effectBatch p{color:var(--muted);line-height:1.6}
#resourceHub{width:min(680px,94vw)}
#resourceHub .dialogBody,#resourceEffect .dialogBody,#resourceImport .dialogBody{display:grid;gap:12px;max-height:70vh;overflow:auto}
#resourceHub .resourceTools{display:flex;flex-wrap:wrap;gap:6px}
#resourceHub .publicList{margin:0;gap:4px}
#resourceHub .publicList>div{padding:6px 8px;border-radius:7px;background:var(--well);flex-wrap:wrap}
#resourceHub .publicList>div:hover{outline:1px solid var(--accent)}
#resourceHub .publicList strong{min-width:85px}
#resourceHub input[type=checkbox],#resourceImport input[type=checkbox]{width:16px;accent-color:var(--accent)}
#resourceHub input[type=search]{width:100%}
#resourceExport p{overflow-wrap:anywhere;user-select:text}
#resourceEffect{width:min(480px,94vw)}
.fxPreview{display:flex;align-items:center;justify-content:space-evenly;height:200px;background:#182237;border-radius:12px;overflow:hidden}
.fxSample{width:76px;height:76px;display:grid;place-items:center;position:relative;background:linear-gradient(145deg,#88d8ff,#425de8);color:white;border-radius:24px;font-size:36px;font-weight:750}

#resourceEffect textarea,#reviewDrawing pre{width:100%;height:190px;overflow:auto;font:12px/1.6 monospace;white-space:pre-wrap;user-select:text}
#resourceEffect .formField{display:grid;grid-template-columns:105px 1fr auto;align-items:center;gap:10px}
#resourceEffect input[type=checkbox]{justify-self:start;width:16px}
#resourceHub .publicList>div{display:flex;align-items:center;gap:6px}
#resourceHub .publicList strong{flex:1}
#effectPresets button[data-portable]{height:94px;display:grid;justify-items:center;align-content:center;gap:12px;overflow:hidden;min-width:0}
#effectPresets .fxDot{position:relative;display:grid;place-items:center;width:32px;height:32px;border-radius:10px;background:linear-gradient(135deg,#91dcff,#4961df);color:white;font-size:17px;font-weight:bold}
#effectPresets .cardName{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
#resourceHub .resourceTools button.primary{color:#22170f;background:var(--accent)}
#resourceHub .publicList>div:has(>input:checked){background:var(--wash)}
#resourceHub .publicList>div:has(>input:checked):not(:has(strong)){background:var(--well)}
#resourceHub .formField{display:flex;flex-direction:row;gap:12px;align-items:center}
#resourceHub .formField input{width:90px}
#effectPresets .fxDot[data-type=glow]{color:#ffe7b4;background:#76471e;box-shadow:0 0 14px #ffb545}
#effectPresets .fxDot[data-type=burst]{background:#9045b5;color:#ffe4ff}
#effectPresets .fxDot[data-type=shine]{background:linear-gradient(125deg,#36747a,#b0fffa,#248795)}
#effectPresets .fxDot[data-type=shake]{background:#a13d43}
#effectPresets .fxDot[data-type=pulse]{background:#237763}
`;
