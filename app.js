import { createKey, lockKey, unlockKey, signRecord, makeList, readSignatures, shortId } from "./lib/sign.js";
import { closest } from "./lib/fingerprint.js";
import { openPicture, greyOf, describe } from "./lib/picture.js";

const $ = (id) => document.getElementById(id);
const say = (text) => ($("problem").textContent = text || "");
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}
const paint = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
const slug = (text) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "artwork";
function save(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" }));
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const readJson = async (file) => {
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error(`${file.name} is not a file made by Art Signer.`);
  }
};
function dropZone(zone, input, take) {
  input.addEventListener("change", () => {
    if (input.files[0]) take(input.files[0]);
    input.value = "";
  });
  for (const name of ["dragover", "dragleave", "drop"]) {
    zone.addEventListener(name, (event) => {
      event.preventDefault();
      zone.classList.toggle("over", name === "dragover");
      if (name === "drop" && event.dataTransfer.files[0]) take(event.dataTransfer.files[0]);
    });
  }
}
function show(image, bitmap, blob) {
  if (image.src) URL.revokeObjectURL(image.src);
  image.src = URL.createObjectURL(blob);
  return image.decode().catch(() => {});
}

// ---- Steps ---------------------------------------------------------------------------------
// One step is on screen at a time. The first letter of a step's id says which path it is on.
const PATHS = {
  a: [["a1", "Your signature"], ["a2", "Your artwork"], ["a3", "Sign"], ["a4", "Share"]],
  c: [["c1", "The picture"], ["c2", "The artist"], ["c3", "Result"]],
};
function go(step) {
  say();
  for (const section of document.querySelectorAll(".step")) section.hidden = section.id !== step;
  const path = PATHS[step[0]] || [], at = path.findIndex(([id]) => id === step);
  $("steps").hidden = $("restart").hidden = !path.length;
  $("steps").replaceChildren(...path.map(([, name], index) =>
    el("li", { className: index < at ? "past" : index === at ? "now" : "", textContent: name, ariaCurrent: index === at ? "step" : null }, "")));
  [...$("steps").children].forEach((item, index) => (item.dataset.n = index + 1));
  if (step === "a1") showKey();
  if (step === "c3") showPick();
  window.scrollTo(0, 0);
}
for (const button of document.querySelectorAll("[data-go]")) button.addEventListener("click", () => go(button.dataset.go));
$("restart").addEventListener("click", () => go("home"));
$("startSign").addEventListener("click", () => go(signing.key ? "a2" : "a1"));
$("startCheck").addEventListener("click", () => go("c1"));

// ---- Check a picture -----------------------------------------------------------------------
const checking = { file: null, bitmap: null, sha256: "", pick: null, run: 0 };
const sources = []; // { label, where, key, records, bad }
let wanted = null;  // A record id from a link or QR code.

function listSources() {
  $("sources").replaceChildren(...sources.map((source, index) => el("li", {},
    el("span", {}, el("strong", { textContent: source.key ? source.key.name : "Signatures" }),
      ` · ${source.records.length} signed ${source.records.length === 1 ? "artwork" : "artworks"} · ${source.where}`,
      source.bad.length ? el("span", { className: "bad", textContent: ` · ${source.bad.length} not genuine (ignored)` }) : null),
    el("button", { type: "button", textContent: "✕", ariaLabel: `Remove ${source.label}`, onclick: () => {
      sources.splice(index, 1);
      listSources();
      check();
    } }))));
  $("checkGo").disabled = !sources.length || !checking.bitmap;
}
function addSource(data, label, where) {
  const { good, bad } = readSignatures(data);
  if (!good.length && !bad.length) throw new Error("There are no signatures in that file yet.");
  const at = sources.findIndex((source) => source.label === label);
  const source = { label, where, key: good[0]?.key || null, records: good, bad };
  if (at >= 0) sources[at] = source; else sources.push(source);
  listSources();
}
// With a picture and a list, the result is next; with only a list from a link, the picture is.
const afterList = () => check().then(() => checking.bitmap ? go("c3") : wanted ? go("c1") : null);
async function loadList(address) {
  say();
  let url;
  try {
    url = new URL(address, location.href);
  } catch {
    return say("That does not look like a web address.");
  }
  if (url.protocol !== "https:" && url.origin !== location.origin) return say("The address must start with https://");
  try {
    const response = await fetch(url, { cache: "no-cache", credentials: "omit" });
    if (!response.ok) throw new Error(`the site answered ${response.status}`);
    addSource(await response.json(), url.href, `published at ${url.host}`);
    const lists = JSON.parse(localStorage.getItem("art-signer-lists") || "[]").filter((item) => item !== url.href);
    localStorage.setItem("art-signer-lists", JSON.stringify([url.href, ...lists].slice(0, 5)));
    await afterList();
  } catch (error) {
    say(`Could not get the signatures from that address (${error.message}). Check the address, or ask the artist for the file instead.`);
  }
}
$("listLoad").addEventListener("click", () => $("listUrl").value.trim() && loadList($("listUrl").value.trim()));
$("listUrl").addEventListener("keydown", (event) => event.key === "Enter" && $("listLoad").click());
$("listFile").addEventListener("change", async () => {
  say();
  for (const file of $("listFile").files) {
    try {
      addSource(await readJson(file), file.name, "from a file you opened");
    } catch (error) {
      say(/^There are no|is not a file/.test(error.message) ? error.message : "That file holds no signatures. Ask the artist for their signatures.json file.");
    }
  }
  $("listFile").value = "";
  if (sources.length) await afterList();
});
$("checkGo").addEventListener("click", () => go("c3"));

