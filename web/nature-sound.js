const sampleRate = 22050;
const seconds = 18;
const overlap = 2;
const tau = Math.PI * 2;
const presets = {
  morning: {seed:73, calls:[.85,1.19,1.57,4.5,4.87,8.2,8.67,11.8,12.12,15.4]},
  dusk: {seed:231, chimes:[1.3,2.15,8.8,10.3]},
  sea: {seed:419},
};

export function natureLoop(theme) {
  const {seed,calls = [],chimes = []} = presets[theme];
  const length = sampleRate * seconds;
  const crossfade = sampleRate * overlap;
  const audio = new Float32Array(length + crossfade);
  let random = seed;
  let low = 0;
  let mid = 0;
  for (let i = 0; i < audio.length; i++) {
    random = (Math.imul(random,1664525) + 1013904223) >>> 0;
    const noise = random / 2147483648 - 1;
    low += (noise - low) * .012;
    mid += (noise - mid) * .09;
    const phase = tau * i / length;
    if (theme === 'sea') {
      const swell = (.5 + .5 * Math.sin(phase * 3 + .48 * Math.sin(phase))) ** 2.4;
      const foam = (.5 + .5 * Math.sin(phase * 3 - .6 + .48 * Math.sin(phase))) ** 5;
      audio[i] = low * (.22 + swell * 1.24) + (mid-low) * (.07 + swell * .5) + (noise-mid) * (.006 + foam * .14);
    } else if (theme === 'morning') {
      audio[i] = low * .12 + (mid-low) * .042 + (noise-mid) * .009;
    } else {
      const gust = .55 + .33 * Math.sin(phase * 2 + .4) + .1 * Math.sin(phase * 5 + .6);
      audio[i] = gust * (low * .53 + (mid-low) * .14 + (noise-mid) * .012);
    }
  }

  function addTone(start,duration,sample) {
    const first = Math.round(start * sampleRate);
    const frames = Math.round(duration * sampleRate);
    for (let i = 0; i < frames; i++) {
      const progress = i / frames;
      audio[first+i] += sample(i / sampleRate,progress) * Math.sin(Math.PI * progress) ** 2;
    }
  }
  calls.forEach((start,index) => {
    const base = [2050,2380,1880,2720][index % 4];
    addTone(start,.2 + (index % 3) * .055,(t,p) => {
      const phase = tau * (base * t + 950 * t * t + 16 * Math.sin(tau * p) / tau);
      return .17 * (Math.sin(phase) + .18 * Math.sin(2 * phase));
    });
  });
  chimes.forEach((start,index) => {
    const pitch = [392,523,440,587][index];
    addTone(start,2.4,(t) => .18 * Math.exp(-1.4*t) *
      (Math.sin(tau*pitch*t) + .32*Math.sin(tau*pitch*2.76*t)));
  });

  // Overlap the tail with the head. The wrap continues the original noise stream.
  for (let i = 0; i < crossfade; i++) {
    const phase = (Math.PI / 2) * i / (crossfade-1);
    audio[i] = audio[length+i] * Math.cos(phase) + audio[i] * Math.sin(phase);
  }
  return audio.subarray(0,length);
}

export function initNatureSound(button,notify) {
  const Context = window.AudioContext || window.webkitAudioContext;
  const buffers = new Map();
  let context;
  let voice;
  let backgroundID;
  let theme = 'sea';
  let playing = false;
  button.hidden = !Context;
  function setPlaying(next) {
    playing = next;
    button.setAttribute('aria-pressed',String(next));
  }
  function fadeOut(duration) {
    if (!voice) return;
    const {source,gain} = voice;
    voice = null;
    const time = context.currentTime;
    gain.gain.cancelScheduledValues(time);
    gain.gain.setValueAtTime(gain.gain.value,time);
    gain.gain.linearRampToValueAtTime(0,time+duration);
    source.stop(time+duration+.02);
  }
  function start() {
    if (voice || !playing || context.state !== 'running') return;
    if (!buffers.has(theme)) {
      const samples = natureLoop(theme);
      const buffer = context.createBuffer(1,samples.length,sampleRate);
      buffer.getChannelData(0).set(samples);
      buffers.set(theme,buffer);
    }
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffers.get(theme);
    source.loop = true;
    source.connect(gain).connect(context.destination);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    const time = context.currentTime;
    gain.gain.setValueAtTime(0,time);
    gain.gain.linearRampToValueAtTime(.65,time+.9);
    source.start(time);
    voice = {source,gain};
  }
  function stop() {
    setPlaying(false);
    fadeOut(.55);
  }
  let operation = 0;
  button.addEventListener('click', async () => {
    if (playing) {
      stop();
      return;
    }
    const request = ++operation;
    setPlaying(true);
    try {
      context ??= new Context();
      await context.resume();
      if (request === operation && playing) start();
    } catch {
      if (request !== operation || !playing) return;
      stop();
      notify('자연음을 재생하지 못했어요. 다시 시도해 주세요.');
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  window.addEventListener('pagehide',stop);
  return {
    setTheme(id) {
      if (id === backgroundID) return;
      backgroundID = id;
      stop();
      theme = Object.hasOwn(presets,id) ? id : 'dusk';
    },
    stop,
  };
}
