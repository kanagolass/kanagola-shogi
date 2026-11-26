import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {parseSfen} from 'shogiops/sfen';
import {attacks} from 'shogiops/attacks';
import {makeUsi, parseUsi,makeSquareName,parseSquareName,opposite,squareFile,squareRank} from 'shogiops/util';
import {makeKifMoveOrDrop} from 'shogiops/notation/kif';
import {puzzles,tacticGroups} from './seed-problems.js';

const read = sfen => {
  try { return parseSfen('standard',sfen,true).unwrap(); }
  catch { return null; }
};
function apply(pos,move) {const child=pos.clone();child.play(move);return child;}
function moves(pos,checksOnly=false) {
  const ctx=pos.ctx(), out=[];
  for(const [from,dests] of pos.allMoveDests(ctx))for(const to of dests)for(const promotion of [false,true]){
    const move={from,to,promotion};
    if(pos.isLegal(move,ctx))out.push(move);
  }
  const king=pos.kingsOf(opposite(pos.turn)).first();
  for(const [role,n] of pos.hands.color(pos.turn))if(n){
    const dests=pos.dropDests({color:pos.turn,role},ctx);
    const checks=checksOnly?dests.intersect(attacks({role,color:opposite(pos.turn)},king,pos.board.occupied)):dests;
    for(const to of checks)out.push({role,to});
  }
  return out;
}
const checks=pos=>moves(pos,true).map(m=>[makeUsi(m),apply(pos,m)]).filter(([,p])=>p.isCheck());
function canMate(pos, depth) {
  return checks(pos).some(([,child])=>!child.hasDests() ||
    (depth>1&&moves(child).every(reply=>canMate(apply(child,reply),depth-2))));
}
function exactTree(pos, depth) {
  const result={};
  for(const [usi,child] of checks(pos)){
    if(!child.hasDests()){result[usi]=null;continue;}
    if(depth===1)continue;
    const replies=moves(child), answers={};
    for(const reply of replies){
      const p=apply(child,reply);
      let tree={};
      for(let n=1;n<=depth-2&&!Object.keys(tree).length;n+=2)tree=exactTree(p,n);
      if(!Object.keys(tree).length)break;
      answers[makeUsi(reply)]=tree;
    }
    if(Object.keys(answers).length===replies.length)result[usi]=answers;
  }
  return result;
}
function lineFor(tree){
  const shortest=Object.entries(tree).map(([m,branch])=>{
    if(!branch)return [m];
    const defenses=Object.entries(branch).map(([r,t])=>[r,...lineFor(t)]);
    return [m,...defenses.sort((a,b)=>b.length-a.length)[0]];
  });
  return shortest.sort((a,b)=>a.length-b.length)[0];
}
function mapPosition(problem, {dx=0,dy=0,mirror=false, king, extra, movePiece}={}){
  const [board,turn,hand]=problem.sfen.split(' ');
  const grid=board.split('/').map(row=>row.match(/\+?[A-Za-z]|[1-9]/g).flatMap(token=>/[1-9]/.test(token)?Array(Number(token)).fill(''):token));
  const next=Array.from({length:9},()=>Array(9).fill(''));
  const map=(x,y)=>[(mirror?8-x:x)+dx,y+dy];
  for(let y=0;y<9;y++)for(let x=0;x<9;x++){
    const piece=grid[y][x];
    if(!piece)continue;
    let [xx,yy]=map(x,y);
    if(king&&piece==='K')[xx,yy]=king;
    if(movePiece&&x===movePiece.x&&y===movePiece.y)[xx,yy]=[xx+movePiece.dx,yy+movePiece.dy];
    if(!next[yy]||xx<0||xx>8||next[yy][xx])return;
    next[yy][xx]=piece;
  }
  if(extra){
    const [x,y,piece]=extra;
    if(next[y][x])return;
    next[y][x]=piece;
  }
  const sfen=next.map(row=>row.map(p=>p||'1').join('').replace(/1+/g,x=>x.length)).join('/')+' '+turn+' '+hand+' 1';
  function mapSquare(square){
    const [x,y]=map(8-squareFile(square),squareRank(square));
    if(x<0||x>8||y<0||y>8)return;
    return parseSquareName((9-x)+'abcdefghi'[y]);
  }
  function mapUsi(usi){
    const move=parseUsi(usi);
    const to=mapSquare(move.to);
    if(to===undefined)return;
    if(move.role)return makeUsi({...move,to});
    const from=mapSquare(move.from);
    if(from===undefined)return;
    return makeUsi({...move,from,to});
  }
  return {sfen,mapUsi,grid};
}

