// 24-unit line icons used by the workspace and both shadow roots.
const paths={
  note:'M3 4h18v13H10l-5 4v-4H3zM7 9h10m-10 4h6',
  spark:'M10 3c1 6 2 7 8 8-6 1-7 2-8 9-1-7-2-8-8-9 6-1 7-2 8-8ZM19 2v6m-3-3h6m-3 10v6m-3-3h6',
  export:'M12 16V3M7 8l5-5 5 5M4 14v6h16v-6',
  curve:'M3 19C15 19 9 5 21 5M3 15v4h4M17 5h4v4',
  magnet:'M4 4h5v10a3 3 0 0 0 6 0V4h5v10a8 8 0 0 1-16 0ZM4 9h5m6 0h5',
  alignLeft:'M4 3v18M8 6h12v4H8zM8 14h8v4H8z',
  alignCenter:'M12 2v4m0 4v4m0 4v4M4 6h16v4H4zM7 14h10v4H7z',
  alignRight:'M20 3v18M4 6h12v4H4zM8 14h8v4H8z',
  alignTop:'M3 4h18M6 8h4v12H6zM14 8h4v8h-4z',
  alignMiddle:'M2 12h4m4 0h4m4 0h4M6 4h4v16H6zM14 7h4v10h-4z',
  alignBottom:'M3 20h18M6 4h4v12H6zM14 8h4v8h-4z',
  folder:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18',
  list:'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',
  loop:'M17 2l4 4-4 4M21 6H7a4 4 0 0 0-4 4v2m4 10-4-4 4-4m-4 4h14a4 4 0 0 0 4-4v-2',
  fit:'M3 4v16M21 4v16M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3',
  keyframe:'M12 3l9 9-9 9-9-9Z',
  motion:'M9 4l12 8-12 8V4ZM3 8h2m-4 4h4m-2 4h2',
  undo:'M9 4 3 10l6 6M3 10h11q7 0 7 7v2',redo:'m15 4 6 6-6 6m6-6H10q-7 0-7 7v2',
  down:'m6 9 6 6 6-6',right:'m9 6 6 6-6 6',left:'m15 6-6 6 6 6', close:'M6 6l12 12M18 6 6 18',
  save:'M4 3h13l4 4v14H3V3h1m4 0v6h8V3M7 21v-8h10v8',check:'m5 12 4 4 10-10',
  cloud:'M6 18a5 5 0 0 1-1-9.9A7 7 0 0 1 18.6 10a4 4 0 0 1-.6 8m-10-4 3 3 5-6',
  globe:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2q-8 10 0 20 8-10 0-20',
  keys:'M3 5h18q1 0 1 1v12q0 1-1 1H3q-1 0-1-1V6q0-1 1-1M6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8',
  image:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM3 17l5-5 4 4 5-6 4 5M11 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0',
  text:'M4 7V4h16v3M12 4v16m-4 0h8',group:'M3 5h7l2 3h9v12H3Z',
  shape:'M6 4h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2V6q0-2 2-2Z',
  circle:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',music:'M9 17V6l11-3v12M9 10l11-3M9 18a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0M20 15a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0',
  layers:'m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  grid:'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3Zm11 0h7v7h-7Z',
  component:'m12 2 4 4-4 4-4-4Zm6 6 4 4-4 4-4-4ZM6 8l4 4-4 4-4-4Zm6 6 4 4-4 4-4-4Z',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  eye:'M2 12q10-15 20 0-10 15-20 0Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  hidden:'M3 3l18 18M5 7l-3 5q6 9 13 7m5-4 2-3Q16 3 9 5m0 5q-1 5 5 5',
  lock:'M5 10h14v11H5Zm3 0V7a4 4 0 0 1 8 0v3m-4 5v2',unlock:'M5 10h14v11H5Zm3 0V7a4 4 0 0 1 8 0m-4 8v2',
  solo:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  inspector:'M3 6h3m4 0h11M3 12h11m4 0h3M3 18h5m4 0h9M6 4h4v4H6Zm8 6h4v4h-4ZM8 16h4v4H8Z',
  dock:'M3 4h18v16H3ZM15 4v16',library:'M3 4h18v16H3ZM9 4v16',
  frame:'M7 3v18M17 3v18M3 7h18M3 17h18',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  view:'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4',
  play:'M6 4v16l13-8Z',pause:'M6 5h4v14H6Zm8 0h4v14h-4Z',
  start:'M5 5v14M19 5v14L8 12Z',end:'M19 5v14M5 5v14l11-7Z',
  prev:'M6 5v14m12-13-7 6 7 6',next:'M18 5v14M6 6l7 6-7 6',
  select:'m4 3 5 18 3-8 8-3Z',hand:'M7 12V6a1.5 1.5 0 0 1 3 0v4-6a1.5 1.5 0 0 1 3 0v6-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6q0 8-7 8-4 0-6-4l-3-6q-.3-3 2-2l2 2',
  plus:'M4 12h16M12 4v16',minus:'M4 12h16',copy:'M8 8h12v13H8ZM4 16V3h12',
  paste:'M8 5H4v16h16V5h-4M8 3h8v5H8ZM9 13h6m-6 4h4',
  duplicate:'M8 8h13v13H8ZM3 16V3h13M11 14h7m-3.5-3.5v7',
  collapse:'m7 4 5 5 5-5M7 20l5-5 5 5',filter:'M3 6h18M6 12h12M9 18h6',
  reset:'M4 4v6h6M4 10a8 8 0 1 1 1 7',align:'M3 12h18M12 3v18M5 5h14v14H5Z',
  up:'M5 11l7-7 7 7m-7-7v16',front:'M5 14l7-7 7 7m-7-7v14M5 3h14',
  back:'m5 10 7 7 7-7m-7 7V3M5 21h14',out:'M10 5H4v15h15v-6M21 3 10 14M12 3h9v9',
  guides:'M3 5h18v14H3ZM7 9h10v6H7Z',
  more:'M5 12h.4m6.4 0h.4m6.4 0h.4',
  lower:'M5 13l7 7 7-7m-7 7V4',
  star:'m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9Z',
  trash:'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3M10 10v7m4-7v7'
};
export function icon(name,size=16){
  const solid=['play','pause','select'].includes(name);
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${solid?'currentColor':'none'}" stroke="currentColor" stroke-width="${name==='more'?3.3:1.7}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}
export function kind(n){
  return n.group?'group':n.audio?'music':(n.mediaKind??n.content?.asset?.kind)==='video'?'play':n.content?.asset?'image':n.content?.text!==undefined?'text':
    n.component==='Disc'?'circle':n.component==='Backdrop'?'layers':'shape';
}
export function decorate(button,name){
  const title=button.textContent;
  button.innerHTML=icon(name);
  button.append(document.createTextNode(title));
  button.classList.add('icon');
  button.setAttribute('aria-label',button.title||title);
}
