export const difficulty = {
  intro:{depth:2, candidates:6},
  beginner:{depth:1, candidates:1},
  casual:{depth:3, candidates:1},
  firm:{depth:6, candidates:1}
};

export function readCandidate(line) {
  const match = /^info depth (\d+)\b.*?\bmultipv (\d+)\b.*?\bscore (cp|mate) ([+-]?\d+)\b.*?\bpv (\S+)/.exec(line);
  if (!match || /\b(?:lowerbound|upperbound)\b/.test(line)) return null;
  const [,depth,rank,kind,score,usi] = match;
  return {depth:Number(depth),rank:Number(rank),kind,score:Number(score),usi};
}

export function selectIntroMove(bestMove, candidates, isLegal, random = Math.random) {
  const best = candidates.find(candidate=>candidate.rank===1 && candidate.usi===bestMove);
  // Keep a diagnosed mating move and leave forced replies to the engine.
  if (!best || best.kind !== 'cp') return bestMove;
  const alternatives = candidates.filter(candidate=>candidate.rank>1 &&
    candidate.depth===best.depth && candidate.kind==='cp' &&
    candidate.score>=best.score-330 && candidate.usi!==bestMove && isLegal(candidate.usi));
  if (!alternatives.length || random()<0.32) return bestMove;
  // Take an alternative from the second half of the admissible list more often.
  const ranked = alternatives.sort((a,b)=>a.rank-b.rank);
  return ranked[Math.floor(Math.sqrt(random())*ranked.length)].usi;
}
