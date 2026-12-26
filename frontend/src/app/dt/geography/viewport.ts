/** Scene frame and input geometry. Dimensions are CSS pixels, never device pixels. */
import type { CameraAction } from './renderer';

export const overview = { yaw: .14, pitch: .88, distance: 151 } as const;
export const sceneSize = { east: 150, north: 100 } as const;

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
