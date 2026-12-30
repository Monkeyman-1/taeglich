#!/usr/bin/env node
/**
 * Validates vocab.json against the schema the app expects.
 *
 * Run:  node tools/validate-vocab.mjs
 * Exits non-zero with a list of problems, so CI blocks a broken word list
 * before it can reach the deployed app.
 *
 * Every rule here exists because breaking it breaks something visible:
 * see CLAUDE.md for what each field drives.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILE = join(ROOT, "vocab.json");

const TYPES = ["n", "v", "a", "d", "k", "p", "g", "o", "c"];
const ARTICLES = ["der", "die", "das"];
const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"];

// same folding the app uses to compare answers
const fold = s => (s || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[.,!?;:"'’„“]/g, "").replace(/\s+/g, " ").trim();

const errors = [];
const warnings = [];
const err = (i, id, msg) => errors.push(`items[${i}]${id ? ` (${id})` : ""}: ${msg}`);
const warn = (i, id, msg) => warnings.push(`items[${i}]${id ? ` (${id})` : ""}: ${msg}`);

let doc;
try {
  doc = JSON.parse(readFileSync(FILE, "utf8"));
} catch (e) {
  console.error(`vocab.json is not valid JSON:\n  ${e.message}`);
  process.exit(1);
}

const items = Array.isArray(doc) ? doc : doc.items;
if (!Array.isArray(items)) {
  console.error('vocab.json must be {"schemaVersion":2,"units":[...],"tips":[...],"items":[...]} or a bare array.');
  process.exit(1);
}
if (!items.length) {
  console.error("vocab.json has no items — the app would have nothing to teach.");
  process.exit(1);
}

const units = doc.units || [];
const tips = doc.tips || [];
const unitNos = new Set(units.map(u => u.u));
if (unitNos.size !== units.length) errors.push("units: two stations share the same u");
units.forEach((u, i) => {
  if (!Number.isInteger(u.u) || !u.name || !u.en || !u.em) errors.push(`units[${i}]: needs u (whole number), name, en and em`);
  else if (!items.some(it => it.u === u.u)) errors.push(`units[${i}] (${u.name}): no word has u: ${u.u}`);
});

// districts group the stations; their order is the path, and their ids are saved with progress
const districtIds = new Set();
(doc.districts || []).forEach((d, i) => {
  const say = msg => errors.push(`districts[${i}]${d.id ? ` (${d.id})` : ""}: ${msg}`);
  if (!d.id || districtIds.has(d.id)) say("needs a unique id");
  districtIds.add(d.id);
  if (!d.city || !d.name || !d.say) say("needs city, name and say");
  if (d.tier ? !/^[ABC][12]-[123]$/.test(d.tier) : !unitNos.has(d.from) || !unitNos.has(d.to) || d.from > d.to) say("needs from and to (stations) or a tier such as A1-2");
});
units.forEach(u => {
  if (doc.districts && doc.districts.filter(d => u.u >= d.from && u.u <= d.to).length !== 1) errors.push(`units (${u.name}): must be in exactly one district`);
});

const seen = new Map();
items.forEach((it, i) => {
  const id = typeof it.id === "string" ? it.id : "";

  if (!it || typeof it !== "object" || Array.isArray(it)) return err(i, "", "must be an object");
  if (!id) err(i, "", "missing required string field: id");
  else if (seen.has(id)) err(i, id, `duplicate id, already used by items[${seen.get(id)}]`);
  else seen.set(id, i);

  if (!TYPES.includes(it.t)) err(i, id, `t must be one of ${TYPES.join(", ")} (got ${JSON.stringify(it.t)})`);
  for (const f of ["de", "en", "lv", "tp"]) {
    if (typeof it[f] !== "string" || !it[f].trim()) err(i, id, `missing required non-empty string field: ${f}`);
  }
  if (typeof it.lv === "string" && !LEVELS.includes(it.lv)) {
    err(i, id, `lv must be one of ${LEVELS.join(", ")} (got ${JSON.stringify(it.lv)})`);
  }

  // u puts a word on the beginner path; d says how hard it is inside its level
  if (it.u !== undefined) {
    if (!unitNos.has(it.u)) err(i, id, `u: ${it.u} is not one of the stations in units`);
    if (it.lv !== "A1") err(i, id, "words on the beginner path (u) must be A1");
    if (!it.s) err(i, id, "words on the beginner path (u) need a sentence s");
  }
  if (it.d !== undefined && ![1, 2, 3].includes(it.d)) err(i, id, `d must be 1 (easy), 2 or 3 (hard), got ${JSON.stringify(it.d)}`);

  // nouns drive the der/die/das drill and the gender colour coding
  if (it.t === "n") {
    if (!ARTICLES.includes(it.art)) err(i, id, `nouns need art to be der, die or das (got ${JSON.stringify(it.art)})`);
    if (typeof it.de === "string" && /^(der|die|das)\s/i.test(it.de)) {
      err(i, id, `de must be the bare noun — the article belongs in art (got ${JSON.stringify(it.de)})`);
    }
    if (it.pl !== undefined && (typeof it.pl !== "string" || !it.pl.trim() || /^die\s/i.test(it.pl))) err(i, id, "pl must be the bare plural, without die (leave it out if there is none)");
  } else if (it.art !== undefined) {
    warn(i, id, `art is only meaningful for nouns (t:"n"), ignoring on t:"${it.t}"`);
  }

  if (it.pl !== undefined && it.t !== "n") err(i, id, 'pl (plural) is only for nouns (t:"n")');

  // s = [german sentence, english sentence, target word]
  if (it.s !== undefined) {
    if (!Array.isArray(it.s) || it.s.length !== 3 || it.s.some(x => typeof x !== "string" || !x.trim())) {
      err(i, id, "s must be [german sentence, english sentence, target word], all non-empty strings");
    } else {
      const [de, , word] = it.s;
      // the cloze card blanks the target out of the sentence; if it isn't there
      // the learner is asked to fill a gap that was never made
      if (!de.includes("___") && !de.includes(word)) {
        err(i, id, `s[2] ${JSON.stringify(word)} does not appear in s[0] — the gap card cannot be built`);
      }
    }
  } else if (it.t === "g") {
    err(i, id, 'grammar drills (t:"g") require s — the drill is the sentence');
  }

  // drills explain their rule after every answer, so an empty explanation is a dead end
  if ((it.t === "o" || it.t === "c") && (typeof it.why !== "string" || !it.why.trim())) {
    err(i, id, `${it.t === "o" ? "word-order" : "case"} drills need why: a plain-English rule shown after answering`);
  }

  // word order: de = "Morgen | *fahre | ich | nach Berlin." (| splits tiles, * marks a verb part)
  if (it.t === "o" && typeof it.de === "string") {
    const chunks = src => String(src).split("|").map(s => s.trim()).filter(Boolean).map(c => c.replace(/^\*/, "").trim());
    const bag = src => chunks(src).map(fold).sort().join("\u0000");
    const parts = chunks(it.de);
    if (parts.length < 3) err(i, id, "word-order drills need at least 3 chunks split by |");
    if (!/\|\s*\*/.test("|" + it.de)) err(i, id, "mark at least one verb chunk with * so the answer can show the verb positions");
    if (it.fix !== undefined && (!Number.isInteger(it.fix) || it.fix < 0 || it.fix > parts.length - 2)) {
      err(i, id, `fix must be a whole number from 0 to ${parts.length - 2} (leave at least two tiles to move)`);
    }
    if (it.alt !== undefined) {
      if (!Array.isArray(it.alt)) err(i, id, "alt must be a list of other correct orders");
      else it.alt.forEach((a, j) => {
        // an alternative made of different tiles could never be built, so it would never match
        if (bag(a) !== bag(it.de)) err(i, id, `alt[${j}] uses different chunks from de`);
      });
    }
  }

  // case drills: one ___ gap and a set of choices that includes the answer
  if (it.t === "c" && typeof it.de === "string") {
    if (it.de.split("___").length !== 2) err(i, id, "case drills need exactly one ___ gap in de");
    if (!Array.isArray(it.opts) || it.opts.length < 2 || it.opts.some(o => typeof o !== "string" || !o.trim())) {
      err(i, id, "opts must list at least 2 choices");
    } else {
      if (new Set(it.opts).size !== it.opts.length) err(i, id, "opts has the same choice twice");
      if (!it.opts.includes(it.ans)) err(i, id, `ans ${JSON.stringify(it.ans)} is not one of opts`);
    }
  }
});

