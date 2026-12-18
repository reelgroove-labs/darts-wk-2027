#!/usr/bin/env python3
"""Build a live iCal feed for the 2027 PDC World Darts Championship from Wikipedia."""
import json, re, sys, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone

PAGE = "2027_PDC_World_Darts_Championship"
API = "https://en.wikipedia.org/w/api.php"
UA = "darts-wk-ics/1.0 (github actions)"
OUT = "docs/darts-wk-2027.ics"
OUT_NL = "docs/darts-wk-2027-nl.ics"

# Wikipedia captions say 19:00 for SF/F; Alexandra Palace lists later start times.
TIME_OVERRIDE = {("2027-01-02", "19:00"): "19:30", ("2027-01-03", "19:00"): "20:00"}
ROUND_NL = {"1": "Ronde 1", "2": "Ronde 2", "3": "Ronde 3", "4": "Ronde 4",
            "QF": "Kwartfinale", "SF": "Halve finale", "F": "FINALE"}
MONTHS = {m: i for i, m in enumerate(["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"], 1)}


def api(**params):
    params.update(format="json", formatversion="2")
    req = urllib.request.Request(API + "?" + urllib.parse.urlencode(params), headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def fetch_section(name):
    secs = api(action="parse", page=PAGE, prop="sections")["parse"]["sections"]
    idx = next(s["index"] for s in secs if s["line"].strip() == name)
    return api(action="parse", page=PAGE, prop="wikitext", section=idx)["parse"]["wikitext"]


def norm(name):
    return re.sub(r"[^a-z]", "", name.lower())


# The field is fixed, so this does not depend on how Wikipedia marks nationalities.
DUTCH = {norm(n) for n in (
    "Gian van Veen", "Michael van Gerwen", "Wessel Nijman", "Danny Noppert",
    "Kevin Doets", "Jermaine Wattimena", "Dirk van Duijvenbode", "Niels Zonneveld",
    "Maik Kuivenhoven", "Richard Veenstra", "Christian Kist", "Jimmy van Schie",
    "Raymond van Barneveld", "Alexander Merkx", "Jamai van den Herik", "Stef Kosters",
    "Jeffrey de Zwaan", "Jurjen van der Velde",
)}


def unwrap_flags(line):
    """Turn {{PDCFlag|Name|avg=96.96|b=1}} into plain (bold if b=1) text.

    Must run before splitting on "||": editors sometimes leave an empty parameter in the template.
    """
    def repl(m):
        name, won = "", False
        for part in m.group(1).split("|"):
            key, eq, val = part.partition("=")
            if not eq:
                if not name and re.search(r"[^\W\d_]", part) and not re.match(r"\s*avg\b", part):
                    name = part.strip()
            elif key.strip() == "txt":
                name = val.strip()
            elif key.strip() == "b":
                won = val.strip() == "1"
        return f"'''{name}'''" if won and name else name
    return re.sub(r"\{\{\s*PDCFlag\s*\|([^{}]*)\}\}", repl, line)


def clean_player(cell):
    cell = re.sub(r'^\s*style="[^"]*"\s*\|', "", cell)
    won = "'''" in cell
    cell = cell.replace("'''", "")
    cell = re.sub(r"<ref[^>]*/>|<ref.*?</ref>", "", cell)
    cell = re.sub(r"\{\{[^}]*\}\}", "", cell)
    cell = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", cell)
    cell = re.sub(r"\s+\d{2,3}\.\d{2}\s*$", "", cell.strip())
    return cell.strip(" '"), won  # editors sometimes leave a stray quote


def clean_score(cell):
    m = re.search(r"\{\{\s*dart score\s*\|\s*(\d+)\s*\|\s*(\d+)", cell)
    return (int(m.group(1)), int(m.group(2))) if m else None


def parse(text):
    sessions, date, cur = [], None, None
    rnd = None
    for line in text.splitlines():
        line = unwrap_flags(line)
        m = re.search(r"title=\w+, (\d{1,2}) (\w+) (\d{4})", line)
        if m and "hidden begin" in line:
            date = datetime(int(m.group(3)), MONTHS[m.group(2)], int(m.group(1))).date()
            continue
        if line.startswith("|+"):
            t = re.search(r"(\d{1,2}):(\d{2})", line)
            cur = {"date": date, "time": f"{int(t.group(1)):02d}:{t.group(2)}", "matches": []}
            sessions.append(cur)
            continue
        m = re.match(r"\|\s*'''(\d+)'''\s*\|\|(.*)", line)
        if m and cur is not None:
            cells = m.group(2).split("||")
            rc = re.match(r'\s*(?:rowspan="\d+"\s*\|)?\s*(1|2|3|4|QF|SF|F)\s*$', cells[0])
            if rc:
                rnd = rc.group(1)
                cells = cells[1:]
            p1, w1 = clean_player(cells[0])
            p2, w2 = clean_player(cells[2])
            cur["matches"].append({"no": int(m.group(1)), "round": rnd, "p1": p1, "p2": p2,
                                   "score": clean_score(cells[1]), "w1": w1, "w2": w2})
    return sessions


def validate(sessions):
    nos = [mt["no"] for s in sessions for mt in s["matches"]]
    assert len(sessions) == 36, f"expected 36 sessions, got {len(sessions)}"
    assert sorted(nos) == list(range(1, 128)), "match numbers not 1..127"
    lo, hi = datetime(2026, 12, 11).date(), datetime(2027, 1, 3).date()
    assert all(lo <= s["date"] <= hi for s in sessions), "date out of range"
    assert all(mt["round"] in ROUND_NL for s in sessions for mt in s["matches"]), "unknown round"
    # Guards against a changed player-name layout: never publish a feed that lost its names or results.
    for mt in (mt for s in sessions for mt in s["matches"]):
        if mt["round"] == "1" or mt["score"]:
            assert mt["p1"] and mt["p2"], f"match {mt['no']}: player name missing"


def esc(s):
    return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def fold(line):
    out, b = [], line.encode()
    while len(b) > 74:
        cut = 74
        while (b[cut] & 0xC0) == 0x80:
            cut -= 1
        out.append(b[:cut].decode()); b = b[cut:]
    out.append(b.decode())
    return "\r\n ".join(out)


def match_line(mt):
    a, b = mt["p1"] or "?", mt["p2"] or "?"
    if not (mt["p1"] or mt["p2"]):
        return "▫️ nog onbekend"
    if mt["score"]:
        x, y = mt["score"]
        if mt["w1"] or mt["w2"] or max(x, y) > 0:
            done = mt["w1"] or mt["w2"]
            return f"{'✅' if done else '🔴'} {a} {x}–{y} {b}"
    return f"▫️ {a} – {b}"


def build(sessions, now, dutch):
    stamp = now.strftime("%Y%m%dT%H%M%SZ")
    local = now.astimezone(timezone(timedelta(hours=1))).strftime("%d-%m %H:%M")
    main_ev, nl_ev = [], []
    for s in sessions:
        d = s["date"].isoformat()
        t = TIME_OVERRIDE.get((d, s["time"]), s["time"])
        start = datetime.fromisoformat(f"{d}T{t}")  # GMT == UTC in Dec/Jan
        ms = s["matches"]
        sess = "middag" if start.hour < 17 else "avond"
        total = timedelta(hours=3.5 if ms[0]["round"] == "F" else 4)
        slot = total / len(ms)  # matches are played back to back; times are estimates
        for i, mt in enumerate(ms):
            rnd = ROUND_NL[mt["round"]]
            a, b = mt["p1"], mt["p2"]
            is_nl = any(p and norm(p) in dutch for p in (a, b))
            a = f"🇳🇱 {a}" if a and norm(a) in dutch else a
            b = f"🇳🇱 {b}" if b and norm(b) in dutch else b
            done = mt["w1"] or mt["w2"]
            live = mt["score"] and not done and max(mt["score"]) > 0
            if not (a or b):
                summary = f"🎯 {rnd}: nog onbekend"
            elif done or live:
                x, y = mt["score"]
                summary = f"{'✅' if done else '🔴'} {a or '?'} {x}–{y} {b or '?'}"
            else:
                summary = f"🎯 {a or '?'} – {b or '?'}"
            if mt["round"] in ("QF", "SF", "F") and (a or b):
                summary += f" ({rnd})"
            first = "eerste wedstrijd van de sessie" if i == 0 else f"wedstrijd {i + 1} van {len(ms)}, starttijd geschat"
            desc = (f"{rnd} · {sess}sessie · {first}\n\nSessie:\n"
                    + "\n".join(match_line(m) for m in ms)
                    + f"\n\nBron: Wikipedia · bijgewerkt {local}")
            st = start + slot * i
            L = ["BEGIN:VEVENT", f"UID:darts-wk-2027-match-{mt['no']:03d}@wk-darts",
                  f"DTSTAMP:{stamp}", f"LAST-MODIFIED:{stamp}",
                  f"DTSTART:{st.strftime('%Y%m%dT%H%M%SZ')}",
                  f"DTEND:{(st + slot).strftime('%Y%m%dT%H%M%SZ')}",
                  f"SUMMARY:{esc(summary)}", "LOCATION:Alexandra Palace\\, Londen",
                  f"DESCRIPTION:{esc(desc)}"]
            if i == 0:
                L += ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Darts begint", "TRIGGER:-PT15M", "END:VALARM"]
            if is_nl:
                L.append("COLOR:orange")
            L.append("END:VEVENT")
            (nl_ev if is_nl else main_ev).extend(L)
    return calendar("Darts WK 2027 (live)", main_ev), calendar("Darts WK 2027 🇳🇱", nl_ev)


def calendar(name, events):
    L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//darts-wk-2027//live//NL", "CALSCALE:GREGORIAN",
         "METHOD:PUBLISH", f"X-WR-CALNAME:{name}", f"NAME:{name}", "X-WR-TIMEZONE:Europe/Amsterdam",
         "X-PUBLISHED-TTL:PT15M", "REFRESH-INTERVAL;VALUE=DURATION:PT15M"]
    if "🇳🇱" in name:
        L += ["X-APPLE-CALENDAR-COLOR:#FF7F00", "COLOR:orange"]
    L += events
    L.append("END:VCALENDAR")
    return "\r\n".join(fold(x) for x in L) + "\r\n"


def main():
    sessions = parse(fetch_section("Schedule"))
    validate(sessions)
    main_ics, nl_ics = build(sessions, datetime.now(timezone.utc), DUTCH)
    for path, ics in ((OUT, main_ics), (OUT_NL, nl_ics)):
        with open(path, "w", newline="") as f:
            f.write(ics)
        print(f"wrote {path}: {ics.count('BEGIN:VEVENT')} events")


if __name__ == "__main__":
    main()
