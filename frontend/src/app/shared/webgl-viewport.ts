import type {WebGLRenderer} from 'three';

type Rect = {x:number;y:number;w:number;h:number};

/** Three floors the size of a drawing buffer but rounds viewports. Use
 * the allocated pixels, including when the driver caps the backing store.
 * Camera aspect ratios and pointer hit areas stay in CSS coordinates. */
export function canvasViewport(renderer:WebGLRenderer, inset?:Rect) {
  const ratio=renderer.getPixelRatio();
  const {drawingBufferWidth:width,drawingBufferHeight:height}=renderer.getContext();
  if(!inset) {
    renderer.setViewport(0,0,width/ratio,height/ratio);
    return;
  }
  // Round the edges together. Rounding the origin and extent independently
  // can leave a one-pixel seam or paint into the surrounding full-size view.
  const edge=(v:number,max:number)=>Math.min(max,Math.max(0,Math.round(v*ratio)));
  const x=edge(inset.x,width),y=edge(inset.y,height);
  const w=Math.max(0,edge(inset.x+inset.w,width)-x);
  const h=Math.max(0,edge(inset.y+inset.h,height)-y);
  renderer.setScissor(x/ratio,y/ratio,w/ratio,h/ratio);
  renderer.setViewport(x/ratio,y/ratio,w/ratio,h/ratio);
}
