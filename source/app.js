import {createSounds} from './sound.js';
import {scenes} from './historical-scenes.js';
import {samplePlayerTurns,selectReviewQuestions} from './review-quiz.js';
import {createReviewAnalyzer} from './review-evaluation.js';
import { difficulty,readCandidate,selectIntroMove } from './cpu-levels.js';
import { rewards } from './rewards.js';
import { deepDives } from './opening-deep-dives.js';
import { lessons, labels as lessonLabels, lessonGroups, relatedLessons } from './openings.js';
import { puzzles, tacticGroups } from './problems.js';
import { tacticGroups as previousGroups } from './seed-problems.js';
import { initialSfen, makeSfen, parseSfen } from 'shogiops/sfen';
import { makeUsi, parseUsi, parseSquareName, makeSquareName, opposite } from 'shogiops/util';
import { makeKifMoveOrDrop } from 'shogiops/notation/kif';

const $ = id => document.getElementById(id);
const sounds = createSounds();
const soundToggle = $('sound-toggle');
function paintSoundToggle() {
  soundToggle.textContent = sounds.enabled ? '効果音 オン' : '効果音 オフ';
  soundToggle.setAttribute('aria-pressed',String(sounds.enabled));
}
paintSoundToggle();
document.addEventListener('click',event=>{
  if (event.isTrusted && event.target !== soundToggle) sounds.unlock();
},true);
soundToggle.onclick = () => {
  sounds.toggle();
  paintSoundToggle();
};
const rewardImages = JSON.parse($('reward-images').textContent);
const names = {king:'玉',rook:'飛',bishop:'角',gold:'金',silver:'銀',knight:'桂',lance:'香',pawn:'歩',
  dragon:'龍',horse:'馬',tokin:'と',promotedsilver:'全',promotedknight:'圭',promotedlance:'杏'};
const pieceInscription = {
  king:'玉将',rook:'飛車',bishop:'角行',gold:'金将',silver:'銀将',
  knight:'桂馬',lance:'香車',pawn:'歩兵',dragon:'龍王',horse:'馬',
  tokin:'と金',promotedsilver:'成銀',promotedknight:'成桂',promotedlance:'成香'
};
const roles = ['rook','bishop','gold','silver','knight','lance','pawn'];

const groups = {
  mate: Object.fromEntries([1,3,5].map(depth=>[depth,puzzles.filter(problem=>problem.depth===depth)])),
  tactic: tacticGroups
};
const labels = {1:'１手詰',3:'３手詰',5:'５手詰',material:'駒得',attack:'攻め',defense:'受け',finish:'寄せ'};
const titles = {mate:'詰将棋',tactic:'次の一手'};
const saveKey = 'kanagola-shogi-problems-v3';
let progress = { solved:{}, last:{}, hinted:{}, missed:{}, assisted:{}, unaided:{} };
try {
  const saved = JSON.parse(localStorage.getItem(saveKey));
  if (saved?.solved && saved?.last) progress = {...progress,...saved};
  else {
    const previous = JSON.parse(localStorage.getItem('kanagola-shogi-problems-v2'));
    if (previous?.solved && previous?.last) {
      const migrate = (name, key, index) => {
        if (name !== 'tactic') return {group:key,index:Number(index)};
        const category = key === 'finish' ? 'attack' : key;
        const sfen = previousGroups[key]?.[Number(index)]?.sfen;
        const found = groups.tactic[category]?.findIndex(problem=>problem.sfen===sfen);
        return found >= 0 ? {group:category,index:found} : null;
      };
      for (const [id,value] of Object.entries(previous.solved)) {
        const [name,key,index] = id.split(':');
        const entry = migrate(name,key,index);
        if (entry) progress.solved[[name,entry.group,entry.index].join(':')] = value;
      }
      for (const [name,entry] of Object.entries(previous.last)) {
        const mapped = migrate(name,entry.group,entry.index);
        if (mapped) progress.last[name] = mapped;
      }
    }
  }
} catch {}
function saveProgress() {
  try { localStorage.setItem(saveKey, JSON.stringify(progress)); } catch {}
}

