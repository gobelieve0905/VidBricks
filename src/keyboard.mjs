// The first or last IME key can arrive outside compositionstart/end.
export function imeKey(event) {
  return event.isComposing||event.keyCode===229;
}

export function submitKey(event) {
  return event.key==='Enter'&&!event.defaultPrevented&&!event.repeat&&!imeKey(event);
}

// Single-line edits only. Leave composition and native controls to the browser.
export function onEnter(field,submit,cancel) {
  field.onkeydown=event=>{
    if(submitKey(event)){
      event.preventDefault();
      submit();
    }else if(cancel&&event.key==='Escape'&&!event.defaultPrevented&&!imeKey(event)){
      event.preventDefault();
      cancel();
    }
  };
}
