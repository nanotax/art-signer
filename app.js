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
    throw new Error(`${file.name} is not a signature or key file.`);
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

// ---- Modes ---------------------------------------------------------------------------------
for (const button of $("modes").children) {
  button.addEventListener("click", () => {
    for (const other of $("modes").children) other.setAttribute("aria-pressed", other === button);
    $("check").hidden = button.dataset.mode !== "check";
    $("sign").hidden = button.dataset.mode !== "sign";
    say();
  });
}

// ---- Check a picture -----------------------------------------------------------------------
const checking = { file: null, bitmap: null, sha256: "", pick: null, run: 0 };
const sources = []; // { label, where, key, records, bad }
let wanted = null;  // A record id from a link or QR code.

function listSources() {
  $("sources").replaceChildren(...sources.map((source, index) => el("li", {},
    el("span", {}, el("strong", { textContent: source.key ? source.key.name : "Signatures" }),
      source.key ? ` · key ${shortId(source.key.id)}` : "", ` · ${source.records.length} signed ${source.records.length === 1 ? "work" : "works"} · ${source.where}`,
      source.bad.length ? el("span", { className: "bad", textContent: ` · ${source.bad.length} not valid (ignored)` }) : null),
    el("button", { type: "button", textContent: "✕", ariaLabel: `Remove ${source.label}`, onclick: () => {
      sources.splice(index, 1);
      listSources();
      check();
    } }))));
}
function addSource(data, label, where) {
  const { good, bad } = readSignatures(data);
  if (!good.length && !bad.length) throw new Error(`${label} holds no signatures yet.`);
  const at = sources.findIndex((source) => source.label === label);
  const source = { label, where, key: good[0]?.key || null, records: good, bad };
  if (at >= 0) sources[at] = source; else sources.push(source);
  listSources();
}
async function loadList(address) {
  say();
  let url;
  try {
    url = new URL(address, location.href);
  } catch {
    return say("That is not a web address.");
  }
  if (url.protocol !== "https:" && url.origin !== location.origin) return say("The list's address must start with https://");
  try {
    const response = await fetch(url, { cache: "no-cache", credentials: "omit" });
    if (!response.ok) throw new Error(`the site answered ${response.status}`);
    addSource(await response.json(), url.href, `published at ${url.host}`);
    const lists = JSON.parse(localStorage.getItem("art-signer-lists") || "[]").filter((item) => item !== url.href);
    localStorage.setItem("art-signer-lists", JSON.stringify([url.href, ...lists].slice(0, 5)));
    await check();
  } catch (error) {
    say(`Could not load the list: ${error.message}. The site may not allow other pages to read it.`);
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
      say(error.message);
    }
  }
  $("listFile").value = "";
  await check();
});

