import { test } from "node:test";
import assert from "node:assert/strict";
import { fingerprint, distance, plate, closest, LIMIT, BITS } from "../lib/fingerprint.js";

// Made-up "drawings": soft blobs and strokes on paper, the same for a given seed at any size.
function drawing(seed, width, height, { border = 0, shift = [0, 0], gain = 1, lift = 0, noise = 0, turned = false } = {}) {
  let state = seed * 7919 + 1;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const blobs = Array.from({ length: 14 }, () => ({ x: random(), y: random(), r: 0.04 + random() * 0.2, ink: 60 + random() * 180, long: 0.3 + random() * 3 }));
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
    let u = (px + 0.5) / width, v = (py + 0.5) / height;
    if (turned) [u, v] = [v, 1 - u];
    // With a border the drawing fills only the middle; outside it is white paper.
    u = (u - border - shift[0]) / (1 - 2 * border), v = (v - border - shift[1]) / (1 - 2 * border);
    let level = 235;
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) for (const blob of blobs) level -= blob.ink * Math.exp(-(((u - blob.x) * blob.long) ** 2 + (v - blob.y) ** 2) / blob.r ** 2);
    else level = 255;
    const value = Math.max(0, level) * gain + lift + noise * (random() - 0.5);
    rgba.set([value, value * 0.97, value * 0.9, 255], (py * width + px) * 4);
  }
  return plate(rgba, width, height);
}
const signed = [1, 2, 3, 4, 5, 6].map((seed) => fingerprint(drawing(seed, 400, 520)));

test("different drawings have very different fingerprints", () => {
  for (let a = 0; a < signed.length; a++) for (let b = a + 1; b < signed.length; b++) {
    assert.ok(distance(signed[a], signed[b]) > LIMIT * 1.5, `${a} vs ${b}: ${distance(signed[a], signed[b])}`);
  }
  assert.equal(BITS, 255);
  assert.equal(distance(signed[0], signed[0]), 0);
});

test("resized, darker, lighter and noisy copies keep the fingerprint", () => {
  for (const [name, copy] of Object.entries({
    small: drawing(1, 90, 117), large: drawing(1, 900, 1170), squashed: drawing(1, 500, 500),
    dark: drawing(1, 400, 520, { gain: 0.6, lift: 10 }), washed: drawing(1, 400, 520, { gain: 0.7, lift: 70 }), noisy: drawing(1, 400, 520, { noise: 40 }),
  })) assert.ok(distance(signed[0], fingerprint(copy)) <= 20, `${name}: ${distance(signed[0], fingerprint(copy))}`);
});

test("copies with a border, off-centre or turned sideways are still found", () => {
  for (const [name, options] of Object.entries({
    "border 4%": { border: 0.04 }, "border 9%": { border: 0.09 }, "border 6%, off-centre": { border: 0.06, shift: [0.02, -0.015] },
    "turned": { turned: true }, "turned with border": { turned: true, border: 0.05 },
  })) {
    const copy = options.turned ? drawing(3, 520, 400, options) : drawing(3, 400, 520, options);
    const found = closest(copy, signed);
    assert.ok(found.matches && found.index === 2, `${name}: index ${found.index}, distance ${found.distance}`);
  }
});

test("an unsigned drawing matches nothing, even after trying every framing", () => {
  for (const seed of [11, 12, 13]) {
    const found = closest(drawing(seed, 400, 520, { border: 0.03 }), signed);
    assert.equal(found.matches, false, `seed ${seed}: distance ${found.distance}`);
    assert.ok(found.distance > LIMIT + 15, `seed ${seed}: distance ${found.distance}`);
  }
  assert.equal(closest(drawing(1, 100, 100), []).matches, false);
});
