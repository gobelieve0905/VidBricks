export function respond(req,res,data) {
  const headers={'content-type':data[0],'cache-control':'no-store'};
  // Chromium needs a seekable byte source for paused <video> and <audio>.
  if (/^(video|audio)\//.test(data[0]) && Buffer.isBuffer(data[1])) {
    const size=data[1].length;
    headers['accept-ranges']='bytes';
    const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range??'');
    if (range) {
      const start=Number(range[1]), end=range[2]?Math.min(Number(range[2]),size-1):size-1;
      if (start>end) {
        res.writeHead(416,{'content-range':'bytes */'+size});
        res.end();
        return;
      }
      res.writeHead(206,{...headers,'content-range':'bytes '+start+'-'+end+'/'+size,
        'content-length':end-start+1});
      res.end(data[1].subarray(start,end+1));
      return;
    }
    headers['content-length']=size;
  }
  res.writeHead(200,headers);
  res.end(data[1]);
}
