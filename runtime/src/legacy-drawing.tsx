import type {HTMLAttributes} from 'react';
export {assetUrl as staticFile} from './scene.mjs';

export const Img='img';
export function AbsoluteFill({style,...props}:HTMLAttributes<HTMLDivElement>) {
  return <div {...props} style={{position:'absolute',inset:0,display:'flex',flexDirection:'column',...style}}/>;
}
