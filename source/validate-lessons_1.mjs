import assert from 'node:assert/strict';
import {lessons,labels,lessonGroups,relatedLessons} from './openings.js';
import {parseSfen,initialSfen} from 'shogiops/sfen';
import {parseUsi} from 'shogiops/util';
assert.equal(new Set(lessons.map(l=>l.id)).size,lessons.length);
assert.equal(new Set(lessons.map(l=>l.name)).size,lessons.length);
const ids = lessons.map(item=>item.id).sort();
assert.deepEqual(Object.values(lessonGroups).flatMap(group=>group.ids).sort(),ids);
for(const [parent,children] of Object.entries(relatedLessons)){
  assert(ids.includes(parent));
  assert(children.every(child=>ids.includes(child)&&child!==parent));
}
let count=0;
for(const item of lessons){
 assert(labels[item.category]);
 assert(item.steps.length>4&&item.intro);
 const pos=parseSfen('standard',initialSfen('standard'),true).unwrap();
 for(const [i,step] of item.steps.entries()){
  const move=parseUsi(step.move);
  assert(move&&pos.isLegal(move),item.name+' '+(i+1)+' '+step.move);
  assert(step.comment.length>5);
  pos.play(move);count++;
 }
}
console.log(lessons.length+' lessons / '+count+' legal moves with commentary');
