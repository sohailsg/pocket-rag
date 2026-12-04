#!/usr/bin/env python3
"""Summarise generation-eval logcat output and write a manual scoring sheet.

usage: report_gen.py <logcat.txt> <out_dir>
Outputs: <out_dir>/gen_results.jsonl, <out_dir>/scoring_sheet.csv, and a summary table on stdout.
The CSV has a blank `manual` column (0 = wrong, 1 = partly right, 2 = right and grounded) to be filled by hand.
"""
import csv, json, re, statistics, sys
from collections import defaultdict
from pathlib import Path

log, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
rows = []
for line in log.read_text(errors="replace").splitlines():
    m = re.search(r"EVAL_GEN (\{.*\})", line)
    if m:
        rows.append(json.loads(m.group(1)))
(out / "gen_results.jsonl").write_text("\n".join(json.dumps(r) for r in rows))

with open(out / "scoring_sheet.csv", "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["model", "variant", "id", "type", "question", "answer", "auto", "notFound", "retrievalHit", "manual"])
    for r in rows:
        w.writerow([r.get("model"), r.get("variant"), r["id"], r["type"], r.get("q", ""), r.get("answer", r.get("error", "")),
                    r.get("auto"), r.get("notFound"), r.get("retrievalHit"), ""])

groups = defaultdict(list)
for r in rows:
    groups[(r["model"], r["variant"])].append(r)
med = lambda xs: statistics.median(xs) if xs else 0
print(f"{'model':<18}{'prompt':<8}{'n':>3} {'auto%':>6} {'ans-ok':>7} {'refuse-ok':>10} {'over-refuse':>12} {'cite%':>6} {'ttft s':>7} {'tok/s':>6} {'total s':>8}")
for (m, v), rs in groups.items():
    rs = [r for r in rs if "error" not in r]
    ans = [r for r in rs if r["type"] != "unanswerable"]
    un = [r for r in rs if r["type"] == "unanswerable"]
    pct = lambda a, b: f"{a}/{b}"
    print(f"{m:<18}{v:<8}{len(rs):>3} {100 * sum(r['auto'] for r in rs) / max(1, len(rs)):>5.0f}% "
          f"{pct(sum(r['auto'] for r in ans), len(ans)):>7} {pct(sum(r['auto'] for r in un), len(un)):>10} "
          f"{pct(sum(r['notFound'] for r in ans), len(ans)):>12} "
          f"{100 * sum(bool(r['cited']) for r in ans) / max(1, len(ans)):>5.0f}% "
          f"{med([r['ttftMs'] for r in rs]) / 1000:>7.1f} {med([r['tps'] for r in rs if r['tps']]):>6.1f} {med([r['totalMs'] for r in rs]) / 1000:>8.1f}")
    bytype = defaultdict(lambda: [0, 0])
    for r in rs:
        bytype[r["type"]][0] += r["auto"]; bytype[r["type"]][1] += 1
    print("   by type:", ", ".join(f"{t} {a}/{b}" for t, (a, b) in bytype.items()))
errs = [r for r in rows if "error" in r]
print(f"\n{len(rows)} rows, {len(errs)} errors")
