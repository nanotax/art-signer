// A fingerprint of how a picture looks: 255 bits that stay nearly the same when the picture is
// resized, re-saved, lightened or darkened, or printed and scanned. Pure maths; no browser needed.
export const METHOD = "dct-255/1";
export const PLATE = 128;    // Every picture is first reduced to a PLATE x PLATE grey square.
const SIDE = 32;             // The fingerprint is taken from a SIDE x SIDE view of the plate.
const KEEP = 16;             // Low frequencies kept from each direction (KEEP * KEEP - 1 = 255 bits).
export const BITS = KEEP * KEEP - 1;
// Copies of the same artwork differ in a few bits; different artworks differ in about half of them.
// The limit is set from tests on real drawings (see tests/fingerprint.test.mjs).
export const LIMIT = 50;

const COS = Array.from({ length: KEEP }, (_, u) => Float64Array.from({ length: SIDE }, (_, x) => Math.cos(((2 * x + 1) * u * Math.PI) / (2 * SIDE))));

function bitsOf(grey) {
  // 2-D DCT, lowest KEEP x KEEP frequencies only: rows first, then columns.
  const rows = new Float64Array(SIDE * KEEP);
  for (let y = 0; y < SIDE; y++) for (let u = 0; u < KEEP; u++) {
    let sum = 0;
    for (let x = 0; x < SIDE; x++) sum += grey[y * SIDE + x] * COS[u][x];
    rows[y * KEEP + u] = sum;
  }
  const waves = new Float64Array(BITS);
  for (let v = 0, at = 0; v < KEEP; v++) for (let u = 0; u < KEEP; u++) {
    if (!u && !v) continue; // Overall brightness says nothing about the picture.
    let sum = 0;
    for (let y = 0; y < SIDE; y++) sum += rows[y * KEEP + u] * COS[v][y];
    waves[at++] = sum;
  }
  const middle = Float64Array.from(waves).sort()[BITS >> 1];
  const out = new Uint8Array(32);
  for (let bit = 0; bit < BITS; bit++) if (waves[bit] > middle) out[bit >> 3] |= 128 >> (bit & 7);
  return out;
}
const toHex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (hex) => Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));
const ONES = Uint8Array.from({ length: 256 }, (_, n) => n.toString(2).replace(/0/g, "").length);
function apart(a, b) {
  let bits = 0;
  for (let at = 0; at < 32; at++) bits += ONES[a[at] ^ b[at]];
  return bits;
}
// How many of the 255 bits differ between two fingerprints (64 hex characters each).
export const distance = (a, b) => apart(fromHex(a), fromHex(b));

// Reduce width x height RGBA pixels (as from a canvas) to the grey plate, averaging every area.
export function plate(rgba, width, height) {
  const sum = new Float64Array(PLATE * PLATE), count = new Float64Array(PLATE * PLATE);
  for (let y = 0; y < height; y++) {
    const row = Math.min(PLATE - 1, Math.floor((y * PLATE) / height)) * PLATE;
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4, cell = row + Math.min(PLATE - 1, Math.floor((x * PLATE) / width));
      const alpha = rgba[at + 3] / 255;
      // Transparent areas count as white paper.
      sum[cell] += (0.299 * rgba[at] + 0.587 * rgba[at + 1] + 0.114 * rgba[at + 2]) * alpha + 255 * (1 - alpha);
      count[cell]++;
    }
  }
  // Pictures smaller than the plate leave gaps; fill each from the nearest pixel.
  const out = new Float64Array(PLATE * PLATE);
  for (let y = 0; y < PLATE; y++) for (let x = 0; x < PLATE; x++) {
    const cell = y * PLATE + x;
    if (count[cell]) out[cell] = sum[cell] / count[cell];
    else {
      const at = (Math.min(height - 1, Math.floor(((y + 0.5) * height) / PLATE)) * width + Math.min(width - 1, Math.floor(((x + 0.5) * width) / PLATE))) * 4;
      out[cell] = 0.299 * rgba[at] + 0.587 * rgba[at + 1] + 0.114 * rgba[at + 2];
    }
  }
  return out;
}

