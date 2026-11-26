const patterns = {
  win:[659.25,880,1046.5],
  loss:[523.25,440,349.23],
  draw:[523.25,587.33]
};

export function createSounds() {
  const key = 'kanagola-shogi-sound';
  let context, impact, volume;
  let enabled = true;
  try {enabled = localStorage.getItem(key) !== 'off';} catch {}

  function unlock() {
    if (!enabled) return;
    try {
      if (!context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        context = new Audio();
        volume = context.createGain();
        volume.gain.value = .55;
        volume.connect(context.destination);
        impact = context.createBuffer(1,Math.ceil(context.sampleRate*.073),context.sampleRate);
        const data = impact.getChannelData(0);
        let previous = 0;
        for (let i=0; i<data.length; i++) {
          const time = i/context.sampleRate;
          previous = .7*previous+.3*(Math.random()*2-1);
          const wood = Math.sin(time*2*Math.PI*950)*.19+Math.sin(time*2*Math.PI*1520)*.10;
          data[i] = (previous*.8+wood)*Math.exp(-time*123)*Math.min(1,time*2200);
        }
      }
      if (context.state !== 'running') context.resume().catch(()=>{});
    } catch {}
  }

  function piece(delay = 0) {
    if (!enabled || !impact) return;
    const source = context.createBufferSource();
    source.buffer = impact;
    source.connect(volume);
    source.start(context.currentTime+delay);
  }

  function result(kind, delay = .12) {
    if (!enabled || !volume) return;
    patterns[kind].forEach((frequency,index)=>{
      const time = context.currentTime+delay+index*.12;
      const tone = context.createOscillator();
      const envelope = context.createGain();
      tone.type = 'sine';
      tone.frequency.value = frequency;
      envelope.gain.setValueAtTime(.001,time);
      envelope.gain.exponentialRampToValueAtTime(.14,time+.012);
      envelope.gain.exponentialRampToValueAtTime(.001,time+.28);
      tone.connect(envelope).connect(volume);
      tone.start(time);
      tone.stop(time+.29);
    });
  }

  return {
    get enabled() {return enabled;},
    toggle() {
      enabled = !enabled;
      try {localStorage.setItem(key,enabled ? 'on' : 'off');} catch {}
      if (volume) volume.gain.value = enabled ? .55 : 0;
      if (enabled) unlock();
    },
    unlock,piece,result
  };
}
