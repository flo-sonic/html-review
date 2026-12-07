import { componentPreview, duplicatePreview } from "./drawing-preview.js";
import { operationBounds } from "./drawing-layout.js";
import { routePath, routeMiddle } from './drawing-routing.js';

export function portAt(point, rect) {
  return { x: rect.width ? (point.x - rect.x) / rect.width : .5, y: rect.height ? (point.y - rect.y) / rect.height : .5 };
}
export function pointAtPort(port, rect) {
  return { x: rect.x + port.x * rect.width, y: rect.y + port.y * rect.height };
}
export function nearestPort(point, rect) {
  const x = Math.max(rect.x, Math.min(rect.x + rect.width, point.x));
  const y = Math.max(rect.y, Math.min(rect.y + rect.height, point.y));
  const candidates = [{ x: rect.x, y }, { x: rect.x + rect.width, y }, { x, y: rect.y }, { x, y: rect.y + rect.height }];
  return candidates.sort((a,b) => Math.hypot(a.x-point.x,a.y-point.y)-Math.hypot(b.x-point.x,b.y-point.y))[0];
}
/** Warp a route by arc length, preserving bends and a curved route's silhouette. */
export function reconnectRoute(points, from = points[0], to = points.at(-1)) {
  const lengths = [0];
  for (let i=1;i<points.length;i++) lengths.push(lengths.at(-1)+Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y));
  const a=points[0],b=points.at(-1),length=lengths.at(-1);
  return points.map((p,i) => {
    const t=length ? lengths[i]/length : i/(points.length-1);
    return { x:p.x+(from.x-a.x)*(1-t)+(to.x-b.x)*t, y:p.y+(from.y-a.y)*(1-t)+(to.y-b.y)*t };
  });
}
export function routeBounds(points) {
  const x=Math.min(...points.map(p=>p.x)),y=Math.min(...points.map(p=>p.y));
  return {x,y,width:Math.max(...points.map(p=>p.x))-x,height:Math.max(...points.map(p=>p.y))-y};
}
export function distanceToRoute(point, points) {
  let distance=Infinity;
  for(let i=1;i<points.length;i++) {
    const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y;
    const t=Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.y-a.y)*dy)/(dx*dx+dy*dy||1)));
    distance=Math.min(distance,Math.hypot(point.x-a.x-t*dx,point.y-a.y-t*dy));
  }
  return distance;
}
export function connectorPoints(el, win) {
  const m=el.getScreenCTM?.();
  if(!m)return null;
  const screen=p=>({x:m.a*p.x+m.c*p.y+m.e+win.scrollX,y:m.b*p.x+m.d*p.y+m.f+win.scrollY});
  try {
    if(el.localName==="line") {
      if(!el.hasAttribute("x1")&&!el.hasAttribute("x2")&&el.getTotalLength?.())return [screen(el.getPointAtLength(0)),screen(el.getPointAtLength(el.getTotalLength()))];
      const n=name=>el[name]?.baseVal?.value ?? Number(el.getAttribute(name));
      return [screen({x:n("x1"),y:n("y1")}),screen({x:n("x2"),y:n("y2")})];
    }
    if(el.localName==="polyline" && el.points?.numberOfItems) return Array.from({length:el.points.numberOfItems},(_,i)=>screen(el.points.getItem(i)));
    const length=el.getTotalLength(),steps=Math.max(2,Math.min(128,Math.ceil(length/8)));
    return Array.from({length:steps+1},(_,i)=>screen(el.getPointAtLength(length*i/steps)));
  } catch { return null; }
}

