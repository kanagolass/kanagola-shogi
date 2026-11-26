export function samplePlayerTurns(moveCount, startTurn, player, limit = 40) {
  const first = startTurn===player ? 0 : 1;
  const turns = Array.from({length:Math.max(0,Math.ceil((moveCount-first)/2))},(_,i)=>first+i*2);
  if(turns.length<=limit) return turns;
  return Array.from({length:limit},(_,i)=>turns[Math.round(i*(turns.length-1)/(limit-1))]);
}

function playerScore(result, player) {
  const {score,turn} = result;
  const sameSide = turn===player ? 1 : -1;
  if(score.kind==='cp') return sameSide*score.value;
  return sameSide*(score.negative ? -3000 : 3000);
}

export function selectReviewQuestions(record, turns, analysis, verifyLine) {
  const scored = [];
  for(const ply of turns){
    const before = analysis.get(ply);
    const after = analysis.get(ply+1);
    const actual = record.moves[ply];
    if(!before?.pv?.length || !after || before.pv[0]===actual) continue;
    const loss = playerScore(before,record.player)-playerScore(after,record.player);
    if(loss<150) continue;
    const alternative = verifyLine(ply,before.pv.slice(0,3));
    if(!alternative.length) continue;
    scored.push({ply,loss,original:record.moves.slice(ply,ply+3),alternative,
      from:before.label,to:after.label});
  }
  return scored.sort((a,b)=>b.loss-a.loss||a.ply-b.ply).slice(0,3).sort((a,b)=>a.ply-b.ply);
}
