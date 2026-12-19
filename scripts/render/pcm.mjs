// Interleaved PCM at signed 16-bit scale. Quantize and clamp only at export.
export const rate=48000;
function header(length,channels){
  const wav=Buffer.alloc(44);
  wav.write('RIFF');wav.writeUInt32LE(36+length*2,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(channels,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2*channels,28);
  wav.writeUInt16LE(2*channels,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(length*2,40);
  return wav;
}
export const quantizeSample=v=>Math.max(-32768,Math.min(32767,Math.round(v)));
function pcm(samples){
  const wav=Buffer.alloc(samples.length*2);
  samples.forEach((v,i)=>wav.writeInt16LE(quantizeSample(v),2*i));
  return wav;
}

export function wave(samples,channels=1){
  return Buffer.concat([header(samples.length,channels),pcm(samples)]);
}
export async function* waveBlocks(blocks,length,channels){
  let written=0;
  for await(const block of blocks){
    if(!written)yield header(length,channels);
    written+=block.length;
    if(written>length)throw Error('混音采样数超出预期');
    yield pcm(block);
  }
  if(written!==length)throw Error('混音采样数不完整');
}