function* transforms(seed, tier, category){
  for(const mirror of [false,true])for(const dx of [0,1,-1,2,-2,3,-3,4,-4])for(const dy of [0,1,-1,2,-2]){
    if(tier===0){yield {mirror,dx,dy};continue;}
    if(dy!==0&&tier>1)continue;
    if(Math.abs(dx)>2&&tier>1)continue;
    if(tier===1){
      const board=seed.sfen.split(' ')[0].split('/').map(r=>r.match(/\+?[A-Za-z]|[1-9]/g).flatMap(t=>/[1-9]/.test(t)?Array(Number(t)).fill(''):t));
      for(let y=0;y<=5;y++)for(let x=0;x<9;x++){
        const p=board[y][x];
        if(!p||p.toLowerCase()==='k')continue;
        for(const [px,py] of [[1,0],[-1,0],[0,1],[0,-1]])yield {mirror,dx,dy,movePiece:{x,y,dx:px,dy:py}};
      }
    }
    if(tier===2){
      for(const y of [2,3,4,5,6])for(const x of [0,2,4,6,8]){
        for(const piece of ['p','s','l'])yield {mirror,dx,dy,extra:[x,y,piece]};
      }
    }
    if(tier===3&&category!=='defense'){
      for(const y of [7,8,6])for(const x of [1,7,3,5,0,8,2,6,4])yield {mirror,dx,dy,king:[x,y]};
    }
  }
}