function showPick() {
  const { pick } = checking, image = $("checkImage");
  $("checkPick").hidden = $("checkWhole").hidden = !pick;
  if (pick) Object.assign($("checkPick").style, { left: `${pick.x * image.offsetWidth}px`, top: `${pick.y * image.offsetHeight}px`, width: `${pick.w * image.offsetWidth}px`, height: `${pick.h * image.offsetHeight}px` });
}
async function takeCheck(file) {
  say();
  try {
    checking.bitmap = await openPicture(file);
  } catch (error) {
    return say(error.message);
  }
  Object.assign(checking, { file, pick: null, sha256: "" });
  await show($("checkImage"), checking.bitmap, file);
  listSources();
  go(sources.length ? "c3" : "c2");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  checking.sha256 = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  await check();
}
dropZone($("checkDrop"), $("checkFile"), takeCheck);
dropZone($("checkStage"), $("checkFile"), takeCheck);
$("checkAnother").addEventListener("click", () => go("c1"));
$("checkWhole").addEventListener("click", () => {
  checking.pick = null;
  showPick();
  check();
});
{
  let from = null;
  const at = (event) => {
    const box = $("checkImage").getBoundingClientRect(), clamp = (n) => Math.min(1, Math.max(0, n));
    return { x: clamp((event.clientX - box.left) / box.width), y: clamp((event.clientY - box.top) / box.height) };
  };
  const frame = $("checkFrame");
  frame.addEventListener("pointerdown", (event) => {
    from = at(event);
    frame.setPointerCapture(event.pointerId);
  });
  frame.addEventListener("pointermove", (event) => {
    if (!from) return;
    const to = at(event);
    checking.pick = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
    showPick();
  });
  const end = () => {
    if (!from) return;
    from = null;
    if (checking.pick && (checking.pick.w < 0.05 || checking.pick.h < 0.05)) checking.pick = null;
    showPick();
    check();
  };
  frame.addEventListener("pointerup", end);
  frame.addEventListener("pointercancel", end);
  window.addEventListener("resize", showPick);
}

const when = (iso) => new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
function card(kind, title, lines, entry, box = $("result")) {
  const { record, source } = entry || {};
  const facts = record && [
    ["Artist", record.work.artist], ["Title", record.work.title], ["Year", record.work.year], ["Edition", record.work.edition], ["Note", record.work.note],
    ["Signed on", when(record.signedAt)], ["Signature number", shortId(record.key.id)], ["Signatures", source.where],
  ].filter(([, value]) => value);
  box.className = `result ${kind}`;
  box.replaceChildren(...[el("h3", { textContent: title }), ...lines.map((line) => el("p", { textContent: line })),
    record ? el("div", { className: "work" },
      record.image.preview?.startsWith("data:image/jpeg;base64,") ? el("img", { src: record.image.preview, alt: "The artwork as it was signed" }) : el("span"),
      el("dl", {}, ...facts.flatMap(([name, value]) => [el("dt", { textContent: name }), el("dd", { textContent: value })]))) : null,
    record && source.where.startsWith("from a file") ? el("p", { className: "note", textContent: "These signatures came from a file, so make sure it is really from the artist: the signature number above should be the one the artist shows on their website or profile." }) : null].filter(Boolean));
}
async function check() {
  const run = ++checking.run;
  const all = sources.flatMap((source) => source.records.map((record) => ({ record, source })));
  const asked = wanted && all.find((entry) => entry.record.id === wanted);
  $("linked").hidden = !asked;
  if (asked) card("yes", "This artwork is signed", ["The artist signed the artwork below. To compare your copy with it, choose a picture, photo or scan of your copy."], asked, $("linked"));
  if (!checking.bitmap) return;
  if (!all.length) return card("", "Whose signatures?", ["Choose “Change the artist” and add the artist's signatures."]);
  card("", "Checking…", []);
  await paint();
  const exact = !checking.pick && all.find((entry) => entry.record.image.sha256 === checking.sha256);
  if (run !== checking.run) return;
  if (exact) return card("yes", "Yes: this is the artist's original file", ["It is exactly the file the artist signed, unchanged."], exact);
  const found = closest(greyOf(checking.bitmap, checking.pick || undefined), all.map((entry) => entry.record.image.fingerprint));
  if (run !== checking.run) return;
  if (found.matches) {
    const strength = found.distance <= 16 ? "a very close" : found.distance <= 32 ? "a close" : "a fairly close";
    return card("yes", "Yes: the artist signed this artwork", [`This picture is ${strength} match to the signed artwork below. It is a copy (resized, re-saved, printed or scanned), not the artist's original file.`], all[found.index]);
  }
  card("no", "No match found", [`None of this artist's ${all.length} signed ${all.length === 1 ? "artwork looks" : "artworks look"} like this picture.`,
    checking.pick ? "Try marking the artwork's edges more exactly." : "If this is a photo or scan with a margin around the artwork, drag across the picture below to mark just the artwork."]);
}

