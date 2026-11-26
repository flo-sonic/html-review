import test from "node:test";
import assert from "node:assert/strict";
import { alignBounds, distributeBounds, resizeBounds } from "../src/drawing-layout.js";
import { normalizeDrawing, drawingSvg } from "../src/drawing.js";

const rects=[{x:10,y:50,width:80,height:40},{x:140,y:90,width:120,height:70},{x:360,y:180,width:60,height:90}];
test("alignment handles all six axes and preserves dimensions",()=>{
  for(const alignment of ["left","center","right","top","middle","bottom"]) {
    const aligned=alignBounds(rects,alignment),axis=["left","center","right"].includes(alignment)?"x":"y",size=axis==="x"?"width":"height";
    const edge=r=>r[axis]+(["center","middle"].includes(alignment)?r[size]/2:["right","bottom"].includes(alignment)?r[size]:0);
    assert.ok(aligned.every(r=>edge(r)===edge(aligned[0])));
    aligned.forEach((r,i)=>{assert.equal(r.width,rects[i].width);assert.equal(r.height,rects[i].height);});
  }
  assert.deepEqual(rects[0],{x:10,y:50,width:80,height:40});
});
test("distribution equalizes edge gaps for unequal sizes and keeps endpoints fixed",()=>{
  for(const axis of ["x","y"]) {
    const input=[rects[2],rects[0],rects[1]],size=axis==="x"?"width":"height";
    const sorted=distributeBounds(input,axis).sort((a,b)=>a[axis]-b[axis]);
    assert.equal(sorted[0][axis],rects[0][axis]);assert.equal(sorted.at(-1)[axis],rects[2][axis]);
    assert.equal(sorted[1][axis]-sorted[0][axis]-sorted[0][size],sorted[2][axis]-sorted[1][axis]-sorted[1][size]);
  }
});
test("resize handles keep the opposite edge fixed and clamp small dimensions",()=>{
  const r=rects[0];
  assert.deepEqual(resizeBounds(r,"se",{x:40,y:30}),{...r,width:120,height:70});
  assert.deepEqual(resizeBounds(r,"nw",{x:30,y:10}),{x:40,y:60,width:50,height:30});
  const clamped=resizeBounds(r,"nw",{x:1000,y:1000});
  assert.equal(clamped.width,20);assert.equal(clamped.height,20);
  assert.equal(clamped.x+clamped.width,r.x+r.width);assert.equal(clamped.y+clamped.height,r.y+r.height);
});
const ref={selector:"#node",quote:"Node",bounds:rects[0]};
const resize={tool:"resize",start:ref,members:[ref],box:ref,targetBounds:{x:30,y:80,width:180,height:100},points:[{x:10,y:50},{x:30,y:80}],color:"#e34b39",width:3,viewport:{width:1024,height:768}};
test("resize and duplicate feedback validate exact geometry and ignore arbitrary markup",()=>{
  for(const tool of ["resize","duplicate"]) {
    const normalized=normalizeDrawing({...resize,tool,html:'<script>bad()</script>'});
    assert.deepEqual(normalized.targetBounds,resize.targetBounds);assert.deepEqual(normalized.box,ref);
    assert.equal(normalized.html,undefined);assert.match(drawingSvg(normalized),/width="180" height="100"/);
    for(const extra of [{targetBounds:null},{targetBounds:{...resize.targetBounds,width:-1}},{targetBounds:{...resize.targetBounds,x:Infinity}}])assert.throws(()=>normalizeDrawing({...resize,tool,...extra}));
  }
  assert.throws(()=>normalizeDrawing({...resize,box:null}));
  assert.throws(()=>normalizeDrawing({...resize,targetBounds:{...resize.targetBounds,height:10}}));
});

test("resizing a small existing label badge keeps its original height",()=>{
  const badge={x:100,y:80,width:28,height:14};
  const next=resizeBounds(badge,"se",{x:20,y:0});
  assert.deepEqual(next,{...badge,width:48});
  const reference={...ref,bounds:badge};
  assert.deepEqual(normalizeDrawing({...resize,start:reference,members:[reference],box:reference,targetBounds:next}).targetBounds,next);
});