function showPick() {
  const { pick } = checking, image = $("checkImage");
  $("checkPick").hidden = !pick;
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
  $("checkDrop").hidden = true;
  $("checkStage").hidden = $("checkTools").hidden = false;
  showPick();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  checking.sha256 = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  await check();
}
dropZone($("checkDrop"), $("checkFile"), takeCheck);
dropZone($("checkStage"), $("checkFile"), takeCheck);
$("checkAnother").addEventListener("click", () => $("checkFile").click());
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
function card(kind, title, lines, entry) {
  const { record, source } = entry || {};
  const facts = record && [
    ["Artist", record.work.artist], ["Title", record.work.title], ["Year", record.work.year], ["Edition", record.work.edition], ["Note", record.work.note],
    ["Signed", when(record.signedAt)], ["Key ID", shortId(record.key.id)], ["Source", source.where], ["Code", record.id],
  ].filter(([, value]) => value);
  $("result").className = `result ${kind}`;
  $("result").replaceChildren(...[el("h3", { textContent: title }), ...lines.map((line) => el("p", { textContent: line })),
    record ? el("div", { className: "work" },
      record.image.preview?.startsWith("data:image/jpeg;base64,") ? el("img", { src: record.image.preview, alt: "The artwork as it was signed" }) : el("span"),
      el("dl", {}, ...facts.flatMap(([name, value]) => [el("dt", { textContent: name }), el("dd", { textContent: value })]))) : null,
    record && source.where.startsWith("from a file") ? el("p", { className: "note", textContent: "This signature came from a file, so anyone could have made it. Compare the key ID with the one the artist publishes." }) : null].filter(Boolean));
}
async function check() {
  const run = ++checking.run;
  const all = sources.flatMap((source) => source.records.map((record) => ({ record, source })));
  const asked = wanted && all.find((entry) => entry.record.id === wanted);
  if (!checking.bitmap) {
    if (asked) card("", "A signed artwork", ["This code belongs to the artwork below. Add a picture, scan or photo of your copy to compare it."], asked);
    else $("result").replaceChildren(el("p", { className: "note", textContent: all.length ? "Now add the picture to check." : "Add a picture and at least one signature list." })), ($("result").className = "result");
    return;
  }
  if (!all.length) return card("", "No signatures to check against", ["Load an artist's published list, or open a signature file."]);
  card("", "Checking…", []);
  await paint();
  const exact = !checking.pick && all.find((entry) => entry.record.image.sha256 === checking.sha256);
  if (run !== checking.run) return;
  if (exact) return card("yes", "The original file", ["This is exactly the file the artist signed, unchanged."], exact);
  const found = closest(greyOf(checking.bitmap, checking.pick || undefined), all.map((entry) => entry.record.image.fingerprint));
  if (run !== checking.run) return;
  if (found.matches) {
    const strength = found.distance <= 16 ? "very close" : found.distance <= 32 ? "close" : "fairly close";
    return card("yes", "Matches a signed artwork", [`This picture looks like an artwork this artist signed (${strength} likeness: ${255 - found.distance} of 255 points agree). It is a copy, not the original file.`], all[found.index]);
  }
  card("no", "No match", [`None of the ${all.length} signed ${all.length === 1 ? "work" : "works"} looks like this picture.`,
    checking.pick ? "Try marking the artwork's edges more exactly." : "If this is a scan or photo with a margin around the artwork, drag around the artwork itself and it is checked again."]);
}

// ---- Sign my art ---------------------------------------------------------------------------
const signing = { key: null, file: null, bitmap: null, records: [], mode: "create", pending: null };

