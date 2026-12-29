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

// A record model is a map symbol, not a surveyed footprint. At a lone
// position there are no neighbours to obscure, even in the area overview.
// Keep the anchor fixed and leave room above or below it for the name.
export function recordSymbolSize(factor:number,width:number,height:number,
  u:number,v:number,alone:boolean,zoom:number,focused=false){
  const room=Math.max(v,height-v);
  const limit=Math.min(28,width/23,height/20,Math.max(1,(room-50)/10),
    Math.max(1,Math.min(u,width-u)/10),Math.max(1,v/10),Math.max(1,(height-v)/7));
  const preferred=focused?limit:alone?Math.max(9+2.5*(zoom-1),factor*1.55):Math.max(2.9,factor);
  // A centred model must still respond to zoom even when it already fills
  // the available label clearance at the initial camera angle.
  const ceiling=alone?limit*(.64+.12*zoom):limit;
  return Math.max(1,Math.min(preferred,ceiling));
}

// Draw the selection on the ground plane, below the elevated symbol. The
// reticle is screen furniture, separate from the measured grid and boundary.
export function drawRecordFooting(ctx:CanvasRenderingContext2D,x:number,y:number,
  size:number,selected:boolean,compression:number){
  ctx.save();ctx.translate(x,y);ctx.scale(1,compression);
  const radius=Math.max(19,11.3*size);
  if(selected){
    const glow=ctx.createRadialGradient(0,0,0,0,0,radius*1.36);
    glow.addColorStop(0,'#48f2de4a');glow.addColorStop(.74,'#48f2de18');glow.addColorStop(1,'#48f2de00');
    ctx.fillStyle=glow;ctx.fillRect(-radius*1.4,-radius*1.4,radius*2.8,radius*2.8);
    ctx.strokeStyle='#6beada88';ctx.lineWidth=1.3;
    ctx.beginPath();ctx.arc(0,0,radius,0,2*Math.PI);ctx.stroke();
    ctx.strokeStyle='#8affed';ctx.lineWidth=2.4;
    ctx.beginPath();
    for(let i=0;i<4;i++){
      const angle=i*Math.PI/2;
      ctx.moveTo(radius*Math.cos(angle-.23),radius*Math.sin(angle-.23));
      ctx.arc(0,0,radius,angle-.23,angle+.23);
    }
    ctx.stroke();
  }
  const shadow=ctx.createRadialGradient(0,0,0,0,0,size*10);
  shadow.addColorStop(0,'#020f20dc');shadow.addColorStop(.65,'#020f208a');shadow.addColorStop(1,'#020f2000');
  ctx.fillStyle=shadow;ctx.fillRect(-size*10,-size*10,size*20,size*20);
  ctx.restore();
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
  shade.addColorStop(0,'#193d53');shade.addColorStop(1,'#07182b');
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
    ctx.strokeStyle=major?'#80ccdc4a':'#80ccdc20';ctx.lineWidth=major?1.2:1;ctx.stroke();
  }
  if(boundary.length>=3&&boundary.every(p=>Number.isFinite(p[0])&&Number.isFinite(p[1]))){
    ctx.beginPath();
    for(const [x,y] of boundary){
      const pt=project(x!,y!);ctx.lineTo(pt.x,pt.y);
    }
    ctx.closePath();ctx.fillStyle='#4dcfd111';ctx.fill();
    ctx.strokeStyle='#76dad2';ctx.lineWidth=1.4;ctx.setLineDash([7,5]);ctx.stroke();ctx.setLineDash([]);
    for(const [x,y] of boundary){
      const pt=project(x!,y!);
      ctx.fillStyle='#a0fff1';ctx.fillRect(pt.x-2,pt.y-2,4,4);
    }
  }
  const north=Math.atan2(-c*compression,s);
  ctx.save();ctx.translate(width-37,37);
  ctx.fillStyle='#081c30e0';ctx.beginPath();ctx.arc(0,0,26,0,2*Math.PI);ctx.fill();
  ctx.strokeStyle='#50758b';ctx.lineWidth=1;ctx.stroke();
  // North follows the arrow as the camera turns. Keep the letter upright.
  ctx.font='bold 10px system-ui';ctx.textAlign='center';ctx.fillStyle='#dcfffa';
  ctx.fillText('N',Math.cos(north)*18,Math.sin(north)*18+3.5);
  ctx.rotate(north);
  ctx.beginPath();ctx.moveTo(10,0);ctx.lineTo(-10,5.5);ctx.lineTo(-6,0);ctx.closePath();
  ctx.fillStyle='#66f0db';ctx.fill();
  ctx.beginPath();ctx.moveTo(10,0);ctx.lineTo(-10,-5.5);ctx.lineTo(-6,0);ctx.closePath();
  ctx.fillStyle='#dcfffa';ctx.fill();ctx.restore();
}
