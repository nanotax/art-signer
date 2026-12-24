// Keys, signed records and published lists. Runs in browsers and in Node; no image code here.
// Every record carries two signatures over the same bytes, ML-DSA-65 (post-quantum, FIPS 204) and
// Ed25519 (classical), and counts only if both are right.
import { ml_dsa65 } from "../vendor/noble/post-quantum/ml-dsa.js";
import { ed25519 } from "../vendor/noble/curves/ed25519.js";
import { sha256 } from "../vendor/noble/hashes/sha2.js";

export const RECORD = "art-signature/1";
export const LIST = "art-signatures/1";
export const KEY = "art-signer-key/1";
const KDF_ROUNDS = 600000;

const text = (value) => new TextEncoder().encode(value);
export const hex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
export const base64 = (bytes) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
export function bytes(encoded, length) {
  let out;
  try {
    out = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  } catch {
    throw new Error("damaged data");
  }
  if (length && out.length !== length) throw new Error("damaged data");
  return out;
}
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) out.set(part, at), (at += part.length);
  return out;
};

// JSON with object keys in a fixed order, so the same record always gives the same bytes.
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// A key's id is the hash of both public keys: neither half can be swapped without changing it.
export function keyId(mlDsa65, ed) {
  return hex(sha256(join(text(KEY), bytes(mlDsa65, 1952), bytes(ed, 32))));
}
// Short form for people to compare by eye: XXXX-XXXX-XXXX-XXXX.
export const shortId = (id) => id.slice(0, 16).toUpperCase().match(/.{4}/g).join("-");

function keyFrom(name, seedMl, seedEd) {
  const mlDsa65 = base64(ml_dsa65.keygen(seedMl).publicKey), ed = base64(ed25519.getPublicKey(seedEd));
  return { name, seeds: { mlDsa65: seedMl, ed25519: seedEd }, public: { name, id: keyId(mlDsa65, ed), mlDsa65, ed25519: ed } };
}
export function createKey(name) {
  if (!String(name || "").trim()) throw new Error("the key needs the artist's name");
  const random = (size) => crypto.getRandomValues(new Uint8Array(size));
  return keyFrom(String(name).trim(), random(32), random(32));
}

async function wrapping(passphrase, salt) {
  if (String(passphrase || "").length < 8) throw new Error("the passphrase needs at least 8 characters");
  const material = await crypto.subtle.importKey("raw", text(passphrase.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: KDF_ROUNDS }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
// The key file: public half readable, private half locked with the passphrase (PBKDF2 + AES-256-GCM).
export async function lockKey(key, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const secret = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text(key.public.id) }, await wrapping(passphrase, salt), join(key.seeds.mlDsa65, key.seeds.ed25519));
  return { format: KEY, ...key.public, locked: { kdf: "PBKDF2-SHA256", rounds: KDF_ROUNDS, cipher: "AES-256-GCM", salt: base64(salt), iv: base64(iv), secret: base64(new Uint8Array(secret)) } };
}
export async function unlockKey(file, passphrase) {
  if (file?.format !== KEY || !file.locked) throw new Error("this is not an Art Signer key file");
  if (file.locked.kdf !== "PBKDF2-SHA256" || file.locked.cipher !== "AES-256-GCM" || file.locked.rounds !== KDF_ROUNDS) throw new Error("this key file was made by a newer version");
  let seeds;
  try {
    seeds = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(file.locked.iv, 12), additionalData: text(file.id) }, await wrapping(passphrase, bytes(file.locked.salt, 16)), bytes(file.locked.secret)));
  } catch (error) {
    throw new Error(/passphrase needs/.test(error.message) ? error.message : "wrong passphrase, or the key file is damaged");
  }
  const key = keyFrom(file.name, seeds.slice(0, 32), seeds.slice(32, 64));
  if (key.public.id !== file.id) throw new Error("the key file is damaged");
  return key;
}