// short lessons: a card to read, then questions that rotate each time it returns
const tipIds = new Set();
tips.forEach((t, i) => {
  const say = msg => errors.push(`tips[${i}]${t.id ? ` (${t.id})` : ""}: ${msg}`);
  if (!t.id || tipIds.has(t.id)) say("needs a unique id");
  tipIds.add(t.id);
  if (!LEVELS.includes(t.lv)) say("lv must be a CEFR level");
  if (t.u === undefined ? ![1, 2, 3].includes(t.d) : !unitNos.has(t.u)) say("needs u (a station) or d (1-3): when it may first appear");
  if (!t.title || !Array.isArray(t.lines) || !t.lines.length || !Array.isArray(t.ex) || !t.ex.length) say("needs title, lines and ex");
  // a rule card and its answer buttons must fit a small phone (360 x 640) without scrolling
  if ((t.title || "").length > 32) say("title is over 32 characters");
  if ((t.lines || []).length > 2 || (t.lines || []).some(l => l.length > 115)) say("keep lines to two, 115 characters each");
  if ((t.ex || []).length > 4 || (t.ex || []).some(x => !Array.isArray(x) || x.length !== 2 || !x[0] || !x[1])) say("ex takes up to four [German, English] pairs");
  if (!Array.isArray(t.q) || t.q.length < 2) say("needs at least 2 questions in q");
  else t.q.forEach((q, j) => {
    if (typeof q.de !== "string" || q.de.split("___").length !== 2) say(`q[${j}].de needs exactly one ___ gap`);
    if (!q.en) say(`q[${j}] needs en`);
    if (!Array.isArray(q.opts) || new Set(q.opts).size !== q.opts.length || q.opts.length < 2 || !q.opts.includes(q.ans)) say(`q[${j}] needs at least 2 different opts that include ans`);
    else if (q.opts.length > 4 || q.opts.some(o => o.length > 32)) say(`q[${j}] takes at most 4 opts of 32 characters`);
  });
});

