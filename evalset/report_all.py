#!/usr/bin/env python3
"""Turn collected logcat files into markdown result tables.

usage: report_all.py <logcat.txt> [more logcat files...]  >  RESULTS.md
Understands EVAL_ROW (retrieval), EVAL_INGEST, EVAL_SCALE, EVAL_QUANT and EVAL_GEN lines.
"""
import json, re, statistics, sys
from collections import defaultdict
from pathlib import Path


def parse(paths):
    out = defaultdict(list)
    seen = set()  # overlapping logcat captures contain the same line more than once
    for p in paths:
        for line in Path(p).read_text(errors="replace").splitlines():
            m = re.search(r"EVAL_(ROW|INGEST|SCALE|QUANT|GEN) (\{.*\})", line)
            if m and (m.group(1), m.group(2)) not in seen:
                seen.add((m.group(1), m.group(2)))
                try:
                    out[m.group(1)].append(json.loads(m.group(2)))
                except json.JSONDecodeError:
                    pass
    return out


def table(headers, rows):
    s = "| " + " | ".join(headers) + " |\n|" + "|".join("---" for _ in headers) + "|\n"
    return s + "\n".join("| " + " | ".join(str(c) for c in r) + " |" for r in rows) + "\n"


def f2(x):
    return f"{x:.2f}"


d = parse(sys.argv[1:])
print("# Results\n")

if d["ROW"]:
    print("## Retrieval (72 answerable non-follow-up questions, top 5)\n")
    rows = []
    for r in d["ROW"]:
        m = r["main"]
        rows.append([r.get("embedder", "all-MiniLM-L6-v2-f16"), r.get("arm", "flat"), r["chunkSize"], r["mode"], r["chunks"], f2(m["hit1"]), f2(m["hit3"]),
                     f2(m["hit5"]), f2(m["mrr"]), f2(r["followup_raw"]["hit5"]), f2(r["followup_ctx"]["hit5"]), r["medianQueryMs"]])
    print(table(["embedder", "arm", "chunk", "mode", "chunks", "hit@1", "hit@3", "hit@5", "MRR", "follow-up raw hit@5", "follow-up +context hit@5", "ms/query"], rows))
    ing = d["INGEST"]
    if ing:
        print(table(["embedder", "chunk", "parent x", "chunks", "ingest ms", "embed ms"],
                    [[i.get("embedder", "all-MiniLM-L6-v2-f16"), i["chunkSize"], i.get("parentRatio", 0), i["chunks"], i["ingestMs"], i["embedMs"]] for i in ing]))

if d["SCALE"]:
    print("## Scale (real embeddings of synthetic distractors + 8 real documents)\n")
    rows = []
    for r in d["SCALE"]:
        l = r["latencyMedianMs"]
        rows.append([r["chunks"], r["docs"], r["growSecs"], r["embedMsPerChunk"], l["bm25"], l["bruteJs"], l["sqliteVecScan"], l["vec0"],
                     f"{r['top1AgreeBruteVsScan']:.2f}/{r['top1AgreeBruteVsVec0']:.2f}", r["vec0BuildMs"]])
    print(table(["chunks", "docs", "grow s", "embed ms/chunk", "bm25 ms", "JS brute ms", "sqlite-vec scan ms", "vec0 ms", "top-1 agree (scan/vec0)", "vec0 build ms"], rows))
    rows = []
    for r in d["SCALE"]:
        q = r["quality"]
        rows.append([r["chunks"]] + [f"{f2(q[m]['hit1'])} / {f2(q[m]['hit5'])} / {f2(q[m]['mrr'])}" for m in ("bm25", "vector", "hybrid")])
    print("Quality at each size (hit@1 / hit@5 / MRR):\n")
    print(table(["chunks", "bm25", "vector", "hybrid"], rows))

if d["QUANT"]:
    print("## float32 vs int8 vectors\n")
    rows = []
    for r in d["QUANT"]:
        rows.append([r["vectors"], r["dim"], f"{r['vectorMBFloat32']:.1f}", f"{r['vectorMBInt8']:.1f}", f"{f2(r['float32']['hit1'])} / {f2(r['float32']['hit5'])} / {r['float32']['mrr']:.3f}",
                     f"{f2(r['int8']['hit1'])} / {f2(r['int8']['hit5'])} / {r['int8']['mrr']:.3f}", f"{r['top5OverlapMean']:.3f}", f"{r['top1AgreeMean']:.3f}"])
    print(table(["vectors", "dim", "float32 MB", "int8 MB", "float32 hit@1/hit@5/MRR", "int8 hit@1/hit@5/MRR", "top-5 overlap", "top-1 agree"], rows))

if d["GEN"]:
    print("## Generation (keyword proxy score, not manual)\n")
    groups = defaultdict(list)
    for r in d["GEN"]:
        groups[(r["model"], r["variant"] + ("+retry" if "retried" in r else ""), r.get("nCtx"), r.get("k"))].append(r)
    med = lambda xs: statistics.median(xs) if xs else 0
    rows = []
    for (m, v, c, k), rs in groups.items():
        rs = [r for r in rs if "error" not in r]
        ans = [r for r in rs if r["type"] != "unanswerable"]
        un = [r for r in rs if r["type"] == "unanswerable"]
        rows.append([m, v, c, k, len(rs), f"{100 * sum(r['auto'] for r in rs) / max(1, len(rs)):.0f}%", f"{sum(r['auto'] for r in ans)}/{len(ans)}",
                     f"{sum(r['auto'] for r in un)}/{len(un)}", f"{sum(r['notFound'] for r in ans)}/{len(ans)}",
                     f"{100 * sum(bool(r['cited']) for r in ans) / max(1, len(ans)):.0f}%", f"{med([r['ttftMs'] for r in rs]) / 1000:.1f}",
                     f"{med([r['tps'] for r in rs if r['tps']]):.1f}", f"{med([r['totalMs'] for r in rs]) / 1000:.1f}"])
    print(table(["model", "prompt", "n_ctx", "k", "n", "auto-correct", "answerable ok", "unanswerable refused", "over-refusals", "cites", "TTFT s", "tok/s", "total s"], rows))
