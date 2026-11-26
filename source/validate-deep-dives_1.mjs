import assert from 'node:assert/strict';
import {lessons} from './openings.js';
import {deepDives} from './opening-deep-dives.js';
import {parseSfen,initialSfen} from 'shogiops/sfen';
import {parseUsi} from 'shogiops/util';
let count=0;
for(const [id,dive] of Object.entries(deepDives)){
 assert(lessons.some(lesson=>lesson.id===id));
 assert(dive.prompt.length>10);
 const main=dive.routes[0];
 assert.equal(new Set(dive.routes.map(route=>route.id)).size,dive.routes.length);
 for(const route of dive.routes){
  assert(route.steps.length>route.fork&&route.takeaway.length>10);
  if(route.fork>0)assert.deepEqual(route.steps.slice(0,route.fork).map(s=>s.move),main.steps.slice(0,route.fork).map(s=>s.move));
  if(route.id==='defend')assert.notEqual(route.steps[route.fork].move,main.steps[route.fork].move);
  const pos=parseSfen('standard',initialSfen('standard'),true).unwrap();
  for(const [i,step] of route.steps.entries()){
   const move=parseUsi(step.move);
   assert(move&&pos.isLegal(move),id+' '+route.id+' '+(i+1)+' '+step.move);
   assert(step.comment.length>5);
   pos.play(move);count++;
  }
 }
}
console.log(Object.keys(deepDives).length+' in-depth lessons / '+count+' verified replay moves including common moves');
