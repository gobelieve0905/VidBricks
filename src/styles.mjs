export const styles = `
:host{position:fixed;right:14px;bottom:14px;z-index:2147482000;color:#edf0f3;font:13px/1.5 system-ui,sans-serif;color-scheme:dark;--surface:#1b1d20;--control:#24272b;--border:#363a40;--muted:#aeb4bd;--accent:#a9caff}
*,*::before,*::after{box-sizing:border-box}
[hidden]{display:none!important}
progress{display:block;width:100%;height:6px;flex:none;accent-color:var(--accent);margin:4px 0}
.shell>progress{margin:0}
button,select,textarea,input{font:inherit;color:inherit}
button,select,input{min-height:30px;border:1px solid var(--border);border-radius:6px;background:var(--control);padding:4px 8px}
button{cursor:pointer}
button:hover{background:#303640}
button:disabled{opacity:.55;cursor:default}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.toggle{display:block;margin-left:auto;background:#222830;color:#dae7fc;border-color:#48586e;border-radius:20px;padding:6px 14px;box-shadow:0 3px 14px #0006}
.shell{container-type:inline-size;display:flex;flex-direction:column;width:min(410px,calc(100vw - 28px));height:min(610px,calc(100dvh - 60px));margin-bottom:8px;background:var(--surface);border:1px solid var(--border);border-radius:10px;box-shadow:0 12px 40px #0008;overflow:hidden}
header{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 12px 8px}
header strong{font-size:15px}
.identity,.session-heading{min-width:0}
.project,.subject,.session-model,.selection,.turn-meta .muted{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.icon{font-size:17px;line-height:1;width:30px;padding:0}
nav{display:flex;gap:12px;padding:0 12px;border-bottom:1px solid var(--border)}
nav button{border:0;border-bottom:2px solid transparent;border-radius:0;background:none;color:var(--muted);padding:5px 8px}
nav button[aria-pressed=true]{color:var(--accent);border-bottom-color:var(--accent)}
.session-bar{flex:none;display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--border)}
.subject{font-weight:650}
.session-model{font-size:11px;color:var(--accent)}
.new-session{flex:none}
.content{flex:1;min-height:0;overflow:auto;padding:8px 12px;overscroll-behavior:contain;scrollbar-width:thin}
.content > select,.content > input{width:100%;margin-bottom:6px}
.empty{padding:12px 0;text-align:center}
.composer{flex:none;display:grid;gap:7px;padding:8px 12px 10px;border-top:1px solid var(--border);background:#202225}
.selection{font-size:11px;color:#c2c9d3}
textarea{width:100%;resize:vertical;height:58px;min-height:48px;max-height:min(120px,20dvh);padding:7px 8px;border:1px solid var(--border);border-radius:6px;background:#17191c}
textarea::placeholder{color:#a5adb9}
.composer-tools{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:6px;align-items:center}
.composer-tools > *{min-width:0;width:100%}
.composer-tools select{text-overflow:ellipsis}
.composer-tools button{white-space:nowrap}
@container (max-width:300px){
  .composer-tools{grid-template-columns:minmax(0,1fr) auto}
  .composer-tools select:first-child{grid-column:1 / -1}
}
.row{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.quiet{background:transparent}
.primary{color:#121d32;background:#b9d1ff;border-color:#b9d1ff;font-weight:650}
.primary:hover{background:#d1e1ff}
.card{border:1px solid var(--border);border-radius:8px;padding:9px;margin:6px 0;overflow-wrap:anywhere}
.turn{padding:8px 0;overflow-wrap:anywhere}
.turn+.turn{border-top:1px solid var(--border)}
.turn .row:not(:empty){margin-top:7px}
.turn .row button{min-height:26px;font-size:12px}
.prompt,.answer{white-space:pre-wrap}
.prompt{font-weight:600}
.answer{border-left:2px solid #4a5667;padding:2px 8px;margin-top:7px;color:#e0e4e9}
.turn-meta{display:flex;align-items:center;gap:6px;margin-top:4px}
.turn-meta .muted{min-width:0}
.badge{flex:none;font-size:11px;padding:1px 5px;border-radius:4px;background:#303339;color:#d1d5dc}
.badge:is([data-state=running],[data-state=queued],[data-state=stopping]){background:#26374b;color:#b9d7ff}
.badge[data-state=review]{background:#423520;color:#f4d598}
.badge:is([data-state=applied],[data-state=done]){background:#263b32;color:#b0e2ca}
.badge[data-state=failed]{background:#452b2b;color:#ffc0b5}
.muted{color:var(--muted);font-size:12px;overflow-wrap:anywhere}
.error{color:#ffb8a9;overflow-wrap:anywhere}
.error:empty{display:none}
.shell > .error{padding:6px 12px;background:#382627;max-height:72px;overflow:auto}
.session{max-width:100%;text-align:left;background:transparent;border:none;padding:0;font-weight:650}
p{margin:8px 0}
dialog{background:#202225;color:#eff3ff;border:1px solid var(--border);border-radius:8px;width:min(760px,92vw);max-height:80dvh;padding:14px}
dialog::backdrop{background:#0008}
summary{cursor:pointer;margin-top:8px}
pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:8px;border-radius:5px}
.removed{background:#3a232b}.added{background:#20372f}
.refine-panel{display:flex;flex-direction:column;gap:10px}
.refine-section{display:grid;gap:7px;padding:4px 0 10px;border-bottom:1px solid var(--border)}
.refine-section select{width:100%;min-width:0}
.refine-fields{display:flex;align-items:end;gap:10px;flex-wrap:wrap}
.refine-field{display:grid;gap:3px;font-size:12px;color:var(--muted)}
.refine-field input{width:98px;font-variant-numeric:tabular-nums;color:#edf0f3}
.refine-content-field{display:flex;align-items:end;gap:6px;flex-wrap:wrap}
.refine-content-field label{flex:1;min-width:120px}
.refine-content-field input[type=color]{width:56px;padding:4px}
.refine-changes{margin:0;padding-left:20px;max-height:140px;overflow:auto;overflow-wrap:anywhere}
.refine-toolbar .primary{margin-left:auto}
`;
