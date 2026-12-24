// A small QR code maker: byte mode, error correction level M, versions 1 to 9 (up to 180 bytes).
// qr(text) returns a square grid of booleans (true = dark), without the quiet zone.
// A second argument forces one of the eight masks (for tests); normally the most readable is chosen.

// Per version: [error-correction bytes per block, [data bytes per block, ...]].
const BLOCKS = [null, [10, [16]], [16, [28]], [26, [44]], [18, [32, 32]], [24, [43, 43]], [16, [27, 27, 27, 27]], [18, [31, 31, 31, 31]], [22, [38, 38, 39, 39]], [22, [36, 36, 36, 37, 37]]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46]];

// Arithmetic in GF(256) for the Reed-Solomon error-correction bytes.
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let power = 0, value = 1; power < 255; power++, value = (value << 1) ^ (value & 128 ? 0x11d : 0)) EXP[power] = EXP[power + 255] = value, (LOG[value] = power);
function correction(data, count) {
  let generator = [1];
  for (let power = 0; power < count; power++) {
    const next = new Array(generator.length + 1).fill(0);
    generator.forEach((term, at) => {
      next[at] ^= term;
      next[at + 1] ^= term ? EXP[LOG[term] + power] : 0;
    });
    generator = next;
  }
  const rest = new Array(count).fill(0);
  for (const byte of data) {
    const lead = byte ^ rest.shift();
    rest.push(0);
    if (lead) generator.slice(1).forEach((term, at) => (rest[at] ^= term ? EXP[LOG[term] + LOG[lead]] : 0));
  }
  return rest;
}

// Remainder of value * 2^bits divided by the polynomial (for the format and version fields).
function bch(value, polynomial, bits) {
  let rest = value << bits;
  for (let top = 31 - Math.clz32(polynomial); 31 - Math.clz32(rest) >= top; ) rest ^= polynomial << (31 - Math.clz32(rest) - top);
  return (value << bits) | rest;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// How hard a grid is to read, by the standard's four rules; lower is better.
function penalty(grid) {
  const size = grid.length;
  let score = 0, dark = 0;
  for (let pass = 0; pass < 2; pass++) for (let a = 0; a < size; a++) {
    const line = Array.from({ length: size }, (_, b) => (pass ? grid[b][a] : grid[a][b]));
    for (let at = 0, run = 1; at < size; at++, run++) {
      if (at + 1 < size && line[at + 1] === line[at]) continue;
      if (run >= 5) score += run - 2;
      run = 0;
    }
    const bits = line.map((cell) => (cell ? "1" : "0")).join("");
    for (const pattern of ["10111010000", "00001011101"]) for (let at = bits.indexOf(pattern); at >= 0; at = bits.indexOf(pattern, at + 1)) score += 40;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (grid[y][x]) dark++;
    if (x + 1 < size && y + 1 < size && grid[y][x] === grid[y][x + 1] && grid[y][x] === grid[y + 1][x] && grid[y][x] === grid[y + 1][x + 1]) score += 3;
  }
  return score + Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
}

export function qr(text, onlyMask) {
  const bytes = [...new TextEncoder().encode(text)];
  const capacity = (version) => BLOCKS[version][1].reduce((sum, block) => sum + block, 0);
  // Mode (4 bits) + length (8 bits) + data + terminator must fit.
  const version = BLOCKS.findIndex((entry, at) => at && capacity(at) * 8 >= 12 + bytes.length * 8);
  if (version < 0) throw new Error("too long for a QR code");
  const [extra, shape] = BLOCKS[version], total = capacity(version), size = 17 + version * 4;

  // Data bytes: header, text, terminator, then padding.
  const bits = [];
  const push = (value, length) => {
    for (let at = length - 1; at >= 0; at--) bits.push((value >> at) & 1);
  };
  push(4, 4);
  push(bytes.length, 8);
  bytes.forEach((byte) => push(byte, 8));
  push(0, Math.min(4, total * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let at = 0; at < bits.length; at += 8) data.push(parseInt(bits.slice(at, at + 8).join(""), 2));
  for (let pad = 0; data.length < total; pad ^= 1) data.push(pad ? 17 : 236);

  // Split into blocks, add correction bytes, and interleave.
  const blocks = [];
  for (let at = 0, n = 0; n < shape.length; at += shape[n++]) {
    const block = data.slice(at, at + shape[n]);
    blocks.push({ data: block, extra: correction(block, extra) });
  }
  const stream = [];
  for (let at = 0; at < Math.max(...shape); at++) for (const block of blocks) if (at < block.data.length) stream.push(block.data[at]);
  for (let at = 0; at < extra; at++) for (const block of blocks) stream.push(block.extra[at]);

  // Fixed patterns. `fixed` marks cells that data must not use.
  const grid = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    grid[y][x] = dark;
    fixed[y][x] = true;
  };
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const ring = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
    }
  }
  for (const cy of ALIGN[version]) for (const cx of ALIGN[version]) {
    if (fixed[cy][cx]) continue; // Not on top of the corner patterns.
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  for (let at = 8; at < size - 8; at++) {
    if (!fixed[6][at]) set(at, 6, at % 2 === 0);
    if (!fixed[at][6]) set(6, at, at % 2 === 0);
  }
  set(8, size - 8, true);
  // Reserve the format cells (written per mask below) and write the version cells.
  const formatCells = [[], []];
  for (let at = 0; at < 15; at++) {
    formatCells[0].push(at < 6 ? [8, at] : at < 8 ? [8, at + 1] : at === 8 ? [7, 8] : [14 - at, 8]);
    formatCells[1].push(at < 8 ? [size - 1 - at, 8] : [8, size - 15 + at]);
  }
  formatCells.flat().forEach(([x, y]) => set(x, y, false));
  if (version >= 7) {
    const info = bch(version, 0x1f25, 12);
    for (let at = 0; at < 18; at++) {
      const dark = Boolean((info >> at) & 1), a = Math.floor(at / 3), b = size - 11 + (at % 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }

  // Data cells, in the standard's zigzag from the bottom right.
  const cells = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--; // Skip the timing column.
    for (let step = 0; step < size; step++) {
      const y = up ? size - 1 - step : step;
      for (const x of [right, right - 1]) if (!fixed[y][x]) cells.push([x, y]);
    }
  }
  cells.forEach(([x, y], at) => (grid[y][x] = at < stream.length * 8 && Boolean((stream[at >> 3] >> (7 - (at & 7))) & 1)));

  // Try every mask and keep the most readable.
  let best = null;
  MASKS.forEach((mask, number) => {
    if (onlyMask !== undefined && onlyMask !== number) return;
    const masked = grid.map((row) => [...row]);
    for (const [x, y] of cells) if (mask(x, y)) masked[y][x] = !masked[y][x];
    const format = bch(number, 0x537, 10) ^ 0x5412; // Level M is 00, so the field is just the mask number.
    for (const half of formatCells) half.forEach(([x, y], at) => (masked[y][x] = Boolean((format >> at) & 1)));
    const score = penalty(masked);
    if (!best || score < best.score) best = { score, grid: masked };
  });
  return best.grid;
}
