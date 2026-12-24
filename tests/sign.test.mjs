import { test } from "node:test";
import assert from "node:assert/strict";
import { createKey, lockKey, unlockKey, signRecord, verifyRecord, makeList, readSignatures, canonical, shortId, bytes, base64 } from "../lib/sign.js";

const image = { sha256: "ab".repeat(32), width: 3000, height: 4000, method: "dct-255/1", fingerprint: "0f".repeat(32) };
const key = createKey("Test Artist");
const record = signRecord(key, { title: "Horn", year: "2015", edition: "3/50" }, image, "2026-12-24T12:00:00.000Z");
const copy = (value) => JSON.parse(JSON.stringify(value));

test("a signed record verifies and names its key", () => {
  const signer = verifyRecord(copy(record));
  assert.equal(signer.name, "Test Artist");
  assert.equal(signer.id, key.public.id);
  assert.match(shortId(signer.id), /^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/);
  assert.equal(bytes(record.signature.mlDsa65).length, 3309);
  assert.equal(bytes(record.signature.ed25519).length, 64);
  assert.deepEqual(record.work, { artist: "Test Artist", title: "Horn", year: "2015", edition: "3/50" });
});

test("any change to what was signed is caught", () => {
  for (const change of [
    (r) => (r.work.title = "Horn II"), (r) => (r.work.artist = "Someone Else"), (r) => (r.work.edition = "4/50"),
    (r) => (r.image.fingerprint = "0e" + r.image.fingerprint.slice(2)), (r) => (r.image.sha256 = "cd".repeat(32)),
    (r) => (r.signedAt = "2020-01-01T00:00:00.000Z"), (r) => (r.key.name = "Someone Else") && (r.work.note = "x"),
  ]) {
    const changed = copy(record);
    change(changed);
    assert.throws(() => verifyRecord(changed), /changed|not valid/);
  }
});

test("both signatures are needed: breaking or swapping either one fails", () => {
  const other = signRecord(createKey("Test Artist"), { title: "Horn", year: "2015", edition: "3/50" }, image, record.signedAt);
  for (const part of ["mlDsa65", "ed25519"]) {
    const flipped = copy(record), raw = bytes(record.signature[part]);
    raw[5] ^= 1;
    flipped.signature[part] = base64(raw);
    assert.throws(() => verifyRecord(flipped), /not valid/, `${part} flipped`);
    const swapped = copy(record);
    swapped.signature[part] = other.signature[part];
    assert.throws(() => verifyRecord(swapped), /not valid/, `${part} from another key`);
    // Replacing one public key changes the key id, which is part of what was signed.
    const rekeyed = copy(record);
    rekeyed.key[part] = other.key[part];
    assert.throws(() => verifyRecord(rekeyed), /does not match its id/, `${part} key replaced`);
  }
});

test("another artist cannot claim a record by re-labelling it", () => {
  const thief = createKey("Thief"), stolen = copy(record);
  stolen.key = { ...thief.public };
  assert.throws(() => verifyRecord(stolen), /changed|not valid/);
});

test("the key file opens only with its passphrase", async () => {
  const file = await lockKey(key, "correct horse battery");
  assert.equal(file.id, key.public.id);
  assert.ok(!JSON.stringify(file).includes(base64(key.seeds.ed25519)));
  const opened = await unlockKey(copy(file), "correct horse battery");
  assert.deepEqual(opened.public, key.public);
  assert.doesNotThrow(() => verifyRecord(signRecord(opened, { title: "Again" }, image)));
  await assert.rejects(unlockKey(copy(file), "wrong passphrase"), /wrong passphrase/);
  await assert.rejects(lockKey(key, "short"), /at least 8/);
  await assert.rejects(unlockKey({ format: "something-else" }, "correct horse battery"), /not an Art Signer key/);
});

test("a published list stores the key once and keeps only its own valid records", () => {
  const second = signRecord(key, { title: "Skin" }, { ...image, fingerprint: "f0".repeat(32) });
  const foreign = signRecord(createKey("Other"), { title: "Not mine" }, image);
  const list = copy(makeList(key.public, [record, second, record, foreign]));
  assert.equal(list.records.length, 2);
  assert.deepEqual(list.records[0].key, { id: key.public.id });
  const { good, bad } = readSignatures(list);
  assert.deepEqual(good.map((r) => r.work.title), ["Horn", "Skin"]);
  assert.equal(good[0].key.name, "Test Artist");
  assert.equal(bad.length, 0);

  list.records[1].work.title = "Skin (forged)";
  const again = readSignatures(list);
  assert.deepEqual(again.good.map((r) => r.work.title), ["Horn"]);
  assert.equal(again.bad[0].title, "Skin (forged)");
  // A single signature file reads the same way.
  assert.equal(readSignatures(copy(record)).good[0].id, record.id);
  assert.throws(() => readSignatures({ hello: 1 }), /no art signatures/);
});

test("canonical JSON ignores key order and missing values", () => {
  assert.equal(canonical({ b: 1, a: [2, { d: 3, c: undefined }] }), canonical({ a: [2, { d: 3 }], b: 1 }));
  assert.equal(canonical({ b: 1, a: "x" }), '{"a":"x","b":1}');
});
