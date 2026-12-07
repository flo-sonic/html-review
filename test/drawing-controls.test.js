import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createDrawingLayer } from '../src/drawing-ui.js';
import { normalizeDrawing, drawingSvg } from '../src/drawing.js';
import { snapBounds } from '../src/drawing-layout.js';
import { connectionRoute, segmentBlocked, routePath } from '../src/drawing-routing.js';
import { serializeDocument } from '../src/serialize.js';

test('smart snapping matches edges and centers and displays equal gaps without rearranging a group', () => {
  const fixed = [{ x:100,y:50,width:80,height:60 }];
  for (const edge of [0,.5,1]) {
    const moving=[{x:100+80*edge-40*edge+4,y:200,width:40,height:40}];
    assert.equal(snapBounds(moving,fixed).delta.x,-4);
  }
  const neighbors=[{x:0,y:0,width:40,height:50},{x:140,y:0,width:60,height:50}];
  const result=snapBounds([{x:85,y:0,width:20,height:50}],neighbors);
  assert.equal(result.delta.x,-5);
  assert.equal(result.guides.find(g=>g.kind==='spacing').gap,40);
  const group=[{x:104,y:200,width:40,height:40},{x:254,y:200,width:80,height:40}];
  const moved=snapBounds(group,fixed);assert.equal(moved.delta.x,-4);
  assert.equal(group[1].x-group[0].x,150);
});

test('routing avoids multiple boxes, preserves endpoints, and emits actual curved paths', () => {
  const from={x:0,y:40},to={x:300,y:140},boxes=[{x:60,y:0,width:80,height:100},{x:180,y:90,width:60,height:100}];
  const route=connectionRoute(from,to,'elbow',[],boxes);
  assert.deepEqual(route[0],from);assert.deepEqual(route.at(-1),to);
  assert.ok(route.length>2);assert.ok(route.slice(1).every((p,i)=>!segmentBlocked(route[i],p,boxes)));
  assert.ok(route.slice(1).every((p,i)=>p.x===route[i].x||p.y===route[i].y));
  const curved=connectionRoute(from,to,'curved',[],boxes);assert.match(routePath(curved,'curved'),/ Q/);
  const bend={x:20,y:220},custom=connectionRoute(from,to,'elbow',[bend],boxes);
  assert.ok(custom.some(p=>p.x===bend.x&&p.y===bend.y));
  assert.ok(custom.slice(1).every((p,i)=>!segmentBlocked(custom[i],p,boxes)));
});

function setup() {
  const dom=new JSDOM('<!doctype html><html><body><main><svg id="diagram"><defs><marker id="head"/></defs><rect id="a"/><text id="a-label">A</text><rect id="b"/><text id="b-label">B</text><rect id="c"/><text id="c-label">C</text><line id="link" marker-end="url(#head)" style="stroke:#456;stroke-width:2;fill:none" x1="100" y1="60" x2="300" y2="60"/><text id="edge-label">Reads</text></svg></main></body></html>',{url:'http://localhost',pretendToBeVisual:true});
  const win=dom.window,doc=win.document;win.CSS={escape:s=>s};
  const rects={diagram:[0,0,600,400],a:[0,20,100,80],'a-label':[10,30,30,15],b:[300,20,100,80],'b-label':[310,30,30,15],c:[160,20,80,80],'c-label':[170,30,30,15],link:[100,60,200,0],'edge-label':[120,48,30,15]};
  for(const [id,[x,y,width,height]] of Object.entries(rects)){
    const el=doc.getElementById(id);el.getBoundingClientRect=()=>({left:x,top:y,x,y,width,height,right:x+width,bottom:y+height});
    el.getScreenCTM=()=>({a:1,b:0,c:0,d:1,e:0,f:0});
  }
  let under='a';doc.elementFromPoint=()=>doc.getElementById(under);
  const host=doc.createElement('div');host.setAttribute('data-eh-ui','');doc.documentElement.append(host);
  const shadow=host.attachShadow({mode:'open'}),posts=[];const layer=createDrawingLayer(shadow,(type,data)=>posts.push({type,...data}));
  const canvas=shadow.querySelector('.drawing-canvas');
  const pointer=(type,x,y,options={},target=canvas)=>{const event=new win.MouseEvent(type,{bubbles:true,composed:true,cancelable:true,button:0,clientX:x,clientY:y,...options});Object.defineProperty(event,'pointerId',{value:1});target.dispatchEvent(event);};
  const select=(id,shift=false)=>{under=id;const r=rects[id],x=r[0]+8,y=r[1]+r[3]-12;pointer('pointerdown',x,y,{shiftKey:shift,metaKey:shift});pointer('pointerup',x,y,{shiftKey:shift,metaKey:shift});};
  const key=(name,options={})=>canvas.dispatchEvent(new win.KeyboardEvent('keydown',{key:name,bubbles:true,composed:true,cancelable:true,...options}));
  const durable=(id='c_000000000001')=>{const message=posts.filter(p=>p.type==='eh:drawing').at(-1);layer.saved(message.draftId,id);return {id,kind:'drawing',drawing:normalizeDrawing(message.drawing)};};
  layer.configure({enabled:true,tool:'select'});
  return {dom,win,doc,shadow,posts,layer,pointer,select,key,durable,under:id=>{under=id;},close:()=>{layer.dispose();win.close();}};
}

