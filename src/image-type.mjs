// Recognize the formats shared by the workspace, task CLI and chat handoff.
// This checks a signature only. The viewer still has to decode the image.
export function rasterType(bytes){
  const match=(start,...values)=>values.every((value,i)=>bytes[start+i]===value);
  if(match(0,137,80,78,71,13,10,26,10))return 'image/png';
  if(match(0,255,216,255))return 'image/jpeg';
  if(match(0,82,73,70,70)&&match(8,87,69,66,80))return 'image/webp';
}
