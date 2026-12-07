import { drawingMarkup, isSourceOperation } from "./drawing.js";
import { operationBounds, unionBounds, alignBounds, distributeBounds, resizeBounds, snapBounds } from "./drawing-layout.js";
import { componentPreview, duplicatePreview } from "./drawing-preview.js";
import { drawingHistoryShortcut } from './drawing-history.js';
import { portAt, pointAtPort, nearestPort, reconnectRoute, routeBounds, distanceToRoute, connectorPoints, connectionPreview } from "./drawing-connections.js";
import { connectionRoute, segmentBlocked, routeMiddle } from './drawing-routing.js';

/** The drawing layer lives in the SDK's disposable shadow DOM, never in source HTML. */
export function createDrawingLayer(shadow, post) {
  const doc = shadow.ownerDocument, win = doc.defaultView;
  const layer = doc.createElement("div");
  layer.setAttribute("contenteditable", "false");
  layer.innerHTML = `
    <style>
      .drawing-canvas { position:fixed; inset:0; width:100vw; height:100vh; z-index:2147483647; pointer-events:none; overflow:hidden; }
      .drawing-canvas.enabled { pointer-events:auto; touch-action:none; cursor:crosshair; }
      .drawing-canvas:focus { outline:none; }
      .drawing-editor { position:fixed; z-index:2147483647; width:240px; margin:0; padding:0; border:0; background:transparent; color:#26241e; font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; pointer-events:auto; }
      .drawing-editor[hidden], .drawing-selection-actions[hidden] { display:none; }
      .drawing-editor textarea { display:block; box-sizing:border-box; width:100%; min-height:42px; max-height:160px; resize:none; margin:0; padding:9px 11px; border:1px solid #93b5fa; border-radius:8px; outline:none; background:#fff; color:#26241e; box-shadow:0 0 0 3px #3b82f618,0 4px 16px #0001; font:16px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
      .drawing-editor textarea::placeholder { color:#9a978e; }
      .drawing-editor-actions, .drawing-selection-actions { display:flex; align-items:center; gap:3px; width:max-content; margin-top:7px; padding:4px; border:1px solid #e4e2db; border-radius:9px; background:#fff; box-shadow:0 3px 12px #0001; }
      .drawing-editor button, .drawing-selection-actions button { border:0; border-radius:6px; padding:6px 10px; background:transparent; color:#6b6862; font:500 12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; cursor:pointer; }
      .drawing-editor button[type=submit] { background:#1b1a16; color:#fbfaf7; }
      .drawing-editor button:hover, .drawing-selection-actions button:hover { background:#f2f0ea; color:#1b1a16; }
      .drawing-editor button[type=submit]:hover { background:#39362e; color:#fff; }
      .drawing-editor button:focus-visible, .drawing-selection-actions button:focus-visible { outline:2px solid #3b82f6; outline-offset:2px; }
      .drawing-editor-actions kbd { padding:0 5px; color:#8b877d; font:11px/1.4 inherit; }
      .drawing-selection-actions { position:fixed; z-index:2147483647; margin:0; pointer-events:auto; }
      .drawing-selection-actions .delete { color:#b23b2e; }
      .drawing-selection-actions { display:block; max-width:calc(100vw - 16px); }
      .selection-row { display:flex; align-items:center; gap:3px; }
      .selection-count { padding:0 8px; color:#8b877d; font:12px sans-serif; white-space:nowrap; }
      .drawing-selection-actions button:disabled { opacity:.4; cursor:default; }
      .layout-panel { display:flex; flex-wrap:wrap; gap:3px; max-width:320px; margin-top:4px; padding-top:4px; border-top:1px solid #e4e2db; }
      .layout-panel[hidden] { display:none; }
      .drawing-resize-handle { fill:white; stroke:#3b82f6; stroke-width:1.5; pointer-events:all; }
      .drawing-endpoint-handle { fill:white; stroke:#3b82f6; stroke-width:2; pointer-events:all; cursor:crosshair; }
      .connection-controls[hidden] { display:none; }
      .drawing-selection-outline { fill:none; stroke:#3b82f6; stroke-width:1.5; stroke-dasharray:5 3; pointer-events:none; vector-effect:non-scaling-stroke; }
      .drawing-selection-outline.locked { stroke:#8b877d; }
      .drawing-guide { fill:none; stroke:#d946a8; stroke-width:1; pointer-events:none; vector-effect:non-scaling-stroke; }
      .drawing-guide-label { fill:#a72e7f; stroke:white; stroke-width:3; paint-order:stroke; font:11px sans-serif; pointer-events:none; }
      .drawing-bend-handle { fill:#fff; stroke:#3b82f6; stroke-width:1.5; cursor:move; pointer-events:all; }
      .selection-row { flex-wrap:wrap; max-width:420px; }
      .routing-warning { color:#b23b2e; font:12px sans-serif; padding:4px 8px; }
    </style>
    <svg class="drawing-canvas" aria-label="Architecture drawing canvas" xmlns="http://www.w3.org/2000/svg"></svg>
    <form class="drawing-editor" hidden>
      <textarea maxlength="2000" rows="1" aria-label="Diagram text" placeholder="Type here…"></textarea>
      <div class="drawing-editor-actions"><button type="submit">Done</button><button type="button">Cancel</button><kbd>⌘↵</kbd></div>
    </form>
    <div class="drawing-selection-actions" role="group" aria-label="Selected item" hidden>
      <div class="selection-row"><span class="selection-count">Drag or use arrow keys</span>
        <button type="button" data-menu="align" aria-expanded="false">Align</button>
        <button type="button" data-menu="space" aria-expanded="false">Space</button>
        <button type="button" class="duplicate" title="Duplicate (⌘D / Ctrl+D)">Duplicate</button>
        <span class="connection-controls" hidden><button type="button" class="reverse-connection">Reverse</button><button type="button" class="connection-label">Label</button></span>
        <button type="button" class="delete">Delete</button>
      </div>
      <div class="selection-row">
        <button type="button" class="group" title="Group (Cmd/Ctrl+G)">Group</button>
        <button type="button" class="ungroup" title="Ungroup (Cmd/Ctrl+Shift+G)">Ungroup</button>
        <button type="button" class="lock">Lock</button><button type="button" class="unlock">Unlock</button>
        <button type="button" data-menu="route" aria-expanded="false">Route</button>
      </div>
      <div class="layout-panel" data-panel="route" role="group" aria-label="Connection routing" hidden>
        <button type="button" data-route="straight">Straight</button><button type="button" data-route="elbow">Elbow</button><button type="button" data-route="curved">Curved</button>
        <button type="button" class="avoid-boxes" aria-pressed="false">Avoid boxes</button><button type="button" class="reset-bends">Reset bends</button>
      </div>
      <div class="routing-warning" hidden>Route blocked. Move a bend or an endpoint.</div>
      <div class="layout-panel" data-panel="align" role="group" aria-label="Align components" hidden>
        <button type="button" data-align="left">Left</button><button type="button" data-align="center">Center</button><button type="button" data-align="right">Right</button>
        <button type="button" data-align="top">Top</button><button type="button" data-align="middle">Middle</button><button type="button" data-align="bottom">Bottom</button>
      </div>
      <div class="layout-panel" data-panel="space" role="group" aria-label="Distribute spacing" hidden>
        <button type="button" data-space="x">Horizontal spacing</button><button type="button" data-space="y">Vertical spacing</button>
      </div>
    </div>`;
  shadow.append(layer);
  const canvas = layer.querySelector("svg"), editor = layer.querySelector("form"), input = layer.querySelector("textarea");
  const actions = layer.querySelector(".drawing-selection-actions");
  let enabled = false, tool = "arrow", color = "#e34b39", width = 3, dash = false;
  let comments = [], drag = null, editing = null, selection = [], nativeViews = [];
  let disposed = false;
  let historyGroup = null, nudge = null;
  let organizationView = { groups: new Map(), locks: [] };
  function groupChanges(fn, group = null) {
    const previous = historyGroup;
    historyGroup = previous || group || 'draft_' + win.crypto.randomUUID();
    try { return fn(); } finally { historyGroup = previous; }
  }
  // Source attributes stay unchanged; the SDK strips this preview stylesheet.
  const previewStyle = doc.createElement("style");
  previewStyle.setAttribute("data-eh-sdk", "");
  doc.head.append(previewStyle);
  // Drafts survive failed requests and refreshes until the chrome confirms durable storage.
  const drafts = new Map();
  const position = (event) => ({ x: event.clientX + win.scrollX, y: event.clientY + win.scrollY });
  const bounds = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + win.scrollX, y: r.top + win.scrollY, width: r.width, height: r.height };
  };
  const quote = (el) => (el?.textContent?.trim() || el?.getAttribute("aria-label") || el?.getAttribute("data-block") || "").replace(/\s+/g, " ").trim().slice(0, 500);
  const selector = (el) => {
    const parts = [];
    for (let node = el; node && node !== doc.documentElement && node !== doc.body; node = node.parentElement) {
      if (node.id) { parts.unshift(`#${win.CSS.escape(node.id)}`); break; }
      const siblings = [...(node.parentElement?.children || [])].filter((n) => n.localName === node.localName);
      parts.unshift(`${node.localName}:nth-of-type(${siblings.indexOf(node) + 1})`);
    }
    return parts.join(" > ");
  };
  const describe = (el) => el ? { selector: selector(el), quote: quote(el), bounds: bounds(el) } : null;
  const find = (ref) => { try { return ref?.selector ? doc.querySelector(ref.selector) : null; } catch { return null; } };
  const isOperation = isSourceOperation;
  function withoutPreview(fn) {
    const rules = previewStyle.textContent;
    if (rules) previewStyle.textContent = "";
    try { return fn(); } finally { if (rules) previewStyle.textContent = rules; }
  }
  function sourceOperation(ref) {
    return [...comments, ...drafts.values()].filter((c) => isOperation(c.drawing) && c.drawing.tool !== "duplicate" && c.drawing.start.selector === ref.selector).at(-1);
  }
  function under(point) {
    canvas.style.visibility = "hidden";
    const el = doc.elementFromPoint?.(point.x - win.scrollX, point.y - win.scrollY);
    canvas.style.visibility = "";
    return el && el !== doc.documentElement && el !== doc.body ? el : null;
  }
  function target(point) {
    // Connections may also point to a component the reviewer just sketched.
    for (const c of drawingEntries().reverse()) {
      if(c.drawing.tool==='organize')continue;
      if (c.drawing.tool !== "box" && c.drawing.tool !== "duplicate") continue;
      const group = [...canvas.querySelectorAll("g[data-drawing]")].find((g) => g.dataset.drawing === c.id);
      if (!group) continue;
      const r = bounds(group);
      if (point.x >= r.x - 12 && point.x <= r.x + r.width + 12 && point.y >= r.y - 12 && point.y <= r.y + r.height + 12) {
        return { drawingId: c.id, selector: "", quote: c.drawing.text || c.drawing.start?.quote || "New box", bounds: r };
      }
    }
    let el = under(point);
    const elements=sourceTarget(point,true);
    if(elements) {
      const component=describeComponent(elements,point);
      if(component.box)return {...component.box,quote:component.ref.quote};
    }
    // SVG geometry carries no text; prefer its group when it contains a label.
    if (el?.namespaceURI?.includes("svg") && !quote(el)) el = el.closest("g") || el;
    if (el && !quote(el)) el = el.closest("[data-block], [data-container], figure") || el;
    return describe(el);
  }
  function surface(point) {
    const el = under(point);
    return describe(el?.closest("svg, [data-container], figure, section, main"));
  }
  function transform(d) {
    const el = find(d.surface), before = d.surface?.bounds;
    if (!el || !before?.width || !before?.height) return "";
    const now = bounds(el);
    if (!now.width || !now.height) return null; // a different slide or collapsed diagram
    const sx = now.width / before.width, sy = now.height / before.height;
    return `translate(${now.x - before.x * sx} ${now.y - before.y * sy}) scale(${sx} ${sy})`;
  }
  function displayedPoints(d) {
    const el = find(d.surface), before = d.surface?.bounds;
    if (!el || !before?.width || !before?.height) return d.points;
    const now = bounds(el);
    return d.points.map((p) => ({ x: now.x + (p.x - before.x) * now.width / before.width, y: now.y + (p.y - before.y) * now.height / before.height }));
  }
  function hitDrawing(point) {
    // Geometric hit testing gives thin lines a forgiving click target and
    // allows selecting an unfilled box by clicking anywhere inside it.
    for (const c of drawingEntries().reverse()) {
      if (transform(c.drawing) === null) continue;
      if (isOperation(c.drawing) && c.drawing.tool !== "duplicate") continue;
      const points = c.drawing.tool==="arrow"?shownArrow(c.drawing).points:displayedPoints(c.drawing);
      if (c.drawing.tool === "box" || c.drawing.tool === "text" || c.drawing.tool === "duplicate") {
        const group = [...canvas.querySelectorAll("g[data-drawing]")].find((g) => g.dataset.drawing === c.id);
        const r = group && bounds(group);
        const copyRect = c.drawing.tool === "duplicate" && displayedBounds(operationBounds(c.drawing),c.drawing.surface);
        const a = copyRect || points[0], b = copyRect ? {x:copyRect.x+copyRect.width,y:copyRect.y+copyRect.height} : points[1] || { x: a.x + (r?.width || 80), y: a.y + (r?.height || 24) };
        const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
        if (point.x >= x - 6 && point.x <= Math.max(a.x, b.x) + 6 && point.y >= y - 6 && point.y <= Math.max(a.y, b.y) + 6) return c.id;
      } else {
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1], b = points[i];
          const dx = b.x - a.x, dy = b.y - a.y;
          const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
          if (Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy) <= 8) return c.id;
        }
      }
    }
    return null;
  }
  function sourceTarget(point, wholeComponent = false) {
    const el = under(point);
    if (!el) return null;
    const svg = el.closest("svg");
    if (svg) {
      if (el.closest("defs, marker, clipPath, mask, pattern")) return null;
      // Labels are selectable on their own, even inside a node. Clicking the
      // node's shape still moves the complete component and its labels.
      const text = el.closest("text");
      if (text && !wholeComponent) return [text];
      let htmlLabel = el;
      while (htmlLabel && htmlLabel.localName !== "foreignObject") htmlLabel = htmlLabel.parentElement;
      if (htmlLabel && !wholeComponent) return [htmlLabel];
      const connector = el.closest("line, polyline, path");
      if (connector && isConnector(connector)) return connectorMembers(connector);
    } else {
      const text = el.closest("p, span, h1, h2, h3, h4, h5, h6, label");
      if (text && !wholeComponent) return [text];
    }
    const authored = el.closest("[data-block]");
    if (authored) return [authored];
    // Clicking an SVG node's shape selects its owning group, including labels.
    for (let group = el.closest("g"); group; group = group.parentElement?.closest("g")) {
      const shapes = [...group.querySelectorAll("rect, circle, ellipse, polygon, path")].filter((node) => !isConnector(node));
      if (shapes.length && (shapes.length === 1 || group.matches(".node, [data-node]"))) return [group];
    }
    if (el.namespaceURI?.includes("svg")) {
      // Native hit testing requires clicking the painted stroke exactly.
      // Pick nearby connectors geometrically, including dashed/curved ones.
      const parent = el.parentElement;
      if (!parent) return null;
      // A component may be an ungrouped SVG shape with sibling labels.
      const shapes = [...parent.children].filter((n) => n.matches("rect, circle, ellipse, polygon"));
      const enclosing = shapes.map((node) => ({ node, r: bounds(node) })).filter(({ r }) =>
        r.width > 0 && r.height > 0 && point.x >= r.x && point.x <= r.x + r.width && point.y >= r.y && point.y <= r.y + r.height);
      enclosing.sort((a, b) => a.r.width * a.r.height - b.r.width * b.r.height);
      const shape = enclosing.find(candidate => candidate.node === el) || enclosing[0];
      if (!shape) {const nearby=hitConnector(svg,point);return nearby?connectorMembers(nearby):null;}
      // Ownership comes from the original diagram, even if a move/resize
      // preview currently overlaps a neighbor's label or badge.
      const members = withoutPreview(() => {
      shape.r = bounds(shape.node);
      const contains = (r, other) => other.x >= r.x && other.y >= r.y && other.x + other.width <= r.x + r.width + 1 && other.y + other.height <= r.y + r.height + 1;
      const nested = shapes.filter(node => node !== shape.node && contains(shape.r, bounds(node)));
      // Small nested rectangles are badges within a component; larger ones
      // are independent nodes inside a scope/container background.
      if (nested.some(node => bounds(node).height > shape.r.height * .2)) return null;
      const labels = [...parent.children].filter((node) => {
        if (!node.matches("text")) return false;
        const r = bounds(node), x = r.x + r.width / 2, y = r.y + r.height / 2;
        return x >= shape.r.x && x <= shape.r.x + shape.r.width && y >= shape.r.y && y <= shape.r.y + shape.r.height;
      });
      return [shape.node, ...nested, ...labels];
      });
      if (members) return members;
      const nearby=hitConnector(svg,point);
      return nearby?connectorMembers(nearby):null;
    }
    const component = el.closest(wholeComponent ? "div, td, th, li, figure" : "p, span, h1, h2, h3, h4, h5, h6, label, div, td, th, li, figure");
    return component && !component.contains(layer) ? [component] : null;
  }
  function isConnector(el) {
    if (!el.matches("line, polyline, path") || el.closest("defs, marker, clipPath, mask, pattern")) return false;
    const style = win.getComputedStyle(el);
    if(el.closest("g.node, g[data-node]")&&!["marker-start","marker-end"].some(name=>{const v=style.getPropertyValue(name);return v&&v!=="none";}))return false;
    const unpainted = (value) => /^(none|transparent|rgba\([^)]*,\s*0\))$/.test(value);
    return style.visibility !== "hidden" && style.display !== "none" && !unpainted(style.stroke) &&
      (el.matches("line, polyline") || unpainted(style.fill) ||
        ["marker-start", "marker-mid", "marker-end"].some((name) => { const value = style.getPropertyValue(name); return value && value !== "none"; }));
  }
  function connectorMembers(el) {
    const group = el.closest("g.edge, g.edgePath, g[data-edge]");
    return [group || el];
  }
  function nativeNodes(svg) {
    const nodes=[...svg.querySelectorAll("rect, circle, ellipse, polygon")].filter(el=>!el.closest("defs, marker, clipPath, mask"));
    return nodes.filter(el=>{const r=bounds(el);return !nodes.some(other=>{if(other===el)return false;const b=bounds(other);return b.height>r.height*.2&&b.x>=r.x&&b.y>=r.y&&b.x+b.width<=r.x+r.width&&b.y+b.height<=r.y+r.height;});}).map(el=>{
      const ref=describe(el),r=ref.bounds;
      if(!r.width||!r.height)return null;
      const labels=[...el.parentElement.querySelectorAll("text")].filter(text=>{const b=bounds(text);return b.x+b.width/2>=r.x&&b.x+b.width/2<=r.x+r.width&&b.y+b.height/2>=r.y&&b.y+b.height/2<=r.y+r.height;});
      ref.quote=labels.map(quote).filter(Boolean).join(" ").slice(0,500)||ref.quote||"Component";
      return ref;
    }).filter(Boolean);
  }
  function nativeConnection(el) {
    let points=connectorPoints(el,win);if(!points||points.length<2)return null;
    const svg=el.closest("svg"),nodes=nativeNodes(svg),style=win.getComputedStyle(el);
    const marked=name=>{const v=style.getPropertyValue(name);return v&&v!=="none";};
    const markerAtStart=!!marked("marker-start")&&!marked("marker-end");
    if(markerAtStart)points=points.toReversed();
    const attach=p=>{
      const candidates=nodes.map(ref=>({ref,distance:Math.hypot(nearestPort(p,ref.bounds).x-p.x,nearestPort(p,ref.bounds).y-p.y)})).filter(c=>c.distance<=16);
      candidates.sort((a,b)=>a.distance-b.distance||a.ref.bounds.width*a.ref.bounds.height-b.ref.bounds.width*b.ref.bounds.height);
      const ref=candidates[0]?.ref;return ref?{...ref,port:portAt(p,ref.bounds)}:null;
    };
    const group=el.closest("g.edge, g[data-edge]"),a=points[0],b=points.at(-1),mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
    const directed=marked("marker-start")||marked("marker-end");
    const other=[...svg.querySelectorAll("line, polyline, path")].filter(node=>isConnector(node)&&(!directed||["marker-start","marker-end"].some(name=>{const v=win.getComputedStyle(node).getPropertyValue(name);return v&&v!=="none";}))).map(node=>({node,points:connectorPoints(node,win)})).filter(c=>c.points);
    const candidates=[...svg.querySelectorAll("text")].map(text=>{const r=bounds(text);return {text,point:{x:r.x+r.width/2,y:r.y+r.height/2}};}).filter(({text,point:p})=>{
      if(group?.contains(text))return true;
      if(nodes.some(n=>n.bounds.width>25&&n.bounds.height>25&&p.x>=n.bounds.x&&p.x<=n.bounds.x+n.bounds.width&&p.y>=n.bounds.y&&p.y<=n.bounds.y+n.bounds.height+20))return false;
      if(Math.hypot(p.x-mid.x,p.y-mid.y)>65||distanceToRoute(p,points)>40)return false;
      return other.sort((x,y)=>distanceToRoute(p,x.points)-distanceToRoute(p,y.points))[0]?.node===el;
    }).sort((x,y)=>Math.hypot(x.point.x-mid.x,x.point.y-mid.y)-Math.hypot(y.point.x-mid.x,y.point.y-mid.y));
    const label=candidates[0]?.text,labelMembers=label?[label]:[];
    if(label) {
      const p=candidates[0].point;
      for(const node of label.parentElement.children)if(node.matches("rect")) {const r=bounds(node);if(r.width<=100&&r.height<=25&&p.x>=r.x&&p.x<=r.x+r.width&&p.y>=r.y&&p.y<=r.y+r.height)labelMembers.unshift(node);}
    }
    const routing=el.getAttribute('data-hr-routing');let waypoints=[];
    if(['straight','elbow','curved'].includes(routing)) {
      try {
        const saved=JSON.parse(el.getAttribute('data-hr-waypoints')||'[]'),matrix=el.getScreenCTM?.();
        if(matrix&&Array.isArray(saved)&&saved.length<=64&&saved.every(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y)))waypoints=saved.map(p=>({x:matrix.a*p.x+matrix.c*p.y+matrix.e+win.scrollX,y:matrix.b*p.x+matrix.d*p.y+matrix.f+win.scrollY}));
      } catch {}
    }
    return {path:describe(el),points,originalPoints:points,from:attach(a),to:attach(b),label:describe(label),labelMembers:labelMembers.map(describe),text:quote(label),reversed:false,markerAtStart,
      ...(['straight','elbow','curved'].includes(routing)?{routing,waypoints,avoidBoxes:el.getAttribute('data-hr-avoid-boxes')==='true'}:{})};
  }
  function connectionMembers(el,c) {
    const roots=connectorMembers(el),members=[...roots];
    for(const ref of c.labelMembers) {const label=find(ref);if(label&&!roots.some(root=>root.contains(label)))members.push(label);}
    return members;
  }
  function hitConnector(svg, point) {
    if (!svg) return null;
    let nearest = null, distance = 8;
    for (const el of svg.querySelectorAll("line, polyline, path")) {
      if (!isConnector(el)) continue;
      const r = bounds(el);
      if (point.x < r.x - distance || point.x > r.x + r.width + distance || point.y < r.y - distance || point.y > r.y + r.height + distance) continue;
      const matrix = el.getScreenCTM?.();
      if (!matrix || !el.getTotalLength || !el.getPointAtLength) continue;
      try {
        const length = el.getTotalLength();
        if (!length) continue;
        const scale = Math.max(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d));
        const steps = Math.max(1, Math.min(2000, Math.ceil(length * scale / 4)));
        const screenPoint = (offset) => {
          const p = el.getPointAtLength(offset);
          return { x: matrix.a * p.x + matrix.c * p.y + matrix.e + win.scrollX, y: matrix.b * p.x + matrix.d * p.y + matrix.f + win.scrollY };
        };
        let a = screenPoint(0);
        for (let i = 1; i <= steps; i++) {
          const b = screenPoint(length * i / steps), dx = b.x - a.x, dy = b.y - a.y;
          const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
          const d = Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
          if (d <= distance) { nearest = el; distance = d; }
          a = b;
        }
      } catch { /* An unrendered or invalid SVG path has no usable geometry. */ }
    }
    return nearest;
  }
  function drawingEntries() {
    const entries = new Map(comments.map(c => [c.id,c]));
    for(const d of drafts.values()) {
      if(d.originalId) entries.delete(d.originalId);
      entries.set(d.id,d);
    }
    return [...entries.values()];
  }
  function organizationKey(ref) {
    if (!ref.drawingId) return ref.selector;
    const entry = drawingEntries().find(c => c.id === ref.drawingId || c.originalId === ref.drawingId);
    return entry?.originalId || entry?.id || ref.drawingId;
  }
  function organizationRef(item) {
    if (item.component) return { ...item.component.ref, members: item.component.members, ...(item.component.box ? { box: item.component.box } : {}) };
    return { drawingId: item.id, selector: '', quote: itemDrawing(item)?.text || 'Sketch', bounds: itemBounds(item) };
  }
  function organizationItem(ref) {
    if (ref.drawingId) {
      const entry = drawingEntries().find(c => c.id === ref.drawingId || c.originalId === ref.drawingId);
      return entry && entry.drawing.tool !== 'organize' ? { id: entry.id, key: entry.id, drawing: entry.drawing } : null;
    }
    const root = find(ref); if (!root) return null;
    const elements = (ref.members || [ref]).map(find).filter(Boolean);
    const component = describeComponent(elements.length ? elements : [root], { x: ref.bounds.x, y: ref.bounds.y });
    if (ref.box) component.box = ref.box;
    if (sourceOperation(component.ref)?.drawing.tool === 'delete') return null;
    return { key: component.ref.selector, component };
  }
  function readOrganization() {
    const groups = new Map(), locks = [];
    withoutPreview(() => {
      for (const el of doc.querySelectorAll('[data-hr-group]')) {
        const groupId = el.getAttribute('data-hr-group');
        let members;
        try { members = JSON.parse(el.getAttribute('data-hr-members') || 'null'); } catch {}
        const refs = Array.isArray(members) ? members.slice(0,100).map(selector => find({ selector })).filter(Boolean).map(describe) : [describe(el)];
        const item = { ...describe(el), members: refs };
        if (!groups.has(groupId)) groups.set(groupId, []); groups.get(groupId).push(item);
      }
      for (const el of doc.querySelectorAll('[data-hr-locked="true"]')) locks.push(describe(el));
    });
    for (const entry of drawingEntries()) {
      const op = entry.drawing.organization; if (!op) continue;
      const keys = new Set(op.items.map(organizationKey));
      if (op.action === 'group') {
        for (const [id, refs] of groups) { const remaining = refs.filter(r => !keys.has(organizationKey(r))); if (remaining.length > 1) groups.set(id, remaining); else groups.delete(id); }
        groups.set(op.groupId, op.items);
      } else if (op.action === 'ungroup') groups.delete(op.groupId);
      else if (op.action === 'lock') locks.push(...op.items);
      else if (op.action === 'unlock') {
        for (let i = locks.length - 1; i >= 0; i--) if (keys.has(organizationKey(locks[i]))) locks.splice(i,1);
      }
    }
    return { groups, locks };
  }
  function refMatchesItem(ref, item, both = false) {
    if (ref.drawingId) return organizationKey(ref) === organizationKey(organizationRef(item));
    if (!item.component) return false;
    return (ref.members || [ref]).some(r => item.component.members.some(member => {
      const a = find(r), b = find(member); return a && b && (a.contains(b) || (both && b.contains(a)));
    }));
  }
  function isLocked(item) { return organizationView.locks.some(ref => refMatchesItem(ref,item,true)); }
  function itemGroup(item) { return [...organizationView.groups].find(([,refs]) => refs.some(ref => refMatchesItem(ref,item))); }
  function expandedSelection(item) {
    const group = itemGroup(item);
    return group ? group[1].map(organizationItem).filter(Boolean) : [item];
  }
  function organizeSelection(action) {
    if (!selection.length) return;
    drag=null; nudge=null; hideLayoutMenus();
    const refs = selection.map(organizationRef), r = selectionBounds(); if (!r) return;
    const emit = (action, items, groupId) => persist({ version:1, tool:'organize', points:[{x:r.x,y:r.y},{x:r.x+r.width,y:r.y+r.height}], color,width,dash,text:'',
      viewport:{width:win.innerWidth,height:win.innerHeight}, surface:null,start:null,end:null, organization:{action,items,...(groupId?{groupId}:{})} });
    if (action === 'group' && selection.length > 1 && selection.every(canModify)) emit(action,refs,'hr_group_'+win.crypto.randomUUID());
    else if (action === 'ungroup') groupChanges(() => {
      const groups = new Map(selection.map(itemGroup).filter(Boolean)); for (const [id,items] of groups) emit(action,items,id);
    });
    else if (action === 'lock') emit(action,refs);
    else if (action === 'unlock') {
      const locked = organizationView.locks.filter(ref => selection.some(item => refMatchesItem(ref,item,true)));
      const unique = [...new Map(locked.map(ref => [organizationKey(ref),ref])).values()];
      if (unique.length) emit(action,unique);
    }
    render();
  }
  for (const action of ['group','ungroup','lock','unlock']) actions.querySelector('.'+action).addEventListener('click', () => organizeSelection(action));
  function boxCandidates() {
    const native = withoutPreview(() => [...doc.querySelectorAll('svg')].flatMap(nativeNodes));
    const html = [...doc.querySelectorAll('[data-block], [data-node], [data-container], main div, main figure, main li, section div')].filter(el => !el.namespaceURI?.includes('svg') && !el.contains(layer));
    const candidates = [...native, ...html.map(describe)];
    const result=candidates.filter(ref => {
      const el=find(ref), r=endpointBounds(ref)||ref.bounds;
      return r.width>0 && r.height>0 && !selection.some(item => item.component && item.component.members.some(member => {const root=find(member);return root && (root.contains(el)||el.contains(root));}));
    }).map(ref => ({ ref, bounds:endpointBounds(ref)||ref.bounds }));
    for(const entry of drawingEntries())if(['box','duplicate'].includes(entry.drawing.tool)&&!selection.some(item=>item.id===entry.id||item.id===entry.originalId)) {
      const bounds=entry.drawing.tool==='duplicate'?displayedBounds(operationBounds(entry.drawing),entry.drawing.surface):routeBounds(displayedPoints(entry.drawing));
      result.push({ref:{drawingId:entry.id,selector:'',quote:entry.drawing.text,bounds},bounds});
    }
    return result;
  }
  function routeObstacles(from, to) {
    const excluded = [from,to].map(find).filter(Boolean);
    const native = withoutPreview(() => [...doc.querySelectorAll('svg')].flatMap(nativeNodes));
    const html = [...doc.querySelectorAll('[data-block], [data-node], main div')].filter(el => !el.namespaceURI?.includes('svg') && !el.contains(layer)).map(describe);
    const boxes = [...native,...html].filter(ref => !excluded.some(el => el===find(ref)||el.contains(find(ref))||find(ref)?.contains(el))).map(ref => endpointBounds(ref)||ref.bounds);
    for (const entry of drawingEntries()) if (['box','duplicate'].includes(entry.drawing.tool) && ![from?.drawingId,to?.drawingId].some(id=>id===entry.id||id===entry.originalId)) {
      const pending=drag?.changes?.find(ch=>ch.item.id===entry.id),d=pending?.drawing||entry.drawing;
      boxes.push(d.tool==='duplicate'?displayedBounds(operationBounds(d),d.surface):routeBounds(displayedPoints(d)));
    }
    return boxes;
  }
  function displayedBounds(r, ref) {
    const before=ref?.bounds, el=find(ref), now=el&&bounds(el);
    if(!before?.width || !before?.height || !now?.width || !now?.height)return {...r};
    return {x:now.x+(r.x-before.x)*now.width/before.width,y:now.y+(r.y-before.y)*now.height/before.height,width:r.width*now.width/before.width,height:r.height*now.height/before.height};
  }
  function recordedBounds(r, ref) {
    const before=ref?.bounds, el=find(ref), now=el&&bounds(el);
    if(!before?.width || !before?.height || !now?.width || !now?.height)return {...r};
    return {x:before.x+(r.x-now.x)*before.width/now.width,y:before.y+(r.y-now.y)*before.height/now.height,width:r.width*before.width/now.width,height:r.height*before.height/now.height};
  }
  function describeComponent(elements, point) {
    return withoutPreview(() => {
      const root=elements[0],path=root&&(isConnector(root)?root:root.matches("g.edge, g.edgePath, g[data-edge]")?[...root.querySelectorAll("line, polyline, path")].find(isConnector):null);
      const connection=path&&nativeConnection(path);
      if(connection)elements=connectionMembers(path,connection);
      const members=elements.map(describe), ref={...members[0]};
      ref.quote=elements.map(quote).filter(Boolean).join(" ").trim().slice(0,500);
      const rectangles=elements.flatMap(el=>[...(el.matches("rect")?[el]:[]),...el.querySelectorAll("rect")]);
      const primary=!connection&&rectangles.sort((a,b)=>bounds(b).width*bounds(b).height-bounds(a).width*bounds(a).height)[0];
      const box=primary ? describe(primary) : elements.length===1 && elements[0].matches("div, td, th, li, figure") ? describe(elements[0]) : null;
      if(box)ref.bounds={...box.bounds};
      const operation=sourceOperation(ref);
      return {ref:operation?.drawing.start||ref,members:operation?.drawing.members||members,box:operation?.drawing.box||box,
        surface:operation?.drawing.surface||surface(point),viewport:operation?.drawing.viewport||{width:win.innerWidth,height:win.innerHeight},operationId:operation?.originalId||operation?.id||null,connection:operation?.drawing.connection||connection};
    });
  }
  function componentDrawing(component, nextTool, target=component.ref.bounds) {
    const r=component.ref.bounds;
    return {version:1,tool:nextTool,color,width,dash,text:"",viewport:component.viewport||{width:win.innerWidth,height:win.innerHeight},
      surface:component.surface,start:component.ref,end:null,members:component.members,...(component.box?{box:component.box}:{}),
      targetBounds:{...target},points:[{x:r.x,y:r.y},nextTool==="delete"?{x:r.x+r.width,y:r.y+r.height}:{x:target.x,y:target.y}]};
  }
  function itemDrawing(item) { return drawingEntries().find(c=>c.id===item.id)?.drawing || item.drawing; }
  function itemConnection(item) {
    if(item.component)return sourceOperation(item.component.ref)?.drawing.connection||item.component.connection;
    return itemDrawing(item)?.tool==="arrow"?itemDrawing(item):null;
  }
  function endpointBounds(ref) {
    if(!ref)return null;
    if(ref.drawingId) {
      const entry=drawingEntries().find(e=>e.id===ref.drawingId||e.originalId===ref.drawingId);
      const pending=drag?.changes?.find(ch=>ch.item.id===ref.drawingId||ch.item.id===entry?.id);
      const d=pending?.drawing||entry?.drawing;
      if(d?.tool==="duplicate")return displayedBounds(operationBounds(d),d.surface);
      if(d?.tool==="box") {const r=routeBounds(displayedPoints(d));return r.width&&r.height?r:ref.bounds;}
      return null;
    }
    const el=find(ref);if(!el)return null;
    const ops=[...drawingEntries(),...(drag?.changes||[])].filter(e=>isOperation(e.drawing)&&e.drawing.box&&["move","resize"].includes(e.drawing.tool));
    const op=ops.findLast(e=>find(e.drawing.box)===el);
    return op?displayedBounds(operationBounds(op.drawing),op.drawing.surface):bounds(el);
  }
  function shownConnection(c,surfaceRef) {
    const show=points=>points.map(p=>displayedBounds({...p,width:0,height:0},surfaceRef)).map(({x,y})=>({x,y}));
    const points=show(c.points),originalPoints=show(c.originalPoints);
    const follow=(ref,fallback)=>{const r=endpointBounds(ref);return r&&ref.port?pointAtPort(ref.port,r):fallback;};
    const from=follow(c.from,points[0]),to=follow(c.to,points.at(-1));
    const waypoints=c.routing?reconnectRoute([points[0],...show(c.waypoints||[]),points.at(-1)],from,to).slice(1,-1):[];
    return {...c,originalPoints,...(c.routing?{waypoints}:{}),points:c.routing?connectionRoute(from,to,c.routing,waypoints,c.avoidBoxes?routeObstacles(c.from,c.to):[]):reconnectRoute(points,from,to)};
  }
  function shownArrow(d) {
    const show=points=>points.map(p=>displayedBounds({...p,width:0,height:0},d.surface)).map(({x,y})=>({x,y}));
    const points=show(d.routePoints||d.points),follow=(ref,p)=>{const r=endpointBounds(ref);return r?pointAtPort(ref.port||portAt(p,displayedBounds(ref.bounds,d.surface)),r):p;};
    const from=follow(d.start,points[0]),to=follow(d.end,points.at(-1));
    const waypoints=d.routing?reconnectRoute([points[0],...show(d.waypoints||[]),points.at(-1)],from,to).slice(1,-1):[];
    return {...d,...(d.routing?{waypoints}:{}),points:d.routing?connectionRoute(from,to,d.routing,waypoints,d.avoidBoxes?routeObstacles(d.start,d.end):[]):reconnectRoute(points,from,to),surface:null};
  }
  const recordPoints=(points,ref)=>points.map(p=>recordedBounds({...p,width:0,height:0},ref)).map(({x,y})=>({x,y}));
  function sketchRouteDrawing(d,shown) {
    const points=recordPoints(shown.points,d.surface);
    return {...d,points:[points[0],points.at(-1)],...(shown.routing?{routing:shown.routing,waypoints:recordPoints(shown.waypoints||[],d.surface),avoidBoxes:!!shown.avoidBoxes,routePoints:points}:{})};
  }
  function nativeConnectionViews() {
    const specs=new Map(),entries=[...drawingEntries(),...(drag?.changes||[])];
    for(const el of doc.querySelectorAll("svg line, svg polyline, svg path")) {
      if(!isConnector(el))continue;
      const c=nativeConnection(el);if(!c)continue;
      const members=connectionMembers(el,c).map(describe),start={...members[0],quote:c.text||"Connection"};
      specs.set(c.path.selector,{version:1,tool:"connection",color,width,dash,text:c.text,start,end:null,members,points:[c.points[0],c.points.at(-1)],connection:c,
        surface:describe(el.closest("svg")),viewport:{width:win.innerWidth,height:win.innerHeight}});
    }
    for(const entry of entries) {
      const d=entry.drawing;
      for(const c of d.connections||[]) {const base=specs.get(c.path.selector);if(base)specs.set(c.path.selector,{...base,connection:c,text:c.text,surface:d.surface});}
      if(d.tool==="connection")specs.set(d.connection.path.selector,d);
    }
    const views=[];
    for(const d of specs.values()) {
      if(entries.some(e=>e.drawing.tool==="delete"&&e.drawing.members.some(ref=>{const el=find(ref),path=find(d.connection.path);return el&&path&&el.contains(path);})))continue;
      const c=shownConnection(d.connection,d.surface),edited=entries.some(e=>e.drawing.tool==="connection"&&e.drawing.connection.path.selector===c.path.selector);
      const changed=c.points.some((p,i)=>Math.hypot(p.x-c.originalPoints[i]?.x,p.y-c.originalPoints[i]?.y)>.05);
      if(edited||changed)views.push({...d,connection:c,points:[c.points[0],c.points.at(-1)]});
    }
    return views;
  }
  function connectionDrawing(item,c) {
    const component=item.component,ref=component.surface,record=points=>points.map(p=>recordedBounds({...p,width:0,height:0},ref)).map(({x,y})=>({x,y}));
    const connection={...c,points:record(c.points),originalPoints:record(c.originalPoints),...(c.routing?{waypoints:record(c.waypoints||[])}:{})};
    return {...componentDrawing(component,"connection",routeBounds(connection.points)),text:c.text,connection,points:[connection.points[0],connection.points.at(-1)]};
  }
  function itemBounds(item) {
    const pending=drag?.changes?.find(c=>c.item.key===item.key);
    if(pending)return pending.target;
    if(item.component) {
      const operation=sourceOperation(item.component.ref);
      if(itemConnection(item)) {const c=shownConnection(itemConnection(item),operation?.drawing.surface||item.component.surface);return routeBounds(c.points);}
      const label=[...canvas.querySelectorAll("[data-source-label]")].find(el=>el.dataset.sourceLabel===item.component.ref.selector);
      if(label) {const r=bounds(label);if(r.width||r.height)return r;}
      if(operation)return displayedBounds(operationBounds(operation.drawing),operation.drawing.surface);
      const el=find(item.component.box||item.component.ref);return el&&bounds(el);
    }
    const d=itemDrawing(item);if(!d)return null;
    if(d.tool==="duplicate")return displayedBounds(operationBounds(d),d.surface);
    const group=[...canvas.querySelectorAll("g[data-drawing]")].find(g=>g.dataset.drawing===item.id),r=group&&bounds(group);
    const points=d.tool==="arrow"?shownArrow(d).points:displayedPoints(d),a=points[0],b=points[1]||a;
    if(d.tool==="box")return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(b.x-a.x),height:Math.abs(b.y-a.y)};
    return r?.width||r?.height?r:unionBounds(points.map(p=>({ ...p,width:d.tool==="text"?80:0,height:d.tool==="text"?24:0 })));
  }
  function canResize(item) { return item.component?!!item.component.box:itemDrawing(item)?.tool==="box"||!!itemDrawing(item)?.box; }
  function canModify(item) { return !isLocked(item) && (!!item.component || !drawingEntries().find(c=>c.id===item.id)?.sent); }
  function drawingForBounds(item,target,beforeBounds=itemBounds(item)) {
    if(item.component) {
      const c=item.component,r=recordedBounds(target,c.surface),original=c.ref.bounds;
      if(itemConnection(item)) {
        const connection=shownConnection(itemConnection(item),c.surface),dx=target.x-beforeBounds.x,dy=target.y-beforeBounds.y;
        return connectionDrawing(item,{...connection,from:null,to:null,points:connection.points.map(p=>({x:p.x+dx,y:p.y+dy})),...(connection.routing?{waypoints:(connection.waypoints||[]).map(p=>({x:p.x+dx,y:p.y+dy}))}:{})});
      }
      const resizing=c.box&&(Math.abs(r.width-original.width)>.1||Math.abs(r.height-original.height)>.1);
      return componentDrawing(c,resizing?"resize":"move",r);
    }
    let d=structuredClone(itemDrawing(item));const r=recordedBounds(target,d.surface);
    if(d.tool==="arrow") {d=sketchRouteDrawing(d,shownArrow(d));d.start=null;d.end=null;}
    if(d.tool==="duplicate") {d.targetBounds=r;d.points[1]={x:r.x,y:r.y};return d;}
    const before=recordedBounds(beforeBounds,d.surface),sx=before.width?r.width/before.width:1,sy=before.height?r.height/before.height:1;
    d.points=d.points.map(p=>({x:r.x+(p.x-before.x)*sx,y:r.y+(p.y-before.y)*sy}));
    if(d.routing) {
      const move=points=>points.map(p=>({x:r.x+(p.x-before.x)*sx,y:r.y+(p.y-before.y)*sy}));
      d.waypoints=move(d.waypoints||[]);d.routePoints=move(d.routePoints||d.points);
    }
    return d;
  }
  function commitItem(item,drawing) {
    if(item.component?.box&&["move","resize"].includes(drawing.tool)) {
      const el=find(item.component.box);
      const previous=drag;drag={changes:[...(drag?.changes||[]),{item,drawing,target:displayedBounds(operationBounds(drawing),drawing.surface)}]};
      drawing.connections=withoutPreview(()=>nativeConnectionViews()).filter(d=>[d.connection.from,d.connection.to].some(ref=>find(ref)===el)).map(d=>{
        const c=d.connection,record=points=>points.map(p=>recordedBounds({...p,width:0,height:0},drawing.surface)).map(({x,y})=>({x,y}));
        return {...c,points:record(c.points),originalPoints:record(c.originalPoints),...(c.routing?{waypoints:record(c.waypoints||[])}:{})};
      });
      drag=previous;
    }
    const id=item.component?sourceOperation(item.component.ref)?.originalId||sourceOperation(item.component.ref)?.id||item.component.operationId:item.id;
    const draftId=persist(drawing,id);
    if(item.component)item.component.operationId=id||draftId;
    else {item.id=draftId;item.key=draftId;item.drawing=drawing;}
  }
  function selectionBounds() { return unionBounds(selection.map(itemBounds).filter(Boolean)); }
  const previewContext={doc,win,find,bounds,displayedBounds};
  function renderSourcePreview() {
    const operations=new Map();
    for(const entry of [...drawingEntries(),...(drag?.changes||[])]) {
      const d=entry.drawing;
      if(isOperation(d)&&d.tool!=="duplicate")operations.set(d.start.selector,d);
    }
    const rules=withoutPreview(()=>{
      const result=[];
      for(const d of operations.values()) {
        if(!find(d.start))continue;
        if(d.tool==="connection")continue;
        for(const [el,props] of componentPreview(d,previewContext))result.push(selector(el)+" { "+Object.entries(props).map(([k,v])=>k+":"+v+" !important;").join(" ")+" }");
      }
      nativeViews=nativeConnectionViews();
      for(const d of nativeViews)for(const ref of d.members) {const el=find(ref);if(el)result.push(selector(el)+" { visibility:hidden !important; }");}
      return result.join("\n");
    });
    if(previewStyle.textContent!==rules)previewStyle.textContent=rules;
  }
  function renderSelection() {
    const r=selectionBounds();
    actions.hidden=!enabled||tool!=="select"||!editor.hidden||!r;
    if(actions.hidden)return;
    for(const item of selection) {
      const b=itemBounds(item);if(!b)continue;
      const outline=doc.createElementNS("http://www.w3.org/2000/svg","rect");
      outline.setAttribute("class","drawing-selection-outline"+(isLocked(item)?" locked":""));
      for(const [k,v] of Object.entries({x:b.x-5,y:b.y-5,width:b.width+10,height:b.height+10,rx:6}))outline.setAttribute(k,v);
      canvas.append(outline);
    }
    actions.style.left=Math.max(8,Math.min(r.x-win.scrollX,win.innerWidth-350))+"px";
    actions.style.top=Math.max(8,Math.min(r.y-win.scrollY-50,win.innerHeight-160))+"px";
    actions.querySelector(".selection-count").textContent=selection.length>1?selection.length+" selected":"Drag or use arrow keys";
    actions.querySelector(".selection-count").title="Arrow keys move 1 px; Shift+arrow moves 10 px. Cmd+Shift-click (Ctrl+Shift on Windows) or Shift-click to select several components, then drag any selected component.";
    const arrow=selection.length===1&&itemConnection(selection[0]);
    actions.querySelector('.group').disabled=selection.length<2||!selection.every(canModify);
    actions.querySelector('.ungroup').hidden=!selection.some(itemGroup);
    actions.querySelector('.lock').hidden=selection.every(isLocked);
    actions.querySelector('.unlock').hidden=!selection.some(isLocked);
    actions.querySelector('[data-menu="route"]').hidden=!arrow;
    actions.querySelector('[data-menu="route"]').disabled=!selection.every(canModify);
    actions.querySelector(".connection-controls").hidden=!arrow;
    for(const button of actions.querySelectorAll(".connection-controls button"))button.disabled=!selection.every(canModify);
    actions.querySelector(".delete").hidden=!selection.every(canModify);
    actions.querySelector(".duplicate").disabled=false;
    actions.querySelector('[data-menu="align"]').disabled=selection.length<2||!selection.every(canModify);
    actions.querySelector('[data-menu="space"]').disabled=selection.length<3||!selection.every(canModify);
    actions.style.left=Math.max(8,Math.min(r.x-win.scrollX,win.innerWidth-actions.getBoundingClientRect().width-8))+"px";
    if(arrow&&canModify(selection[0])) {
      const item=selection[0],pending=drag?.changes?.find(ch=>ch.item.key===item.key)?.drawing;
      const c=item.component?shownConnection(pending?.connection||arrow,item.component.surface):shownArrow(pending||itemDrawing(item));
      for(const [endpoint,p] of [["start",c.points[0]],["end",c.points.at(-1)]]) {
        const grip=doc.createElementNS("http://www.w3.org/2000/svg","circle");
        grip.setAttribute("class","drawing-endpoint-handle");grip.dataset.endpoint=endpoint;
        grip.setAttribute("aria-label","Reconnect "+endpoint+" of arrow");
        grip.setAttribute("cx",p.x);grip.setAttribute("cy",p.y);grip.setAttribute("r",6);canvas.append(grip);
      }
      actions.querySelector(".selection-count").textContent="Drag endpoints to reconnect";
      const shown=item.component?shownConnection(pending?.connection||itemConnection(item),item.component.surface):shownArrow(pending||itemDrawing(item));
      const routing=shown;
      for(const button of actions.querySelectorAll('[data-route]'))button.setAttribute('aria-pressed',String(button.dataset.route===(routing.routing||'straight')));
      actions.querySelector('.avoid-boxes').setAttribute('aria-pressed',String(!!routing.avoidBoxes));
      const bends=(routing.waypoints?.length?routing.waypoints:routing.points.slice(1,-1));
      const handles=bends.length?bends:[routeMiddle(routing.points)];
      handles.slice(0,64).forEach((p,index)=>{
        const grip=doc.createElementNS('http://www.w3.org/2000/svg','rect');
        grip.setAttribute('class','drawing-bend-handle');grip.dataset.bend=index;grip.setAttribute('aria-label','Move connection bend '+(index+1));
        for(const [k,v] of Object.entries({x:p.x-4,y:p.y-4,width:8,height:8,rx:2}))grip.setAttribute(k,v);canvas.append(grip);
      });
      const obstacles=routing.avoidBoxes?routeObstacles(item.component?routing.from:routing.start,item.component?routing.to:routing.end):[];
      actions.querySelector('.routing-warning').hidden=!obstacles.length||!routing.points.slice(1).some((p,i)=>segmentBlocked(routing.points[i],p,obstacles));
    } else {
      actions.querySelector('.routing-warning').hidden=true;
      actions.querySelector('[data-panel="route"]').hidden=true;
    }
    if(selection.length===1&&canResize(selection[0])&&canModify(selection[0])) {
      for(const [handle,px,py] of [["nw",0,0],["n",.5,0],["ne",1,0],["e",1,.5],["se",1,1],["s",.5,1],["sw",0,1],["w",0,.5]]) {
        const grip=doc.createElementNS("http://www.w3.org/2000/svg","rect");
        grip.setAttribute("class","drawing-resize-handle");grip.dataset.resize=handle;
        grip.setAttribute("aria-label","Resize box "+handle);
        grip.style.cursor=handle+"-resize";
        for(const [k,v] of Object.entries({x:r.x+r.width*px-5,y:r.y+r.height*py-5,width:10,height:10,rx:3}))grip.setAttribute(k,v);
        canvas.append(grip);
      }
    }
  }
  function render() {
    if (disposed) return;
    organizationView=readOrganization();
    renderSourcePreview();
    canvas.setAttribute("viewBox",[win.scrollX,win.scrollY,win.innerWidth,win.innerHeight].join(" "));
    canvas.classList.toggle("enabled",enabled);
    canvas.setAttribute("tabindex",enabled&&tool==="select"?"0":"-1");
    canvas.style.cursor=tool==="select"?drag?"grabbing":"grab":"crosshair";
    canvas.textContent="";
    const changes=drag?.changes||[];
    const entries=drawingEntries().filter(c=>c.id!==editing?.id).map(c=>({id:c.id,drawing:changes.find(ch=>ch.item.id===c.id)?.drawing||c.drawing}));
    if(drag?.kind==="draw")entries.push({id:"preview",drawing:drag.drawing});
    if(editing)entries.push({id:editing.id||"label-preview",drawing:{...editing.drawing,text:""}});
    for(const entry of entries) {
      const d=entry.drawing,matrix=transform(d);
      if(d.tool==='organize'||isOperation(d)&&d.tool!=="duplicate"||matrix===null)continue;
      const group=d.tool==="duplicate"?withoutPreview(()=>duplicatePreview(d,entry.id,previewContext)):doc.createElementNS("http://www.w3.org/2000/svg","g");
      group.dataset.drawing=entry.id;
      if(d.tool!=="duplicate") {
        if(matrix)group.setAttribute("transform",matrix);
        const shown=d.tool==="arrow"?sketchRouteDrawing(d,shownArrow(d)):d;
        group.innerHTML=drawingMarkup(shown);
      }
      group.style.pointerEvents=enabled&&["select","text"].includes(tool)?"all":"none";
      if(selection.some(i=>i.id===entry.id))group.style.filter="drop-shadow(0 0 3px #1673ff)";
      canvas.append(group);
    }
    for(const d of nativeViews) {
      const sourceOperations=[...drawingEntries(),...(drag?.changes||[])].map(e=>e.drawing).filter(d=>isOperation(d)&&d.tool!=="duplicate"&&d.tool!=="connection");
      const group=withoutPreview(()=>connectionPreview(d,"connection-"+d.connection.path.selector.replace(/[^a-z0-9]/gi,"_"),{...previewContext,sourceOperations}));
      if(!group)continue;
      group.dataset.sourceConnection=d.connection.path.selector;
      group.style.pointerEvents=enabled&&["select","text"].includes(tool)?"all":"none";canvas.append(group);
    }
    renderSelection();
    if(drag?.guides)renderGuides(drag.guides);
  }
  function renderGuides(guides) {
    for(const guide of guides) {
      const horizontal=guide.axis==='y';
      const line=(a,b,c,d)=>{const el=doc.createElementNS('http://www.w3.org/2000/svg','line');el.setAttribute('class','drawing-guide');for(const [key,value] of Object.entries({x1:a,y1:b,x2:c,y2:d}))el.setAttribute(key,value);canvas.append(el);};
      if(guide.kind==='align') {if(horizontal)line(guide.from,guide.at,guide.to,guide.at);else line(guide.at,guide.from,guide.at,guide.to);}
      else for(const [a,b] of guide.segments) {
        if(horizontal){line(guide.cross,a,guide.cross,b);line(guide.cross-4,a,guide.cross+4,a);line(guide.cross-4,b,guide.cross+4,b);}
        else {line(a,guide.cross,b,guide.cross);line(a,guide.cross-4,a,guide.cross+4);line(b,guide.cross-4,b,guide.cross+4);}
        const label=doc.createElementNS('http://www.w3.org/2000/svg','text');label.setAttribute('class','drawing-guide-label');
        label.setAttribute('x',horizontal?guide.cross+6:(a+b)/2);label.setAttribute('y',horizontal?(a+b)/2:guide.cross-6);label.textContent=Math.round(guide.gap)+' px';canvas.append(label);
      }
    }
  }
  function persist(drawing,id=null) {
    const draftId="draft_"+win.crypto.randomUUID();
    drafts.set(draftId,{id:draftId,originalId:id,drawing});
    post("eh:drawing",{draftId,id,drawing,historyGroup:historyGroup||draftId});render();return draftId;
  }
  function closeEditor() { editor.hidden = true; editing = null; render(); }
  function edit(drawing, id = null, fresh = false) {
    editing = { drawing: structuredClone(drawing), id, fresh };
    editor.hidden = false;
    input.value = drawing.text || "";
    const [a, b = a] = displayedPoints(drawing);
    const p = drawing.tool === "box" ? { x: Math.min(a.x, b.x) + 10, y: Math.min(a.y, b.y) + 6 }
      : ["arrow","connection"].includes(drawing.tool) ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 22 } : a;
    const editorWidth = Math.min(win.innerWidth - 16, drawing.tool === "box" ? Math.max(140, Math.min(320, Math.abs(b.x - a.x) - 20)) : 240);
    editor.style.width = `${editorWidth}px`;
    editor.style.left = `${Math.max(8, Math.min(p.x - win.scrollX, win.innerWidth - editorWidth - 8))}px`;
    editor.style.top = `${Math.max(8, Math.min(p.y - win.scrollY, win.innerHeight - 100))}px`;
    input.setAttribute("aria-label", drawing.tool === "box" ? "Box label" : ["arrow","connection"].includes(drawing.tool)?"Connection label":"Diagram text");
    input.placeholder = drawing.tool === "box" ? "Name this box…" : "Type here…";
    resizeInput();
    render();
    input.focus(); input.select();
  }
  function resizeInput() { input.style.height = "auto"; input.style.height = `${Math.max(42, Math.min(160, input.scrollHeight))}px`; }
  input.addEventListener("input", resizeInput);
  function hideLayoutMenus() {
    for(const panel of actions.querySelectorAll("[data-panel]"))panel.hidden=true;
    for(const button of actions.querySelectorAll("[data-menu]"))button.setAttribute("aria-expanded","false");
  }
  function deleteSelection() {
    drag=null;
    const items=selection.filter(canModify);if(!items.length)return;selection=selection.filter(item=>!canModify(item));
    groupChanges(() => { for(const item of items) {
      if(!canModify(item))continue;
      if(item.component)commitItem(item,componentDrawing(item.component,"delete"));
      else post("eh:drawing-delete",{id:item.id,historyGroup});
    } });
    hideLayoutMenus();render();
  }
  function duplicateSelection() {
    drag=null;hideLayoutMenus();
    const copies=[];
    groupChanges(() => { for(const item of selection) {
      const before=itemBounds(item);if(!before)continue;
      const target={...before,x:before.x+24,y:before.y+24};
      let d;
      if(item.component)d=componentDrawing(item.component,"duplicate",recordedBounds(target,item.component.surface));
      else {
        d=drawingForBounds(item,target);
        if(d.tool!=="duplicate") {
          // A copied sketch is a new addition, with exactly the same style.
          d.start=null;d.end=null;
        }
      }
      const id=persist(d);copies.push({id,key:id,drawing:d});
    } });
    selection=copies;render();
  }
  function layoutSelection(kind,value) {
    if(selection.length<(kind==="align"?2:3)||!selection.every(canModify))return;
    const before=selection.map(itemBounds);if(before.some(r=>!r))return;
    const next=kind==="align"?alignBounds(before,value):distributeBounds(before,value);
    hideLayoutMenus();
    const changes=selection.map((item,i)=>({item,drawing:drawingForBounds(item,next[i],before[i]),before:before[i],target:next[i]}));
    groupChanges(() => { for(const c of changes)if(Math.abs(c.target.x-c.before.x)>.1||Math.abs(c.target.y-c.before.y)>.1)commitItem(c.item,c.drawing); });
    render();
  }
  actions.querySelector(".delete").addEventListener("click",deleteSelection);
  actions.querySelector(".duplicate").addEventListener("click",duplicateSelection);
  function editConnectionLabel() {
    const item=selection[0];if(selection.length!==1||!itemConnection(item)||!canModify(item))return;
    if(item.component) {
      const c=shownConnection(itemConnection(item),item.component.surface);
      const d=connectionDrawing(item,c),op=sourceOperation(item.component.ref);
      edit(d,op?.originalId||op?.id||item.component.operationId);
    } else edit(itemDrawing(item),item.id);
  }
  function reverseConnection() {
    const item=selection[0];if(selection.length!==1||!itemConnection(item)||!canModify(item))return;
    if(item.component) {
      const c=shownConnection(itemConnection(item),item.component.surface);
      commitItem(item,connectionDrawing(item,{...c,points:c.points.toReversed(),from:c.to,to:c.from,reversed:!c.reversed,...(c.routing?{waypoints:(c.waypoints||[]).toReversed()}:{})}));
    } else {
      const d=structuredClone(itemDrawing(item));d.points.reverse();if(d.routing){d.waypoints?.reverse();d.routePoints?.reverse();}[d.start,d.end]=[d.end,d.start];commitItem(item,d);
    }
    render();
  }
  actions.querySelector(".reverse-connection").addEventListener("click",reverseConnection);
  actions.querySelector(".connection-label").addEventListener("click",editConnectionLabel);
  function editRouting(change) {
    const item=selection[0];if(selection.length!==1||!itemConnection(item)||!canModify(item))return;
    const shown=item.component?shownConnection(itemConnection(item),item.component.surface):shownArrow(itemDrawing(item));
    const next={...shown,...change};
    const from=item.component?next.from:next.start,to=item.component?next.to:next.end;
    next.points=connectionRoute(shown.points[0],shown.points.at(-1),next.routing||'elbow',next.waypoints||[],next.avoidBoxes?routeObstacles(from,to):[]);
    commitItem(item,item.component?connectionDrawing(item,next):sketchRouteDrawing(itemDrawing(item),next));
    render();
  }
  for(const button of actions.querySelectorAll('[data-route]'))button.addEventListener('click',()=>editRouting({routing:button.dataset.route,waypoints:[],...(button.dataset.route==='straight'?{avoidBoxes:false}:{})}));
  actions.querySelector('.avoid-boxes').addEventListener('click',()=>{
    const c=itemConnection(selection[0]||{});if(!c)return;
    editRouting({routing:c.routing==='curved'?'curved':'elbow',avoidBoxes:!c.avoidBoxes,waypoints:[]});
  });
  actions.querySelector('.reset-bends').addEventListener('click',()=>editRouting({waypoints:[]}));
  for(const button of actions.querySelectorAll("[data-menu]"))button.addEventListener("click",()=>{
    const panel=actions.querySelector('[data-panel="'+button.dataset.menu+'"]'),open=panel.hidden;
    hideLayoutMenus();panel.hidden=!open;button.setAttribute("aria-expanded",String(open));
  });
  for(const button of actions.querySelectorAll("[data-align]"))button.addEventListener("click",()=>layoutSelection("align",button.dataset.align));
  for(const button of actions.querySelectorAll("[data-space]"))button.addEventListener("click",()=>layoutSelection("space",button.dataset.space));
  function saveLabel() {
    if (!editing) return;
    const { drawing, id } = editing;
    drawing.text = input.value.trim();
    if(drawing.connection)drawing.connection.text=drawing.text;
    if (drawing.tool === "text" && !drawing.text) { closeEditor(); return; }
    closeEditor(); persist(drawing, id);
  }
  editor.addEventListener("submit", (event) => { event.preventDefault(); saveLabel(); });
  editor.querySelector('button[type="button"]').addEventListener("click", () => {
    closeEditor();
  });
  for (const type of ["pointerdown", "mouseup", "click", "input", "beforeinput", "keydown", "keyup"]) {
    layer.addEventListener(type, (event) => event.stopPropagation());
  }
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); closeEditor(); }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); saveLabel(); }
  });
  function updateSelectionDrag(p,bypassSnap=false) {
    if(drag.kind==='bend') {
      const change=drag.changes[0],item=change.item,c=structuredClone(drag.connection);
      c.routing=c.routing||'elbow';c.waypoints=structuredClone(drag.bendWaypoints);c.waypoints[drag.handle]=p;
      c.points=connectionRoute(c.points[0],c.points.at(-1),c.routing,c.waypoints,c.avoidBoxes?routeObstacles(item.component?c.from:c.start,item.component?c.to:c.end):[]);
      change.drawing=item.component?connectionDrawing(item,c):sketchRouteDrawing(drag.baseDrawing,c);change.target=routeBounds(c.points);
      return;
    }
    if(drag.kind==="endpoint") {
      const change=drag.changes[0],item=change.item,endpoint=drag.handle;
      const anchored=connectionTarget(p,true),q=anchored.point;
      if(item.component) {
        const c=structuredClone(drag.connection),start=endpoint==="start";
        if(c.routing)c.waypoints=reconnectRoute([c.points[0],...(c.waypoints||[]),c.points.at(-1)],start?q:c.points[0],start?c.points.at(-1):q).slice(1,-1);
        c.points=reconnectRoute(c.points,start?q:c.points[0],start?c.points.at(-1):q);c[start?"from":"to"]=anchored.ref;
        if(c.routing)c.points=connectionRoute(c.points[0],c.points.at(-1),c.routing,c.waypoints,c.avoidBoxes?routeObstacles(c.from,c.to):[]);
        change.drawing=connectionDrawing(item,c);change.target=routeBounds(c.points);
      } else {
        const d=structuredClone(drag.connection),start=endpoint==='start';
        if(d.routing)d.waypoints=reconnectRoute([d.points[0],...(d.waypoints||[]),d.points.at(-1)],start?q:d.points[0],start?d.points.at(-1):q).slice(1,-1);
        d.points=reconnectRoute(d.points,start?q:d.points[0],start?d.points.at(-1):q);d[endpoint]=anchored.ref;
        if(d.routing)d.points=connectionRoute(d.points[0],d.points.at(-1),d.routing,d.waypoints,d.avoidBoxes?routeObstacles(d.start,d.end):[]);
        change.drawing=sketchRouteDrawing(drag.baseDrawing,d);change.target=routeBounds(d.points);
      }
      return;
    }
    const delta={x:p.x-drag.origin.x,y:p.y-drag.origin.y};
    if(Math.hypot(delta.x,delta.y)>=4)drag.moved=true;
    for(const change of drag.changes) {
      change.target=drag.kind==="resize"?resizeBounds(change.before,drag.handle,delta):{...change.before,x:change.before.x+delta.x,y:change.before.y+delta.y};
    }
    drag.guides=[];
    if(drag.kind==='selection'&&!bypassSnap) {
      const boxes=drag.changes.filter(change=>canResize(change.item)).map(change=>change.target);
      if(boxes.length) {const snap=snapBounds(boxes,drag.snapTargets||[]);drag.guides=snap.guides;for(const change of drag.changes){change.target.x+=snap.delta.x;change.target.y+=snap.delta.y;}}
    }
    // Derive each drawing from the stored diagram, before previewed boxes move
    // their attached arrows. Otherwise a selected arrow receives the delta twice.
    const current=drag;
    withoutPreview(() => {
      drag=null;
      try { for(const change of current.changes)change.drawing=drawingForBounds(change.item,change.target,change.before); }
      finally { drag=current; }
    });
  }
  function startSelectionDrag(event,kind="selection",handle=null) {
    const items=selection.filter(canModify);
    if(!items.length&&kind!=="selection")return;
    drag={kind,handle,origin:position(event),pointerId:event.pointerId,changes:items.map(item=>{
      const before=itemBounds(item);return {item,before,target:before,drawing:drawingForBounds(item,before,before)};
    })};
    if(kind==='selection')drag.snapTargets=boxCandidates().map(c=>c.bounds);
    canvas.setPointerCapture?.(event.pointerId);
  }
  function commitSelection(changes, group = null) {
    // All destinations must be visible together when recording attached routes.
    drag = { kind: "selection", changes };
    try { groupChanges(() => { for (const change of changes) commitItem(change.item, change.drawing); }, group); }
    finally { drag = null; }
    render();
  }
  function nudgeSelection(event) {
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = directions[event.key];
    if (!direction || tool !== "select" || !selection.length || drag || !editor.hidden ||
      event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.keyCode === 229 ||
      event.composedPath().some(el => el?.matches?.('input, textarea, select, [role="textbox"]'))) return false;
    const items = selection.filter(canModify), before = items.map(itemBounds);
    if (!items.length || before.some(r => !r)) return false;
    const step = event.shiftKey ? 10 : 1;
    const changes = items.map((item, i) => {
      const target = { ...before[i], x: before[i].x + direction[0] * step, y: before[i].y + direction[1] * step };
      return { item, before: before[i], target, drawing: drawingForBounds(item, target, before[i]) };
    });
    if (!event.repeat || nudge?.key !== event.key) nudge = { key: event.key, group: 'draft_' + win.crypto.randomUUID() };
    hideLayoutMenus();
    commitSelection(changes, nudge.group);
    return true;
  }
  function overlaps(a,b) {
    if(!a.component||!b.component)return false;
    return a.component.members.some(ar=>b.component.members.some(br=>{
      const ae=find(ar),be=find(br);return ae&&be&&(ae.contains(be)||be.contains(ae));
    }));
  }
  function connectionTarget(p,snap=false) {
    const ref=target(p),r=endpointBounds(ref)||ref?.bounds;
    const el=find(ref);
    if(!ref?.drawingId&&(!el||el.matches("svg, main, section, body, html, line, path, polyline, text, tspan")))return {ref:null,point:p};
    if(!ref||!r?.width||!r?.height)return {ref:null,point:p};
    const point=snap?nearestPort(p,r):p;return {ref:{...ref,port:portAt(point,r)},point};
  }
  canvas.addEventListener("pointerdown",(event)=>{
    if(!enabled||event.button!==0)return;
    event.preventDefault();
    nudge=null;
    if(!editor.hidden)saveLabel();
    if(tool==="select") {
      canvas.focus({preventScroll:true});
      const bend=event.target.closest('[data-bend]')?.dataset.bend;
      if(bend!==undefined&&selection.length===1&&itemConnection(selection[0])&&canModify(selection[0])) {
        const item=selection[0],before=itemBounds(item),c=item.component?shownConnection(itemConnection(item),item.component.surface):shownArrow(itemDrawing(item));
        const waypoints=c.waypoints?.length?c.waypoints:c.points.slice(1,-1);
        drag={kind:'bend',handle:Number(bend),origin:position(event),pointerId:event.pointerId,connection:c,baseDrawing:itemDrawing(item),bendWaypoints:waypoints.length?waypoints:[routeMiddle(c.points)],
          changes:[{item,before,target:before,drawing:item.component?connectionDrawing(item,c):itemDrawing(item)}]};
        canvas.setPointerCapture?.(event.pointerId);render();return;
      }
      const endpoint=event.target.closest("[data-endpoint]")?.dataset.endpoint;
      if(endpoint&&selection.length===1&&itemConnection(selection[0])&&canModify(selection[0])) {
        const item=selection[0],before=itemBounds(item);
        drag={kind:"endpoint",handle:endpoint,origin:position(event),pointerId:event.pointerId,connection:item.component?shownConnection(itemConnection(item),item.component.surface):shownArrow(itemDrawing(item)),baseDrawing:itemDrawing(item),
          changes:[{item,before,target:before,drawing:item.component?connectionDrawing(item,shownConnection(itemConnection(item),item.component.surface)):itemDrawing(item)}]};
        canvas.setPointerCapture?.(event.pointerId);render();return;
      }
      const handle=event.target.closest("[data-resize]")?.dataset.resize;
      if(handle&&selection.length===1&&canResize(selection[0])&&canModify(selection[0])) {startSelectionDrag(event,"resize",handle);render();return;}
      hideLayoutMenus();
      const p=position(event),clicked=event.target.closest("[data-drawing]")?.dataset.drawing;
      const entry=drawingEntries().find(c=>c.id===clicked),id=entry&&(!isOperation(entry.drawing)||entry.drawing.tool==="duplicate")?clicked:hitDrawing(p);
      let item=null;
      if(id) {const drawing=itemDrawing({id});item={id,key:id,drawing};}
      else {
        const sourceLabel=event.target.closest("[data-source-label]")?.dataset.sourceLabel;
        const source=event.target.closest("[data-source-connection]")?.dataset.sourceConnection||nativeViews.find(d=>distanceToRoute(p,d.connection.points)<=8)?.connection.path.selector;
        const elements=sourceLabel&&!event.altKey?[find({selector:sourceLabel})]:source?connectorMembers(find({selector:source})):sourceTarget(p,event.altKey);
        if(elements){const component=describeComponent(elements,p);item={key:component.ref.selector,component};}
      }
      if(!item) {if(!event.shiftKey)selection=[];drag=null;render();return;}
      const expanded=expandedSelection(item),keys=new Set(expanded.map(i=>i.key));
      const existing=selection.find(i=>i.key===item.key);
      if(event.shiftKey) {
        if(!existing)selection=[...selection.filter(i=>!keys.has(i.key)&&!expanded.some(member=>overlaps(i,member))),...expanded];
        // A modifier-click toggles on release; a modifier-drag moves the group.
        startSelectionDrag(event);
        if(drag&&existing)drag.toggleKeys=keys;
        render();return;
      }
      if(!existing)selection=expanded;
      if(id&&!id.startsWith("draft_"))post("eh:activate",{id});
      startSelectionDrag(event);render();return;
    }
    const p=position(event);
    if(tool==="text"&&event.target.closest("[data-source-label]")) {
      const source=event.target.closest("[data-source-connection]")?.dataset.sourceConnection;
      if(source) {
        const component=describeComponent(connectorMembers(find({selector:source})),p),item={key:component.ref.selector,component},op=sourceOperation(component.ref);
        const c=shownConnection(itemConnection(item),component.surface);edit(connectionDrawing(item,c),op?.originalId||op?.id||component.operationId);return;
      }
    }
    const drawing={version:1,tool,color,width,dash,text:"",points:tool==="text"?[p]:[p,p],viewport:{width:win.innerWidth,height:win.innerHeight},surface:surface(p),start:tool==="arrow"?connectionTarget(p).ref:tool==="text"?describe(under(p)?.closest("text")||under(p)):target(p),end:null};
    if(tool==="text") {
      const clicked=event.target.closest("[data-drawing]")?.dataset.drawing;
      const sketch=drawingEntries().find(c=>c.id===(clicked||hitDrawing(p)));
      if(sketch&&!isOperation(sketch.drawing)) {edit(sketch.drawing,sketch.id);return;}
      const el=under(p);
      if(!el||!el.matches("text, tspan, [data-block], p, span, h1, h2, h3, h4, label")&&el.children.length)drawing.start=null;
      drawing.text=drawing.start?.quote||"";edit(drawing,null,true);return;
    }
    drag={kind:"draw",drawing,pointerId:event.pointerId};
    if(tool==="pen")drawing.points=[p];
    canvas.setPointerCapture?.(event.pointerId);render();
  });
  canvas.addEventListener("pointermove",(event)=>{
    if(!drag||drag.pointerId!==event.pointerId)return;
    const p=position(event);
    if(drag.kind!=="draw") {updateSelectionDrag(p,event.altKey);render();return;}
    const d=drag.drawing;
    if(d.tool==="pen") {const last=d.points.at(-1);if(d.points.length<3000&&Math.hypot(p.x-last.x,p.y-last.y)>=2)d.points.push(p);}
    else d.points[1]=p;
    render();
  });
  canvas.addEventListener("pointerup",(event)=>{
    if(!drag||drag.pointerId!==event.pointerId)return;
    if(drag.kind!=="draw") {
      updateSelectionDrag(position(event),event.altKey);
      const current=drag,end=position(event);drag=null;canvas.releasePointerCapture?.(event.pointerId);
      if(Math.hypot(end.x-current.origin.x,end.y-current.origin.y)>=4)commitSelection(current.changes);
      else if(current.toggleKeys&&!current.moved)selection=selection.filter(item=>!current.toggleKeys.has(item.key));
      render();return;
    }
    const d=drag.drawing,end=position(event);
    if(d.tool!=="pen")d.points[1]=end;
    d.end=target(end);
    if(d.tool==="arrow")d.end=connectionTarget(end).ref;
    drag=null;canvas.releasePointerCapture?.(event.pointerId);
    const a=d.points[0],b=d.points.at(-1);
    if(d.tool!=="pen"&&Math.hypot(b.x-a.x,b.y-a.y)<4){render();return;}
    if(d.tool==="box")edit(d,null,true);else persist(d);
    render();
  });
  canvas.addEventListener("pointercancel",()=>{drag=null;render();});
  // Keep the native editing shortcuts from touching the artifact while drawing.
  win.addEventListener("keydown", (event) => {
    if (!enabled || event.composedPath().includes(editor)) return;
    if (nudgeSelection(event)) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    if (/^(Arrow|Page|Home|End)/.test(event.key)) return;
    nudge = null;
    if (event.key === "Escape") { drag = null; selection = []; hideLayoutMenus(); closeEditor(); }
    else if (drawingHistoryShortcut(event)) {
      event.preventDefault();
      drag = null; closeEditor();
      post(drawingHistoryShortcut(event) === 'undo' ? 'eh:drawing-undo' : 'eh:drawing-redo', {});
    }
    else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "d" && selection.length) { event.preventDefault(); duplicateSelection(); }
    else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'g' && selection.length) { event.preventDefault(); organizeSelection(event.shiftKey?'ungroup':'group'); }
    else if ((event.key === "Delete" || event.key === "Backspace") && selection.length) { event.preventDefault(); deleteSelection(); }
    else if (!/^(Arrow|Page|Home|End)/.test(event.key) && event.key !== "Tab") event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  // The SDK's existing capture handlers must ignore the label editor too.
  for (const type of ["beforeinput", "keyup"]) win.addEventListener(type, (event) => {
    if (type === "keyup" && event.key === nudge?.key) nudge = null;
    if (enabled) { event.stopImmediatePropagation(); if (type === "beforeinput" && !event.composedPath().includes(editor)) event.preventDefault(); }
  }, true);
  win.addEventListener("blur", () => { nudge = null; });
  win.addEventListener("scroll", render, true);
  win.addEventListener("resize", render);
  // Slide switches and collapsible diagrams change layout without a window resize.
  let queued = false;
  const observer = new win.MutationObserver(() => {
    if (queued) return;
    queued = true;
    win.requestAnimationFrame(() => { queued = false; render(); });
  });
  observer.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden", "aria-expanded"] });
  return {
    configure(options) {
      if(editing&&(options.tool!==tool||!options.enabled))saveLabel();
      enabled=!!options.enabled;tool=options.tool||tool;color=options.color||color;width=options.width||width;dash=!!options.dash;drag=null;nudge=null;
      if(tool!=="select"||!enabled){selection=[];hideLayoutMenus();}
      render();
    },
    restore(items) {
      comments=items.filter(c=>c.kind==="drawing"&&c.drawing);
      selection=selection.filter(item=>item.component?!!find(item.component.ref):drawingEntries().some(c=>c.id===item.id));
      for(const item of selection)if(item.component){const op=sourceOperation(item.component.ref);item.component.operationId=op?.originalId||op?.id||null;}
      render();
    },
    saved(draftId,id) {
      drafts.delete(draftId);
      if(id) {
        for(const d of drafts.values())if(d.originalId===draftId)d.originalId=id;
        for(const d of drafts.values())for(const ref of [d.drawing.start,d.drawing.end,d.drawing.connection?.from,d.drawing.connection?.to,...(d.drawing.connections||[]).flatMap(c=>[c.from,c.to])])if(ref?.drawingId===draftId)ref.drawingId=id;
        for(const d of drafts.values())for(const ref of d.drawing.organization?.items||[])if(ref.drawingId===draftId)ref.drawingId=id;
        for(const item of selection) {
          if(item.id===draftId){item.id=id;item.key=id;}
          if(item.component?.operationId===draftId)item.component.operationId=id;
        }
      }
      render();
    },
    activate(id,scroll) {
      nudge=null;
      const comment=comments.find(c=>c.id===id);
      if(comment&&isOperation(comment.drawing)&&comment.drawing.tool!=="duplicate"&&comment.drawing.tool!=="delete") {
        const d=comment.drawing;selection=[{key:d.start.selector,component:{ref:d.start,members:d.members,box:d.box,surface:d.surface,viewport:d.viewport,operationId:id,connection:d.connection}}];
      } else selection=comment&&comment.drawing.tool!=="delete"?[{id,key:id,drawing:comment.drawing}]:[];
      if(comment?.drawing.tool==='organize')selection=comment.drawing.organization.items.map(organizationItem).filter(Boolean);
      else if(selection.length===1)selection=expandedSelection(selection[0]);
      if(scroll&&comment){const el=find(comment.drawing.surface);if(el)el.scrollIntoView({block:"center"});else win.scrollTo({left:comment.drawing.points[0].x,top:Math.max(0,comment.drawing.points[0].y-150)});}
      render();
    },
    edit(id) {const c=drawingEntries().find(c=>c.id===id);if(c&&c.drawing.tool!=='organize'&&(!isOperation(c.drawing)||c.drawing.tool==="connection"))edit(c.drawing,id);},
    flush() {
      if(!editor.hidden)saveLabel();
      for(const entry of drawingEntries())if(entry.drawing.tool==="arrow"&&!entry.sent) {
        const d=entry.drawing,shown=shownArrow(d),before=d.routePoints?d.routePoints.map(p=>displayedBounds({...p,width:0,height:0},d.surface)).map(({x,y})=>({x,y})):displayedPoints(d);
        if(shown.points.length!==before.length||shown.points.some((p,i)=>Math.hypot(p.x-before[i].x,p.y-before[i].y)>.05)) {
          persist(sketchRouteDrawing(d,shown),entry.originalId||entry.id);
        }
      }
      for(const [draftId,d] of drafts)post("eh:drawing",{draftId,id:d.originalId,drawing:d.drawing});
    },
    dispose() {disposed=true;observer.disconnect();previewStyle.remove();layer.remove();},
    get enabled() {return enabled;},
  };
}
