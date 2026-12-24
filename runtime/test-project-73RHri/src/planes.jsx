export default {
  async Plane({frame,layers,signal}) {
    await Promise.resolve();signal.throwIfAborted();
    return {draw(canvas) {
      const c=canvas.getContext('2d');
      for(const {row} of layers) {
        const bg=row.id==='fill';
        c.fillStyle=bg?'#010203':'#eedd33';
        if(bg)c.fillRect(0,0,320,180);
        else c.fillRect(150,80,20,20);
        if(frame===4)c.clearRect(0,0,10,10);
      }
    }};
  }
};