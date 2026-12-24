import { test } from "node:test";
import assert from "node:assert/strict";
import { qr } from "../lib/qr.js";

const rows = (grid) => grid.map((row) => row.map((cell) => (cell ? "#" : ".")).join(""));

test("size follows the length of the text", () => {
  assert.equal(qr("hi").length, 21);
  assert.equal(qr("https://www.vladart.com/tools/art-signer/#id=6a34e5a022262993a97f04fe").length, 37);
  assert.equal(qr("x".repeat(180)).length, 53);
  assert.throws(() => qr("x".repeat(181)), /too long/);
  for (const grid of [qr("hi"), qr("x".repeat(180))]) assert.ok(grid.every((row) => row.length === grid.length));
});

test("corner, timing and dark-module patterns are in place for every mask", () => {
  for (let mask = 0; mask < 8; mask++) {
    const grid = rows(qr("art signer", mask)), size = grid.length;
    for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      assert.deepEqual(grid.slice(y, y + 7).map((row) => row.slice(x, x + 7)), ["#######", "#.....#", "#.###.#", "#.###.#", "#.###.#", "#.....#", "#######"]);
    }
    assert.equal(grid[6].slice(8, size - 8), "#.#.#");
    assert.equal(grid[size - 8][8], "#");
  }
});

// This grid was read back as "hi" by OpenCV's QR reader; the test keeps it from changing by accident.
test("a known code stays the same", () => {
  assert.deepEqual(rows(qr("hi")), [
    "#######..####.#######", "#.....#..##.#.#.....#", "#.###.#.##.##.#.###.#", "#.###.#.##..#.#.###.#", "#.###.#.#..##.#.###.#", "#.....#.##..#.#.....#", "#######.#.#.#.#######",
    "........#.###........", "#.#####.....#.#####..", ".###.#.#..#.#..#....#", "..##..##.#.#.#..####.", "###.#....#.....##.#..", "###.#.#....#.#..#.#.#",
    "........#..####..#..#", "#######...#.#.##...#.", "#.....#.#######..#..#", "#.###.#.#...#..#..#..", "#.###.#.###.#..#..#..", "#.###.#.#..#.#..###..", "#.....#..##....##.#..", "#######.#.##.#..####.",
  ]);
});

test("different text or mask gives a different code", () => {
  assert.notDeepEqual(qr("hi"), qr("ho"));
  assert.notDeepEqual(qr("hi", 0), qr("hi", 1));
});
