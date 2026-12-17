// The choreography, as plain data. Times are seconds, positions are stage pixels.
// Everything is a pure function of time, so the last frame always meets the first.
export const STAGE = { width: 416, height: 222, ground: 214 };
export const DURATION = 6.9;

const G = STAGE.ground;
const KNIGHT_X = 88;
const DRAGON_X = 296;

// Each cue spreads its frames evenly over [from, to). Repeating a frame holds it.
export const KNIGHT = {
  cues: [
    { from: 0, to: 1.0, clip: 'idle' },
    { from: 1.0, to: 1.84, clip: 'cape' }, // the wing beat reaches him
    { from: 1.84, to: 2.64, clip: 'idle' },
    { from: 2.64, to: 3.4, clip: 'dodge' },
    { from: 3.4, to: 4.08, clip: 'jump' },
    { from: 4.08, to: 4.24, clip: 'attack', frames: [0, 1, 2] },
    { from: 4.24, to: 4.3, clip: 'attack', frames: [3] },
    { from: 4.3, to: 4.42, clip: 'attack', frames: [4] }, // hit-stop
    { from: 4.42, to: 4.64, clip: 'attack', frames: [5, 6, 7] },
    { from: 4.64, to: 5.28, clip: 'land' },
    { from: 5.28, to: 5.92, clip: 'dodge' }, // leaps back to his mark
    { from: 5.92, to: DURATION, clip: 'idle' },
  ],
  x: [
    [0, KNIGHT_X], [2.72, KNIGHT_X], [3.02, 55, 'out'], [3.14, 51, 'out'], [3.57, 51],
    [4.3, 166], [4.42, 168], [4.64, 178], [5.35, 178], [5.67, 94], [5.82, KNIGHT_X, 'out'],
  ],
  y: [
    [0, G], [2.73, G], [2.87, G - 9, 'out'], [3.02, G, 'in'], [3.57, G],
    [4.06, G - 90, 'out'], [4.3, G - 80, 'in'], [4.42, G - 79], [4.64, G, 'in'],
    [5.35, G], [5.51, G - 30, 'out'], [5.67, G, 'in'],
  ],
};

export const DRAGON = {
  cues: [
    { from: 0, to: 0.94, clip: 'idle' },
    { from: 0.94, to: 1.78, clip: 'wings' },
    { from: 1.78, to: 2.54, clip: 'head' },
    { from: 2.54, to: 2.7, clip: 'fire', frames: [0, 1] },
    { from: 2.7, to: 3.5, clip: 'fire', frames: [2, 3, 4, 5, 2, 3, 4, 5, 2, 3] },
    { from: 3.5, to: 3.72, clip: 'fire', frames: [6, 7] },
    { from: 3.72, to: 4.3, clip: 'idle', frames: [0, 1, 2, 3, 4] },
    { from: 4.3, to: 4.42, clip: 'hit', frames: [0] },
    { from: 4.42, to: 5.0, clip: 'hit', frames: [1, 2, 3, 4, 5, 6, 7] },
    { from: 5.0, to: 5.8, clip: 'recover' },
    { from: 5.8, to: DURATION, clip: 'idle' },
  ],
  x: [[0, DRAGON_X], [4.42, DRAGON_X], [4.62, DRAGON_X + 5, 'out'], [5.0, DRAGON_X + 5], [5.7, DRAGON_X, 'inout']],
  y: [[0, G]],
};

const range = (n) => Array.from({ length: n }, (_, i) => i);
// layer: 'mid' is drawn over the dragon and under the knight, 'front' over both.
export const EFFECTS = [
  { sheet: 'fire', at: 2.66, fps: 15.5, frames: range(20), x: 206, y: 126, layer: 'mid' },
  { sheet: 'dust', at: 3.0, fps: 16, frames: range(8), x: 58, y: G, layer: 'front' },
  { sheet: 'dust', at: 3.56, fps: 16, frames: range(8), x: 58, y: G, layer: 'mid' },
  // The slash follows the knight and starts with attack frame 2.
  { sheet: 'slash', follow: 'knight', cues: [[4.187, 0], [4.24, 1], [4.3, 2], [4.42, 3], [4.493, 4], [4.567, 5], [4.64, -1]], layer: 'front' },
  { sheet: 'impact', at: 4.3, fps: 16, frames: range(8), x: 214, y: 99, layer: 'front' },
  { sheet: 'dust', at: 4.64, fps: 14, frames: range(8), x: 182, y: G, layer: 'front' },
  { sheet: 'dust', at: 5.34, fps: 16, frames: range(8), x: 182, y: G, layer: 'mid' },
  { sheet: 'dust', at: 5.67, fps: 16, frames: range(8), x: 96, y: G, layer: 'front' },
];

// Short shake on contact: [from, to, amplitude in stage pixels].
export const SHAKE = [4.3, 4.5, 2];

// Seeded, so every loop (and every screen) shows the same embers.
function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
export const EMBERS = (() => {
  const r = seeded(11);
  const out = [];
  const add = (n, t0, t1, x0, x1, y0, y1, vx, vy, life) => {
    for (let i = 0; i < n; i++) {
      out.push({
        at: t0 + r() * (t1 - t0), x: x0 + r() * (x1 - x0), y: y0 + r() * (y1 - y0),
        vx: vx * (0.4 + r()), vy: vy * (0.5 + r()), life: life * (0.6 + 0.7 * r()), sway: r() * 6.28,
      });
    }
  };
  add(10, 2.2, 2.54, 206, 222, 80, 90, -10, -16, 0.5); // smouldering breath
  add(30, 2.9, 3.7, 66, 170, G - 34, G - 6, -12, -42, 1.1); // off the flames
  add(12, 3.6, 4.1, 74, 140, G - 14, G - 4, 5, -30, 1.2); // dying fire
  add(3, 6.0, 6.8, 183, 190, 84, 88, -8, -14, 0.8); // faint breath, carried across the loop point
  return out;
})();
