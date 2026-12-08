#!/usr/bin/env python3
"""Turn VOICE_* logcat lines into the Phase 0 voice timing report (markdown on stdout).

Usage: adb logcat -d -s ReactNativeJS > voice_log.txt
       python3 evalset/report_voice.py voice_log.txt [--run vb123...] > evalset/VOICE_TIMINGS.md
Without --run, the last bench run in the log is reported (mic turns are reported separately).
"""
import json
import math
import re
import sys

STAGES = [
    ("sttMs", "Speech-to-text (whisper)"),
    ("retrievalMs", "Search (embed + vector)"),
    ("prefillMs", "Prompt processing (to 1st token)"),
    ("firstSentenceMs", "Generate 1st sentence"),
    ("ttsStartMs", "TTS 1st sentence to sound"),
    ("ttfaMs", "**TTFA** (audio complete -> sound)"),
    ("ttfaHeardMs", "TTFA + end-of-speech wait"),
    ("turnMs", "Whole turn incl. playback"),
]


def parse(path):
    rows = []
    for line in open(path, errors="replace"):
        m = re.search(r"(VOICE_[A-Z]+) (\{.*\})\s*$", line)
        if m:
            try:
                rows.append((m.group(1), json.loads(m.group(2))))
            except json.JSONDecodeError:
                pass
    return rows


def pct(xs, p):
    xs = sorted(x for x in xs if x is not None)
    if not xs:
        return None
    return xs[min(len(xs), max(1, math.ceil(p / 100 * len(xs)))) - 1]


def fmt_ms(v):
    return "–" if v is None else f"{v / 1000:.2f} s"


def fmt(v, unit=""):
    return "–" if v is None else f"{v}{unit}"


def stage_table(turns):
    out = ["| Stage | n | median | p90 | max |", "|---|---|---|---|---|"]
    for key, label in STAGES:
        vals = [t["stages"].get(key) for t in turns]
        n = sum(v is not None for v in vals)
        out.append(f"| {label} | {n} | {fmt_ms(pct(vals, 50))} | {fmt_ms(pct(vals, 90))} | {fmt_ms(pct(vals, 100))} |")
    return out


def turn_table(turns):
    out = [
        "| # | question id | heard OK | prompt tok | tok/s | stt | search | prefill | 1st sent. | tts | **TTFA** | peak RSS | min avail |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for t in turns:
        s, m = t["stages"], t.get("mem", {})
        heard = "–" if "sttErrors" not in t else ("yes" if t["sttErrors"] == 0 else f"{t['sttErrors']} err")
        out.append(
            f"| {t.get('turn', '')} | {t.get('id', '')} | {heard} | {fmt(t.get('promptTokens'))} | {fmt(t.get('tps'))} | "
            f"{fmt_ms(s.get('sttMs'))} | {fmt_ms(s.get('retrievalMs'))} | {fmt_ms(s.get('prefillMs'))} | {fmt_ms(s.get('firstSentenceMs'))} | "
            f"{fmt_ms(s.get('ttsStartMs'))} | **{fmt_ms(s.get('ttfaMs'))}** | {fmt(m.get('peakRssMb'), ' MB')} | {fmt(m.get('minAvailMb'), ' MB')} |"
        )
    return out


def main():
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        sys.exit(1)
    want = args[args.index("--run") + 1] if "--run" in args else None
    rows = parse(args[0])
    runs = [o["run"] for tag, o in rows if tag == "VOICE_BENCH" and o.get("phase") == "start"]
    run = want or (runs[-1] if runs else None)

    bench = [o for tag, o in rows if tag == "VOICE_TURN" and o.get("run") == run and run]
    mic = [o for tag, o in rows if tag == "VOICE_TURN" and o.get("source") == "mic"]
    mems = [o for tag, o in rows if tag == "VOICE_MEM" and o.get("run") == run]
    exits = [o for tag, o in rows if tag == "VOICE_EXIT" and o.get("run") == run]

    out = ["# Voice turn timings (Phase 0 baseline)", ""]
    if bench:
        b = bench[0]
        total = next((m.get("totalMb") for m in mems if m.get("totalMb")), None)
        out += [
            f"Run `{run}`: {len(bench)} turns from recorded questions (eval/wav), same path as hands-free Chat.",
            f"Device RAM {fmt(total, ' MB')}. Chat model `{b.get('model')}`, n_ctx {b.get('nCtx')}; search model `{b.get('embed')}`, chunk {b.get('chunk')}; STT {b.get('stt')}; TTS {b.get('ttsEngine', '?')}.",
            "",
            "TTFA = time from the question audio being complete to the first sound of the answer. Real mic turns add the end-of-speech wait "
            "(650 ms silence) on top; the bench feeds files, so that wait is 0 here.",
            "",
            "## Stage summary",
            "",
            *stage_table(bench),
            "",
            "## Memory",
            "",
            "| Point | app RSS | peak RSS (VmHWM) | PSS | device avail | low memory |",
            "|---|---|---|---|---|---|",
        ]
        for m in mems:
            out.append(
                f"| {m.get('stage')} | {fmt(m.get('rssMb'), ' MB')} | {fmt(m.get('hwmMb'), ' MB')} | {fmt(m.get('pssMb'), ' MB')} | "
                f"{fmt(m.get('availMb'), ' MB')} | {m.get('lowMemory')} |"
            )
        peak = max((t.get("mem", {}).get("peakRssMb") or 0) for t in bench)
        min_avail = min((t.get("mem", {}).get("minAvailMb") or 1e9) for t in bench if (t.get("mem", {}).get("minAvailMb") or -1) >= 0) if bench else None
        low = any(t.get("mem", {}).get("lowMemorySeen") for t in bench)
        out += [
            "",
            f"Peak app RSS during turns: **{peak} MB** (Phase 1 target < 2 200 MB). Lowest device free memory: {fmt(min_avail, ' MB')}. "
            f"Android low-memory flag seen: {low}.",
        ]
        if exits:
            ex = exits[-1].get("exits", [])
            lows = [e for e in ex if e.get("reason") == "low_memory"]
            out += ["", f"Earlier app exits recorded by Android: {', '.join(e['reason'] for e in ex) or 'none'}" + (f" — **{len(lows)} low-memory kill(s)**" if lows else "") + "."]
        out += ["", "## Per turn", "", *turn_table(bench)]
    else:
        out += ["No bench run found in this log."]
    if mic:
        out += ["", "## Real microphone turns", "", *stage_table(mic)]
    print("\n".join(out))


if __name__ == "__main__":
    main()
