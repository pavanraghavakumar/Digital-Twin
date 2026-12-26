/** Scene frame and input geometry. Dimensions are CSS pixels, never device pixels. */
import type { CameraAction } from './renderer';
import { relative, type Family, type Pose } from './playback';

export const overview = { yaw: .14, pitch: .88, distance: 151 } as const;
export const sceneSize = { east: 150, north: 100 } as const;
export function mapInset(width:number){
  const w=Math.min(156,Math.round(width*.28));
  return {w,h:Math.round(w*2/3),x:width-w-12,y:12};
}

/** Fit the entire 150 m × 100 m footprint with at least 4% padding at each edge.
 * Compute the near corners in perspective, not an orthographic width estimate.
 * A resize changes the projection, never the operator's zoom, orbit or target.
 */
export function sceneLens(width:number,height:number) {
  const aspect = Math.max(1,width) / Math.max(1,height);
  const {yaw,pitch,distance} = overview;
  let tangent = Math.tan(21 * Math.PI / 180);
  for (const x of [-sceneSize.east / 2,sceneSize.east / 2]) {
    for (const z of [-sceneSize.north / 2,sceneSize.north / 2]) {
      const across = x * Math.cos(yaw) - z * Math.sin(yaw);
      const toward = x * Math.sin(yaw) + z * Math.cos(yaw);
      const depth = distance - toward * Math.cos(pitch);
      const extent = Math.max(Math.abs(across) / aspect,Math.abs(toward * Math.sin(pitch)));
      tangent = Math.max(tangent,extent / (depth * .92));
    }
  }
  return {aspect,fov:360 * Math.atan(tangent) / Math.PI};
}

/** Model bounds use local east, north and up. The origin can be at a wheel,
 * waterline or crane foot, far from the centre of the visible model. */
export function modelCentre([lo,hi]:Family['bounds'],pose:Pose,height:number) {
  return relative(pose,[(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,(lo[2]+hi[2])*height/2],[0,0,0,0]);
}

/** Fit all eight rotated corners in perspective, keeping a margin for motion.
 * Only Focus invokes this calculation. Zoom and orbit remain operator-controlled. */
export function focusFrame(bounds:Family['bounds'],pose:Pose,height:number,width:number,screenHeight:number) {
  const lens=sceneLens(width,screenHeight);
  const inset=mapInset(width);
  // A diagonal through the inset's top left keeps the entire projected box
  // clear of the map, including edges between the eight sampled corners.
  const safeCorner=Math.max(.4,2*((inset.x-4)/Math.max(1,width)-(inset.y+inset.h+4)/Math.max(1,screenHeight)));
  const centre=modelCentre(bounds,pose,height);
  // A steeper angle keeps the quay out of the submerged view.
  const yaw=.52,pitch=pose[2]<0?.86:.46;
  const vertical=Math.tan(lens.fov*Math.PI/360);
  const horizontal=vertical*lens.aspect;
  let distance=3.4;
  for(const [east] of bounds)for(const [,north] of bounds)for(const [,,up] of bounds){
    const point=relative(pose,[east,north,up*height],[0,0,0,0]);
    const x=point[0]-centre[0],y=point[2]-centre[2],z=centre[1]-point[1];
    const across=x*Math.cos(yaw)-z*Math.sin(yaw);
    const forward=x*Math.sin(yaw)+z*Math.cos(yaw);
    const rise=y*Math.cos(pitch)-forward*Math.sin(pitch);
    const toward=forward*Math.cos(pitch)+y*Math.sin(pitch);
    const u=across/horizontal,v=rise/vertical;
    distance=Math.max(distance,toward+Math.max(Math.abs(u)/.82,Math.abs(v)/.82,(u-v)/safeCorner));
  }
  return {centre,yaw,pitch,distance};
}

type Key = Pick<KeyboardEvent,'code'|'ctrlKey'|'metaKey'|'altKey'|'shiftKey'>;
const shortcuts:Readonly<Record<string,CameraAction>> = {
  ArrowLeft:'left', ArrowRight:'right', ArrowUp:'north', ArrowDown:'south',
  Equal:'closer', Minus:'farther', NumpadAdd:'closer', NumpadSubtract:'farther',
  Home:'fit', KeyF:'focus'
};
export function cameraShortcut(e:Key): CameraAction|undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.shiftKey && e.code==='ArrowLeft') return 'west';
  if (e.shiftKey && e.code==='ArrowRight') return 'east';
  return shortcuts[e.code];
}

type Contact = Pick<PointerEvent,'pointerId'|'clientX'|'clientY'>;

/** Distinguish deliberate taps from drags and interrupted two-finger gestures. */
export class CameraGesture {
  private contact?:{id:number;x:number;y:number;pan:boolean;slop:number;moved:boolean};
  begin(e:Contact & Pick<PointerEvent,'button'|'shiftKey'|'isPrimary'|'pointerType'>) {
    if(!e.isPrimary || e.button!==0) {
      this.contact=undefined;
      return false;
    }
    this.contact={id:e.pointerId,x:e.clientX,y:e.clientY,pan:e.shiftKey,
      slop:e.pointerType==='touch'?8:4,moved:false};
    return true;
  }
  move(e:Contact) {
    const press=this.contact;
    if(!press || press.id!==e.pointerId)return null;
    const dx=e.clientX-press.x,dy=e.clientY-press.y;
    if(!press.moved && Math.hypot(dx,dy)<press.slop)return null;
    press.x=e.clientX;
    press.y=e.clientY;
    press.moved=true;
    return {dx,dy,pan:press.pan};
  }
  end(e:Contact) {
    const press=this.contact;
    if(!press || press.id!==e.pointerId)return false;
    this.contact=undefined;
    return !press.moved && Math.hypot(e.clientX-press.x,e.clientY-press.y)<press.slop;
  }
  cancel(id:number) {
    if (this.contact?.id===id)this.contact=undefined;
  }
}