// ---- Sign my art ---------------------------------------------------------------------------
// The signing code's own messages say "key" and "passphrase"; the page says it the artist's way.
const plain = (text) => (text.replace(/passphrase/gi, "secret phrase").replace(/the key file/gi, "the signature file").replace(/\bkey\b/gi, "signature")
  .replace(/^./, (first) => first.toUpperCase()) + ".").replace(/\.\.$/, ".");
const signing = { key: null, file: null, bitmap: null, records: [], mode: "create", pending: null };

function showKey() {
  const saved = !$("keySaved").hidden;
  $("keyOpen").hidden = !signing.key || saved;
  $("keyChoice").hidden = Boolean(signing.key) || !$("keyForm").hidden;
  if (signing.key) {
    $("keyOwner").textContent = signing.key.name;
    $("keyShort").textContent = shortId(signing.key.public.id);
  }
  ready();
}
function keyForm(mode, file) {
  Object.assign(signing, { mode, pending: file || null });
  $("keyForm").hidden = false;
  $("keyChoice").hidden = true;
  $("keyNameLabel").hidden = $("keyPass2Label").hidden = mode === "open";
  $("keyGo").textContent = mode === "open" ? "Open my signature" : "Create my signature";
  $("keyPassText").textContent = mode === "open" ? "Your secret phrase" : "Choose a secret phrase (8 characters or more)";
  $("keyHelp").textContent = mode === "open" ? `This is the signature of ${file.name || "?"}.`
    : "Pick a phrase you will remember; you type it each time you sign. It never leaves this computer.";
  $("keyPass").value = $("keyPass2").value = "";
  (mode === "open" ? $("keyPass") : $("keyName")).focus();
}
$("keyNew").addEventListener("click", () => keyForm("create"));
$("keyCancel").addEventListener("click", () => {
  $("keyForm").hidden = true;
  showKey();
});
$("keyKept").addEventListener("change", () => ($("keySavedNext").disabled = !$("keyKept").checked));
$("keySavedNext").addEventListener("click", () => {
  $("keySaved").hidden = true;
  go("a2");
});
$("keyNext").addEventListener("click", () => go("a2"));
$("keyFile").addEventListener("change", async () => {
  say();
  try {
    const file = await readJson($("keyFile").files[0]);
    if (file.format !== "art-signer-key/1") throw new Error("That is not a signature file. It is the file this page saved when you first created your signature; its name ends in .art-signer-key.json");
    keyForm("open", file);
  } catch (error) {
    say(error.message);
  }
  $("keyFile").value = "";
});
$("keyForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  say();
  const passphrase = $("keyPass").value;
  $("keyGo").disabled = true;
  try {
    const created = signing.mode !== "open";
    if (!created) signing.key = await unlockKey(signing.pending, passphrase);
    else {
      if (passphrase !== $("keyPass2").value) throw new Error("The two secret phrases are different.");
      const key = createKey($("keyName").value), name = `${slug(key.name)}.art-signer-key.json`;
      save(name, await lockKey(key, passphrase));
      signing.key = key;
      $("keySavedName").textContent = name;
      $("keyKept").checked = false;
      $("keySavedNext").disabled = true;
    }
    $("keySaved").hidden = !created;
    signing.records = signing.records.filter((record) => record.key.id === signing.key.public.id);
    $("keyForm").hidden = true;
    $("keyPass").value = $("keyPass2").value = "";
    listSigned();
    showKey();
    if (!created) go("a2");
  } catch (error) {
    say(plain(error.message));
  }
  $("keyGo").disabled = false;
});
$("keyClose").addEventListener("click", () => {
  signing.key = null;
  showKey();
});

