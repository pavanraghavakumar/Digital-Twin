import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { CameraGesture, cameraShortcut, focusFrame, mapInset, modelCentre, overview, sceneLens } from './viewport';
import type { Family, Pose } from './playback';

describe('responsive scene projection',()=>{
  it.each([[320,570],[774,484],[1366,400]])('fits tall and long selections at %i by %i', (width,height)=>{
    const {aspect,fov}=sceneLens(width,height);
    const cases:Family['bounds'][]=[
      [[-5.04,-13.92,-.48],[5.31,14.935,6.385]],
      [[-2.1,-.5,0],[10.9,.5,11.655]],
      [[-9.12,-8.1,0],[9.12,8,4.5]],
      [[-2.5,-8,-1.425],[2.5,8,2.94]],
    ];
    for(const bounds of cases)for(const heading of [0,63,180,270]){
      const pose:Pose=[60,35,heading===180 ? -9 : 0,heading];
      const scale=1.15;
      const {centre,yaw,pitch,distance}=focusFrame(bounds,pose,scale,width,height);
      expect(modelCentre(bounds,pose,scale)).toEqual(centre);
      const camera=new PerspectiveCamera(fov,aspect,.1,600);
      const target=new Vector3(centre[0],centre[2],-centre[1]);
      camera.position.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),
        Math.cos(yaw)*Math.cos(pitch)).multiplyScalar(distance).add(target);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      for(const [x] of bounds)for(const [,y] of bounds)for(const [,,z] of bounds){
        const p=new Vector3(x,z*scale,-y).applyAxisAngle(new Vector3(0,1,0),-heading*Math.PI/180)
          .add(new Vector3(60,pose[2],-35)).project(camera);
        expect(Math.abs(p.x)).toBeLessThanOrEqual(.820001);
        expect(Math.abs(p.y)).toBeLessThanOrEqual(.820001);
        const inset=mapInset(width);
        expect((p.x+1)*width/2 < inset.x || (p.y+1)*height/2 > inset.y+inset.h).toBe(true);
        expect(Math.abs(p.z)).toBeLessThan(1);
      }
    }
  });
  it.each([[240,180],[320,240],[360,640],[800,800],[1200,750],[1280,390]])(
    'frames every ground corner at %i by %i without stretching', (width,height)=>{
      const {aspect,fov}=sceneLens(width,height);
      expect(aspect).toBeCloseTo(width/height);
      const camera=new PerspectiveCamera(fov,aspect,.1,600);
      const {yaw,pitch,distance}=overview;
      camera.position.set(Math.sin(yaw)*Math.cos(pitch), Math.sin(pitch),
        Math.cos(yaw)*Math.cos(pitch)).multiplyScalar(distance);
      camera.lookAt(0,0,0);
      camera.updateMatrixWorld();
      for(const x of [-75,75])for(const z of [-50,50]){
        const point=new Vector3(x,0,z).project(camera);
        expect(Math.abs(point.x)).toBeLessThanOrEqual(.920001);
        expect(Math.abs(point.y)).toBeLessThanOrEqual(.920001);
        expect(Math.abs(point.z)).toBeLessThan(1);
      }
      const right=new Vector3(1,0,0).applyQuaternion(camera.quaternion).project(camera);
      const up=new Vector3(0,1,0).applyQuaternion(camera.quaternion).project(camera);
      expect(right.x*width).toBeCloseTo(up.y*height);
    }
  );
  it('has a finite projection when the scene host is temporarily hidden',()=>{
    const {aspect,fov}=sceneLens(0,0);
    expect(aspect).toBe(1);
    expect(fov).toBeGreaterThan(0);
    expect(fov).toBeLessThan(180);
  });
});

describe('scene keyboard controls',()=>{
  const key={ctrlKey:false,altKey:false,metaKey:false,shiftKey:false};
  it.each([
    ['ArrowLeft','left'],['ArrowRight','right'],['ArrowUp','north'],['ArrowDown','south'],
    ['Equal','closer'],['NumpadAdd','closer'],['Minus','farther'],['NumpadSubtract','farther'],
    ['Home','fit'],['KeyF','focus']
  ])('routes %s to %s only without browser modifiers',(code,action)=>{
    expect(cameraShortcut({...key,code})).toBe(action);
    for(const modifier of ['ctrlKey','altKey','metaKey']){
      expect(cameraShortcut({...key,code,[modifier]:true})).toBeUndefined();
    }
  });
  it('allows horizontal pan and leaves focus navigation to the browser',()=>{
    expect(cameraShortcut({...key,code:'ArrowLeft',shiftKey:true})).toBe('west');
    expect(cameraShortcut({...key,code:'ArrowRight',shiftKey:true})).toBe('east');
    expect(cameraShortcut({...key,code:'Tab',shiftKey:true})).toBeUndefined();
    expect(cameraShortcut({...key,code:'Escape'})).toBeUndefined();
  });
});

describe('camera gesture arbitration',()=>{
  const touch={pointerId:1,clientX:50,clientY:60,shiftKey:false,isPrimary:true,button:0,pointerType:'touch'};
  it('allows touch jitter without picking multiple times',()=>{
    const gesture=new CameraGesture();
    expect(gesture.begin(touch)).toBe(true);
    const jitter={...touch,clientX:56,clientY:61};
    expect(gesture.move(jitter)).toBeNull();
    expect(gesture.end(jitter)).toBe(true);
    expect(gesture.end(jitter)).toBe(false);
  });
  it('handles a pan, including its return to the origin, without picking',()=>{
    const gesture=new CameraGesture();
    gesture.begin({...touch,shiftKey:true,pointerType:'mouse'});
    expect(gesture.move({...touch,clientX:55})).toEqual({dx:5,dy:0,pan:true});
    expect(gesture.move(touch)).toEqual({dx:-5,dy:0,pan:true});
    expect(gesture.end(touch)).toBe(false);
  });
  it('ignores interrupted contacts, secondary gestures, and releases distant from the press',()=>{
    const gesture=new CameraGesture();
    gesture.begin(touch);
    expect(gesture.move({...touch,pointerId:2,clientY:94})).toBeNull();
    expect(gesture.begin({...touch,pointerId:2,isPrimary:false})).toBe(false);
    expect(gesture.end(touch)).toBe(false);
    expect(gesture.begin({...touch,button:2})).toBe(false);
    gesture.begin(touch);
    gesture.cancel(touch.pointerId);
    expect(gesture.end(touch)).toBe(false);
    gesture.begin(touch);
    expect(gesture.end({...touch,clientY:140})).toBe(false);
  });
  it('tracks only the captured pointer when orbiting',()=>{
    const gesture=new CameraGesture();
    gesture.begin(touch);
    gesture.cancel(3);
    expect(gesture.end({...touch,pointerId:3})).toBe(false);
    expect(gesture.move({...touch,clientY:70})).toEqual({dx:0,dy:10,pan:false});
    expect(gesture.end(touch)).toBe(false);
  });
});
