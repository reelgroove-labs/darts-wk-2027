// Live iCal feed for the 2027 PDC World Darts Championship.
// Built on every request from the Wikipedia schedule; falls back to the GitHub Pages copy on error.
const PAGE = "2027_PDC_World_Darts_Championship";
const API = "https://en.wikipedia.org/w/api.php";
const UA = "darts-wk-ics/1.0 (cloudflare worker)";
const FALLBACK = "https://reelgroove-labs.github.io/darts-wk-2027/";
const WIKI_CACHE_SECONDS = 60;

// Wikipedia captions say 19:00 for SF/F; Alexandra Palace lists later start times.
const TIME_OVERRIDE = { "2027-01-02 19:00": "19:30", "2027-01-03 19:00": "20:00" };
const ROUND_NL = { "1": "Ronde 1", "2": "Ronde 2", "3": "Ronde 3", "4": "Ronde 4",
  QF: "Kwartfinale", SF: "Halve finale", F: "FINALE" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December"];

async function api(params) {
  const q = new URLSearchParams({ ...params, format: "json", formatversion: "2" });
  const r = await fetch(`${API}?${q}`, {
    headers: { "User-Agent": UA },
    cf: { cacheTtl: WIKI_CACHE_SECONDS, cacheEverything: true },
  });
  if (!r.ok) throw new Error(`wikipedia ${r.status}`);
  return r.json();
}

async function fetchPage() {
  return (await api({ action: "parse", page: PAGE, prop: "wikitext" })).parse.wikitext;
}

// Text of a section, from its heading up to the next heading of the same or higher level.
function section(text, name) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^(=+)\\s*${name}\\s*\\1\\s*$`).test(l));
  if (start < 0) throw new Error(`section ${name} missing`);
  const level = lines[start].match(/^=+/)[0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const h = lines[i].match(/^(=+)[^=].*?\1\s*$/);
    if (h && h[1].length <= level) { end = i; break; }
  }
  return lines.slice(start, end).join("\n");
}

const norm = (n) => n.toLowerCase().replace(/[^a-z]/g, "");

// The field is fixed, so this does not depend on how Wikipedia marks nationalities.
const DUTCH = new Set([
  "Gian van Veen", "Michael van Gerwen", "Wessel Nijman", "Danny Noppert",
  "Kevin Doets", "Jermaine Wattimena", "Dirk van Duijvenbode", "Niels Zonneveld",
  "Maik Kuivenhoven", "Richard Veenstra", "Christian Kist", "Jimmy van Schie",
  "Raymond van Barneveld", "Alexander Merkx", "Jamai van den Herik", "Stef Kosters",
  "Jeffrey de Zwaan", "Jurjen van der Velde",
].map(norm));

// Turn {{PDCFlag|Name|avg=96.96|b=1}} into plain (bold if b=1) text.
// Must run before splitting on "||": editors sometimes leave an empty parameter in the template.
function unwrapFlags(line) {
  return line.replace(/\{\{\s*PDCFlag\s*\|([^{}]*)\}\}/g, (_, body) => {
    let name = "", won = false;
    for (const part of body.split("|")) {
      const eq = part.indexOf("=");
      if (eq < 0) {
        if (!name && /\p{L}/u.test(part) && !/^\s*avg\b/.test(part)) name = part.trim();
        continue;
      }
      const key = part.slice(0, eq).trim(), val = part.slice(eq + 1).trim();
      if (key === "txt") name = val;
      else if (key === "b") won = val === "1";
    }
    return won && name ? `'''${name}'''` : name;
  });
}

function cleanPlayer(cell) {
  cell = cell.replace(/^\s*style="[^"]*"\s*\|/, "");
  const won = cell.includes("'''");
  cell = cell.replaceAll("'''", "")
    .replace(/<ref[^>]*\/>|<ref.*?<\/ref>/g, "")
    .replace(/\{\{[^}]*\}\}/g, "")
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1")
    .trim()
    .replace(/\s+\d{2,3}\.\d{2}\s*$/, "");
  return [cell.replace(/^[\s']+|[\s']+$/g, ""), won]; // editors sometimes leave a stray quote
}

function cleanScore(cell) {
  const m = cell.match(/\{\{\s*dart score\s*\|\s*(\d+)\s*\|\s*(\d+)/);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

function parse(text) {
  const sessions = [];
  let date = null, cur = null, rnd = null;
  for (const raw of text.split("\n")) {
    const line = unwrapFlags(raw);
    let m = line.match(/title=\w+, (\d{1,2}) (\w+) (\d{4})/);
    if (m && line.includes("hidden begin")) {
      date = `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
      continue;
    }
    if (line.startsWith("|+")) {
      const t = line.match(/(\d{1,2}):(\d{2})/);
      cur = { date, time: `${t[1].padStart(2, "0")}:${t[2]}`, matches: [] };
      sessions.push(cur);
      continue;
    }
    m = line.match(/^\|\s*'''(\d+)'''\s*\|\|(.*)/);
    if (m && cur) {
      let cells = m[2].split("||");
      const rc = cells[0].match(/^\s*(?:rowspan="\d+"\s*\|)?\s*(1|2|3|4|QF|SF|F)\s*$/);
      if (rc) { rnd = rc[1]; cells = cells.slice(1); }
      const [p1, w1] = cleanPlayer(cells[0]);
      const [p2, w2] = cleanPlayer(cells[2]);
      cur.matches.push({ no: Number(m[1]), round: rnd, p1, p2, score: cleanScore(cells[1]), w1, w2 });
    }
  }
  return sessions;
}