test('group and lock requests survive restoration, protect all members, and support ungroup and unlock', () => {
  const s=setup();try {
    const source=serializeDocument(s.doc);s.select('a');s.select('b',true);s.shadow.querySelector('.group').click();
    const grouped=s.durable();assert.equal(grouped.drawing.organization.action,'group');
    s.layer.restore([grouped]);s.posts.length=0;s.select('c');s.select('a');
    assert.equal(s.shadow.querySelectorAll('.drawing-selection-outline').length,2);
    s.key('ArrowDown');assert.equal(s.posts.filter(p=>p.type==='eh:drawing').length,2);
    s.shadow.querySelector('.lock').click();const locked=s.durable('c_000000000002');
    s.layer.restore([grouped,locked]);s.posts.length=0;
    s.key('ArrowRight');s.key('Delete');s.select('a');s.pointer('pointerdown',8,88);s.pointer('pointerup',48,128);
    assert.equal(s.posts.filter(p=>p.type==='eh:drawing').length,0);
    assert.equal(s.shadow.querySelectorAll('[data-resize]').length,0);
    assert.equal(s.shadow.querySelectorAll('.drawing-selection-outline.locked').length,2);
    s.shadow.querySelector('.unlock').click();const unlocked=s.durable('c_000000000003');
    s.layer.restore([grouped,locked,unlocked]);s.posts.length=0;s.key('ArrowRight');
    assert.equal(s.posts.filter(p=>p.type==='eh:drawing').length,2);
    s.shadow.querySelector('.ungroup').click();const ungrouped=s.durable('c_000000000004');
    s.layer.restore([grouped,locked,unlocked,ungrouped]);s.select('c');s.select('a');
    assert.equal(s.shadow.querySelectorAll('.drawing-selection-outline').length,1);
    assert.equal(serializeDocument(s.doc),source);
  }finally{s.close();}
});

test('persisted source grouping and ancestor locks remain effective after agent rewrites', () => {
  const s=setup();try {
    const id='hr_group_00000000-0000-0000-0000-000000000001';
    for(const key of ['a','b']){s.doc.getElementById(key).setAttribute('data-hr-group',id);s.doc.getElementById(key).setAttribute('data-hr-members',JSON.stringify(['#'+key,'#'+key+'-label']));}
    s.doc.querySelector('main').setAttribute('data-hr-locked','true');s.layer.restore([]);s.select('a-label');
    assert.equal(s.shadow.querySelectorAll('.drawing-selection-outline').length,2);
    s.key('ArrowRight');assert.equal(s.posts.filter(p=>p.type==='eh:drawing').length,0);
    s.shadow.querySelector('.unlock').click();assert.equal(s.posts.at(-1).drawing.organization.items[0].selector,'main:nth-of-type(1)');
  }finally{s.close();}
});

test('snapping previews guides, Alt bypasses corrections, and guides never enter source', () => {
  const s=setup();try {
    const source=serializeDocument(s.doc);s.select('a');s.pointer('pointerdown',8,88);s.pointer('pointermove',305,88);
    assert.ok(s.shadow.querySelector('.drawing-guide'));s.pointer('pointerup',305,88);
    const snapped=normalizeDrawing(s.posts.filter(p=>p.type==='eh:drawing').at(-1).drawing);assert.equal(snapped.targetBounds.x,300);
    assert.equal(s.shadow.querySelectorAll('.drawing-guide').length,0);assert.equal(serializeDocument(s.doc),source);
    s.layer.saved(s.posts.at(-1).draftId);s.layer.restore([]);s.posts.length=0;s.select('a');
    s.pointer('pointerdown',8,88);s.pointer('pointermove',305,88,{altKey:true});
    assert.equal(s.shadow.querySelectorAll('.drawing-guide').length,0);s.pointer('pointerup',305,88,{altKey:true});
    assert.equal(s.posts.at(-1).drawing.targetBounds.x,297);
  }finally{s.close();}
});