function showKey() {
  $("keyClosed").hidden = Boolean(signing.key);
  $("keyOpen").hidden = !signing.key;
  if (signing.key) {
    $("keyOwner").textContent = signing.key.name;
    $("keyShort").textContent = shortId(signing.key.public.id);
  }
  ready();
}
function keyForm(mode, file) {
  Object.assign(signing, { mode, pending: file || null });
  $("keyForm").hidden = false;
  $("keyNameLabel").hidden = $("keyPass2Label").hidden = mode === "open";
  $("keyGo").textContent = mode === "open" ? "Open key" : "Create and save key file";
  $("keyHelp").textContent = mode === "open" ? `Key of ${file.name || "?"} (${shortId(file.id || "0".repeat(16))}).`
    : "The key file is saved to your downloads. Keep copies somewhere safe: without the file and its passphrase you can't sign as yourself again, and nobody can recover them.";
  $("keyPass").value = $("keyPass2").value = "";
  (mode === "open" ? $("keyPass") : $("keyName")).focus();
}
$("keyNew").addEventListener("click", () => keyForm("create"));
$("keyCancel").addEventListener("click", () => ($("keyForm").hidden = true));
$("keyFile").addEventListener("change", async () => {
  say();
  try {
    const file = await readJson($("keyFile").files[0]);
    if (file.format !== "art-signer-key/1") throw new Error("That is not an Art Signer key file.");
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
    if (signing.mode === "open") signing.key = await unlockKey(signing.pending, passphrase);
    else {
      if (passphrase !== $("keyPass2").value) throw new Error("The two passphrases are different.");
      const key = createKey($("keyName").value);
      save(`${slug(key.name)}.art-signer-key.json`, await lockKey(key, passphrase));
      signing.key = key;
    }
    signing.records = signing.records.filter((record) => record.key.id === signing.key.public.id);
    $("keyForm").hidden = true;
    $("keyPass").value = $("keyPass2").value = "";
    listSigned();
  } catch (error) {
    say(error.message.replace(/^./, (first) => first.toUpperCase()) + (error.message.endsWith(".") ? "" : "."));
  }
  $("keyGo").disabled = false;
  showKey();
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
  $("signStage").hidden = $("signTools").hidden = false;
  if (!$("workTitle").value) $("workTitle").value = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
  $("signNote").textContent = "";
  ready();
}
dropZone($("signDrop"), $("signFile"), takeSign);
dropZone($("signStage"), $("signFile"), takeSign);
$("signAnother").addEventListener("click", () => $("signFile").click());

function ready() {
  $("signGo").disabled = !(signing.key && signing.bitmap && $("workTitle").value.trim());
  $("signNote").textContent ||= "";
  if (!signing.key) $("signNote").textContent = "Open or create your key first.";
  else if (!signing.bitmap) $("signNote").textContent = "Add the artwork.";
  else if (/^(Open or|Add the)/.test($("signNote").textContent)) $("signNote").textContent = "";
}
$("workTitle").addEventListener("input", ready);
function listSigned() {
  $("signed").replaceChildren(...signing.records.map((record, index) => el("li", {},
    el("span", {}, el("strong", { textContent: record.work.title }), [record.work.year, record.work.edition].filter(Boolean).map((part) => ` · ${part}`).join("")),
    el("span", {},
      el("button", { type: "button", textContent: "File", title: "Save this one signature as a file", onclick: () => save(`${slug(record.work.title)}.artsig.json`, record) }), " ",
      el("button", { type: "button", textContent: "✕", ariaLabel: `Remove ${record.work.title} from the list`, onclick: () => {
        signing.records.splice(index, 1);
        listSigned();
      } })))));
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
    $("signNote").textContent = `Signed “${record.work.title}”. Save the list below.`;
  } catch (error) {
    $("signNote").textContent = "";
    say(`Could not sign: ${error.message}.`);
  }
  ready();
});
$("mineFile").addEventListener("change", async () => {
  say();
  try {
    const { good, bad } = readSignatures(await readJson($("mineFile").files[0]));
    const mine = signing.key ? good.filter((record) => record.key.id === signing.key.public.id) : good;
    if (signing.key && mine.length < good.length) say("Some signatures in that list were made with a different key and were left out.");
    else if (bad.length) say(`${bad.length} damaged ${bad.length === 1 ? "signature was" : "signatures were"} left out.`);
    const have = new Set(signing.records.map((record) => record.id));
    signing.records = [...mine.filter((record) => !have.has(record.id)), ...signing.records];
    listSigned();
  } catch (error) {
    say(error.message);
  }
  $("mineFile").value = "";
});
$("mineSave").addEventListener("click", () => save("signatures.json", makeList(signing.key.public, signing.records)));

// ---- Start ---------------------------------------------------------------------------------
// Links and QR codes look like  .../#list=<address of a list>&id=<code of one artwork>  or just  .../#id=<code>
{
  const link = new URLSearchParams(location.hash.slice(1));
  wanted = /^[0-9a-f]{24}$/.test(link.get("id") || "") ? link.get("id") : null;
  const recent = JSON.parse(localStorage.getItem("art-signer-lists") || "[]");
  // A link with only a code means the list of the website this tool is on: /data/signatures.json
  const list = link.get("list") || (wanted && new URL("/data/signatures.json", location.href).href);
  if (list) {
    $("listUrl").value = list;
    loadList(list);
  } else if (recent[0]) $("listUrl").value = recent[0];
}
showKey();
listSigned();
