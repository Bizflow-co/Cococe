// Chat notification sound, made with Web Audio (no sound file to download).
// Browsers only allow sound after the user has clicked somewhere on the page once.

const KEY = 'chat_sound';
let ctx = null;
let lastPlayed = 0;

export function soundOn() {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setSoundOn(on) {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    /* private mode: keep default */
  }
  if (on) playChime(true);
}

/** A soft two-note chime. Plays at most once every 2 s so a burst of messages doesn't spam. */
export function playChime(force = false) {
  if (!force && !soundOn()) return;
  const now = Date.now();
  if (!force && now - lastPlayed < 2000) return;
  lastPlayed = now;
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    const t = ctx.currentTime;
    [
      [880, 0],
      [1318.5, 0.12],
    ].forEach(([freq, delay]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + delay);
      gain.gain.exponentialRampToValueAtTime(0.25, t + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + delay + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t + delay);
      osc.stop(t + delay + 0.4);
    });
  } catch {
    /* audio not available */
  }
}

// Unlock audio on the first click/key so later chimes are allowed to play.
if (typeof window !== 'undefined') {
  const unlock = () => {
    try {
      ctx ||= new (window.AudioContext || window.webkitAudioContext)();
      ctx.resume();
    } catch {
      /* ignore */
    }
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}
