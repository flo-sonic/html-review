/** Portable drawing feedback. Coordinates are CSS pixels in the reviewed document. */
import { operationBounds } from "./drawing-layout.js";
import { ROUTING_STYLES, routePath, routeMiddle } from './drawing-routing.js';
export const DRAWING_TOOLS = ["pen", "arrow", "box", "text", "move", "delete", "resize", "duplicate", "connection", "organize"];
export const isSourceOperation = (d) => ["move", "delete", "resize", "duplicate", "connection"].includes(d.tool);
const LIMIT = 1000000;
const string = (value, max = 500) => typeof value === "string" ? value.slice(0, max) : "";
const number = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > LIMIT) throw new Error("Invalid drawing coordinate");
  return Math.round(value * 100) / 100;
};
const point = (p) => ({ x: number(p?.x), y: number(p?.y) });
const bounds = (b) => ({ ...point(b), width: number(b?.width), height: number(b?.height) });
const anchor = (a) => {
  if(!a)return null;
  const ref={ selector: string(a.selector, 2000), quote: string(a.quote), bounds: bounds(a.bounds), ...(a.drawingId ? { drawingId: string(a.drawingId, 100) } : {}) };
  if(a.port) { number(a.port.x);number(a.port.y);ref.port={x:Math.round(a.port.x*1e6)/1e6,y:Math.round(a.port.y*1e6)/1e6};if(Object.values(ref.port).some(n=>n < -2 || n > 3))throw new Error("Invalid connection port"); }
  return ref;
};
function routing(value) {
  if (value.routing === undefined) return {};
  if (!ROUTING_STYLES.includes(value.routing)) throw new Error('Invalid connection routing style');
  const waypoints = value.waypoints || [];
  if (!Array.isArray(waypoints) || waypoints.length > 64) throw new Error('Invalid connection bend points');
  return { routing: value.routing, waypoints: waypoints.map(point), avoidBoxes: value.avoidBoxes === true };
}
function organization(value) {
  if (!value || !['group', 'ungroup', 'lock', 'unlock'].includes(value.action)) throw new Error('Invalid organization action');
  if (!Array.isArray(value.items) || value.items.length < (value.action === 'group' ? 2 : 1) || value.items.length > 100) throw new Error('Invalid organization items');
  if (['group', 'ungroup'].includes(value.action) && !/^hr_group_[a-f0-9-]{36}$/i.test(value.groupId || '')) throw new Error('Invalid component group');
  const items = value.items.map(item => {
    const ref = anchor(item);
    if (!ref.selector && !/^(c_[a-f0-9]{12}|draft_[a-f0-9-]{36})$/i.test(ref.drawingId || '')) throw new Error('Invalid organization reference');
    if (ref.bounds.width < 0 || ref.bounds.height < 0) throw new Error('Invalid organization bounds');
    if (item.members && (!Array.isArray(item.members) || item.members.length > 100 || item.members.some(r => !r?.selector))) throw new Error('Invalid organization members');
    return { ...ref, ...(item.members ? { members: item.members.map(anchor) } : {}), ...(item.box ? { box: anchor(item.box) } : {}) };
  });
  if (new Set(items.map(r => r.drawingId || r.selector)).size !== items.length) throw new Error('Duplicate organization member');
  return { action: value.action, items, ...(['group', 'ungroup'].includes(value.action) ? { groupId: value.groupId } : {}) };
}
function connection(value) {
  if(!value?.path?.selector)throw new Error("Missing connection path");
  const route=points=>{if(!Array.isArray(points)||points.length<2||points.length>256)throw new Error("Invalid connection route");return points.map(point);};
  const refs=value.labelMembers||[];
  if(!Array.isArray(refs)||refs.length>100||refs.some(r=>!r?.selector))throw new Error("Invalid connection labels");
  const from=anchor(value.from),to=anchor(value.to);
  if([from,to].some(ref=>ref&&(!ref.selector&&!ref.drawingId||!ref.port)))throw new Error("Invalid connection endpoint");
  const label=anchor(value.label);if(label&&!label.selector)throw new Error("Invalid connection label");
  return {path:anchor(value.path),points:route(value.points),originalPoints:route(value.originalPoints),from,to,label,
    labelMembers:refs.map(anchor),text:string(value.text,2000),reversed:value.reversed===true,markerAtStart:value.markerAtStart===true,...routing(value)};
}

