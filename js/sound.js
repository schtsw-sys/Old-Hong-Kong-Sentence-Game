// Sound engine using local WAV files in sounds/ with Web Audio API fallback

window.GameSound = (() => {
  let enabled = true;
  let audioCtx = null;

  const files = {
    click: "sounds/tile_click.wav",
    remove: "sounds/tile_remove.wav",
    wrong: "sounds/wrong_nudge.wav",
    tramDing: "sounds/tram_ding.wav",
    fanfare: "sounds/victory_fanfare.wav"
  };

  const cache = {};
  Object.entries(files).forEach(([key, src]) => {
    const audio = new Audio(src);
    audio.preload = "auto";
    cache[key] = audio;
  });

  function getAudioCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }

  function playTone(freq, duration, type = "sine", vol = 0.08, delay = 0) {
    try {
      const ctx = getAudioCtx();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + delay);
      gain.gain.exponentialRampToValueAtTime(vol, ctx.currentTime + delay + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + delay);
      osc.stop(ctx.currentTime + delay + duration + 0.02);
    } catch (_) {}
  }

  function playFallback(key) {
    if (key === "click") playTone(520, 0.06, "triangle", 0.07);
    else if (key === "remove") playTone(360, 0.06, "triangle", 0.06);
    else if (key === "wrong") {
      playTone(230, 0.14, "sawtooth", 0.05, 0);
      playTone(185, 0.18, "sawtooth", 0.05, 0.11);
    } else if (key === "tramDing") {
      playTone(1318.5, 0.28, "sine", 0.09, 0);
      playTone(2637, 0.18, "sine", 0.04, 0);
      playTone(1318.5, 0.35, "sine", 0.09, 0.19);
      playTone(2637, 0.22, "sine", 0.04, 0.19);
    } else if (key === "fanfare") {
      [523.25, 659.25, 783.99, 1046.5].forEach((n, i) => playTone(n, 0.28, "triangle", 0.08, i * 0.11));
    }
  }

  function play(key) {
    if (!enabled) return;
    const base = cache[key];
    if (base) {
      try {
        const clone = base.cloneNode();
        clone.volume = 0.7;
        const p = clone.play();
        if (p && typeof p.catch === "function") {
          p.catch(() => playFallback(key));
        }
        return;
      } catch (_) {}
    }
    playFallback(key);
  }

  return {
    isEnabled: () => enabled,
    toggle: () => {
      enabled = !enabled;
      return enabled;
    },
    click: () => play("click"),
    remove: () => play("remove"),
    wrong: () => play("wrong"),
    tramDing: () => play("tramDing"),
    fanfare: () => play("fanfare")
  };
})();
