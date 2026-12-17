// Dependency-free sprite engine: loads the sheets, samples the timeline, draws to a transparent canvas.
import { SHEETS, CLIPS } from './sprites.js';
import { STAGE, DURATION, KNIGHT, DRAGON, EFFECTS, EMBERS, SHAKE } from './battle.js';

const EASE = {
  linear: (t) => t,
  in: (t) => t * t,
  out: (t) => t * (2 - t),
  inout: (t) => t * t * (3 - 2 * t),
};

function sampleKeys(keys, t) {
  let prev = keys[0];
  for (let i = 1; i < keys.length; i++) {
    const next = keys[i];
    if (t < next[0]) {
      const k = (t - prev[0]) / (next[0] - prev[0]);
      return prev[1] + (next[1] - prev[1]) * EASE[next[2] || 'linear'](Math.max(0, k));
    }
    prev = next;
  }
  return prev[1];
}

/** Drives one character. Follows its own track, or plays a single clip on demand. */
export class CharacterController {
  constructor(name, track) {
    this.name = name;
    this.sheet = SHEETS[name];
    this.clips = CLIPS[name];
    this.track = track;
    this.manual = null;
  }

  /** Detach from the battle and play one clip. `onEnd` fires for non-looping clips. */
  play(clip, { fps, loop, onEnd } = {}) {
    const c = this.clips[clip];
    if (!c) throw new Error(`Unknown ${this.name} clip "${clip}". Available: ${Object.keys(this.clips).join(', ')}`);
    this.manual = { clip, fps: fps || c.fps, loop: loop ?? !!c.loop, time: 0, onEnd };
    return this;
  }

  /** Give control back to the battle timeline. */
  follow() {
    this.manual = null;
    return this;
  }

  advance(dt) {
    const m = this.manual;
    if (!m) return;
    m.time += dt;
    if (!m.loop && m.onEnd && m.time * m.fps >= this.clips[m.clip].count) {
      const done = m.onEnd;
      m.onEnd = null;
      done(this);
    }
  }

  sample(t) {
    const x = Math.round(sampleKeys(this.track.x, this.manual ? 0 : t));
    const y = Math.round(sampleKeys(this.track.y, this.manual ? 0 : t));
    if (this.manual) {
      const { clip, fps, loop, time } = this.manual;
      const { start, count } = this.clips[clip];
      const i = Math.floor(time * fps);
      return { clip, index: start + (loop ? i % count : Math.min(i, count - 1)), x, y };
    }
    const cues = this.track.cues;
    const cue = cues.find((c) => t < c.to) || cues[cues.length - 1];
    const { start, count } = this.clips[cue.clip];
    const n = cue.frames ? cue.frames.length : count;
    const i = Math.max(0, Math.min(n - 1, Math.floor(((t - cue.from) / (cue.to - cue.from)) * n + 1e-6)));
    return { clip: cue.clip, index: start + (cue.frames ? cue.frames[i] : i), x, y };
  }
}

// Sheets are shared by every instance that uses the same URLs.
const cache = new Map();
function loadImage(url) {
  if (!cache.has(url)) {
    cache.set(url, new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => { cache.delete(url); reject(new Error(`Could not load sprite sheet: ${url}`)); };
      img.src = url;
    }));
  }
  return cache.get(url);
}

/** Bundlers (Vite, webpack 5, Parcel) see these literals and emit the files. */
const BUNDLED = {
  'knight.png': () => new URL('./assets/knight.png', import.meta.url).href,
  'dragon.png': () => new URL('./assets/dragon.png', import.meta.url).href,
  'fx-fire.png': () => new URL('./assets/fx-fire.png', import.meta.url).href,
  'fx-slash.png': () => new URL('./assets/fx-slash.png', import.meta.url).href,
  'fx-impact.png': () => new URL('./assets/fx-impact.png', import.meta.url).href,
  'fx-dust.png': () => new URL('./assets/fx-dust.png', import.meta.url).href,
  'fx-ember.png': () => new URL('./assets/fx-ember.png', import.meta.url).href,
};
function resolveUrl(file, assets) {
  if (!assets) return BUNDLED[file]();
  if (typeof assets === 'string') return `${assets.replace(/\/$/, '')}/${file}`;
  return assets[file];
}

const FRAME = 1 / 30; // redraw at most 30 times a second
const REST = 0; // time of the still pose

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} [options] see index.d.ts
 */
