import type { PlacedObject } from './relief';

// Several records can have exactly the same reported position. One model at
// that point represents the selected record. Never spread them onto invented
// neighbouring coordinates, or infer a position from the name of an area.
export function recordedLocations(items:PlacedObject[],selected:string|null){
  const groups=new Map<string,PlacedObject[]>();
  for(const item of items){
    // Match reliefProjection before grouping. An invalid height must not hide
    // a valid report sharing the same east and north coordinates.
    if(!Number.isFinite(item.x)||!Number.isFinite(item.y)||!Number.isFinite(item.elevation??0)||item.visual)continue;
    const key=item.x+','+item.y;
    const group=groups.get(key);
    if(group)group.push(item);
    else groups.set(key,[item]);
  }
  const points:PlacedObject[]=[];
  let here:PlacedObject[]=[];
  for(const group of groups.values()){
    const chosen=group.find(item=>item.key===selected);
    if(chosen)here=group;
    points.push(chosen??group[0]!);
  }
  let left=Infinity,bottom=Infinity,right=-Infinity,top=-Infinity;
  for(const p of points){
    left=Math.min(left,p.x);bottom=Math.min(bottom,p.y);
    right=Math.max(right,p.x);top=Math.max(top,p.y);
  }
  // Pad the extent of the reported positions, not the empty area around a
  // single report. Preserve the original boundary for the Full area option.
  const dx=Math.max(26,(right-left)*.18),dy=Math.max(22,(top-bottom)*.18);
  const extent=points.length?[[left-dx,bottom-dy],[right+dx,top+dy]]:[];
  return {points,here,extent};
}

// Grid spacing is in the same local metres as the API's x_m and y_m. A grid
// interval is not a claim about the size or orientation of the model icon.
export function gridSpacing(factor:number){
  if(!Number.isFinite(factor)||factor<=0)return 1;
  const raw=55/factor,power=10**Math.floor(Math.log10(raw));
  return power*(raw/power>5?10:raw/power>2?5:raw/power>1?2:1);
}

export function drawRecordGrid(ctx:CanvasRenderingContext2D,
  lens:{width:number;height:number;cx:number;cy:number;ox:number;oy:number;c:number;s:number;factor:number},
  boundary:number[][],compression:number){
  const {width,height,cx,cy,ox,oy,c,s,factor}=lens;
  const step=gridSpacing(factor),reach=Math.hypot(width,height)/(factor*compression);
  const project=(x:number,y:number)=>({
    x:ox+((x-cx)*c+(y-cy)*s)*factor,
    y:oy+((x-cx)*s-(y-cy)*c)*factor*compression,
  });
  const shade=ctx.createRadialGradient(width*.5,height*.48,0,width*.5,height*.5,Math.max(width,height)*.72);
  shade.addColorStop(0,'#234b5d');shade.addColorStop(1,'#0a1d30');
  ctx.fillStyle=shade;ctx.fillRect(0,0,width,height);
  for(const major of [false,true]){
    ctx.beginPath();
    for(const axis of [0,1]){
      const centre=axis?cy:cx;
      const first=Math.floor((centre-reach)/step);
      const count=Math.min(512,Math.ceil(2*reach/step)+2);
      for(let i=0;i<count;i++){
        const line=first+i;
        if((line%5===0)!==major)continue;
        const a=axis?project(cx-reach,line*step):project(line*step,cy-reach);
        const b=axis?project(cx+reach,line*step):project(line*step,cy+reach);
        ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);
      }
    }
    ctx.strokeStyle=major?'#80ccdc55':'#80ccdc24';ctx.lineWidth=major?1.3:1;ctx.stroke();
  }
  if(boundary.length>=3&&boundary.every(p=>Number.isFinite(p[0])&&Number.isFinite(p[1]))){
    ctx.beginPath();
    for(const [x,y] of boundary){
      const pt=project(x!,y!);ctx.lineTo(pt.x,pt.y);
    }
    ctx.closePath();ctx.fillStyle='#47dbbe0b';ctx.fill();
    ctx.strokeStyle='#7adbd9';ctx.lineWidth=1.7;ctx.setLineDash([7,5]);ctx.stroke();ctx.setLineDash([]);
  }
  const north=Math.atan2(-c*compression,s);
  ctx.save();ctx.translate(width-32,32);
  ctx.fillStyle='#081c30d9';ctx.beginPath();ctx.arc(0,0,24,0,2*Math.PI);ctx.fill();
  ctx.rotate(north);ctx.beginPath();ctx.moveTo(15,0);ctx.lineTo(-7,6);ctx.lineTo(-3,0);ctx.lineTo(-7,-6);ctx.closePath();
  ctx.fillStyle='#7ff8e8';ctx.fill();ctx.restore();
  ctx.font='bold 11px system-ui';ctx.textAlign='center';ctx.fillStyle='#e2f4ff';ctx.fillText('N',width-32,70);
  ctx.textAlign='left';
}