/** Render an inert native-styled connector, including its marker definitions. */
export function connectionPreview(d, id, context) {
  const copies=new Map(),c=d.connection,original=context.find(c.path);
  if(!original)return null;
  const group=duplicatePreview({...d,tool:"duplicate",box:null,targetBounds:d.start.bounds},id,{...context,onClone:(source,copy)=>copies.set(source,copy)});
  let path=copies.get(original);
  const matrix=original.getScreenCTM?.();
  if(!path||!matrix)return null;
  const det=matrix.a*matrix.d-matrix.b*matrix.c;
  if(!det)return null;
  const local=p=>{const x=p.x-context.win.scrollX-matrix.e,y=p.y-context.win.scrollY-matrix.f;return {x:(matrix.d*x-matrix.c*y)/det,y:(matrix.a*y-matrix.b*x)/det};};
  const points=c.points.map(local),a=points[0],b=points.at(-1);
  if (c.routing && path.localName !== 'path') {
    const replacement=context.doc.createElementNS('http://www.w3.org/2000/svg','path');
    for (const attr of path.attributes) replacement.setAttribute(attr.name,attr.value);
    for (const name of ['x1','x2','y1','y2','points']) replacement.removeAttribute(name);
    // A <line> ignores fill, but a <path> defaults to black: keep the route a stroke.
    if (path.localName === 'line') replacement.style.setProperty('fill','none');
    path.replaceWith(replacement); path=replacement;
  }
  if(path.localName==="line") for(const [name,value] of Object.entries({x1:a.x,y1:a.y,x2:b.x,y2:b.y}))path.setAttribute(name,value);
  else if(path.localName==="polyline")path.setAttribute("points",points.map(p=>p.x+","+p.y).join(" "));
  else path.setAttribute("d",routePath(points,c.routing));
  const style=context.win.getComputedStyle(original);
  if(c.markerAtStart) { path.style.setProperty("marker-end",path.style.getPropertyValue("marker-start"));path.style.setProperty("marker-start","none"); }
  // CSS geometry declarations would otherwise override the cloned attributes.
  for(const name of ["d","x1","y1","x2","y2"])path.style.removeProperty(name);
  const old=c.originalPoints[Math.floor((c.originalPoints.length-1)/2)],now=c.points[Math.floor((c.points.length-1)/2)];
  const oldMid=c.originalPoints.length===2?{x:(c.originalPoints[0].x+c.originalPoints[1].x)/2,y:(c.originalPoints[0].y+c.originalPoints[1].y)/2}:old;
  const newMid=c.routing?routeMiddle(c.points):c.points.length===2?{x:(c.points[0].x+c.points[1].x)/2,y:(c.points[0].y+c.points[1].y)/2}:now;
  for(const ref of c.labelMembers||[]) {
    const source=context.find(ref),copy=copies.get(source),m=source?.getScreenCTM?.();
    if(!copy||!m)continue;
    if(source.matches("text"))copy.dataset.sourceLabel=ref.selector;
    const op=context.sourceOperations?.findLast(d=>d.members.some(r=>{const el=context.find(r);return el&&el.contains(source);}));
    let dx=newMid.x-oldMid.x,dy=newMid.y-oldMid.y;
    if(op) {
      const original=context.bounds(context.find(op.box||op.start)),target=context.displayedBounds(operationBounds(op),op.surface);
      dx=target.x-original.x;dy=target.y-original.y;
      for(const [el,properties] of componentPreview(op,context))if(el===source)for(const [name,value] of Object.entries(properties))if(name!=="translate")copy.style.setProperty(name,value);
    }
    const determinant=m.a*m.d-m.b*m.c;
    if(determinant)copy.style.translate=((m.d*dx-m.c*dy)/determinant)+"px "+((m.a*dy-m.b*dx)/determinant)+"px";
  }
  const label=copies.get(context.find(c.label));
  if(label)label.textContent=d.text;
  else if(d.text) {
    const text=context.doc.createElementNS("http://www.w3.org/2000/svg","text");
    text.setAttribute("x",newMid.x);text.setAttribute("y",newMid.y-8);text.setAttribute("text-anchor","middle");
    text.setAttribute("fill",style.stroke);text.setAttribute("font-size","14");text.textContent=d.text;group.append(text);
  }
  return group;
}