async function takeSign(file) {
  say();
  try {
    signing.bitmap = await openPicture(file);
  } catch (error) {
    return say(error.message);
  }
  signing.file = file;
  await show($("signImage"), signing.bitmap, file);
  $("signDrop").hidden = true;
  $("signChosen").hidden = $("signAnother").hidden = false;
  $("workTitle").value = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
  $("signNote").textContent = "";
  ready();
}
dropZone($("signDrop"), $("signFile"), takeSign);
dropZone($("signStage"), $("signFile"), takeSign);
$("signAnother").addEventListener("click", () => $("signFile").click());

function ready() {
  const title = $("workTitle").value.trim();
  $("signGo").disabled = !(signing.key && signing.bitmap && title);
  $("signNote").textContent = signing.bitmap && !title ? "Give the artwork a title." : "";
}
// Ready for the next artwork: an empty step 2.
function nextArtwork() {
  signing.file = signing.bitmap = null;
  $("signDrop").hidden = false;
  $("signChosen").hidden = $("signAnother").hidden = true;
  for (const id of ["workTitle", "workEdition", "workNote"]) $(id).value = "";
  go("a2");
  ready();
}
$("signMore").addEventListener("click", nextArtwork);
$("signMore2").addEventListener("click", nextArtwork);
$("workTitle").addEventListener("input", ready);
function listSigned() {
  $("signed").replaceChildren(...signing.records.map((record, index) => el("li", {},
    el("span", {}, el("strong", { textContent: record.work.title }), [record.work.year, record.work.edition].filter(Boolean).map((part) => ` · ${part}`).join("")),
    el("button", { type: "button", textContent: "✕", ariaLabel: `Remove the signature for ${record.work.title}`, onclick: () => {
      signing.records.splice(index, 1);
      listSigned();
    } }))));
  $("saveNote").textContent = "";
  $("mineSave").disabled = !signing.records.length || !signing.key;
}
$("signGo").addEventListener("click", async () => {
  say();
  $("signGo").disabled = true;
  $("signNote").textContent = "Signing…";
  await paint();
  try {
    const work = { title: $("workTitle").value, year: $("workYear").value, edition: $("workEdition").value, note: $("workNote").value };
    const record = signRecord(signing.key, work, await describe(signing.file, signing.bitmap));
    // The same artwork and edition signed again replaces the earlier signature.
    signing.records = signing.records.filter((old) => !(old.image.sha256 === record.image.sha256 && old.work.edition === record.work.edition));
    signing.records.push(record);
    listSigned();
    $("signedTitle").textContent = `“${record.work.title}” is signed`;
    go("a3");
  } catch (error) {
    $("signNote").textContent = "";
    say(`Could not sign: ${plain(error.message)}`);
    ready();
  }
});
$("mineFile").addEventListener("change", async () => {
  say();
  try {
    const { good, bad } = readSignatures(await readJson($("mineFile").files[0]));
    const mine = signing.key ? good.filter((record) => record.key.id === signing.key.public.id) : good;
    if (signing.key && mine.length < good.length) say("Some signatures in that file belong to a different signature and were left out.");
    else if (bad.length) say(`${bad.length} damaged ${bad.length === 1 ? "signature was" : "signatures were"} left out.`);
    const have = new Set(signing.records.map((record) => record.id));
    const added = mine.filter((record) => !have.has(record.id));
    signing.records = [...added, ...signing.records];
    listSigned();
    $("mineNote").textContent = `Added ${added.length} earlier ${added.length === 1 ? "signature" : "signatures"}.`;
  } catch (error) {
    say(error.message);
  }
  $("mineFile").value = "";
});
$("mineSave").addEventListener("click", () => {
  save("signatures.json", makeList(signing.key.public, signing.records));
  $("saveNote").textContent = `Saved to your Downloads folder, with ${signing.records.length} signed ${signing.records.length === 1 ? "artwork" : "artworks"}.`;
});

// ---- Start ---------------------------------------------------------------------------------
// Links and QR codes look like  .../#list=<address of a list>&id=<code of one artwork>  or just  .../#id=<code>
{
  const link = new URLSearchParams(location.hash.slice(1));
  wanted = /^[0-9a-f]{24}$/.test(link.get("id") || "") ? link.get("id") : null;
  const recent = JSON.parse(localStorage.getItem("art-signer-lists") || "[]");
  // A link with only a code means the list of the website this tool is on: /data/signatures.json
  const list = link.get("list") || (wanted && new URL("/data/signatures.json", location.href).href);
  go(list ? "c1" : "home");
  if (list) {
    $("listUrl").value = list;
    loadList(list);
  } else if (recent[0]) $("listUrl").value = recent[0];
}
listSigned();
