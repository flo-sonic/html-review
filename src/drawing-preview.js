import { operationBounds } from "./drawing-layout.js";

const SVG = "http://www.w3.org/2000/svg";
const paints = ["fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "stroke-opacity", "marker-start", "marker-mid", "marker-end", "vector-effect", "opacity", "filter", "clip-path", "paint-order", "font-family", "font-size", "font-weight", "font-style", "letter-spacing", "text-anchor", "dominant-baseline", "color", "background-color", "border", "border-radius", "box-shadow", "padding", "margin", "box-sizing", "display", "text-align", "line-height", "white-space", "text-decoration", "gap", "align-items", "justify-content", "flex-direction", "flex-grow", "flex-shrink", "flex-basis", "position", "top", "left", "right", "bottom"];

/** Produce disposable CSS edits without touching any source attributes. */
export function componentPreview(d, { win, find, bounds, displayedBounds }) {
  const roots = d.members.map(find).filter(Boolean), edits = new Map();
  if (!roots.length || !find(d.box || d.start)) return edits;
  const put = (el, properties) => edits.set(el, { ...(edits.get(el) || {}), ...properties });
  if (d.tool === "delete") { roots.forEach(el => put(el, { visibility:"hidden" })); return edits; }
  const original = bounds(find(d.box || d.start)), target = displayedBounds(operationBounds(d), d.surface);
  const dx = target.x - original.x, dy = target.y - original.y;
  const translate = (el, x, y) => {
    const m = el.parentElement?.getScreenCTM?.(), det = m && m.a * m.d - m.b * m.c;
    if (det) { const localX = (m.d*x - m.c*y)/det; y = (m.a*y - m.b*x)/det; x = localX; }
    const base = win.getComputedStyle(el).translate?.split(/\s+/) || [];
    const bx = base[0] && base[0] !== "none" ? base[0] : "0px", by = base[1] || "0px";
    put(el, { translate:"calc("+bx+" + "+x+"px) calc("+by+" + "+y+"px)" });
  };
  roots.forEach(el => translate(el, dx, dy));
  const box = find(d.box);
  if (!box || !original.width || !original.height) return edits;
  const sx = target.width / original.width, sy = target.height / original.height;
  if (Math.abs(sx-1)<.0001 && Math.abs(sy-1)<.0001) return edits;
  if (box.namespaceURI !== SVG) {
    put(box, { width:(box.offsetWidth || original.width)*sx+"px", height:(box.offsetHeight || original.height)*sy+"px", "box-sizing":"border-box" });
    return edits;
  }
  const resizeShape = el => {
    const r = bounds(el), m = el.getScreenCTM?.();
    const style=win.getComputedStyle(el);
    const localWidth = (style.width?.endsWith("px") && parseFloat(style.width)) || el.width?.baseVal?.value || Number(el.getAttribute("width")) || r.width/(Math.hypot(m?.a || 1,m?.b || 0));
    const localHeight = (style.height?.endsWith("px") && parseFloat(style.height)) || el.height?.baseVal?.value || Number(el.getAttribute("height")) || r.height/(Math.hypot(m?.c || 0,m?.d || 1));
    put(el, { width:localWidth*sx+"px", height:localHeight*sy+"px" });
  };
  resizeShape(box);
  const contents = new Set(roots.flatMap(el => [el, ...el.querySelectorAll("rect, text, foreignObject")]));
  for (const el of contents) {
    if (el === box || !el.matches("rect, text") && el.localName !== "foreignObject") continue;
    const r = bounds(el), text = el.matches("text") || el.localName === "foreignObject";
    const x = (r.x + (text ? r.width/2 : 0) - original.x) * (sx-1);
    const y = (r.y + (text ? r.height/2 : 0) - original.y) * (sy-1);
    translate(el, x + (roots.includes(el) ? dx : 0), y + (roots.includes(el) ? dy : 0));
    if (el.matches("rect")) resizeShape(el);
  }
  return edits;
}

/** Clone only inert presentation elements for the copy preview, never source HTML. */
export function duplicatePreview(d, id, context) {
  const { doc, win, find, bounds, displayedBounds } = context;
  const group = doc.createElementNS(SVG, "g"), copies = new Map(), ids = new Map();
  const allowed = new Set(["g","rect","circle","ellipse","line","path","polygon","polyline","text","tspan","foreignObject","svg","defs","linearGradient","radialGradient","stop","marker","clipPath","symbol","use","filter","feGaussianBlur","feOffset","feBlend","feColorMatrix","feDropShadow","feFlood","feComposite","feMerge","feMergeNode","div","span","p","strong","em","b","i","br","ul","li"]);
  const clone = (el) => {
    if (el.nodeType === 3) return doc.createTextNode(el.textContent);
    if (el.nodeType !== 1 || !allowed.has(el.localName)) return null;
    const copy = doc.createElementNS(el.namespaceURI, el.localName);
    copies.set(el,copy);
    context.onClone?.(el,copy);
    for (const attr of el.attributes) {
      if (/^on/i.test(attr.name) || ["style","contenteditable","tabindex"].includes(attr.name)) continue;
      if (/href$/i.test(attr.name) && !attr.value.startsWith("#")) continue;
      copy.setAttribute(attr.name,attr.value);
      if (attr.name === "id") ids.set(attr.value,"copy-"+id+"-"+attr.value);
    }
    const computed = win.getComputedStyle(el);
    for (const name of paints) { const value=computed.getPropertyValue(name); if (value) copy.style.setProperty(name,value); }
    for (const child of el.childNodes) { const cloned=clone(child); if (cloned) copy.append(cloned); }
    return copy;
  };
  const edits = componentPreview(d,context);
  const original = bounds(find(d.box || d.start)), target = displayedBounds(operationBounds(d),d.surface);
  const dx=target.x-original.x,dy=target.y-original.y;
  const sourceSvg=find(d.start)?.closest("svg");
  for (const defs of sourceSvg?.querySelectorAll("defs") || []) { const copy=clone(defs); if(copy)group.append(copy); }
  for (const ref of d.members) {
    const el=find(ref); if(!el)continue;
    const copy=clone(el); if(!copy)continue;
    const wrapper=doc.createElementNS(SVG,"g"), m=el.getScreenCTM?.();
    const rootEdit=edits.get(el), r=bounds(el);
    if(m) {
      // Capture the root's original transform in the wrapper exactly once.
      wrapper.setAttribute("transform","matrix("+[m.a,m.b,m.c,m.d,m.e+win.scrollX+dx,m.f+win.scrollY+dy].join(" ")+")");
      copy.removeAttribute("transform");
      copy.style.transform="none"; copy.style.translate="none"; copy.style.rotate="none"; copy.style.scale="none";
      wrapper.append(copy);
    } else {
      const foreign=doc.createElementNS(SVG,"foreignObject");
      for(const [name,value] of Object.entries({x:r.x+dx,y:r.y+dy,width:target.width,height:target.height})) foreign.setAttribute(name,value);
      copy.style.position="relative";copy.style.inset="auto";copy.style.margin="0";copy.style.width="100%";copy.style.height="100%";
      foreign.append(copy);wrapper.append(foreign);
    }
    for (const [source,properties] of edits) {
      const child=copies.get(source); if(!child || !copy.contains(child) && child!==copy)continue;
      for(const [name,value] of Object.entries(properties)) if(name!=="translate" || source!==el)child.style.setProperty(name,value);
    }
    if(m && rootEdit?.translate && el!==find(d.box) && (el.matches("text, rect") || el.localName==="foreignObject")) {
      const text=el.matches("text") || el.localName==="foreignObject";
      const ox=(r.x+(text?r.width/2:0)-original.x)*(target.width/(original.width||1)-1);
      const oy=(r.y+(text?r.height/2:0)-original.y)*(target.height/(original.height||1)-1);
      wrapper.setAttribute("transform","matrix("+[m.a,m.b,m.c,m.d,m.e+win.scrollX+dx+ox,m.f+win.scrollY+dy+oy].join(" ")+")");
    }
    group.append(wrapper);
  }
  for (const el of group.querySelectorAll("*")) for(const attr of [...el.attributes]) {
    let value=attr.value;
    if(attr.name==="id") value=ids.get(value)||value;
    else value=value.replace(/#([A-Za-z0-9_.:-]+)/g,(match,id)=>ids.has(id)?"#"+ids.get(id):match);
    el.setAttribute(attr.name,value);
  }
  return group;
}