function validate(sessions) {
  const nos = sessions.flatMap((s) => s.matches.map((m) => m.no)).sort((a, b) => a - b);
  if (sessions.length !== 36) throw new Error(`expected 36 sessions, got ${sessions.length}`);
  if (nos.length !== 127 || nos.some((n, i) => n !== i + 1)) throw new Error("match numbers not 1..127");
  if (sessions.some((s) => !s.date || s.date < "2026-12-11" || s.date > "2027-01-03")) throw new Error("date out of range");
  if (sessions.some((s) => s.matches.some((m) => !ROUND_NL[m.round]))) throw new Error("unknown round");
  // Guards against a changed player-name layout: never serve a feed that lost its names or results.
  const bad = sessions.flatMap((s) => s.matches).find((m) => (m.round === "1" || m.score) && !(m.p1 && m.p2));
  if (bad) throw new Error(`match ${bad.no}: player name missing`);
}

const esc = (s) => s.replaceAll("\\", "\\\\").replaceAll(";", "\;").replaceAll(",", "\\,").replaceAll("\n", "\\n");

function fold(line) {
  const enc = new TextEncoder(), dec = new TextDecoder();
  let b = enc.encode(line);
  const out = [];
  while (b.length > 74) {
    let cut = 74;
    while ((b[cut] & 0xc0) === 0x80) cut--;
    out.push(dec.decode(b.slice(0, cut)));
    b = b.slice(cut);
  }
  out.push(dec.decode(b));
  return out.join("\r\n ");
}

const icsTime = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

function matchLine(mt) {
  const a = mt.p1 || "?", b = mt.p2 || "?";
  if (!(mt.p1 || mt.p2)) return "▫️ nog onbekend";
  if (mt.score) {
    const [x, y] = mt.score;
    const done = mt.w1 || mt.w2;
    if (done || Math.max(x, y) > 0) return `${done ? "✅" : "🔴"} ${a} ${x}–${y} ${b}`;
  }
  return `▫️ ${a} – ${b}`;
}