test('routing a native line without a fill does not fill the routed path', () => {
  const s=setup();try {
    s.doc.getElementById('link').setAttribute('style','stroke:#456;stroke-width:2');
    s.under('link');s.pointer('pointerdown',120,60);s.pointer('pointerup',120,60);
    for(const route of ['elbow','curved']) {
      s.shadow.querySelector(`[data-route="${route}"]`).click();s.layer.restore([s.durable()]);
      const path=s.shadow.querySelector('[data-source-connection] path');
      // jsdom reports fill:none as transparent; the unfixed default is opaque black.
      assert.match(s.win.getComputedStyle(path).fill,/^(none|rgba\(0, 0, 0, 0\))$/,route);
    }
  }finally{s.close();}
});

test('native routing controls preserve styling, edit bends, avoid obstacles, and cancel cleanly', () => {
  const s=setup();try {
    const source=serializeDocument(s.doc);s.under('link');s.pointer('pointerdown',120,60);s.pointer('pointerup',120,60);
    s.shadow.querySelector('[data-route="elbow"]').click();const elbow=s.durable();s.layer.restore([elbow]);
    assert.equal(elbow.drawing.connection.routing,'elbow');
    s.shadow.querySelector('.avoid-boxes').click();const avoided=s.durable();s.layer.restore([avoided]);
    const c=avoided.drawing.connection;assert.equal(c.avoidBoxes,true);
    const obstacle={x:160,y:20,width:80,height:80};assert.ok(c.points.slice(1).every((p,i)=>!segmentBlocked(c.points[i],p,[obstacle])));
    s.shadow.querySelector('[data-route="curved"]').click();const curved=s.durable();s.layer.restore([curved]);
    assert.match(s.shadow.querySelector('[data-source-connection] path').getAttribute('d'),/Q/);
    const handle=s.shadow.querySelector('[data-bend]'),x=Number(handle.getAttribute('x'))+4,y=Number(handle.getAttribute('y'))+4;
    const count=s.posts.length;s.pointer('pointerdown',x,y,{},handle);s.pointer('pointermove',x,y-30);s.pointer('pointercancel',x,y-30);assert.equal(s.posts.length,count);
    const next=s.shadow.querySelector('[data-bend]');s.pointer('pointerdown',x,y,{},next);s.pointer('pointerup',x,y-30);
    const edited=s.durable();assert.ok(edited.drawing.connection.waypoints.length);assert.equal(edited.drawing.connection.waypoints[0].y,y-30);
    assert.equal(serializeDocument(s.doc),source);
    s.shadow.querySelector('[data-route="straight"]').click();assert.equal(s.posts.at(-1).drawing.connection.waypoints.length,0);assert.equal(s.posts.at(-1).drawing.connection.avoidBoxes,false);
  }finally{s.close();}
});

test('routing and organization reject malformed or executable feedback while keeping portable geometry', () => {
  const base={tool:'arrow',points:[{x:0,y:0},{x:100,y:100}],color:'#123456',width:3,text:'Reads',viewport:{width:800,height:600},surface:null,start:null,end:null};
  for(const extra of [{routing:'<script>'},{routing:'elbow',waypoints:[{x:Infinity,y:0}]},{routing:'curved',waypoints:Array(65).fill({x:0,y:0})},{routing:'elbow',routePoints:Array(257).fill({x:0,y:0})}])assert.throws(()=>normalizeDrawing({...base,...extra}));
  const arrow=normalizeDrawing({...base,routing:'curved',waypoints:[],routePoints:[{x:0,y:0},{x:50,y:0},{x:50,y:100},{x:100,y:100}]});
  assert.match(drawingSvg(arrow),/Q/);
  const ref={selector:'#a',quote:'A',bounds:{x:0,y:0,width:100,height:50}},group={action:'group',groupId:'hr_group_00000000-0000-0000-0000-000000000001',items:[ref,{...ref,selector:'#b'}]};
  assert.deepEqual(normalizeDrawing({...base,tool:'organize',organization:group}).organization,group);
  for(const extra of [{action:'execute'},{groupId:'bad'},{items:[ref,ref]},{items:[]},{items:[{...ref,selector:'',drawingId:'bad'},ref]}])assert.throws(()=>normalizeDrawing({...base,tool:'organize',organization:{...group,...extra}}));
});
