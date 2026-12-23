const sampleRate = 22050;
const overlap = 2;
const tau = Math.PI * 2;
const presets = {
  morning: {seed:73, seconds:38},
  dusk: {seed:231, seconds:42},
  sea: {seed:419, seconds:18},
};

export function natureLoop(theme, creek) {
  const {seed,seconds} = presets[theme];
  const length = sampleRate * seconds;
  const crossfade = sampleRate * overlap;
  const audio = new Float32Array(length + crossfade);
  let random = seed;
  function nextRandom() {
    random = (Math.imul(random,1664525) + 1013904223) >>> 0;
    return random / 4294967296;
  }
  const gusts = [];
  if (theme === 'dusk') {
    for (let start = .65; start < seconds - 5;) {
      const duration = 2.4 + nextRandom() * 2;
      const strength = .23 + nextRandom() * .65;
      gusts.push({start,duration,strength});
      start += duration + 1.35 + nextRandom() * 3.7;
    }
  }
  let gustIndex = 0;
  let low = 0;
  let mid = 0;
  for (let i = 0; theme !== 'morning' && i < audio.length; i++) {
    const noise = 2 * nextRandom() - 1;
    low += (noise - low) * .012;
    mid += (noise - mid) * .09;
    const phase = tau * i / length;
    if (theme === 'sea') {
      const swell = (.5 + .5 * Math.sin(phase * 3 + .48 * Math.sin(phase))) ** 2.4;
      const foam = (.5 + .5 * Math.sin(phase * 3 - .6 + .48 * Math.sin(phase))) ** 5;
      audio[i] = low * (.22 + swell * 1.24) + (mid-low) * (.07 + swell * .5) + (noise-mid) * (.006 + foam * .14);
    } else {
      const time = i / sampleRate;
      let gust = gusts[gustIndex];
      if (gust && time >= gust.start + gust.duration) gust = gusts[++gustIndex];
      const progress = gust ? (time - gust.start) / gust.duration : -1;
      const wind = progress >= 0 ? gust.strength * Math.sin(Math.PI * progress) ** 2 : 0;
      audio[i] = low * (.19 + wind * .45) + (mid-low) * (.066 + wind * .22) + (noise-mid) * (.009 + wind * .022);
    }
  }

  function addTone(start,duration,sample,envelope = (_,p) => Math.sin(Math.PI*p) ** 2) {
    const first = Math.round(start * sampleRate);
    const frames = Math.round(duration * sampleRate);
    for (let i = 0; i < frames; i++) {
      const progress = i / frames;
      audio[first+i] += sample(i / sampleRate,progress) * envelope(i / sampleRate,progress);
    }
  }
  if (theme === 'morning') {
    // Group a few notes into each bird call, with quiet space between calls.
    const birds = [
      {pitch:1750,sweep:-880,seconds:.35,notes:1,space:.2,harmonic:.12},
      {pitch:2700,sweep:1250,seconds:.12,notes:3,space:.16,harmonic:.08},
      {pitch:2050,sweep:310,seconds:.18,notes:2,space:.29,harmonic:.34},
    ];
    for (let start = .85; start < seconds-1.5; start += 1.65 + nextRandom() * 4.8) {
      const bird = birds[Math.floor(nextRandom()*birds.length)];
      let noteStart = start;
      for (let note = 0; note < bird.notes; note++) {
        const pitch = bird.pitch * (.91 + nextRandom() * .18) + note * 82;
        const duration = bird.seconds * (.78 + nextRandom() * .44);
        const volume = .09 + nextRandom() * .066;
        addTone(noteStart,duration,(t,p) => {
          const phase = tau * (pitch*t + bird.sweep*t*p/2 + .62*Math.sin(tau*p));
          return volume * (Math.sin(phase) + bird.harmonic * Math.sin(2*phase));
        });
        noteStart += duration + bird.space * (.45 + nextRandom());
      }
    }
  } else if (theme === 'dusk') {
    // Inharmonic partials give a small metal bell its clear, lingering ring.
    function ring(start,strength) {
      addTone(start,3.6,(t) => strength * (
        Math.sin(tau*746*t) * Math.exp(-1.45*t) +
        .38*Math.sin(tau*1711*t) * Math.exp(-2.8*t) +
        .17*Math.sin(tau*2638*t) * Math.exp(-5.2*t)
      ),(t,p) => Math.min(t/.012,1) * Math.min((1-p)*5,1));
    }
    for (const {start,duration,strength} of gusts) {
      if (strength < .37) continue;
      // The clapper takes a moment to swing after the breeze picks up.
      const strike = start + duration * (.39 + nextRandom() * .08) + .12;
      const volume = .014 + strength * .12;
      ring(strike,volume);
      if (strength > .6) {
        const rebound = strike + .23 + nextRandom() * .37;
        ring(rebound,volume * (.43 + nextRandom() * .25));
        if (strength > .7) {
          ring(rebound + .16 + nextRandom() * .48,volume * (.23 + nextRandom() * .19));
        }
      }
    }
  }

  // Overlap the tail with the head. The wrap continues the original noise stream.
  for (let i = 0; i < crossfade; i++) {
    const phase = (Math.PI / 2) * i / (crossfade-1);
    audio[i] = audio[length+i] * Math.cos(phase) + audio[i] * Math.sin(phase);
  }
  const loop = audio.subarray(0,length);
  if (theme === 'morning' && creek?.length) {
    // Four creek cycles fit one bird-call sequence, so both layers wrap together.
    const creekFrames = length / 4;
    for (let i = 0; i < length; i++) {
      const position = (i % creekFrames) * creek.length / creekFrames;
      const frame = Math.floor(position);
      const fraction = position - frame;
      const water = creek[frame] * (1 - fraction) + creek[(frame + 1) % creek.length] * fraction;
      loop[i] = loop[i] * .38 + water * .8;
    }
  }
  return loop;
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
  let creekRequest;
  async function loadCreek() {
    creekRequest ??= (async () => {
      const response = await fetch('/assets/morning-creek.wav');
      if (!response.ok) throw new Error('Creek audio unavailable');
      const audio = await context.decodeAudioData(await response.arrayBuffer());
      return audio.getChannelData(0);
    })();
    try {
      return await creekRequest;
    } catch (error) {
      creekRequest = undefined;
      throw error;
    }
  }

  function start(creek) {
    if (voice || !playing || context.state !== 'running') return;
    if (!buffers.has(theme)) {
      const samples = natureLoop(theme,creek);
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
      if (request !== operation || !playing) return;
      const creek = theme === 'morning' && !buffers.has(theme) ? await loadCreek() : undefined;
      if (request === operation && playing) start(creek);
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