let engine, engineUrl, ready = false, engineTimer, waiting = false;
let searchLevel = 'casual';
const searchCandidates = new Map();
let screen = 'home', mode = 'game', group, problemIndex;
let pos, start, selected, history, end, player, question, solution, replay, message;
let gameReview = null, practiceRun = null;
let gameArchive = [], archiveOnlyFavorites = false, archiveSaved = true;
const quizCache = new WeakMap();
let quizScan = null;
const goteLessons = new Set(['gokigen','kaku-shiken','direct','itteson']);
const gameSaveKey = 'kanagola-shogi-last-game-v1';
const archiveKey = 'kanagola-shogi-game-archive-v1';
const draftKey = 'kanagola-shogi-active-game-v1';
let gameDraft;
let promotionPending, mateReview;
let lesson, lessonRoute, lessonCount = 0, lessonFilter = 'all';
const lessonSaveKey = 'kanagola-shogi-lessons-v1';
let learned = {last:null, completed:{}, routes:{}};
try {
  const saved = JSON.parse(localStorage.getItem(lessonSaveKey));
  if (saved?.completed) learned = {...learned,...saved};
} catch {}
let page = 0, catalogView = 'all', hintLevel = 0;
let attemptAssisted = false, attemptMistake = false;
const pendingRewards = [];
const pageSize = 24;
const problemId = (name,category,index) => [name,category,index].join(':');
function currentId() {return problemId(mode,group,problemIndex);}
function totalSolved() {
  return Object.entries(groups).reduce((total,[name,categories])=>
    total + Object.entries(categories).reduce((sum,[category,items])=>
      sum + items.filter((_,index)=>progress.solved[problemId(name,category,index)]).length,0),0);
}
function markMistake() {
  attemptMistake = true;
  progress.missed[currentId()] = true;
  saveProgress();
}
function markSolved() {
  const id = currentId();
  const first = !progress.solved[id];
  const previouslyUnlocked = first ? new Set(rewards.filter(hasReward)) : null;
  progress.solved[id] = true;
  if (!attemptAssisted && !attemptMistake) {
    progress.unaided[id] = true;
    delete progress.missed[id];
  } else if (attemptAssisted) progress.assisted[id] = true;
  saveProgress();
  return first ? rewards.filter(reward=>!previouslyUnlocked.has(reward) && hasReward(reward)) : [];
}
function queueRewards(unlocked) {
  if (!unlocked.length) return;
  pendingRewards.push(...unlocked);
  nextReward();
}
function nextReward() {
  if (!$('reward-dialog').open && pendingRewards.length) showReward(pendingRewards.shift(),true);
}
function showScreen(next) {
  if (next !== 'play') {
    stopEngine();
    stopLiveEvaluation();
  }
  screen = next;
  document.body.dataset.screen = next;
  $('home').hidden = next !== 'home';
  if (next==='home') $('game-menu-description').textContent = gameDraft
    ? '続きから指す・'+gameDraft.moves.length+'手目' : 'やねうら王と平手で一局';
  $('catalog').hidden = next !== 'catalog';
  $('gallery').hidden = next !== 'gallery';
  $('lesson-catalog').hidden = next !== 'lesson-catalog';
  $('scene-catalog').hidden = next !== 'scene-catalog';
  $('play').hidden = next !== 'play';
  $('game-archive').hidden = next !== 'archive';
  $('back').hidden = next === 'home';
  window.scrollTo(0,0);
}
function hasReward({mode,category,total}) {
  if (mode==='milestone') return totalSolved()>=total;
  return groups[mode][category].some((_,i)=>progress.solved[problemId(mode,category,i)]);
}
function showReward(reward, newlyUnlocked = false) {
  $('reward-state').textContent = newlyUnlocked ? 'ご褒美を獲得！' : reward.label+'のご褒美';
  $('reward-title').textContent = reward.title;
  $('reward-image').src = rewardImages[reward.filename];
  $('reward-image').alt = reward.title;
  const download = $('reward-download');
  download.href = rewardImages[reward.filename];
  download.download = reward.filename;
  $('reward-dialog').showModal();
}
function rewardCard(reward) {
  const unlocked = hasReward(reward);
  const button = document.createElement('button');
  button.className = 'gallery-card';
  button.disabled = !unlocked;
  const title = document.createElement('strong');
  const description = document.createElement('small');
  if (unlocked) {
    const image = new Image();
    image.src = rewardImages[reward.filename];
    image.alt = '';
    button.append(image);
    title.textContent = reward.title;
    description.textContent = reward.label+'・獲得済み';
    button.onclick = () => showReward(reward);
  } else {
    const tile = document.createElement('span');
    tile.className = 'reward-locked';
    tile.setAttribute('aria-hidden','true');
    tile.textContent = '駒';
    button.append(tile);
    title.textContent = reward.label+'のご褒美';
    description.textContent = reward.mode==='milestone' ? '合計 '+totalSolved()+' / '+reward.total+' 問'
      : reward.mode==='mate' ? '初クリアで解放' : '初正解で解放';
  }
  button.append(title,description);
  return button;
}
function openGallery() {
  showScreen('gallery');
  const total = rewards.filter(hasReward).length;
  $('gallery-progress').textContent = total+' / '+rewards.length+' 枚獲得';
  $('gallery-back').textContent = titles[mode]+'へ戻る';
  for (const category of ['mate','tactic','milestone']) {
    const items = rewards.filter(reward=>reward.mode===category);
    $('gallery-'+category).replaceChildren(...items.map(rewardCard));
  }
}
function openLessonCatalog() {
  mode = 'lesson';
  showScreen('lesson-catalog');
  $('lesson-resume').hidden = !lessons.some(item=>item.id===learned.last?.id);
  const categories = {all:'すべて',...lessonLabels};
  $('lesson-filters').replaceChildren(...Object.entries(categories).map(([key,label])=>{
    const button = document.createElement('button');
    button.textContent = label;
    button.setAttribute('aria-pressed',String(key===lessonFilter));
    button.onclick = () => {
      lessonFilter = key;
      for (const sibling of $('lesson-filters').children) sibling.setAttribute('aria-pressed',String(sibling===button));
      renderLessons();
    };
    return button;
  }));
  renderLessons();
}
function normalizeQuery(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96)).replace(/\s+/g,'');
}
function renderLessons() {
  const query = normalizeQuery($('lesson-query').value);
  const visible = lessons.filter(item=>(lessonFilter==='all'||item.category===lessonFilter)
    && normalizeQuery(item.name+item.reading).includes(query));
  $('lesson-results').textContent = visible.length > 0 ? visible.length+'講座' : '該当する戦法はありません。';
  const byId = new Map(visible.map(item=>[item.id,item]));
  $('lesson-list').replaceChildren(...Object.values(lessonGroups).flatMap(family=>{
    const items = family.ids.map(id=>byId.get(id)).filter(Boolean);
    if (!items.length) return [];
    const section = document.createElement('section');
    section.className = 'lesson-group';
    const heading = document.createElement('h3');
    heading.textContent = family.label;
    const list = document.createElement('div');
    list.className = 'lesson-list';
    list.append(...items.map(item=>{
      const button = document.createElement('button');
      const title = document.createElement('strong');
      title.textContent = item.name;
      const detail = document.createElement('small');
      const dive = deepDives[item.id];
      const completedRoutes = dive?.routes.filter(route=>learned.routes[item.id]?.[route.id]).length;
      const complete = dive ? completedRoutes===dive.routes.length : Boolean(learned.completed[item.id]);
      detail.textContent = dive ? '実戦編 '+completedRoutes+' / '+dive.routes.length+(complete?'・学習済み':'')
        : item.steps.length+'手'+(complete?'・学習済み':'');
      if (dive) detail.classList.add('lesson-deep');
      button.classList.toggle('learned',complete);
      button.append(title,detail);
      button.onclick = () => openLesson(item);
      return button;
    }));
    section.append(heading,list);
    return [section];
  }));
}
function showRelated(item) {
  const parents = Object.entries(relatedLessons).filter(([,ids])=>ids.includes(item.id)).map(([id])=>id);
  const ids = new Set([...parents,...(relatedLessons[item.id] || [])]);
  $('related-section').hidden = ids.size === 0;
  $('related-lessons').replaceChildren(...[...ids].map(id=>{
    const target = lessons.find(candidate=>candidate.id===id);
    const button = document.createElement('button');
    button.textContent = target.name;
    button.onclick = () => openLesson(target);
    return button;
  }));
}
const sceneCategories = {opening:'序盤・戦法',attack:'中盤・攻め',defense:'中盤・受け',finish:'終盤・寄せ'};
let sceneCategory = 'opening';
function openSceneCatalog() {
  showScreen('scene-catalog');
  $('scene-filters').replaceChildren(...Object.entries(sceneCategories).map(([key,label])=>{
    const button = document.createElement('button');
    button.textContent = label;
    button.setAttribute('aria-pressed',String(key===sceneCategory));
    button.onclick = () => {sceneCategory=key;openSceneCatalog();};
    return button;
  }));
  $('scene-list').replaceChildren(...scenes.filter(item=>item.category===sceneCategory).map(item=>{
    const button = document.createElement('button');
    const title = document.createElement('strong');
    title.textContent = item.name;
    const detail = document.createElement('small');
    detail.textContent = item.sente+' 対 '+item.gote+'・'+item.first+'手目';
    button.append(title,detail);
    button.onclick = () => openLesson(item);
    return button;
  }));
}
function openLesson(item, count = 0, routeId) {
  lesson = item;
  mode = 'lesson';
  start = item.start ?? initialSfen('standard');
  selected = promotionPending = mateReview = replay = question = null;
  end = message = '';
  $('lesson-category').textContent = item.scene ? sceneCategories[item.category] : Object.values(lessonGroups).find(family=>family.ids.includes(item.id)).label;
  showRelated(item);
  const dive = deepDives[item.id];
  lessonRoute = dive?.routes.find(route=>route.id===routeId) ?? dive?.routes[0] ?? null;
  $('lesson-description').textContent = item.scene ? item.date+'・'+item.sente+' 対 '+item.gote+'・'+item.first+'手目から' : dive
    ? '仕掛けと相手の受けを切り替えて比較できます。' : '代表的な駒組みの一例です。';
  $('lesson-notes').hidden = !dive;
  $('lesson-prompt').textContent = dive?.prompt || '';
  const sources = item.scene ? [{label:'局の資料',url:item.source},{label:'将棋DB2の棋譜',url:item.original}]
    : dive?.sources || [{label:'手順・戦法の参考資料',url:item.source}];
  $('lesson-sources').replaceChildren(...sources.map(source=>{
    const link = document.createElement('a');
    link.href = source.url;
    link.textContent = source.label;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }));
  $('lesson-route').replaceChildren(...(dive?.routes ?? []).map(route=>new Option(route.label,route.id)));
  if (lessonRoute) $('lesson-route').value = lessonRoute.id;
  setPracticeSide();
  $('lesson-record').open = false;
  $('lesson-record').hidden = Boolean(item.scene);
  if (!item.scene) buildLessonRecord();
  showScreen('play');
  showLessonStep(count);
}
function lessonSteps() {
  return lessonRoute?.steps ?? lesson.steps;
}
function buildLessonRecord() {
  const demo = read(start);
  $('study-moves').replaceChildren(...lessonSteps().map((step,i)=>{
    const move = parseUsi(step.move);
    const button = document.createElement('button');
    button.textContent = (i+1)+'　'+(i%2===0?'▲':'△')+notation(demo,step.move);
    demo.play(move);
    button.onclick = () => showLessonStep(i+1);
    return button;
  }));
}
function changeLessonRoute(id) {
  const next = deepDives[lesson.id]?.routes.find(route=>route.id===id);
  if (!next || next.id===lessonRoute?.id) return;
  const previous = lessonSteps();
  const limit = Math.min(previous.length,next.steps.length);
  let common = 0;
  while(common<limit && previous[common].move===next.steps[common].move) common++;
  lessonRoute = next;
  setPracticeSide();
  buildLessonRecord();
  showLessonStep(Math.min(common,next.fork));
}
function setPracticeSide() {
  const goteShiken = lesson.id==='shiken' && lessonRoute?.id && lessonRoute.id!=='setup';
  $('practice-side').value = goteLessons.has(lesson.id) || goteShiken ? 'gote' : 'sente';
}
function preparePracticePosition() {
  stopEngine();
  gameReview = null;
  const {line,count} = practiceRun;
  start = initialSfen('standard');
  displayLine(line,count);
  player = $('side').value;
  end = '';
  message = '';
  question = selected = promotionPending = mateReview = replay = null;
  hideHint();
  render();
  bootEngine();
}
function beginPractice() {
  if (mode!=='lesson' || pos.isEnd()) return;
  const originalSide = $('side').value;
  practiceRun = {
    item:lesson, routeId:lessonRoute?.id, count:lessonCount,
    line:lessonSteps().slice(0,lessonCount).map(step=>step.move),
    originalSide
  };
  $('side').value = $('practice-side').value;
  mode = 'game';
  showScreen('play');
  preparePracticePosition();
}
function leavePractice() {
  stopQuizScan();
  reviewAnalyzer.stop();
  const session = practiceRun;
  if (!session) return;
  stopEngine();
  gameReview = practiceRun = null;
  $('side').value = session.originalSide;
  openLesson(session.item,session.count,session.routeId);
}
function lastUndoableMove() {
  const offset = player==='sente' ? 0 : 1;
  const floor = practiceRun?.count ?? 0;
  for (let index=history.length-1;index>=floor;index--) {
    if (index%2===offset) return index;
  }
  return -1;
}
function showLessonStep(count) {
  const steps = lessonSteps();
  lessonCount = Math.min(Math.max(0,count),steps.length);
  displayLine(steps.map(step=>step.move),lessonCount);
  if (!lesson.scene) learned.last = {id:lesson.id,count:lessonCount,route:lessonRoute?.id};
  const atEnd = lessonCount===steps.length;
  if (atEnd && lessonRoute) {
    const routes = learned.routes[lesson.id] ??= {};
    routes[lessonRoute.id] = true;
    if (deepDives[lesson.id].routes.every(route=>routes[route.id])) learned.completed[lesson.id] = true;
  } else if (atEnd && !lesson.scene) learned.completed[lesson.id] = true;
  try {localStorage.setItem(lessonSaveKey,JSON.stringify(learned));} catch {}
  render();
  showKana(lessonCount===0 ? lesson.intro : steps[lessonCount-1].comment,
    lesson.scene && lessonCount===0 ? 'thinking' : 'explain');
  $('lesson-counter').textContent = lessonCount+' / '+steps.length+' 手';
  $('lesson-start').disabled = $('lesson-prev').disabled = lessonCount===0;
  $('lesson-next').disabled = atEnd;
  $('lesson-next').textContent = lesson.scene && !lessonCount ? '実戦の一手を見る' : '次の手';
  const fork = lessonRoute?.fork ?? 0;
  $('lesson-fork').hidden = fork===0;
  $('lesson-fork').disabled = lessonCount===fork;
  $('lesson-summary-title').hidden = $('lesson-summary').hidden = !lessonRoute || !atEnd;
  $('lesson-summary').textContent = lessonRoute?.takeaway ?? '';
  [...$('study-moves').children].forEach((button,i)=>button.setAttribute('aria-current',String(i+1===lessonCount)));
}
function openCatalog(name, category, keepPage = false) {
  mode = name;
  group = String(category ?? Object.keys(groups[name])[0]);
  if (!keepPage) page = 0;
  if (category === undefined) catalogView = 'all';
  showScreen('catalog');
  $('catalog-title').textContent = titles[mode];
  $('gallery-open').hidden = !Object.hasOwn(groups,mode);
  $('gallery-open').textContent = 'かなのご褒美 '+rewards.filter(hasReward).length+'/'+rewards.length;
  const categories = Object.entries(groups[mode]);
  const total = categories.reduce((sum,[,items])=>sum+items.length,0);
  const completed = categories.reduce((sum,[key,items])=>sum+items.filter((_,i)=>progress.solved[problemId(mode,key,i)]).length,0);
  $('progress').textContent = completed.toLocaleString('ja-JP') + ' / ' + total.toLocaleString('ja-JP') + ' 問クリア';
  $('filters').replaceChildren(...categories.map(([key])=>{
    const button = document.createElement('button');
    button.textContent = labels[key];
    button.setAttribute('aria-pressed',String(key===group));
    button.onclick = () => openCatalog(mode,key);
    return button;
  }));
  $('catalog-filter').value = catalogView;
  renderPage();
}
function filteredProblems() {
  return groups[mode][group].map((_,index)=>index).filter(index=>{
    const id = problemId(mode,group,index);
    if (catalogView === 'unsolved') return !progress.solved[id];
    if (catalogView === 'hinted') return progress.hinted[id];
    if (catalogView === 'missed') return progress.missed[id];
    if (catalogView === 'unaided') return progress.solved[id] &&
      (progress.hinted[id] || progress.assisted[id]) && !progress.unaided[id];
    return true;
  });
}
function renderPage() {
  const filtered = filteredProblems();
  const rules = {
    missed:'やり直して、ヒント・解答を見ずに一度で正解すると一覧から外れます。',
    unaided:'ヒントや解答を見てクリアした問題です。自力で一度で解けると一覧から外れます。'
  };
  $('review-filter-note').hidden = !rules[catalogView];
  $('review-filter-note').textContent = (rules[catalogView] || '')+
    (rules[catalogView] ? ' 対象 '+filtered.length+'問' : '');
  $('continue').textContent = catalogView==='all'
    ? (progress.last[mode] ? '続きから' : '最初の問題へ')
    : (rules[catalogView] ? '復習を始める' : '一覧の最初へ');
  $('continue').disabled = catalogView!=='all' && !filtered.length;
  const pageCount = Math.max(1,Math.ceil(filtered.length/pageSize));
  page = Math.min(Math.max(0,page),pageCount-1);
  $('pages').hidden = pageCount<=1;
  $('page-number').replaceChildren(...Array.from({length:pageCount},(_,i)=>
    new Option((i+1)+' / '+pageCount,String(i))));
  $('page-number').value = String(page);
  $('page-prev').disabled = page===0;
  $('page-next').disabled = page===pageCount-1;
  $('catalog-empty').hidden = filtered.length!==0;
  $('problem-list').replaceChildren(...filtered.slice(page*pageSize,(page+1)*pageSize).map(index=>{
    const id = problemId(mode,group,index);
    const done = Boolean(progress.solved[id]);
    const button = document.createElement('button');
    button.classList.toggle('solved',done);
    button.append('第' + (index+1) + '問');
    const status = document.createElement('small');
    status.textContent = progress.missed[id] ? '要復習' : progress.unaided[id] ? '自力クリア' : done ? 'クリア' : progress.hinted[id] ? 'ヒント使用' : '未クリア';
    button.append(status);
    button.onclick = () => openProblem(mode,group,index);
    return button;
  }));
}
function continueProblem() {
  if (catalogView!=='all') {
    const index = filteredProblems()[0];
    if (index!==undefined) openProblem(mode,group,index);
    return;
  }
  const last = progress.last[mode];
  if (last && groups[mode][last.group]?.[last.index] && !progress.solved[problemId(mode,last.group,last.index)]) {
    return openProblem(mode,last.group,last.index);
  }
  for (const [key,items] of Object.entries(groups[mode])) {
    const index = items.findIndex((_,i)=>!progress.solved[problemId(mode,key,i)]);
    if (index !== -1) return openProblem(mode,key,index);
  }
  if (last && groups[mode][last.group]?.[last.index]) return openProblem(mode,last.group,last.index);
  openProblem(mode,group,0);
}
function openProblem(name, category, index) {
  mode = name;
  group = String(category);
  problemIndex = index;
  progress.last[mode] = {group,index};
  if (catalogView === 'all') page = Math.floor(index/pageSize);
  saveProgress();
  showScreen('play');
  reset();
}
function nextProblem() {
  if (catalogView!=='all') {
    const candidates = filteredProblems().filter(index=>index!==problemIndex);
    const next = candidates.find(index=>index>problemIndex) ?? candidates[0];
    if (next!==undefined) return openProblem(mode,group,next);
    return openCatalog(mode,group,true);
  }
  if (groups[mode][group][problemIndex+1]) return openProblem(mode,group,problemIndex+1);
  const keys = Object.keys(groups[mode]);
  const next = keys[keys.indexOf(group)+1];
  if (next) return openProblem(mode,next,0);
  openCatalog(mode,group);
}
function displayLine(usiLine,count) {
  pos = read(start);
  history = [];
  selected = null;
  for (const usi of usiLine.slice(0,count)) apply(parseUsi(usi));
}
function notation(p,usi) {
  return makeKifMoveOrDrop(p,parseUsi(usi)) || usi;
}
function treeLength(branch) {
  return branch === null ? 0 : Math.max(...Object.values(branch).map(answers=>
    2 + Math.min(...Object.values(answers).map(treeLength))));
}
function longestReply(branch) {
  return Object.keys(branch).sort((a,b)=>Math.min(...Object.values(branch[b]).map(treeLength))
    - Math.min(...Object.values(branch[a]).map(treeLength)))[0];
}
function addBranches(prefix, branch, result) {
  if (branch === null) {result.push({line:prefix});return;}
  for (const [reply,answers] of Object.entries(branch)) {
    const move = Object.keys(answers).sort((a,b)=>treeLength(answers[a])-treeLength(answers[b]))[0];
    addBranches([...prefix,reply,move],answers[move],result);
  }
}
function reviewMate() {
  attemptAssisted = true;
  const first = Object.keys(question.solution)[0];
  const branches = [];
  addBranches([first],question.solution[first],branches);
  $('mate-branch').replaceChildren(...branches.map(({line},index)=>{
    const position = read(start);
    const replies = [];
    for (const [i,usi] of line.entries()) {
      if(i%2===1)replies.push(notation(position,usi));
      position.play(parseUsi(usi));
    }
    return new Option(replies.join(' → ') || '応手なし',String(index));
  }));
  mateReview = {branches,index:0,count:1};
  end = '';
  showMateStep();
}
function showMateStep() {
  const {branches,index,count} = mateReview;
  const line = branches[index].line;
  displayLine(line,count);
  message = count === line.length ? '解答・詰み' : '解答を再生中';
  $('mate-text').textContent = history.map(x=>x.notation).join(' → ');
  render();
}
function read(sfen) { return parseSfen('standard', sfen, true).unwrap(); }
function key(sfen) { return sfen.split(' ').slice(0,3).join(' '); }
function side(color) { return color === 'sente' ? '先手' : '後手'; }
function pieceName(role) { return names[role] || role; }
function apply(move, soundDelay = 0) {
  sounds.piece(soundDelay);
  const notation = makeKifMoveOrDrop(pos, move, pos.lastMoveOrDrop?.to) || makeUsi(move);
  pos.play(move);
  history.push({usi:makeUsi(move), notation, sfen:makeSfen(pos), check:pos.isCheck()});
  if (mode === 'game' && desktopMatch.matches) {
    moveFlash = {entry:history.at(-1),time:performance.now()};
  }
  hideHint();
  selected = null;
}
function validGameRecord(record, completed) {
  try {
    if (!Array.isArray(record?.moves) || !['sente','gote'].includes(record.player) ||
        !Object.hasOwn(difficulty,record.level) ||
        (completed && (!record.moves.length || typeof record.result !== 'string'))) return false;
    const board = read(record.start);
    for (const usi of record.moves) {
      const move = parseUsi(usi);
      if (!move || !board.isLegal(move)) return false;
      board.play(move);
    }
    return completed || !board.isEnd();
  } catch {
    return false;
  }
}
function loadGameRecord(key, completed) {
  try {
    const record = JSON.parse(localStorage.getItem(key));
    return validGameRecord(record,completed) ? record : null;
  } catch {
    return null;
  }
}
function persistGameArchive() {
  let ordinary = 0;
  gameArchive = gameArchive.filter(record=>record.favorite || ordinary++<30);
  try {
    localStorage.setItem(archiveKey,JSON.stringify(gameArchive));
    archiveSaved = true;
  } catch {
    archiveSaved = false;
  }
}
function loadGameArchive() {
  try {
    const saved = JSON.parse(localStorage.getItem(archiveKey));
    if (Array.isArray(saved)) return saved.filter(record=>validGameRecord(record,true));
  } catch {}
  const previous = loadGameRecord(gameSaveKey,true);
  return previous ? [{...previous,date:null,favorite:false}] : [];
}
function showGameArchive() {
  showScreen('archive');
  const visible = archiveOnlyFavorites ? gameArchive.filter(record=>record.favorite) : gameArchive;
  $('archive-favorites').setAttribute('aria-pressed',String(archiveOnlyFavorites));
  $('archive-status').textContent = (visible.length ? visible.length+'局' :
    archiveOnlyFavorites ? 'お気に入りの棋譜はまだありません。' : '終局した棋譜はまだありません。') +
    (archiveSaved ? '' : ' このタブを閉じると、今回の変更を失う可能性があります。');
  $('archive-list').replaceChildren(...visible.map(record=>{
    const row = document.createElement('li');
    const open = document.createElement('button');
    open.className = 'archive-open';
    const info = document.createElement('strong');
    info.textContent = record.result;
    const detail = document.createElement('small');
    const date = record.date ? new Date(record.date) : null;
    const when = date && Number.isFinite(date.getTime()) ? date.toLocaleString('ja-JP',{dateStyle:'short',timeStyle:'short'}) : '以前の対局';
    const level = [...$('level').options].find(option=>option.value===record.level)?.textContent;
    detail.textContent = when+'・'+record.moves.length+'手・あなたが'+side(record.player)+'・'+level
      +(record.practice?'・戦法練習':'');
    open.append(info,detail);
    open.onclick = () => openGameReview(record,true);
    const favorite = document.createElement('button');
    favorite.textContent = record.favorite ? '★' : '☆';
    favorite.setAttribute('aria-label','お気に入り');
    favorite.setAttribute('aria-pressed',String(Boolean(record.favorite)));
    favorite.onclick = () => {
      record.favorite = !record.favorite;
      persistGameArchive();
      showGameArchive();
    };
    row.append(open,favorite);
    return row;
  }));
}
function leaveGameArchive() {
  showScreen('play');
  render();
  if (!end) bootEngine();
}
function clearGameDraft() {
  gameDraft = null;
  try { localStorage.removeItem(draftKey); } catch {}
}
function saveGameDraft() {
  if (mode!=='game' || gameReview || practiceRun || end) return;
  if (!history.length && player==='sente') {
    clearGameDraft();
    return;
  }
  gameDraft = {start,player,level:$('level').value,moves:history.map(entry=>entry.usi)};
  try { localStorage.setItem(draftKey,JSON.stringify(gameDraft)); } catch {}
}
function resumeGameDraft() {
  if (!gameDraft) return;
  stopEngine();
  const draft = gameDraft;
  gameReview = practiceRun = null;
  start = draft.start;
  player = $('side').value = draft.player;
  $('level').value = draft.level;
  end = message = '';
  question = selected = replay = promotionPending = mateReview = null;
  hideHint();
  displayLine(draft.moves,draft.moves.length);
  render();
  bootEngine();
}
function finishGame(result, outcome) {
  if (!end) sounds.result(outcome);
  if (!practiceRun) clearGameDraft();
  end = result;
  stopEngine();
  if (!history.length) return;
  gameArchive.unshift({start,player,result,level:$('level').value,moves:history.map(entry=>entry.usi),
    date:new Date().toISOString(),practice:Boolean(practiceRun),favorite:false});
  persistGameArchive();
}
function openGameReview(record = gameArchive[0], fromArchive = false) {
  if (mode !== 'game' || !record || gameReview) return;
  const live = {start,pos,history,end,player,message,level:$('level').value};
  gameReview = {record,live,fromArchive,count:record.moves.length,questions:quizCache.get(record),quiz:null};
  displayQuizList();
  stopEngine();
  start = record.start;
  player = record.player;
  selected = promotionPending = null;
  const board = read(start);
  $('review-jump').replaceChildren(new Option('初形','0'), ...record.moves.map((usi,index)=>{
    const move = parseUsi(usi);
    const label = (index+1)+'手目 '+(board.turn==='sente'?'▲':'△')+notation(board,usi);
    board.play(move);
    return new Option(label,String(index+1));
  }));
  $('review-result').textContent = record.result;
  $('review-close').textContent = fromArchive ? '棋譜一覧へ戻る' : '対局画面へ戻る';
  showScreen('play');
  showGameReview(record.moves.length);
}
function reviewNote(record,count) {
  if (count===0) return '初形だよ。一手ずつ進めると、駒の移動や持ち駒の変化を確かめられるよ。';
  const entry = history.at(-1);
  const move = parseUsi(entry.usi);
  const before = read(history.at(-2)?.sfen ?? record.start);
  const taken = before.board.get(move.to);
  const notes = [];
  if (move.role) notes.push(side(before.turn)+'が持ち駒から'+pieceName(move.role)+'を打ったよ。');
  if (taken) notes.push(side(before.turn)+'が'+pieceName(taken.role)+'を取ったよ。駒台を見ると持ち駒の変化が分かるね。');
  if (move.promotion) notes.push('駒が成って利きが変わったよ。');
  if (pos.isCheck()) notes.push('王手。次の手は玉を守る必要があるよ。');
  if (count===record.moves.length) notes.push('ここが終局の局面。気になる手まで戻ると、そこから指し直せるよ。');
  if (!notes.length) notes.push('明るくなったマスが直前に駒が動いた先だよ。前の局面と見比べてみよう。');
  return notes.join('');
}
function paintReviewEvaluation(result, pendingLabel = '') {
  if (gameReview && mode === 'game') paintEvaluation(result,pendingLabel);
}
function paintEvaluation(result, pendingLabel = '') {
  const gauge = $('evaluation-gauge');
  const label = result?.label || pendingLabel;
  gauge.dataset.ready = String(Boolean(result));
  gauge.setAttribute('aria-label',label);
  gauge.style.setProperty('--sente-share',(result?.width ?? 50)+'%');
  $('evaluation-label').textContent = label;
}
const reviewAnalyzer = createReviewAnalyzer($('worker-code').textContent,paintReviewEvaluation);
const desktopMatch = matchMedia('(min-width:1100px) and (hover:hover) and (pointer:fine)');
let moveFlash, liveEvaluationKey;
const liveAnalyzer = createReviewAnalyzer($('worker-code').textContent,(result,label)=>{
  if (liveEvaluationKey && screen === 'play' && mode === 'game' && !gameReview && !end) {
    paintEvaluation(result,label);
  }
},3);
function stopLiveEvaluation() {
  if (!liveEvaluationKey) return;
  liveEvaluationKey = null;
  liveAnalyzer.stop();
}
function updateLiveEvaluation(active) {
  if (!active || end) {
    stopLiveEvaluation();
    if (active) paintEvaluation(null,'終局');
    return;
  }
  const position = 'position sfen '+start+(history.length ? ' moves '+history.map(entry=>entry.usi).join(' ') : '');
  if (position === liveEvaluationKey) return;
  liveEvaluationKey = position;
  liveAnalyzer.evaluate(position,pos.turn);
}
function arrangeMatch(desktop) {
  const match = $('play');
  if (match.dataset.desktop === String(desktop)) return;
  match.dataset.desktop = String(desktop);
  $(desktop ? 'stage-status-desktop' : 'status-inline').append($('status'));
  $(desktop ? 'match-brief' : 'evaluation-inline').append($('review-evaluation'));
  $(desktop ? 'kana-desktop' : 'kana-inline').append($('kana-hint'));
  $('record').open = desktop;
  $('record-title').textContent = desktop ? '棋譜' : '指し手';
}
desktopMatch.addEventListener('change',()=>{
  if (screen === 'play' && mode === 'game') render();
});