// A SIDE x SIDE view of part of the plate. `scale` 1 is the whole plate, below 1 a smaller window;
// `x`, `y` move the window's centre (as a share of the plate); `angle` is in degrees; `turns` are
// quarter turns. With all at their defaults each cell is the exact average of 4 x 4 plate cells.
function view(grey, { scale = 1, x = 0, y = 0, angle = 0, turns = 0 } = {}) {
  const out = new Float64Array(SIDE * SIDE), rad = ((angle + 90 * turns) * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  const step = (PLATE / (SIDE * 4)) * scale, half = (SIDE * 4 - 1) / 2, cx = (PLATE - 1) / 2 + x * PLATE, cy = (PLATE - 1) / 2 + y * PLATE;
  for (let row = 0; row < SIDE; row++) for (let col = 0; col < SIDE; col++) {
    let sum = 0;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      const u = (col * 4 + i - half) * step, v = (row * 4 + j - half) * step;
      // Points beyond the edge take the edge's value.
      const px = Math.min(PLATE - 1, Math.max(0, cx + u * cos - v * sin)), py = Math.min(PLATE - 1, Math.max(0, cy + u * sin + v * cos));
      const x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(PLATE - 1, x0 + 1), y1 = Math.min(PLATE - 1, y0 + 1), fx = px - x0, fy = py - y0;
      sum += (grey[y0 * PLATE + x0] * (1 - fx) + grey[y0 * PLATE + x1] * fx) * (1 - fy) + (grey[y1 * PLATE + x0] * (1 - fx) + grey[y1 * PLATE + x1] * fx) * fy;
    }
    out[row * SIDE + col] = sum / 16;
  }
  return out;
}

// The fingerprint of a whole picture, from its plate. Returns 64 hex characters.
export const fingerprint = (grey) => toHex(bitsOf(view(grey)));

// Find which signed fingerprint a picture matches, if any. A copy may be turned, have a border, be
// cropped a little or sit slightly crooked on a scanner, so nearby framings are tried too.
// Returns { index, distance, matches } for the closest fingerprint.
export function closest(grey, fingerprints) {
  const known = fingerprints.map(fromHex);
  let best = { index: -1, distance: Infinity };
  if (!known.length) return { ...best, matches: false };
  const tried = [];
  const attempt = (framing) => {
    const mine = bitsOf(view(grey, framing));
    let nearest = Infinity, index = -1;
    known.forEach((theirs, at) => {
      const bits = apart(mine, theirs);
      if (bits < nearest) nearest = bits, index = at;
    });
    tried.push({ framing, distance: nearest });
    if (nearest < best.distance) best = { index, distance: nearest };
  };
  const range = (from, to, by) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, n) => from + n * by);
  for (let turns = 0; turns < 4; turns++) attempt({ turns });
  if (best.distance > 8) {
    // Coarse pass, then a finer one around the most promising framings.
    for (let turns = 0; turns < 4; turns++) for (const scale of [0.8, 0.86, 0.92, 0.98, 1.04, 1.1]) for (const x of [-0.05, 0, 0.05]) for (const y of [-0.05, 0, 0.05]) attempt({ turns, scale, x, y });
    const promising = [...tried].sort((a, b) => a.distance - b.distance).slice(0, 3).map((entry) => entry.framing);
    for (const from of promising) {
      const base = { scale: 1, x: 0, y: 0, ...from };
      for (const scale of range(-0.03, 0.03, 0.015)) for (const x of range(-0.03, 0.03, 0.015)) for (const y of range(-0.03, 0.03, 0.015)) for (const angle of [-2, -1, 0, 1, 2]) {
        attempt({ turns: base.turns, scale: base.scale + scale, x: base.x + x, y: base.y + y, angle });
      }
    }
  }
  return { ...best, matches: best.distance <= LIMIT };
}
