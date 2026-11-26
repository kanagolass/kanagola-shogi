{
  const settingsKey = 'kanagola-shogi-bgm';
  const titles = {
    title:'桜の一手',
    match:'盤上の静けさ',
    study:'かなと一手ずつ'
  };
  const audio = new Audio();
  audio.loop = true;
  audio.preload = 'none';

  const body = document.body;
  const board = document.getElementById('play');
  const splash = document.getElementById('studio-splash');
  const buttons = [...document.querySelectorAll('[data-bgm-toggle]')];
  let enabled = true;
  let activated = false;
  let files, currentTrack, pending;
  try {enabled = localStorage.getItem(settingsKey) !== 'off';} catch {}

  function currentScene() {
    const screen = body.dataset.screen || 'home';
    if (screen === 'home') return 'title';
    if (screen === 'archive' || (screen === 'play' && board.dataset.mode === 'game')) return 'match';
    return 'study';
  }

  function paint() {
    const playing = enabled && !audio.paused;
    for (const button of buttons) {
      button.textContent = !enabled ? 'BGM オフ' : playing ? 'BGM オン' : 'BGMを再生';
      button.setAttribute('aria-pressed',String(playing));
      button.title = titles[currentScene()];
    }
  }

  function update() {
    if (!activated || !enabled || splash.open) return;
    const track = currentScene();
    if (currentTrack !== track) {
      currentTrack = track;
      pending = null;
      files ??= JSON.parse(document.getElementById('bgm-tracks').textContent);
      audio.src = files[track];
    }
    if (audio.paused && !pending) {
      const attempt = audio.play();
      pending = attempt;
      const finish = () => {
        if (pending === attempt) pending = null;
        paint();
      };
      attempt.then(finish,finish);
    }
    paint();
  }

  for (const button of buttons) {
    button.onclick = () => {
      enabled = !enabled || (audio.paused && !pending);
      try {localStorage.setItem(settingsKey,enabled ? 'on' : 'off');} catch {}
      activated = true;
      if (enabled) update();
      else audio.pause();
      paint();
    };
  }
  document.addEventListener('click',event=>{
    if (!event.isTrusted || buttons.includes(event.target)) return;
    activated = true;
    update();
  });
  splash.addEventListener('close',update);
  audio.addEventListener('playing',paint);
  audio.addEventListener('pause',paint);
  const observer = new MutationObserver(update);
  observer.observe(body,{attributes:true,attributeFilter:['data-screen']});
  observer.observe(board,{attributes:true,attributeFilter:['data-mode']});
  paint();
}