function evaluateReviewPosition(record,count) {
  if (pos.isEnd() && pos.isCheck()) {
    reviewAnalyzer.stop();
    const senteWins = pos.turn==='gote';
    paintReviewEvaluation({width:senteWins?98:2,label:(senteWins?'先手':'後手')+'の勝ち（詰み）'});
    return;
  }
  if (count===record.moves.length && record.result.includes('千日手')) {
    reviewAnalyzer.stop();
    paintReviewEvaluation(null,record.result);
    return;
  }
  const moves = record.moves.slice(0,count).join(' ');
  reviewAnalyzer.evaluate('position sfen '+record.start+(moves?' moves '+moves:''),pos.turn);
}
function stopQuizScan() {
  if (!quizScan) return;
  quizScan.analyzer.stop();
  quizScan = null;
}
function displayQuizList(notice) {
  const questions = gameReview?.questions;
  $('quiz-scan').hidden = Boolean(quizScan || gameReview?.quiz);
  $('quiz-cancel').hidden = !quizScan;
  $('quiz-list').hidden = Boolean(gameReview?.quiz);
  $('quiz-status').textContent = notice ?? (questions
    ? (questions.length ? questions.length+'問見つかりました。手数を選んで考えてみましょう。'
      : '今回の検討では、形勢が大きく変わった手は見つかりませんでした。')
    : '自分の手で形勢が大きく動いた場面を探します。');
  $('quiz-list').replaceChildren(...(questions ?? []).map(question=>{
    const button = document.createElement('button');
    button.textContent = (question.ply+1)+'手目';
    button.onclick = () => openQuiz(question);
    return button;
  }));
}
function beginQuizScan() {
  if (!gameReview || quizScan || gameReview.quiz) return;
  const {record} = gameReview;
  const board = read(record.start);
  const turns = samplePlayerTurns(record.moves.length,board.turn,record.player);
  const need = new Set(turns.flatMap(ply=>[ply,ply+1]));
  const positions = [];
  const snapshots = [record.start];
  for (let ply=0;ply<=record.moves.length;ply++) {
    if (need.has(ply) && !board.isEnd()) positions.push({ply,turn:board.turn});
    if (ply<record.moves.length) {
      board.play(parseUsi(record.moves[ply]));
      snapshots.push(makeSfen(board));
    }
  }
  reviewAnalyzer.stop();
  paintReviewEvaluation(null,'棋譜を検討しています…');
  const analysis = new Map();
  const workerSource = $('worker-code').textContent;
  let cursor = 0;
  const analyzer = createReviewAnalyzer(workerSource,(result,status)=>{
    if (quizScan?.analyzer!==analyzer || status==='形勢を読み取っています…') return;
    if (!result) {
      stopQuizScan();
      displayQuizList('棋譜を検討できませんでした。もう一度お試しください。');
      evaluateReviewPosition(record,gameReview.count);
      return;
    }
    analysis.set(positions[cursor].ply,result);
    cursor++;
    queueMicrotask(advance);
  });
  quizScan = {analyzer};
  function advance() {
    if (quizScan?.analyzer!==analyzer) return;
    if (cursor===positions.length) {
      const questions = selectReviewQuestions(record,turns,analysis,(ply,line)=>{
        const position = read(snapshots[ply]);
        const legal = [];
        for(const usi of line){
          const move = parseUsi(usi);
          if(!move || !position.isLegal(move)) break;
          legal.push(usi);
          position.play(move);
        }
        return legal;
      });
      stopQuizScan();
      gameReview.questions = questions;
      quizCache.set(record,questions);
      displayQuizList();
      evaluateReviewPosition(record,gameReview.count);
      return;
    }
    const {ply,turn} = positions[cursor];
    displayQuizList('棋譜を検討中　'+cursor+' / '+positions.length+' 局面');
    const moves = record.moves.slice(0,ply).join(' ');
    analyzer.evaluate('position sfen '+record.start+(moves?' moves '+moves:''),turn);
  }
  advance();
}
function openQuiz(question) {
  reviewAnalyzer.stop();
  gameReview.quiz = {question,choice:null,line:null,count:0};
  const {record} = gameReview;
  displayLine(record.moves,question.ply);
  const order = question.ply%4<2 ? ['original','alternative'] : ['alternative','original'];
  $('quiz-options').replaceChildren(...order.map(key=>{
    const button = document.createElement('button');
    button.textContent = notation(pos,question[key][0]);
    button.onclick = () => {
      gameReview.quiz.choice = key;
      showQuizLine(key,1);
    };
    return button;
  }));
  renderQuiz();
}
function showQuizLine(key,count) {
  const quiz = gameReview.quiz;
  quiz.line = key;
  quiz.count = Math.min(quiz.question[key].length,Math.max(0,count));
  const prefix = gameReview.record.moves.slice(0,quiz.question.ply);
  displayLine([...prefix,...quiz.question[key].slice(0,quiz.count)],prefix.length+quiz.count);
  renderQuiz();
}
function renderQuiz() {
  const quiz = gameReview.quiz;
  render();
  const answered = Boolean(quiz.choice);
  $('quiz-options').hidden = answered;
  $('quiz-compare').hidden = !answered;
  $('quiz-prev').hidden = $('quiz-next').hidden = $('quiz-count').hidden = !answered;
  $('quiz-prev').disabled = quiz.count===0;
  $('quiz-next').disabled = !quiz.line || quiz.count>=quiz.question[quiz.line].length;
  $('quiz-count').textContent = quiz.count+' / '+(quiz.line ? quiz.question[quiz.line].length : 0)+' 手';
  $('quiz-original').setAttribute('aria-pressed',String(quiz.line==='original'));
  $('quiz-alternative').setAttribute('aria-pressed',String(quiz.line==='alternative'));
  displayQuizList((quiz.question.ply+1)+'手目　'+(answered ? '２つの手順を切り替えて比べてみましょう。' : '次に指すならどちら？'));
  showKana(answered
    ? (quiz.choice==='alternative' ? 'やねうら王の候補手を選んだね。' : '対局で指した手を選んだね。')
      +(quiz.question.from===quiz.question.to
        ? '実際に指した手の直後、あなた側の評価が下がった局面だよ。'
        : '対局では、この手の前が「'+quiz.question.from+'」、直後が「'+quiz.question.to+'」だったよ。')
      +'続きを見比べてみよう。'
    : 'この局面では、相手の次の応手まで想像してから選んでみよう。', answered ? 'explain' : 'thinking');
}
function showGameReview(count) {
  const {record} = gameReview;
  gameReview.count = Math.min(record.moves.length,Math.max(0,count));
  displayLine(record.moves,gameReview.count);
  render();
  if (quizScan) paintReviewEvaluation(null,'棋譜を検討しています…');
  else evaluateReviewPosition(record,gameReview.count);
  showKana(reviewNote(record,gameReview.count));
}
function closeGameReview() {
  stopQuizScan();
  reviewAnalyzer.stop();
  const {live,fromArchive} = gameReview;
  gameReview = null;
  ({start,pos,history,end,player,message} = live);
  $('level').value = live.level;
  selected = promotionPending = null;
  hideHint();
  if (fromArchive) {showGameArchive();return;}
  render();
  if (!end) bootEngine();
}
function canRestartGame() {
  if (!gameReview || pos.isEnd()) return false;
  return gameReview.count < gameReview.record.moves.length || !gameReview.record.result.includes('千日手');
}
function restartGameFromReview() {
  if (!canRestartGame()) return;
  stopQuizScan();
  reviewAnalyzer.stop();
  const record = gameReview.record;
  if (practiceRun && (history.length < practiceRun.count
    || start !== initialSfen('standard')
    || practiceRun.line.some((move,index)=>history[index]?.usi!==move))) {
    practiceRun = null;
  }
  gameReview = null;
  selected = promotionPending = null;
  end = '';
  message = history.length+'手目の局面から指し直します。';
  $('side').value = player;
  $('level').value = record.level;
  hideHint();
  finish();
  saveGameDraft();
  render();
  if (!end) bootEngine();
}
function reset() {
  attemptAssisted = attemptMistake = false;
  stopEngine();
  gameReview = null;
  question = mode === 'game' ? null : groups[mode][group][problemIndex];
  start = mode === 'game' ? initialSfen('standard') : question.sfen;
  pos = read(start);
  history = [];
  player = $('side').value;
  end = '';
  selected = replay = null;
  message = '';
  hideHint();
  solution = question?.solution;
  promotionPending = mateReview = null;
  if (mode === 'tactic') renderChoices();
  render();
  if (mode === 'tactic') showKana('相手がどう応じるかも考えて、一手を選んでみよう。','thinking');
  if (mode === 'game') {
    saveGameDraft();
    bootEngine();
    cpuTurn();
  }
}
function stopEngine() {
  clearTimeout(engineTimer);
  engine?.terminate();
  if (engineUrl) URL.revokeObjectURL(engineUrl);
  engine = engineUrl = null;
  ready = waiting = false;
  searchCandidates.clear();
}
function engineFailure() {
  stopEngine();
  message = 'CPUを起動できませんでした。「再接続」で再試行できます。';
  render();
}
function bootEngine() {
  if (engine) return;
  try {
    engineUrl = URL.createObjectURL(new Blob([document.querySelector('#worker-code').textContent],{type:'text/javascript'}));
    const instance = new Worker(engineUrl);
    engine = instance;
    engineTimer = setTimeout(engineFailure, 12000);
    engine.onerror = error => {
      if (engine !== instance) return;
      console.error(error.message || 'Worker startup failed');
      engineFailure();
    };
    engine.onmessage = ({data}) => {
      if (engine !== instance) return;
      if (data.error) {console.error(data.error);return engineFailure();}
      if (data.booted) {
        URL.revokeObjectURL(engineUrl);
        engineUrl = null;
        return engine.postMessage(['usi']);
      }
      const out = data.line || '';
      if (out === 'usiok') engine.postMessage(['setoption name Threads value 1','setoption name USI_Hash value 16','setoption name MinimumThinkingTime value 1','isready']);
      if (out === 'readyok') {
        clearTimeout(engineTimer);
        ready = true;
        engine.postMessage(['usinewgame']);
        render();
        cpuTurn();
      }
      if (waiting && searchLevel === 'intro') {
        const candidate = readCandidate(out);
        if (candidate) searchCandidates.set(candidate.rank,candidate);
      }
      if (out.startsWith('bestmove ') && waiting) {
        clearTimeout(engineTimer);
        waiting = false;
        const usi = out.split(' ')[1];
        if (usi === 'resign' || usi === 'win') {
          finishGame(usi === 'resign' ? 'CPUが投了しました。あなたの勝ちです。' : 'CPUが入玉宣言しました。CPUの勝ちです。',usi === 'resign' ? 'win' : 'loss');
          return render();
        }
        const chosen = searchLevel === 'intro'
          ? selectIntroMove(usi,[...searchCandidates.values()],candidate=>{
              const move = parseUsi(candidate);
              return Boolean(move && pos.isLegal(move));
            })
          : usi;
        const move = parseUsi(chosen);
        if (!move || !pos.isLegal(move)) return engineFailure();
        apply(move);
        finish();
        saveGameDraft();
        render();
      }
    };
  } catch {
    engineFailure();
  }
}
function cpuTurn() {
  if (mode !== 'game' || gameReview || !ready || waiting || end || pos.turn === player) return;
  waiting = true;
  searchLevel = $('level').value;
  const settings = difficulty[searchLevel];
  searchCandidates.clear();
  message = '';
  render();
  const moves = history.map(entry=>entry.usi).join(' ');
  engineTimer = setTimeout(engineFailure, 20000);
  engine.postMessage([
    'setoption name MultiPV value '+settings.candidates,
    'position sfen ' + start + (moves ? ' moves ' + moves : ''),
    'go depth ' + settings.depth
  ]);
}
function finish() {
  if (pos.isEnd()) {
    finishGame(pos.turn === player ? 'CPUの勝ちです。' : 'あなたの勝ちです。',pos.turn === player ? 'loss' : 'win');
    return;
  }
  const snapshots = [{sfen:start,check:false}, ...history];
  const current = key(makeSfen(pos));
  const repeated = snapshots.flatMap((entry, index) => key(entry.sfen) === current ? [index] : []);
  if (repeated.length < 4) return;
  const first = repeated.at(-4);
  for (const color of ['sente','gote']) {
    const moves = snapshots.slice(first + 1).filter(entry => entry.sfen.split(' ')[1] === (color === 'sente' ? 'w' : 'b'));
    if (moves.length && moves.every(entry=>entry.check)) {
      finishGame(side(color) + 'の負け（連続王手の千日手）',color === player ? 'loss' : 'win');
      return;
    }
  }
  finishGame('千日手（引き分け）','draw');
}
function destinations() {
  if (!selected) return [];
  if (selected.role) return [...pos.dropDests({color:pos.turn, role:selected.role})];
  return [...pos.moveDests(selected.square)];
}
function canPlay() {
  return !end && !waiting && !gameReview && !mateReview && !promotionPending && mode !== 'tactic' && mode !== 'lesson' && (mode !== 'game' || pos.turn === player);
}
function squareClick(square) {
  if (!canPlay()) return;
  if (destinations().includes(square)) {
    if (selected.role) return play({role:selected.role,to:square});
    const basic = {from:selected.square,to:square,promotion:false};
    const promoted = {...basic,promotion:true};
    if (!pos.isLegal(promoted)) return play(basic);
    if (!pos.isLegal(basic)) return play(promoted);
    promotionPending = { basic,promoted };
    render();
    $('promote').focus({preventScroll:true});
    return;
  }
  selected = pos.board.get(square)?.color === pos.turn ? {square} : null;
  render();
}
function play(move) {
  if (!canPlay() || !pos.isLegal(move)) return;
  message = '';
  let unlocked = [];
  if (mode === 'mate') {
    const usi = makeUsi(move);
    if (!Object.hasOwn(solution, usi)) {
      markMistake();
      message = '別の手を試してみましょう。';
      render();
      showKana('まだ大丈夫。玉の逃げ道をもう一度見てみよう。','encourage');
      return;
    }
    apply(move);
    const branches = solution[usi];
    if (branches === null) {
      end = '正解！ ' + history.length + '手で詰みました。';
      unlocked = markSolved();
      sounds.result('win');
    } else {
      const response = longestReply(branches);
      apply(parseUsi(response),.10);
      solution = branches[response];
      message = '玉方が応じました。次の王手で詰ませてください。';
    }
  } else {
    apply(move);
    finish();
    saveGameDraft();
  }
  render();
  if (mode === 'mate' && end) showKana('お見事！ 玉の逃げ道をふさげたね。','celebrate');
  queueRewards(unlocked);
  cpuTurn();
}
function showTactic(choice, count, submitted = false) {
  replay = {choice,count};
  displayLine(choice.moves,count);
  if (submitted) {
    sounds.piece();
    if (choice.correct) sounds.result('win');
    else markMistake();
  }
  const unlocked = choice.correct && submitted ? markSolved() : [];
  const prefix = choice.correct ? (progress.solved[currentId()] ? '正解！ ' : '推奨手。') : '';
  message = prefix + choice.explanation;
  render();
  const pose = submitted ? (choice.correct ? 'celebrate' : 'encourage') : 'explain';
  showKana(submitted && choice.correct ? 'お見事！ この手の続きを盤面で追ってみよう。'
    : submitted ? '相手がどう応じるか、続きを一緒に見てみよう。' : choice.explanation,pose);
  queueRewards(unlocked);
}
function renderHand(color, root) {
  root.replaceChildren();
  const heading = document.createElement('strong');
  heading.textContent = mode === 'game' ? side(color) + (color === player ? '・あなた' : '・CPU') : side(color);
  root.append(heading);
  const pieces = roles.filter(role=>pos.hands.color(color).get(role));
  if (!pieces.length) {
    const empty = document.createElement('span');
    empty.className = 'empty';
    empty.textContent = '持ち駒なし';
    root.append(empty);
  }
  for (const role of pieces) {
    const button = document.createElement('button');
    const count = pos.hands.color(color).get(role);
    const symbol = document.createElement('span');
    symbol.className = 'hand-symbol';
    symbol.textContent = pieceName(role);
    button.setAttribute('aria-label',pieceName(role)+' ×'+count);
    button.append(symbol,' ×'+count);
    button.disabled = !canPlay() || color !== pos.turn;
    button.classList.toggle('active', color === pos.turn && selected?.role === role);
    button.onclick = () => {selected = {role};render();};
    root.append(button);
  }
}
function render() {
  $('play').dataset.mode = mode;
  const desktop = mode === 'game' && desktopMatch.matches;
  arrangeMatch(desktop);
  const orientation = mode === 'game' ? player : 'sente';
  const files = orientation === 'sente' ? '987654321' : '123456789';
  const ranks = orientation === 'sente' ? 'abcdefghi' : 'ihgfedcba';
  $('files').replaceChildren(...[...files].map(file=>Object.assign(document.createElement('span'),{textContent:file})));
  $('ranks').replaceChildren(...[...ranks].map(rank=>Object.assign(document.createElement('span'),{textContent:'一二三四五六七八九'['abcdefghi'.indexOf(rank)]})));
  renderHand(opposite(orientation), $('top-hand'));
  renderHand(orientation, $('bottom-hand'));
  const legal = destinations();
  const last = pos.lastMoveOrDrop?.to;
  const flashTime = desktop && !gameReview && moveFlash && moveFlash.entry === history.at(-1)
    ? performance.now() - moveFlash.time : Infinity;
  const board = $('board');
  const focused = document.activeElement?.dataset.square;
  board.replaceChildren();
  for (const rank of ranks) for (const file of files) {
    const square = parseSquareName(file + rank);
    const piece = pos.board.get(square);
    const cell = document.createElement('button');
    cell.className = 'square';
    cell.dataset.square = makeSquareName(square);
    cell.setAttribute('aria-label',file + '一二三四五六七八九'['abcdefghi'.indexOf(rank)] + (piece ? ' ' + side(piece.color) + pieceName(piece.role) : ' 空き'));
    cell.classList.toggle('legal', legal.includes(square));
    cell.classList.toggle('selected', selected?.square === square);
    cell.classList.toggle('last', square === last);
    if (square === last && flashTime < 600) {
      cell.classList.add('move-flash');
      cell.style.animationDelay = -flashTime+'ms';
    }
    cell.classList.toggle('check', Boolean(piece?.role === 'king' && piece.color === pos.turn && pos.isCheck()));
    if (piece) {
      const face = document.createElement('span');
      face.className = 'piece';
      face.classList.toggle('opponent',piece.color !== orientation);
      face.classList.toggle('promoted',['horse','dragon','tokin','promotedsilver','promotedknight','promotedlance'].includes(piece.role));
      const mark = document.createElement('span');
      mark.className = 'piece-mark';
      mark.setAttribute('aria-hidden','true');
      mark.textContent = piece.role==='king' && piece.color==='gote' ? '王' : pieceName(piece.role);
      const inscription = document.createElement('span');
      inscription.className = 'piece-inscription';
      inscription.setAttribute('aria-hidden','true');
      inscription.textContent = piece.role==='king' && piece.color==='gote' ? '王将' : pieceInscription[piece.role];
      face.classList.toggle('major', ['king','rook','bishop','dragon','horse'].includes(piece.role));
      face.classList.toggle('pawn-size', ['pawn','tokin','lance','knight','promotedlance','promotedknight'].includes(piece.role));
      face.append(mark,inscription);
      cell.append(face);
    }
    cell.onclick = () => squareClick(square);
    board.append(cell);
    if (focused === cell.dataset.square) cell.focus({preventScroll:true});
  }
  $('status').textContent = gameReview && mode === 'game'
    ? (history.length ? history.at(-1).notation + '・' + side(pos.turn) + '番' : '初形・先手番')
    : mode === 'lesson' ? (lessonCount ? (pos.turn==='gote'?'▲':'△')+history.at(-1).notation : '') : end || message || (mode === 'game'
    ? waiting ? 'CPUが考えています…' : !ready && pos.turn !== player ? 'CPUを準備しています…'
      : side(pos.turn) + 'の手番' + (pos.isCheck() ? '・王手' : '')
    : mode === 'mate' ? '先手番。' + labels[group] + 'で詰ませてください。' : question.prompt);
  $('level-note').hidden = $('level').value !== 'intro';
  $('engine-status').textContent = ready ? 'やねうら王・接続済み' : engine ? 'やねうら王・準備中' : 'やねうら王・未接続';
  $('reconnect').hidden = Boolean(engine);
  $('moves').replaceChildren(...history.map(entry=>Object.assign(document.createElement('li'),{textContent:entry.notation})));
  $('moves').scrollTop = $('moves').scrollHeight;
  $('undo').disabled = Boolean(promotionPending) || lastUndoableMove()<0;
  $('resign').disabled = Boolean(end);
  $('declare').disabled = pos.turn !== player || !canPlay() || !canDeclare();
  const reviewing = mode === 'game' && Boolean(gameReview);
  const practicing = mode === 'game' && Boolean(practiceRun);
  $('practice-heading').hidden = !practicing;
  $('practice-launch').hidden = mode !== 'lesson' || Boolean(lesson?.scene);
  $('practice-start').disabled = mode !== 'lesson' || pos.isEnd();
  $('new').textContent = practicing ? '練習の局面からやり直す' : '新しい対局';
  if (practicing) {
    $('practice-info').textContent = practiceRun.item.name + '・' +
      (practiceRun.count ? practiceRun.count+'手目の局面' : '初形') + 'から練習';
  }
  $('game-settings').hidden = $('game-actions').hidden = mode !== 'game' || reviewing;
  const quizzing = reviewing && Boolean(gameReview.quiz);
  $('review-quiz-panel').hidden = !reviewing;
  $('quiz-study').hidden = !quizzing;
  $('game-review-controls').hidden = $('game-review-record').hidden = !reviewing || quizzing;
  const liveGauge = desktop && !reviewing;
  $('review-evaluation').hidden = !(liveGauge || (reviewing && !quizzing));
  updateLiveEvaluation(liveGauge);
  if (mode === 'game' && !reviewing) {
    if (desktop && end && history.length) {
      showKana('おつかれさま。気になった一手を、一緒に振り返ってみよう。','encourage');
    } else {
      $('kana-hint').hidden = true;
    }
  }
  $('game-review-open').hidden = !gameArchive.length;
  $('game-suspend').hidden = Boolean(end || practiceRun || !gameDraft);
  $('game-review-open').textContent = end && history.length ? '対局を振り返る' : '前回の対局を振り返る';
  if (reviewing) {
    const {count,record} = gameReview;
    $('review-count').textContent = count+' / '+record.moves.length+' 手';
    $('review-jump').value = String(count);
    $('review-first').disabled = $('review-prev').disabled = count === 0;
    $('review-last').disabled = $('review-next').disabled = count === record.moves.length;
    $('review-restart').disabled = !canRestartGame();
  }
  $('mate-settings').hidden = mode !== 'mate' || !mateReview;
  $('mate-actions').hidden = mode !== 'mate';
  $('tactic-settings').hidden = mode !== 'tactic';
  $('all-problems').hidden = mode === 'game';
  $('all-problems').textContent = mode === 'lesson' ? (lesson?.scene ? '名局の場面一覧' : '戦法一覧') : '問題一覧';
  $('lesson-controls').hidden = $('lesson-details').hidden = mode !== 'lesson';
  $('lesson-route-panel').hidden = mode !== 'lesson' || !lessonRoute;
  $('record').hidden = mode === 'lesson' || reviewing;
  $('mode-title').textContent = mode === 'game' ? (reviewing ? '対局の振り返り' : practicing ? '戦法の練習対局' : '平手対局') : mode === 'lesson' ? lesson.name : labels[group] + '　 第' + (problemIndex+1) + '問';
  $('promotion').hidden = !promotionPending;
  $('hint').disabled = Boolean(end || mateReview);
  $('next-mate').hidden = mode !== 'mate' || (!end && !mateReview);
  $('next-tactic').hidden = mode !== 'tactic' || !replay?.choice.correct;
  $('suggested').hidden = !replay || replay.choice.correct;
  $('tactic-retry').hidden = !replay && !attemptAssisted;
  $('previous').disabled = !replay || replay.count <= 0;
  $('next').disabled = !replay || replay.count >= replay.choice.moves.length;
  $('mate-replay').hidden = !mateReview;
  $('mate-prev').disabled = !mateReview || mateReview.count === 0;
  $('mate-next').disabled = !mateReview || mateReview.count === mateReview.branches[mateReview.index].line.length;
  for (const [i,button] of [...$('choices').children].entries()) {
    button.setAttribute('aria-pressed',String(replay?.choice === question?.options?.[i]));
    button.classList.toggle('active',replay?.choice === question?.options?.[i]);
  }
}
function canDeclare() {
  const king = [...pos.kingsOf(player)][0];
  const enemyRanks = player === 'sente' ? 'abc' : 'ghi';
  const inZone = square => enemyRanks.includes(makeSquareName(square)[1]);
  if (king === undefined || !inZone(king) || pos.isCheck()) return false;
  const pieces = [...pos.board].filter(([square,piece])=>piece.color === player && piece.role !== 'king' && inZone(square));
  if (pieces.length < 10) return false;
  const points = role => ['rook','bishop','dragon','horse'].includes(role) ? 5 : 1;
  const total = pieces.reduce((sum,[,piece])=>sum + points(piece.role),0)
    + [...pos.hands.color(player)].reduce((sum,[role,n])=>sum + points(role)*n,0);
  return total >= (player === 'sente' ? 28 : 27);
}
$('declare').onclick = () => {if(canPlay() && canDeclare()){finishGame('入玉宣言。あなたの勝ちです。','win');render();}};
$('new').onclick = () => practiceRun ? preparePracticePosition() : reset();
$('retry').onclick = reset;
$('level').onchange = () => {saveGameDraft();render();};
$('side').onchange = () => practiceRun ? preparePracticePosition() : reset();
const kanaAvatar = $('kana-avatar');
const kanaPoses = {explain:kanaAvatar.getAttribute('src'),...JSON.parse($('kana-poses').textContent)};
function showKana(text, pose = 'explain') {
  if (kanaAvatar.dataset.pose !== pose) {
    kanaAvatar.src = kanaPoses[pose];
    kanaAvatar.dataset.pose = pose;
  }
  $('kana-message').textContent = text;
  $('kana-hint').hidden = false;
}
function hideHint() {
  hintLevel = 0;
  $('kana-hint').hidden = true;
}
function hintCoordinate(square) {
  const [file,rank] = makeSquareName(square);
  return '１２３４５６７８９'[Number(file)-1]+'一二三四五六七八九'['abcdefghi'.indexOf(rank)];
}
function guide() {
  if (mode === 'mate' && (end || mateReview)) return;
  hintLevel = Math.min(2,hintLevel+1);
  attemptAssisted = true;
  progress.hinted[currentId()] = true;
  saveProgress();
  let text;
  if (mode === 'mate') {
    const move = parseUsi(Object.keys(solution)[0]);
    const king = pos.kingsOf('gote').first();
    const role = move.role || pos.board.get(move.from).role;
    if (hintLevel === 1) {
      text = hintCoordinate(king)+'の玉が、王手をされたあとにどこへ逃げられるか見てみよう。';
    } else if (move.role) {
      text = '持ち駒の'+pieceName(role)+'を使ってみよう。打った駒を玉に取られない場所はどこかな？';
      if (role === 'rook' || role === 'bishop' || role === 'lance') text = '持ち駒の'+pieceName(role)+'を打って王手。離れた場所から利かせる手も見てみてね。';
    } else {
      text = hintCoordinate(move.from)+'の'+pieceName(role)+'を使う王手を考えてみて。'+(move.promotion ? '成ったあとの利きにも注目だよ。' : '王手のあとに玉が逃げるマスも数えてみよう。');
    }
  } else {
    const kind = question.kind;
    const correct = question.options.find(choice=>choice.correct);
    const position = read(start);
    const move = parseUsi(correct.moves[0]);
    const target = position.board.get(move.to);
    const piece = pieceName(move.role || position.board.get(move.from).role);
    const king = position.kingsOf('sente').first();
    const checker = kind === 'defense' ? position.board.get(position.squareAttackers(king,'gote',position.board.occupied).first()) : null;
    const hints = {
      material:['取れる駒を見つけたら、相手が次に取り返せるかを見てみよう。','相手の'+pieceName(target?.role)+'に注目。'+piece+'で取った場所に、相手の駒は利いているかな？'],
      attack:['王手をかけながら、別の駒も攻められないかな？',piece+'で王手したあと、玉が逃げても狙える駒を探してみて。'],
      finish:['王手したあとの玉の逃げ道を、ひとつずつ数えてみよう。',piece+'で王手をして、玉が逃げる・取る・合駒するの３つを確認してみて。'],
      defense:['王手を防ぐだけで安心しないでね。相手の次の王手まで読んでみよう。','今、相手の'+pieceName(checker?.role)+'が王手をかけているよ。受けたあとの玉の逃げ道まで見比べてみて。']
    };
    text = hints[kind][hintLevel-1];
  }
  showKana(text);
  if (mode === 'tactic') {
    $('tactic-retry').hidden = false;
    if (matchMedia('(max-width: 740px)').matches) $('kana-hint').scrollIntoView({block:'nearest'});
  }
}
$('hint').onclick = $('tactic-hint').onclick = guide;
$('reconnect').onclick = () => {message = '';bootEngine();render();};
$('resign').onclick = () => {finishGame('投了しました。CPUの勝ちです。','loss');render();};
$('undo').onclick = () => {
  const lastPlayerIndex = lastUndoableMove();
  if (lastPlayerIndex<0) return;
  if (waiting || !ready) stopEngine();
  history = history.slice(0,lastPlayerIndex);
  pos = read(history.at(-1)?.sfen || start);
  end = message = selected = '';
  saveGameDraft();
  bootEngine();
  render();
};
function renderChoices() {
  $('choices').replaceChildren(...question.options.map(choice=>{
    const button = document.createElement('button');
    button.textContent = choice.label;
    button.onclick = () => showTactic(choice,1,true);
    return button;
  }));
}
for (const tile of document.querySelectorAll('[data-mode]')) tile.onclick = () => {
  if (tile.dataset.mode === 'game') {
    mode = 'game';
    showScreen('play');
    if (gameDraft) resumeGameDraft();
    else reset();
  } else if (tile.dataset.mode === 'lesson') openLessonCatalog();
  else openCatalog(tile.dataset.mode);
};
$('back').onclick = () => {
  stopQuizScan();
  reviewAnalyzer.stop();
  if (practiceRun) $('side').value = practiceRun.originalSide;
  gameReview = practiceRun = null;
  showScreen('home');
};
$('lesson-total').textContent = lessons.length;
$('lesson-query').oninput = renderLessons;
$('scene-open').onclick = openSceneCatalog;
$('scene-back').onclick = openLessonCatalog;
$('lesson-resume').onclick = () => {
  const item = lessons.find(candidate=>candidate.id===learned.last?.id);
  if (item) openLesson(item,learned.last.count,learned.last.route);
};
$('lesson-route').onchange = event => changeLessonRoute(event.target.value);
$('lesson-fork').onclick = () => showLessonStep(lessonRoute.fork);
$('lesson-start').onclick = () => showLessonStep(0);
$('lesson-prev').onclick = () => showLessonStep(lessonCount-1);
$('lesson-next').onclick = () => showLessonStep(lessonCount+1);
$('practice-start').onclick = beginPractice;
$('practice-back').onclick = leavePractice;
document.addEventListener('keydown',event=>{
  if (screen!=='play'||mode!=='lesson'||event.target instanceof HTMLSelectElement||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey) return;
  if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
    event.preventDefault();
    showLessonStep(lessonCount+(event.key==='ArrowLeft'?-1:1));
  }
});
$('all-problems').onclick = () => {
  if (mode === 'lesson') {
    if (lesson.scene) openSceneCatalog();
    else openLessonCatalog();
  } else openCatalog(mode,group,true);
};
$('continue').onclick = continueProblem;
$('gallery-open').onclick = openGallery;
$('gallery-back').onclick = () => openCatalog(mode,group,true);
$('catalog-filter').onchange = event => {catalogView = event.target.value;page = 0;renderPage();};
$('page-number').onchange = event => {page = Number(event.target.value);renderPage();};
$('page-prev').onclick = () => {page--;renderPage();};
$('page-next').onclick = () => {page++;renderPage();};
$('next-mate').onclick = $('next-tactic').onclick = nextProblem;
$('show-mate').onclick = reviewMate;
$('mate-branch').onchange = event => {
  mateReview.index = Number(event.target.value);
  mateReview.count = 1;
  showMateStep();
};
$('mate-prev').onclick = () => {mateReview.count--;showMateStep();};
$('mate-next').onclick = () => {mateReview.count++;showMateStep();};
$('previous').onclick = () => showTactic(replay.choice,replay.count-1);
$('next').onclick = () => showTactic(replay.choice,replay.count+1);
$('suggested').onclick = () => {
  attemptAssisted = true;
  showTactic(question.options.find(choice=>choice.correct),1);
};
$('tactic-retry').onclick = reset;
$('reward-dialog').addEventListener('close',nextReward);
$('game-options').onclick = () => {
  const settings = $('game-details');
  settings.hidden = !settings.hidden;
  $('game-options').setAttribute('aria-expanded',String(!settings.hidden));
  if (!settings.hidden) settings.scrollIntoView({block:'nearest'});
};
function choosePromotion(choice) {
  const move = promotionPending?.[choice];
  promotionPending = null;
  if (move) play(move);
  else render();
}
$('promote').onclick = () => choosePromotion('promoted');
$('decline').onclick = () => choosePromotion('basic');
$('cancel-promotion').onclick = () => choosePromotion(null);
document.addEventListener('keydown',event=>{
  if(event.key === 'Escape' && screen === 'play' && promotionPending) choosePromotion(null);
});
gameArchive = loadGameArchive();
gameDraft = loadGameRecord(draftKey,false);
$('game-suspend').onclick = () => {saveGameDraft();showScreen('home');};
$('game-review-open').onclick = () => openGameReview();
$('archive-open').onclick = showGameArchive;
$('archive-back').onclick = leaveGameArchive;
$('archive-favorites').onclick = () => {
  archiveOnlyFavorites = !archiveOnlyFavorites;
  showGameArchive();
};
$('review-close').onclick = closeGameReview;
$('review-first').onclick = () => showGameReview(0);
$('review-prev').onclick = () => showGameReview(gameReview.count-1);
$('review-next').onclick = () => showGameReview(gameReview.count+1);
$('review-last').onclick = () => showGameReview(gameReview.record.moves.length);
$('review-jump').onchange = event => showGameReview(Number(event.target.value));
$('review-restart').onclick = restartGameFromReview;
$('quiz-scan').onclick = beginQuizScan;
$('quiz-cancel').onclick = () => {
  stopQuizScan();
  displayQuizList('検討を中止しました。');
  evaluateReviewPosition(gameReview.record,gameReview.count);
};
$('quiz-original').onclick = () => showQuizLine('original',1);
$('quiz-alternative').onclick = () => showQuizLine('alternative',1);
$('quiz-prev').onclick = () => showQuizLine(gameReview.quiz.line,gameReview.quiz.count-1);
$('quiz-next').onclick = () => showQuizLine(gameReview.quiz.line,gameReview.quiz.count+1);
$('quiz-close').onclick = () => {
  const ply = gameReview.quiz.question.ply;
  gameReview.quiz = null;
  displayQuizList();
  showGameReview(ply);
};
showScreen('home');
