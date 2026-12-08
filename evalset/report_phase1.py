#!/usr/bin/env python3
"""Phase 1 sweep report: one row per arm (model / context / KV cache / embedder) from P1_ARM logcat lines.

Usage: python3 evalset/report_phase1.py p1_log.txt [--run p1-...] > evalset/PHASE1_RESULTS.md
"""
import json
import re
import sys

TARGET_RSS = 2200


def parse(path):
    for line in open(path, errors="replace"):
        m = re.search(r"(P1_[A-Z]+|VOICE_TURN) (\{.*\})\s*$", line)
        if m:
            try:
                yield m.group(1), json.loads(m.group(2))
            except json.JSONDecodeError:
                pass


def s(ms):
    return "–" if ms is None else f"{ms / 1000:.1f} s"


def main():
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        sys.exit(1)
    rows = list(parse(args[0]))
    want = args[args.index("--run") + 1] if "--run" in args else None
    arms = [o for t, o in rows if t == "P1_ARM" and (want is None or o["run"] == want)]
    if not arms:
        print("No P1_ARM lines found.")
        return
    run = arms[-1]["run"]
    arms = [a for a in arms if a["run"] == run]
    gens = [o for t, o in rows if t == "P1_GEN" and o.get("run") == run]
    turns = [o for t, o in rows if t == "VOICE_TURN" and o.get("run") == run]

    out = [
        "# Phase 1: lean model profile for 4 GB (emulator `SLM_RAG_4GB`, relative numbers)",
        "",
        f"Run `{run}`. Each arm: 10 recorded voice turns (Whisper → search → brief answer → Piper) for TTFA and memory, "
        "then the 30-question stratified subset answered in voice mode (brief prompt, k 2, chunk 800) for accuracy. "
        f"Memory target: peak app RSS < {TARGET_RSS} MB.",
        "",
        "| Arm | file | ctx | KV | embedder | correct /30 | over-refusals | hallucinated (of 6) | TTFA median | TTFA p90 | prefill median | tok/s | peak RSS | min free | fits |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for a in arms:
        at = [t for t in turns if t.get("arm") == a["id"]]
        pre = sorted(t["stages"]["prefillMs"] for t in at if t["stages"].get("prefillMs") is not None)
        pre_med = pre[(len(pre) - 1) // 2] if pre else None
        fits = "yes" if a["peakRssMb"] < TARGET_RSS else "**no**"
        out.append(
            f"| {a['id']} | {a['file']} ({a['bytes'] / 1e6:.0f} MB) | {a['nCtx']} | {a['kv']} | {a['embed']} | **{a['correct']}**/{a['n']} | "
            f"{a['overRefusals']} | {a['hallucinated']} | **{s(a['ttfaMedianMs'])}** | {s(a['ttfaP90Ms'])} | {s(pre_med)} | {a['tpsAvg']} | "
            f"**{a['peakRssMb']:.0f} MB** | {a['minAvailMb']:.0f} MB | {fits} |"
        )
    out += ["", "## Accuracy by question type", "", "| Arm | " + " | ".join(sorted(arms[0]["byType"])) + " |", "|---|" + "---|" * len(arms[0]["byType"])]
    for a in arms:
        out.append(f"| {a['id']} | " + " | ".join(f"{a['byType'][k][0]}/{a['byType'][k][1]}" for k in sorted(a["byType"])) + " |")
    wrong = [g for g in gens if g.get("auto") is False]
    if wrong:
        out += ["", "## Wrong answers (auto score)", "", "| Arm | id | type | question | answer |", "|---|---|---|---|---|"]
        for g in wrong:
            ans = (g.get("answer") or "").replace("|", "/").replace("\n", " ")[:160]
            out.append(f"| {g['arm']} | {g['id']} | {g['type']} | {g['q']} | {ans} |")
    print("\n".join(out))


if __name__ == "__main__":
    main()