function mateValid(seed,variant){
  const p=read(variant.sfen);
  if(!p||p.isCheck())return;
  const first=variant.mapUsi(seed.line[0]);
  if(!first)return;
  const move=parseUsi(first);
  if(!p.isLegal(move))return;
  const q=apply(p,move);
  if(!q.isCheck())return;
  if(seed.depth===1&&q.hasDests())return;
  if(seed.depth>1&&(!q.hasDests()||!moves(q).every(reply=>canMate(apply(q,reply),seed.depth-2))))return;
  if(seed.depth>1&&canMate(p,seed.depth-2))return;
  const solution=exactTree(p,seed.depth);
  if(!Object.keys(solution).length)return;
  const line=lineFor(solution);
  if(line.length!==seed.depth)return;
  return {sfen:variant.sfen,depth:seed.depth,solution,line};
}
const names={pawn:'歩',lance:'香',knight:'桂',silver:'銀',gold:'金',bishop:'角',rook:'飛車',tokin:'と金',promotedlance:'成香',promotedknight:'成桂',promotedsilver:'成銀',horse:'馬',dragon:'竜',king:'玉'};
const name=p=>names[p?.role]||'駒';
const value=p=>({pawn:1,lance:3,knight:3,silver:5,gold:6,bishop:8,rook:10,tokin:6,promotedlance:6,promotedknight:6,promotedsilver:6,horse:10,dragon:12}[p?.role]||0);
const notation=(p,m)=> (makeKifMoveOrDrop(p,m,p.lastMoveOrDrop?.to)||makeUsi(m)).replace(/\(\d+\)$/,'');
function tacticsValid(seed,variant,category){
  const p=read(variant.sfen);
  if(!p)return;
  if((category==='defense')!==p.isCheck())return;
  const options=[];
  for(const o of seed.options){
    const usi=variant.mapUsi(o.moves[0]);
    if(!usi)return;
    const move=parseUsi(usi);
    if(!p.isLegal(move))return;
    const next=apply(p,move);
    const replies=moves(next);
    const target=p.board.get(move.to);
    const line=[usi];
    const label=notation(p,move);
    let explanation;
    if(category==='material'){
      const safe=Boolean(target)&&replies.every(r=>r.to!==move.to);
      if(safe!==o.correct||!replies.length)return;
      if(o.correct)explanation=label+'で'+name(target)+'を取れます。直後に取り返されないので、取った駒が持ち駒に加わります。';
      else explanation=label+'では相手の駒を取れません。取り返されずに駒を取れる候補を探しましょう。';
      line.push(makeUsi(replies[0]));
    }
    if(category==='finish'){
      if(!next.isCheck()||(!replies.length)!==o.correct)return;
      if(o.correct)explanation=label+'で玉の逃げ場も合駒もなくなり、詰みます。';
      else {
        line.push(makeUsi(replies[0]));
        explanation=label+'は王手ですが、'+notation(next,replies[0])+'で切り抜けられます。';
      }
    }
    if(category==='defense'){
      const mate=checks(next).find(([,q])=>!q.hasDests());
      if(Boolean(mate)===o.correct||!replies.length)return;
      if(o.correct){line.push(makeUsi(replies[0]));explanation=label+'で今の王手を防げます。相手に１手で詰ませる手が残りません。';}
      else {line.push(mate[0]);explanation=label+'で今の王手は防げますが、'+notation(next,parseUsi(mate[0]))+'で詰みます。';}
    }
    if(category==='attack'){
      if(!replies.length||next.isCheck()!==o.correct)return;
      if(o.correct){
        const branches=replies.map(reply=>{
          const after=apply(next,reply);
          const capture=moves(after).find(c=>c.from===move.to&&value(after.board.get(c.to))>=5);
          return {reply,after,capture};
        });
        if(branches.some(b=>!b.capture))return;
        const {reply,after,capture}=branches[0];
        line.push(makeUsi(reply),makeUsi(capture));
        explanation=label+'の王手に'+notation(next,reply)+'なら、'+notation(after,capture)+'で'+name(after.board.get(capture.to))+'が取れます。ほかの応手でも同じ駒に駒取りが残ります。';
      }else{
        line.push(makeUsi(replies[0]));
        explanation=label+'では王手がかからず、同時に玉と別の駒を狙う手になりません。';
      }
    }
    options.push({label,moves:line,explanation,correct:o.correct});
  }
  if(new Set(options.map(o=>o.label)).size!==3)return;
  return {sfen:variant.sfen,options,prompt:seed.prompt,kind:category};
}
function expand(seeds,total,valid,category,reserved=[]){
  const output=seeds.filter(x=>!reserved.includes(x.sfen)).map(x=>({...x,...(category==='mate'?{}:{kind:category})}));
  const seen=new Set([...reserved,...output.map(x=>x.sfen)]);
  const attempted=new Set();
  // Visit one transformation per source at a time, so neighbouring questions use different motifs.
  for(let tier=0;tier<4&&output.length<total;tier++){
    const iterators=seeds.map(s=>transforms(s,tier,category));
    let active=true;
    while(active&&output.length<total){
      active=false;
      for(const [index,it] of iterators.entries()){
        if(output.length>=total)break;
        const attempt=it.next();
        if(attempt.done)continue;
        active=true;
        const seed=seeds[index], variant=mapPosition(seed,attempt.value);
        if(!variant||seen.has(variant.sfen))continue;
        const key=index+':'+variant.sfen;
        if(attempted.has(key))continue;
        attempted.add(key);
        const verified=valid(seed,variant,category);
        if(!verified)continue;
        if(category!=='mate'){
          const shift=output.length%3;
          verified.options.push(...verified.options.splice(0,shift));
        }
        output.push(verified);
        seen.add(variant.sfen);
      }
    }
    console.log(category,seeds[0].depth||'',tier,output.length,'/',total);
  }
  assert.equal(output.length,total);
  return output;
}
const arg=process.argv[2];
if(['1','3','5'].includes(arg)){
  const depth=Number(arg);
  const items=expand(puzzles.filter(p=>p.depth===depth),500,mateValid,'mate');
  writeFileSync('mate-'+depth+'.json',JSON.stringify(items));
}else if(arg==='tactics'){
  const sfens=items=>items.map(q=>q.sfen);
  const material=expand(tacticGroups.material,100,tacticsValid,'material',sfens([...tacticGroups.attack,...tacticGroups.finish,...tacticGroups.defense]));
  const fork=expand(tacticGroups.attack,60,tacticsValid,'attack',sfens([...material,...tacticGroups.finish,...tacticGroups.defense]));
  const finish=expand(tacticGroups.finish,40,tacticsValid,'finish',sfens([...material,...fork,...tacticGroups.defense]));
  const defense=expand(tacticGroups.defense,100,tacticsValid,'defense',sfens([...material,...fork,...finish]));
  assert.equal(new Set(sfens([...material,...fork,...finish,...defense])).size,300);
  writeFileSync('tactics.json',JSON.stringify({material,attack:[...fork,...finish],defense}));
}else{
  const load=file=>JSON.parse(readFileSync(file,'utf8'));
  const mate=[1,3,5].flatMap(n=>load('mate-'+n+'.json'));
  writeFileSync('problems.js','export const puzzles = '+JSON.stringify(mate)+';\nexport const tacticGroups = '+JSON.stringify(load('tactics.json'))+';\n');
}