/** Never accept arbitrary SVG/HTML from the iframe; reconstruct a bounded drawing. */
export function normalizeDrawing(value) {
  if (!value || !DRAWING_TOOLS.includes(value.tool)) throw new Error("Unknown drawing tool");
  if (!Array.isArray(value.points) || value.points.length < 1 || value.points.length > 3000) throw new Error("Invalid drawing points");
  if (value.tool !== "pen" && value.points.length !== (value.tool === "text" ? 1 : 2)) throw new Error("Invalid shape points");
  if (!/^#[a-f0-9]{6}$/i.test(value.color || "")) throw new Error("Invalid drawing color");
  const width = number(value.width);
  if (width < 1 || width > 12) throw new Error("Invalid drawing width");
  const dash = value.dash === true;
  const operation = isSourceOperation(value);
  if (operation && !value.start?.selector) throw new Error("A component operation needs a source selector");
  if (operation && (!Array.isArray(value.members) || !value.members.length || value.members.length > 100)) throw new Error("Invalid component members");
  const members = operation ? value.members.map(anchor) : null;
  if (members?.some((m) => !m?.selector || m.bounds.width < 0 || m.bounds.height < 0)) throw new Error("Invalid component reference");
  const targetBounds = operation && value.targetBounds ? bounds(value.targetBounds) : null;
  if (["resize", "duplicate"].includes(value.tool) && !targetBounds) throw new Error("Missing component destination");
  if (targetBounds && (targetBounds.width < 0 || targetBounds.height < 0)) throw new Error("Invalid component destination");
  const box = operation && value.box ? anchor(value.box) : null;
  if (value.tool === "resize" && (!box?.selector || targetBounds.width < Math.min(20,box.bounds.width) || targetBounds.height < Math.min(20,box.bounds.height))) throw new Error("Invalid box resize");
  if (box && (!box.selector || box.bounds.width <= 0 || box.bounds.height <= 0)) throw new Error("Invalid box reference");
  const editedConnection=value.tool==="connection"?connection(value.connection):null;
  if(value.connections && (!Array.isArray(value.connections)||value.connections.length>100))throw new Error("Invalid attached connections");
  const connections=operation && value.connections?value.connections.map(connection):null;
  const arrowRouting = value.tool === 'arrow' ? routing(value) : {};
  let routePoints;
  if (value.tool === 'arrow' && value.routePoints !== undefined) {
    if (!arrowRouting.routing || !Array.isArray(value.routePoints) || value.routePoints.length < 2 || value.routePoints.length > 256) throw new Error('Invalid arrow route');
    routePoints = value.routePoints.map(point);
  }
  return { version: 1, tool: value.tool, points: value.points.map(point), color: value.color, width, dash,
    text: string(value.text, 2000),
    viewport: { width: number(value.viewport?.width), height: number(value.viewport?.height) },
    surface: anchor(value.surface), start: anchor(value.start), end: anchor(value.end),
    ...arrowRouting, ...(routePoints ? { routePoints } : {}),
    ...(value.tool === 'organize' ? { organization: organization(value.organization) } : {}),
    ...(operation ? { members, ...(targetBounds ? { targetBounds } : {}), ...(box ? { box } : {}), ...(connections?{connections}:{}), ...(editedConnection?{connection:editedConnection}:{}) } : {}) };
}

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);