// words that look like their English twin
(doc.easy || []).forEach(id => {
  if (!items.some(i => i.id === id)) errors.push(`easy: no word with id ${id}`);
});

// the shop: gear keyed by word id
const EFFECTS = ["first", "time", "heart", "skip", "fifty", "block", "hit", "letter", "carry"];
Object.entries(doc.shop || {}).forEach(([id, x]) => {
  const say = msg => errors.push(`shop.${id}: ${msg}`);
  const it = items.find(i => i.id === id);
  if (!it) return say("no word with this id");
  if (it.t !== "n" || !it.em) say("must be a noun with a picture (em)");
  if (!EFFECTS.includes(x.effect)) say(`unknown effect "${x.effect}"`);
  if (!(Number.isInteger(x.price) && x.price > 0)) say("price must be a whole number of bottles");
  if (!Array.isArray(x.clues) || x.clues.length !== 2) say("needs exactly 2 clues");
  else if (x.clues.some(c => c.toLowerCase().includes(it.de.toLowerCase()))) say("a clue gives the German word away");
});

// the lids of Bin day: each word sits in one bin only, and has an article to ask
const sorted = new Set();
Object.entries(doc.sorts || {}).forEach(([name, g]) => {
  if (!g.en || !Array.isArray(g.ids) || g.ids.length < 5) errors.push(`sorts.${name}: needs en and at least five ids`);
  (g.ids || []).forEach(id => {
    const it = items.find(x => x.id === id);
    if (!it || it.t !== "n") errors.push(`sorts.${name}: ${id} is not a noun in items`);
    if (sorted.has(id)) errors.push(`sorts.${name}: ${id} is in two bins`);
    sorted.add(id);
  });
});

