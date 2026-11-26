import assert from 'node:assert/strict';
import {parseSfen} from 'shogiops/sfen';
import {makeUsi,parseUsi,opposite} from 'shogiops/util';
import {attacks} from 'shogiops/attacks';
import {puzzles,tacticGroups} from './problems.js';
function moves(pos,checks=false){
 const all=[],ctx=pos.ctx();
 const enemy=opposite(pos.turn), king=pos.kingsOf(enemy).first();
 for(const [from,dests] of pos.allMoveDests(ctx))for(const to of dests)for(const promotion of [false,true]){
   const m={from,to,promotion};if(pos.isLegal(m,ctx))all.push(m);
 }
 for(const [role,n] of pos.hands.color(pos.turn))if(n){const squares=pos.dropDests({color:pos.turn,role},ctx);
  for(const to of checks?squares.intersect(attacks({role,color:enemy},king,pos.board.occupied)):squares)all.push({role,to});}
 return all;
}
function apply(pos,usi){
 const move=typeof usi==='string'?parseUsi(usi):usi;
 const next=pos.clone();assert(next.isLegal(move),typeof usi==='string'?usi:makeUsi(move));next.play(move);return next;
}
const read=sfen=>parseSfen('standard',sfen,true).unwrap();
function canMate(pos,budget){
 for(const move of moves(pos,true)){
   const next=apply(pos,move);
   if(!next.isCheck())continue;
   if(!next.hasDests())return true;
   if(budget>1&&moves(next).every(r=>canMate(apply(next,r),budget-2)))return true;
 }
 return false;
}
function inspect(pos,tree){
 const lengths=[];
 for(const [usi,branches] of Object.entries(tree)){
  const next=apply(pos,usi);assert(next.isCheck());
  if(branches===null){
    assert.equal(next.hasDests(),false);lengths.push(1);continue;
  }
  const defenses=moves(next).map(makeUsi).sort();
  assert.deepEqual(Object.keys(branches).sort(),defenses);
  const remaining=Math.max(...defenses.map(reply=>inspect(apply(next,reply),branches[reply])));
  lengths.push(remaining+2);
 }
 return Math.min(...lengths);
}
assert.equal(new Set(puzzles.map(q=>q.sfen)).size,1500);
assert.deepEqual([1,3,5].map(depth=>puzzles.filter(q=>q.depth===depth).length),[500,500,500]);
assert.equal(new Set(Object.values(tacticGroups).flat().map(q=>q.sfen)).size,300);
for(const q of puzzles){
 const p=read(q.sfen);
 assert.equal(inspect(p,q.solution),q.depth);
 if(q.depth>1)assert(!canMate(p,q.depth-2));
 let board=p;
 for(const usi of q.line)board=apply(board,usi);
 assert(board.isCheck()&&!board.hasDests());
}
for(const cases of Object.values(tacticGroups)){
 assert.equal(cases.length,100);
 assert.equal(new Set(cases.map(q=>q.sfen)).size,100);
 for(const q of cases){
  const category=q.kind;
  const p=read(q.sfen);
  assert.equal(q.options.filter(x=>x.correct).length,1);
  for(const o of q.options){
   let board=p;
   for(const usi of o.moves)board=apply(board,usi);
   const next=apply(p,o.moves[0]);
   const move=parseUsi(o.moves[0]);
   if(category==='finish')assert.equal(next.isCheck()&&!next.hasDests(),o.correct);
   if(category==='defense')assert.equal(!canMate(next,1),o.correct);
   if(category==='material')assert.equal(Boolean(p.board.get(move.to))&&moves(next).every(r=>r.to!==move.to),o.correct);
   if(category==='attack'&&o.correct){
    assert(next.isCheck() && next.hasDests());
    for(const r of moves(next)){
     const after=apply(next,r);
     assert(moves(after).some(m=>m.from===move.to&&after.board.get(m.to)));
    }
   }
  }
 }
}
console.log('1,800 problems validated, including mate depths, all recorded defenses and tactic lines');