export function createKnightDragon(canvas, options = {}) {
  const o = { speed: 1, playing: true, loop: true, reducedMotion: 'still', knightScale: 1, ...options };
  canvas.style.imageRendering = 'pixelated';
  const ctx = canvas.getContext('2d');
  let padding = { left: 0, top: 0, bottom: 0 };

  function configureCanvas() {
    // At 1.5× these margins contain every knight and slash frame, including the jump.
    o.knightScale = Number.isFinite(o.knightScale) ? Math.min(1.5, Math.max(1, o.knightScale)) : 1;
    padding = o.knightScale > 1 ? { left: 24, top: 40, bottom: 4 } : { left: 0, top: 0, bottom: 0 };
    const width = STAGE.width + padding.left;
    const height = STAGE.height + padding.top + padding.bottom;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.imageSmoothingEnabled = false;
  }
  configureCanvas();

  const knight = new CharacterController('knight', KNIGHT);
  const dragon = new CharacterController('dragon', DRAGON);
  const images = {};
  let time = 0;
  let last = 0;
  let pending = 0;
  let raf = 0;
  let ready = false;
  let loading = false;
  let visible = typeof IntersectionObserver === 'undefined';
  let dead = false;
  let drawnKey = '';

  const media = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const mode = () => (media && media.matches && o.reducedMotion !== 'ignore' ? o.reducedMotion : 'full');

  const blit = (name, index, x, y) => {
    const s = SHEETS[name];
    const scale = name === 'knight' || name === 'slash' ? o.knightScale : 1;
    ctx.drawImage(images[name], (index % s.cols) * s.w, Math.floor(index / s.cols) * s.h, s.w, s.h,
      x - s.ax * scale, y - s.ay * scale, s.w * scale, s.h * scale);
  };

  function collect(t) {
    const list = { mid: [], front: [] };
    const k = knight.sample(t);
    const d = dragon.sample(t);
    if (!knight.manual && !dragon.manual && mode() === 'full') {
      for (const e of EFFECTS) {
        let index = -1;
        if (e.cues) {
          for (const [at, i] of e.cues) if (t >= at) index = i;
        } else {
          const i = Math.floor((t - e.at) * e.fps);
          if (i >= 0 && i < e.frames.length) index = e.frames[i];
        }
        if (index >= 0) list[e.layer].push([e.sheet, index, e.follow ? k.x : e.x, e.follow ? k.y : e.y]);
      }
      for (const p of EMBERS) {
        const age = (t - p.at + DURATION) % DURATION; // wraps across the loop point
        if (age >= p.life) continue;
        const x = p.x + p.vx * age + Math.sin(p.sway + age * 6) * 3;
        const y = p.y + p.vy * age;
        list.front.push(['ember', Math.min(7, Math.floor((age / p.life) * 8)), Math.round(x), Math.round(y)]);
      }
    }
    let sx = 0;
    if (!knight.manual && !dragon.manual && t >= SHAKE[0] && t < SHAKE[1]) {
      const left = 1 - (t - SHAKE[0]) / (SHAKE[1] - SHAKE[0]);
      sx = Math.round(SHAKE[2] * left) * (Math.floor(t * 30) % 2 ? 1 : -1);
    }
    return { k, d, list, sx };
  }

  function draw(force) {
    if (!ready) return;
    const still = mode() === 'still';
    const s = collect(mode() === 'full' ? time : still ? REST : time % 1);
    const key = JSON.stringify([s.k, s.d, s.list, s.sx]);
    if (!force && key === drawnKey) return; // nothing moved, leave the canvas alone
    drawnKey = key;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.translate(padding.left + s.sx, padding.top);
    blit('dragon', s.d.index, s.d.x, s.d.y);
    for (const e of s.list.mid) blit(...e);
    blit('knight', s.k.index, s.k.x, s.k.y);
    for (const e of s.list.front) blit(...e);
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    pending += dt;
    if (pending < FRAME - 0.002) return;
    const step = pending * o.speed;
    pending = 0;
    knight.advance(step);
    dragon.advance(step);
    time += step;
    if (mode() === 'full' && time >= DURATION) {
      if (o.loop) {
        time %= DURATION;
        o.onLoop?.();
      } else {
        time = 0; // the first and last poses are the same
        o.playing = false;
        draw();
        sync();
        o.onComplete?.();
        return;
      }
    }
    draw();
  }

  function sync() {
    const run = !dead && ready && o.playing && visible && !document.hidden && mode() !== 'still';
    if (run && !raf) {
      last = performance.now();
      pending = 0;
      raf = requestAnimationFrame(tick);
    } else if (!run && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  async function load() {
    if (loading) return;
    loading = true;
    try {
      await Promise.all(Object.entries(SHEETS).map(async ([name, s]) => {
        images[name] = await loadImage(resolveUrl(s.file, o.assets));
      }));
      if (dead) return;
      ready = true;
      draw(true);
      sync();
      o.onReady?.();
    } catch (err) {
      loading = false;
      if (o.onError) o.onError(err);
      else console.error(err);
    }
  }

  const onChange = () => { draw(true); sync(); };
  document.addEventListener('visibilitychange', sync);
  media?.addEventListener?.('change', onChange);
  let io = null;
  if (visible) load();
  else {
    // Sheets load when the canvas gets close; the loop only runs while it is on screen.
    io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) load();
      sync();
    }, { rootMargin: '120px' });
    io.observe(canvas);
  }

  return {
    knight,
    dragon,
    duration: DURATION,
    get time() { return time; },
    get playing() { return o.playing; },
    play() { o.playing = true; sync(); },
    pause() { o.playing = false; sync(); },
    seek(t) { time = ((t % DURATION) + DURATION) % DURATION; draw(true); },
    update(next) { Object.assign(o, next); configureCanvas(); onChange(); },
    redraw() { draw(true); },
    destroy() {
      dead = true;
      sync();
      io?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      media?.removeEventListener?.('change', onChange);
    },
  };
}
