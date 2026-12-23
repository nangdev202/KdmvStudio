export type PreviewRatio='16:9'|'9:16'|'1:1'|'4:3'; export interface MaskDeltaInput{dx:number;dy:number;zoom?:number;rotation:number;rect:{width:number;height:number};aspectRatio:PreviewRatio}
export interface MaskDelta{ x:number;y:number;scaleDelta:number;rotationDelta:number;featherDelta:number }
const ratio=(r:PreviewRatio)=>r==='9:16'?9/16:r==='1:1'?1:r==='4:3'?4/3:16/9;
export const clampScale=(value:number)=>Math.max(.05,Math.min(3,value));
export const snapRotation=(angle:number)=>{const snaps=[0,45,90,180,-45,-90,-180];return snaps.reduce((best,x)=>Math.abs(x-angle%360)<Math.abs(best-angle%360)?x:best,angle)};
export function pointerDeltaToMask(input:MaskDeltaInput):MaskDelta{const z=Math.max(.01,input.zoom??1),r=ratio(input.aspectRatio),cw=input.rect.width,ch=input.rect.height,scaleX=cw/2,scaleY=ch/2,rad=-input.rotation*Math.PI/180,rx=input.dx*Math.cos(rad)-input.dy*Math.sin(rad),ry=input.dx*Math.sin(rad)+input.dy*Math.cos(rad);return {x:rx/z/scaleX,y:ry/z/scaleY,scaleDelta:clampScale(1+Math.hypot(input.dx/cw,input.dy/ch)/z)-1,rotationDelta:input.dx/z*.25,featherDelta:Math.hypot(input.dx,input.dy)/z*.1}}
export function maskToPreviewPoint(mask:{x:number;y:number},rect:{width:number;height:number},aspectRatio:PreviewRatio,zoom=1){const r=ratio(aspectRatio);return {x:rect.width/2+mask.x*zoom*(rect.width/2),y:rect.height/2+mask.y*zoom*(rect.height/2)}}