function build(sessions, now, dutch) {
  const stamp = icsTime(now);
  const local = new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", day: "2-digit",
    month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(now).replace(",", "");
  const mainEv = [], nlEv = [];
  for (const s of sessions) {
    const t = TIME_OVERRIDE[`${s.date} ${s.time}`] || s.time;
    const start = new Date(`${s.date}T${t}:00Z`); // GMT == UTC in Dec/Jan
    const ms = s.matches;
    const sess = start.getUTCHours() < 17 ? "middag" : "avond";
    const slot = ((ms[0].round === "F" ? 3.5 : 4) * 3600 * 1000) / ms.length; // back to back; estimates
    ms.forEach((mt, i) => {
      const rnd = ROUND_NL[mt.round];
      const isNl = [mt.p1, mt.p2].some((p) => p && dutch.has(norm(p)));
      const a = mt.p1 && dutch.has(norm(mt.p1)) ? `🇳🇱 ${mt.p1}` : mt.p1;
      const b = mt.p2 && dutch.has(norm(mt.p2)) ? `🇳🇱 ${mt.p2}` : mt.p2;
      const done = mt.w1 || mt.w2;
      const live = mt.score && !done && Math.max(...mt.score) > 0;
      let summary;
      if (!(a || b)) summary = `🎯 ${rnd}: nog onbekend`;
      else if (done || live) summary = `${done ? "✅" : "🔴"} ${a || "?"} ${mt.score[0]}–${mt.score[1]} ${b || "?"}`;
      else summary = `🎯 ${a || "?"} – ${b || "?"}`;
      if (["QF", "SF", "F"].includes(mt.round) && (a || b)) summary += ` (${rnd})`;
      const first = i === 0 ? "eerste wedstrijd van de sessie" : `wedstrijd ${i + 1} van ${ms.length}, starttijd geschat`;
      const desc = `${rnd} · ${sess}sessie · ${first}\n\nSessie:\n` + ms.map(matchLine).join("\n") +
        `\n\nBron: Wikipedia · bijgewerkt ${local}`;
      const st = new Date(start.getTime() + slot * i);
      const L = ["BEGIN:VEVENT", `UID:darts-wk-2027-match-${String(mt.no).padStart(3, "0")}@wk-darts`,
        `DTSTAMP:${stamp}`, `LAST-MODIFIED:${stamp}`, `DTSTART:${icsTime(st)}`,
        `DTEND:${icsTime(new Date(st.getTime() + slot))}`, `SUMMARY:${esc(summary)}`,
        "LOCATION:Alexandra Palace\\, Londen", `DESCRIPTION:${esc(desc)}`];
      if (i === 0) L.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Darts begint", "TRIGGER:-PT15M", "END:VALARM");
      if (isNl) L.push("COLOR:orange");
      L.push("END:VEVENT");
      (isNl ? nlEv : mainEv).push(...L);
    });
  }
  return { main: calendar("Darts WK 2027 (live)", mainEv), nl: calendar("Darts WK 2027 🇳🇱", nlEv) };
}

function calendar(name, events) {
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//darts-wk-2027//live//NL", "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH", `X-WR-CALNAME:${name}`, `NAME:${name}`, "X-WR-TIMEZONE:Europe/Amsterdam",
    "X-PUBLISHED-TTL:PT5M", "REFRESH-INTERVAL;VALUE=DURATION:PT5M"];
  if (name.includes("🇳🇱")) L.push("X-APPLE-CALENDAR-COLOR:#FF7F00", "COLOR:orange");
  L.push(...events, "END:VCALENDAR");
  return L.map(fold).join("\r\n") + "\r\n";
}

const FILES = { "/darts-wk-2027.ics": "main", "/darts-wk-2027-nl.ics": "nl" };

export default {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const which = FILES[path];
    if (!which) {
      return new Response("Darts WK 2027 live agenda\n\n" +
        Object.keys(FILES).map((p) => `webcal://${new URL(request.url).host}${p}`).join("\n") + "\n",
        { headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    const headers = { "content-type": "text/calendar; charset=utf-8", "cache-control": "public, max-age=60" };
    try {
      const page = await fetchPage();
      const schedule = section(page, "Schedule");
      const sessions = parse(schedule);
      validate(sessions);
      const cals = build(sessions, new Date(), DUTCH);
      return new Response(cals[which], { headers: { ...headers, "x-source": "wikipedia" } });
    } catch (err) {
      const r = await fetch(FALLBACK + path.slice(1));
      return new Response(r.body, { status: r.status, headers: { ...headers, "x-source": "fallback", "x-error": String(err.message).slice(0, 200) } });
    }
  },
};
