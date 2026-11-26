export function parseEvaluation(line) {
  if (!line.startsWith('info depth ') || /\b(?:lowerbound|upperbound)\b/.test(line)) return null;
  const match = /^info depth (\d+).*?\bscore (cp|mate) ([+-]?\d+)(?:\s|$)/.exec(line);
  if (!match) return null;
  return {depth:Number(match[1]), kind:match[2], value:Number(match[3]), negative:match[3].startsWith('-')};
}

export function summarizeEvaluation(score, turn) {
  const direction = turn==='sente' ? 1 : -1;
  if (score.kind==='mate') {
    const winner = (score.negative ? -1 : 1)*direction;
    const side = winner===1 ? '先手' : '後手';
    return {width:winner===1?98:2,label:score.value===0?side+'の勝ち（詰み）':side+'に詰み筋'};
  }
  const senteScore = score.value*direction;
  const magnitude = Math.abs(senteScore);
  const side = senteScore>0 ? '先手' : '後手';
  const label = magnitude<120 ? '互角' : side+(magnitude<320 ? 'やや有利' : magnitude<700 ? '優勢' : '大きく優勢');
  const width = Math.round(50+46*Math.tanh(senteScore/650));
  return {label,width};
}

export function createReviewAnalyzer(workerSource, onUpdate, depth = 6) {
  const cache = new Map();
  let worker = null, url = null, ready = false, timer, wanted, active;

  function disposeWorker() {
    clearTimeout(timer);
    worker?.terminate();
    if (url) URL.revokeObjectURL(url);
    worker = url = null;
    ready = false;
    active = null;
  }
  function fail() {
    disposeWorker();
    if (wanted) onUpdate(null,'形勢を読み込めませんでした。');
  }
  function pump() {
    if (!worker || !ready || active || !wanted || cache.has(wanted.position)) return;
    active = {...wanted,score:null};
    timer = setTimeout(fail,15000);
    worker.postMessage([active.position,'go depth '+depth]);
  }
  function boot() {
    try {
      url = URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));
      const instance = new Worker(url);
      worker = instance;
      timer = setTimeout(fail,12000);
      instance.onerror = () => {if(worker===instance)fail();};
      instance.onmessage = ({data})=>{
        if(worker!==instance)return;
        if(data.error){fail();return;}
        if(data.booted){
          URL.revokeObjectURL(url);
          url = null;
          instance.postMessage(['usi']);
          return;
        }
        const line = data.line || '';
        if(line==='usiok') {
          instance.postMessage(['setoption name Threads value 1','setoption name USI_Hash value 16',
            'setoption name MultiPV value 1','setoption name USI_OwnBook value false','isready']);
        } else if(line==='readyok'){
          clearTimeout(timer);
          ready = true;
          instance.postMessage(['usinewgame']);
          pump();
        } else if(active && line.startsWith('bestmove ')){
          clearTimeout(timer);
          const finished = active;
          active = null;
          const result = finished.score ? {...summarizeEvaluation(finished.score,finished.turn),
            score:finished.score,turn:finished.turn,pv:finished.pv} : null;
          if(cache.size>=128)cache.delete(cache.keys().next().value);
          cache.set(finished.position,result);
          if(wanted?.position===finished.position) onUpdate(result,'形勢を読み込めませんでした。');
          pump();
        } else if(active){
          const score = parseEvaluation(line);
          if(score && (!active.score || score.depth>=active.score.depth)) {
            active.score = score;
            active.pv = /\bpv (.+)$/.exec(line)?.[1].trim().split(/\s+/) || [];
          }
        }
      };
    } catch {
      fail();
    }
  }
  return {
    evaluate(position,turn) {
      wanted = {position,turn};
      if(cache.has(position)){
        onUpdate(cache.get(position),'形勢を読み込めませんでした。');
        return;
      }
      onUpdate(null,'形勢を読み取っています…');
      if(!worker)boot();
      else pump();
    },
    stop() {
      wanted = null;
      disposeWorker();
    }
  };
}