const clean = (value, limit = 300) => String(value ?? "").trim().slice(0, limit);
function message(record) {
  const { work, image, signedAt } = record;
  return text(`${RECORD}\n${canonical({ work, image, signedAt, key: record.key.id })}`);
}
const CONTEXT = text(RECORD);

// `work`: { title, year, edition, note }. `image`: { sha256, width, height, fingerprint, method, preview }.
export function signRecord(key, work, image, signedAt = new Date().toISOString()) {
  if (!clean(work.title)) throw new Error("the artwork needs a title");
  if (!/^[0-9a-f]{64}$/.test(image.fingerprint || "") || !/^[0-9a-f]{64}$/.test(image.sha256 || "")) throw new Error("the picture was not read");
  const record = JSON.parse(JSON.stringify({
    format: RECORD,
    work: { artist: key.name, title: clean(work.title), year: clean(work.year, 20) || undefined, edition: clean(work.edition, 60) || undefined, note: clean(work.note) || undefined },
    image: { sha256: image.sha256, width: image.width, height: image.height, method: image.method, fingerprint: image.fingerprint, preview: image.preview || undefined },
    signedAt,
    key: { ...key.public },
  })); // The round trip drops the empty fields.
  const bytesToSign = message(record);
  record.id = hex(sha256(bytesToSign)).slice(0, 24);
  record.signature = {
    mlDsa65: base64(ml_dsa65.sign(bytesToSign, ml_dsa65.keygen(key.seeds.mlDsa65).secretKey, { context: CONTEXT })),
    ed25519: base64(ed25519.sign(bytesToSign, key.seeds.ed25519)),
  };
  return record;
}

// Returns the record's public key when both signatures are right; throws with the reason otherwise.
// In a published list the key is stored once, so pass it as `listKey`.
export function verifyRecord(record, listKey) {
  if (record?.format !== RECORD) throw new Error("this is not an art signature");
  const key = record.key?.mlDsa65 ? record.key : listKey;
  if (!key || !record.key || record.key.id !== key.id) throw new Error("the signature names a different key");
  if (keyId(key.mlDsa65, key.ed25519) !== key.id) throw new Error("the key does not match its id");
  if (!record.work?.title || !record.image?.fingerprint || !record.signature) throw new Error("the signature is incomplete");
  const signed = message(record);
  if (record.id !== hex(sha256(signed)).slice(0, 24)) throw new Error("the record was changed after signing");
  let quantumSafe = false, classical = false;
  try {
    quantumSafe = ml_dsa65.verify(bytes(record.signature.mlDsa65, 3309), signed, bytes(key.mlDsa65), { context: CONTEXT });
    classical = ed25519.verify(bytes(record.signature.ed25519, 64), signed, bytes(key.ed25519));
  } catch {}
  if (!quantumSafe || !classical) throw new Error("the signature is not valid: the record was changed or was not signed by this key");
  return { name: key.name, id: key.id, mlDsa65: key.mlDsa65, ed25519: key.ed25519 };
}

// A published list: one key, many records. Records are stored without the repeated public key.
export function makeList(publicKey, records) {
  const seen = new Set();
  const kept = records.filter((record) => record.key.id === publicKey.id && !seen.has(record.id) && seen.add(record.id));
  return { format: LIST, key: { name: publicKey.name, id: publicKey.id, mlDsa65: publicKey.mlDsa65, ed25519: publicKey.ed25519 }, records: kept.map((record) => ({ ...record, key: { id: record.key.id } })) };
}

// Accepts a published list or a single signature file; returns full, verified records plus those that failed.
export function readSignatures(data) {
  const entries = data?.format === LIST ? (data.records || []).map((record) => [record, data.key]) : data?.format === RECORD ? [[data]] : null;
  if (!entries) throw new Error("this file holds no art signatures");
  const good = [], bad = [];
  for (const [record, listKey] of entries) {
    try {
      good.push({ ...record, key: verifyRecord(record, listKey) });
    } catch (error) {
      bad.push({ title: record?.work?.title || "untitled", reason: error.message });
    }
  }
  return { good, bad };
}