/** Shared by the live overlay and agent feedback, including arrow direction and labels. */
export function drawingMarkup(d) {
  const [a, b = a] = d.points;
  const dashArray = d.dash ? ` stroke-dasharray="${d.width * 3} ${d.width * 2}"` : "";
  const style = `fill="none" stroke="${escape(d.color)}" stroke-width="${d.width}"${dashArray} stroke-linecap="round" stroke-linejoin="round"`;
  let shape = "";
  let x = a.x, y = a.y;
  if (d.tool === "pen") shape = `<polyline points="${d.points.map((p) => `${p.x},${p.y}`).join(" ")}" ${style}/>`;
  if (d.tool === "box") {
    x = Math.min(a.x, b.x); y = Math.min(a.y, b.y);
    shape = `<rect x="${x}" y="${y}" width="${Math.abs(b.x - a.x)}" height="${Math.abs(b.y - a.y)}" rx="4" ${style}/>`;
  }
  if (d.tool === "arrow" || d.tool === "connection") {
    const points = d.connection?.points || d.routePoints || d.points, end = points.at(-1), previous = points.at(-2);
    const angle = Math.atan2(end.y - previous.y, end.x - previous.x), size = 10 + d.width;
    const wing = (offset) => `${end.x - size * Math.cos(angle + offset)},${end.y - size * Math.sin(angle + offset)}`;
    shape = `<path d="${routePath(points, d.connection?.routing || d.routing)} M${wing(.5)} L${end.x},${end.y} L${wing(-.5)}" ${style}/>`;
    const middle = routeMiddle(points); x = middle.x; y = middle.y - 22;
  }
  if (d.tool === 'organize') shape = `<rect x="${Math.min(a.x,b.x)}" y="${Math.min(a.y,b.y)}" width="${Math.abs(b.x-a.x)}" height="${Math.abs(b.y-a.y)}" rx="6" ${style}/>`;
  if (d.tool === "move" || d.tool === "delete") {
    const r = d.start.bounds, moved = d.tool === "move";
    x = moved ? b.x : r.x; y = moved ? b.y : r.y;
    shape = `<rect x="${x}" y="${y}" width="${r.width}" height="${r.height}" rx="6" ${style}/>`;
    if (moved) shape += `<path d="M${a.x},${a.y} L${b.x},${b.y}" stroke-dasharray="5 3" ${style}/>`;
    else shape += `<path d="M${x},${y} l${r.width},${r.height} M${x + r.width},${y} l${-r.width},${r.height}" ${style}/>`;
  }
  if (d.tool === "resize" || d.tool === "duplicate") {
    const r = operationBounds(d);
    x = r.x; y = r.y;
    shape = '<rect x="'+x+'" y="'+y+'" width="'+r.width+'" height="'+r.height+'" rx="6" '+style+'/>';
  }
  if (d.text) {
    const lines = d.text.split("\n");
    shape += `<text x="${x + (d.tool === "box" ? 10 : 0)}" y="${y + 20}" fill="${escape(d.color)}" stroke="white" stroke-width="3" paint-order="stroke" font-family="sans-serif" font-size="16">${lines.map((line, i) => `<tspan x="${x + (d.tool === "box" ? 10 : 0)}" dy="${i ? 20 : 0}">${escape(line)}</tspan>`).join("")}</text>`;
  }
  return shape;
}

export function drawingSvg(d) {
  const points = d.connection?.points || d.routePoints || d.points;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  if (isSourceOperation(d)) {
    const r = operationBounds(d);
    xs.push(r.x, r.x + r.width); ys.push(r.y, r.y + r.height);
  }
  const x = Math.min(...xs) - 24, y = Math.min(...ys) - 32;
  const width = Math.max(80, Math.max(...xs) - x + 24, d.text.length * 9);
  const height = Math.max(80, Math.max(...ys) - y + 24, d.text.split("\n").length * 20 + 40);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}">${drawingMarkup(d)}</svg>`;
}

export function drawingDescription(d) {
  if(d.tool==='organize')return `${({group:'Group',ungroup:'Ungroup',lock:'Lock',unlock:'Unlock'})[d.organization.action]} ${d.organization.items.length} components`;
  const route = d.connection?.routing || d.routing, routingLabel = route ? ` (${route}${(d.connection?.avoidBoxes || d.avoidBoxes) ? ', avoid boxes' : ''})` : '';
  if(d.tool==="connection")return `Edit connection ${d.connection.from?.quote || "free endpoint"} → ${d.connection.to?.quote || "free endpoint"}${d.text?` “${d.text}”`: ""}${routingLabel}`;
  if (d.tool === "resize") return 'Resize “' + (d.start.quote || "component") + '” to ' + d.targetBounds.width + ' × ' + d.targetBounds.height;
  if (d.tool === "duplicate") return 'Duplicate “' + (d.start.quote || "component") + '” at (' + d.targetBounds.x + ', ' + d.targetBounds.y + ')';
  const label = d.text ? ` “${d.text}”` : "";
  if (d.tool === "move") return `Move “${d.start.quote || "component"}” to (${d.points[1].x}, ${d.points[1].y})`;
  if (d.tool === "delete") return `Delete “${d.start.quote || "component"}”`;
  if (d.tool === "arrow") return `Connect ${d.start?.quote || "arrow start"} → ${d.end?.quote || "arrow end"}${label}${routingLabel}`;
  if (d.tool === "box") return `Add a box${label}`;
  if (d.tool === "text") return d.start?.quote ? `Change “${d.start.quote}” to${label}` : `Add text${label}`;
  return "Apply the sketched diagram change";
}