// facts for the feed: read once, then asked back as true or false
const facts = doc.facts || [];
const factIds = new Set();
facts.forEach((f, i) => {
  const say = msg => errors.push(`facts[${i}]${f.id ? ` (${f.id})` : ""}: ${msg}`);
  if (!f.id || factIds.has(f.id)) say("needs its own id");
  factIds.add(f.id);
  if (!["land", "word", "satz", "gram"].includes(f.k)) say("k must be land, word, satz or gram");
  if (!LEVELS.includes(f.lv)) say(`unknown level "${f.lv}"`);
  ["pic", "t", "yes", "no"].forEach(k => { if (!f[k] || typeof f[k] !== "string") say(`needs ${k}`); });
  if (f.tip && !tips.some(t => t.id === f.tip)) say(`there is no tip "${f.tip}"`);
  if (f.t && f.t.length > 125) say("t is too long for one card (125 characters at most)");
  [f.yes, f.no].forEach(x => { if (x && x.length > 75) say(`"${x}" is too long (75 characters at most)`); });
  // asked back days later, so it must say what it is about: no "You say it when ..."
  [f.yes, f.no].forEach(x => { if (x && /^(it|it's|they|this|that|he|she|the verb)\b|\b(say|shout|said) (it|this|that)\b/i.test(x)) say(`"${x}" points at a card that is gone; name the word or phrase`); });
});

// parks: conversations between two buildings. They teach nothing new, so every word must
// come from an earlier station (its word, sentence or plural), a verb form of one, or a rule
const parks = doc.parks || [];
const parkIds = new Set();
const LOOKS = ["cafe", "flowers", "stop", "zoo", "play", "picnic", "table", "market", "grill", "pitch", "wedding", "camp", "flea", "bench", "clinic", "fest", "tower"];
const FACES = ["Kellner", "Verkäufer", "Anna", "Lena", "Paul", "Kind", "Gast", "Frau Klein", "Herr Klein"];
const tokens = str => (String(str).match(/[\p{L}-]+/gu) || []).map(w => w.toLowerCase());
// the buildings in path order, cut the way buildPath() does it: one list of words each
const forms = doc.forms || {};
Object.entries(forms).forEach(([f, de]) => { if (!items.some(it => it.de === de)) errors.push(`forms.${f}: no word "${de}"`); });
const learn = items.filter(it => !["g", "o", "c"].includes(it.t));
const path = [];
LEVELS.forEach(lv => [1, 2, 3].forEach(d => {
  const words = learn.filter(it => it.lv === lv && (it.u ? 1 : it.d || 2) === d);
  units.forEach(u => { const list = words.filter(it => it.u === u.u); if (list.length) path.push({ u: u.u, tier: `${lv}-${d}`, words: list }); });
  const rest = words.filter(it => !it.u).sort((a, b) => a.tp.localeCompare(b.tp));
  for (let i = 0; i < rest.length; i += 9) path.push({ tier: `${lv}-${d}`, words: rest.slice(i, i + 9) });
}));
const PREFIX = /^(ab|an|auf|aus|ein|mit|um|weh|zurück|vor|kennen|fern)(?=.{3})/;
const verbForms = de => {
  const stem = de.replace(/^sich /, "").split(" ")[0].replace(PREFIX, "");
  const base = stem.replace(/e?n$/, "");
  return [stem, ...["e", "st", "t", "et", "est"].map(end => base + end), (de.replace(/^sich /, "").match(PREFIX) || [])[0]];
};
let before = -1;
parks.forEach((p, i) => {
  const say = msg => errors.push(`parks[${i}]${p.id ? ` (${p.id})` : ""}: ${msg}`);
  if (!p.id || parkIds.has(p.id)) say("needs a unique id");
  parkIds.add(p.id);
  if (!p.name || !p.en || !p.em || !LOOKS.includes(p.look)) say(`needs name, en, em and a look (${LOOKS.join(", ")})`);
  if (p.tier ? !/^[ABC][12]-[123]$/.test(p.tier) || !(p.n > 0) : !unitNos.has(p.u)) return say("needs u (the station it follows) or a tier and n (after its nth building)");
  const tierAt = path.findIndex(x => x.tier === p.tier);
  const at = p.tier ? tierAt + p.n - 1 : path.findIndex(x => x.u === p.u);
  if (p.tier && (tierAt < 0 || !path[at] || path[at].tier !== p.tier)) return say(`${p.tier} has no building number ${p.n}`);
  if (before >= 0 && (at - before < 4 || at - before > 8)) say(`is ${at - before} buildings after the last park; keep 4 to 8`);
  before = at;
  const known = new Set(["max", "anna", "paul", "lena", "ah"]);
  const add = str => str && tokens(str).forEach(w => known.add(w));
  const met = path.slice(0, at + 1).flatMap(x => x.words);
  met.forEach(it => {
    [it.de, it.pl, it.s && it.s[0]].forEach(add);
    if (it.t === "v") verbForms(it.de).forEach(add);
    Object.keys(forms).filter(f => forms[f] === it.de).forEach(add);
    // little words take endings: dein, deine; dieser, diese; jeder, jede, jeden
    if (it.t === "d" && /(ein|er)$/.test(it.de)) ["e", "en", "er"].forEach(end => add(it.de.replace(/er$/, "") + end));
  });
  const rank = lv => LEVELS.indexOf(lv.slice(0, 2)) * 3 + Number(lv.slice(3));
  tips.filter(t => t.u ? !p.u || t.u <= p.u : p.tier && rank(`${t.lv}-${t.d}`) <= rank(p.tier)).forEach(t => { t.ex.forEach(x => add(x[0])); t.q.forEach(q => { add(q.de); add(q.ans); }); });
  if (known.has("dein") && known.has("meine")) add("deine");
  if (!Array.isArray(p.talks) || p.talks.length !== 3) return say("needs exactly three conversations in talks");
  p.talks.forEach(t => {
    if (!t.id || parkIds.has(t.id)) say(`conversation ${t.id || "?"} needs a unique id`);
    parkIds.add(t.id);
    if (!t.en || !FACES.includes(t.who) || !Array.isArray(t.end) || t.end.length !== 2) say(`${t.id} needs en, end and who (${FACES.join(", ")})`);
    if (!Array.isArray(t.t) || t.t.length < 4) return say(`${t.id} needs at least four turns`);
    t.t.forEach((r, k) => {
      if (r.length < 5 || r.slice(0, 4).some(x => typeof x !== "string" || !x) || !Array.isArray(r[4]) || r[4].length !== 2 || new Set([r[2], ...r[4]]).size !== 3) return say(`${t.id} turn ${k + 1} must be [he says, English, reply, English, [two wrong replies], [other right ways]]`);
      if (r[2].length > 48) say(`${t.id} turn ${k + 1}: the reply is over 48 characters`);
      [r[0], r[2], ...r[4]].forEach(str => tokens(str).filter(w => !known.has(w)).forEach(w => say(`${t.id} turn ${k + 1}: "${w}" is not taught before this park`)));
    });
    tokens((t.end || [])[0]).filter(w => !known.has(w)).forEach(w => say(`${t.id} end: "${w}" is not taught before this park`));
  });
});

const fmt = (label, list) => list.length ? `\n${label}:\n  ${list.join("\n  ")}` : "";

if (errors.length) {
  console.error(`vocab.json: ${errors.length} error${errors.length > 1 ? "s" : ""} in ${items.length} items${fmt("Errors", errors)}${fmt("Warnings", warnings)}`);
  process.exit(1);
}

const byLevel = {};
const byType = {};
items.forEach(it => {
  byLevel[it.lv] = (byLevel[it.lv] || 0) + 1;
  byType[it.t] = (byType[it.t] || 0) + 1;
});
console.log(`vocab.json OK — ${items.length} items, ${seen.size} unique ids, ${units.length} stations, ${tips.length} short lessons, ${facts.length} facts, ${parks.length} parks`);
console.log(`  by level: ${LEVELS.filter(l => byLevel[l]).map(l => `${l}=${byLevel[l]}`).join("  ")}`);
console.log(`  by type:  ${TYPES.filter(t => byType[t]).map(t => `${t}=${byType[t]}`).join("  ")}`);
if (warnings.length) console.log(fmt("Warnings", warnings).trimStart());
