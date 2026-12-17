// Spritesheet layout. Every sheet is a regular grid: frame i of a clip sits at
// column (start + i) % cols, row floor((start + i) / cols).
// `ax, ay` is the anchor inside a cell: the point placed at the stage position.
export const SHEETS = {
  knight: { file: 'knight.png', w: 128, h: 128, cols: 8, ax: 56, ay: 118 }, // anchor: ground, between the feet
  dragon: { file: 'dragon.png', w: 240, h: 240, cols: 8, ax: 120, ay: 230 }, // anchor: ground, under the body
  fire: { file: 'fx-fire.png', w: 224, h: 120, cols: 5, ax: 210, ay: 18 }, // anchor: dragon's mouth
  slash: { file: 'fx-slash.png', w: 128, h: 128, cols: 6, ax: 56, ay: 118 }, // same cell and anchor as the knight
  impact: { file: 'fx-impact.png', w: 96, h: 96, cols: 8, ax: 48, ay: 48 },
  dust: { file: 'fx-dust.png', w: 112, h: 40, cols: 8, ax: 56, ay: 36 },
  ember: { file: 'fx-ember.png', w: 8, h: 8, cols: 8, ax: 3, ay: 3 },
};

// `fps` is only the default used by controller.play(); the battle sets its own timing.
export const CLIPS = {
  knight: {
    idle: { start: 0, count: 8, fps: 8, loop: true },
    cape: { start: 8, count: 8, fps: 10, loop: true },
    dodge: { start: 16, count: 8, fps: 11 },
    jump: { start: 24, count: 8, fps: 12 },
    attack: { start: 32, count: 8, fps: 14 },
    land: { start: 40, count: 8, fps: 12 },
  },
  dragon: {
    idle: { start: 0, count: 8, fps: 8, loop: true },
    wings: { start: 8, count: 8, fps: 10, loop: true },
    head: { start: 16, count: 8, fps: 10 },
    fire: { start: 24, count: 8, fps: 12 },
    hit: { start: 32, count: 8, fps: 12 },
    recover: { start: 40, count: 8, fps: 11 },
  },
};
