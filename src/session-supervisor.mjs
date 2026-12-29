// One idempotent shutdown path for desktop and CLI sessions. Resources are
// released in reverse registration order so the WebView bridge closes before
// the editor process and its temporary state.
export function createSessionSupervisor({timeoutMs=5000}={}) {
  const resources=[];
  let closing,closed=false;
  function add(close) {
    if(typeof close!=='function')throw Error('会话清理器需要关闭函数');
    if(closed) { Promise.resolve().then(close).catch(()=>{}); return close; }
    resources.push(close); return close;
  }
  async function close() {
    if(closing)return closing;
    closing=(async()=>{
      for(const release of resources.splice(0).reverse()) {
        try { await Promise.race([Promise.resolve().then(release),new Promise(resolve=>setTimeout(resolve,timeoutMs))]); }
        catch {}
      }
      closed=true;
    })();
    return closing;
  }
  return {add,close,get closed(){return closed;}};
}
