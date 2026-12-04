#!/usr/bin/env python3
"""Pivot tables of every timing in the collected logcat files, with chunk size as the column pivot.

usage: pivot_times.py logs/*.txt > TIMINGS.md
Times are from the Android emulator (x86_64, CPU): only comparisons between rows are meaningful, not absolute numbers.
"""
import json, re, statistics, sys
from collections import defaultdict
from pathlib import Path

rows = defaultdict(list)
seen = set()
for p in sys.argv[1:]:
    for line in Path(p).read_text(errors="replace").splitlines():
        m = re.search(r"EVAL_(INGEST|ROW|GEN|GENLOAD) (\{.*\})", line)
        if not m or (m.group(1), m.group(2)) in seen:
            continue
        seen.add((m.group(1), m.group(2)))
        try:
            rows[m.group(1)].append(json.loads(m.group(2)))
        except json.JSONDecodeError:
            pass

med = lambda xs: statistics.median(xs) if xs else None
EMB = lambda r: r.get("embedder", "minilm-l6-v2-f16").replace("all-MiniLM-L6-v2-f16", "minilm-l6-v2-f16")
CORPUS = lambda r: r.get("corpus", "main")
SIZES = [200, 400, 800]
fmt = lambda v, d=0: "–" if v is None else (f"{v:.{d}f}" if d else f"{v:,.0f}")


def pivot(title, note, key_cols, cells, d=0):
    """cells: {(rowkey tuple, size): value}"""
    keys = sorted({k for k, _ in cells})
    print(f"### {title}\n\n{note}\n")
    print("| " + " | ".join(key_cols + [str(s) for s in SIZES]) + " |")
    print("|" + "|".join("---" for _ in key_cols + SIZES) + "|")
    for k in keys:
        print("| " + " | ".join(str(x) for x in k) + " | " + " | ".join(fmt(cells.get((k, s)), d) for s in SIZES) + " |")
    print()


print("# Timing pivot tables (emulator, relative only)\n")
print("Column headings are the chunk size in characters.\n")

# 1) indexing
ing = [i for i in rows["INGEST"] if not i.get("parentRatio")]
for name, f in (("Import time, total seconds (extract + chunk + embed) for the whole corpus", lambda i: (i["ingestMs"] + i["embedMs"]) / 1000),
                ("Embedding time only, seconds", lambda i: i["embedMs"] / 1000),
                ("Embedding time per chunk, ms", lambda i: i["embedMs"] / i["chunks"])):
    cells = defaultdict(list)
    for i in ing:
        cells[((CORPUS(i), EMB(i)), i["chunkSize"])].append(f(i))
    pivot(name, "Whole corpus; lower is faster.", ["corpus", "search model"], {k: med(v) for k, v in cells.items()}, 1)
cells = defaultdict(list)
for i in ing:
    cells[((CORPUS(i), EMB(i)), i["chunkSize"])].append(i["chunks"])
pivot("Chunks created", "More chunks = more to embed and search.", ["corpus", "search model"], {k: med(v) for k, v in cells.items()})

# 2) query latency
cells = defaultdict(list)
for r in rows["ROW"]:
    if r.get("arm", "flat") == "flat":
        cells[((CORPUS(r), EMB(r), r["mode"]), r["chunkSize"])].append(r["medianQueryMs"])
pivot("Search time per query, ms (median)", "Time to find the passages, before the chat model starts. bm25 = keyword only.", ["corpus", "search model", "method"], {k: med(v) for k, v in cells.items()})

# 3) generation
gen = [g for g in rows["GEN"] if "error" not in g and g.get("ttftMs") is not None]
for title, field, scale, d in (("Time to first token, seconds (median)", "ttftMs", 1000, 1), ("Total time per answer, seconds (median)", "totalMs", 1000, 1), ("Generation speed, tokens/second (median)", "tps", 1, 1)):
    cells = defaultdict(list)
    for g in gen:
        if field == "tps" and not g.get("tps"):
            continue
        cells[((CORPUS(g), g["model"], f"{g['variant']}", g.get("nCtx"), g.get("k")), g["chunkSize"])].append(g[field] / scale)
    pivot(title, "Chat-model answer generation. Rows differ in context size (n_ctx) and passages (k), so compare like with like.", ["corpus", "chat model", "prompt", "n_ctx", "k"], {k: med(v) for k, v in cells.items()}, d)
cells = defaultdict(list)
for g in gen:
    cells[((CORPUS(g), g["model"], g["variant"], g.get("nCtx"), g.get("k")), g["chunkSize"])].append(1)
pivot("Questions timed (n)", "Number of answers behind each generation cell.", ["corpus", "chat model", "prompt", "n_ctx", "k"], {k: len(v) for k, v in cells.items()})

# 4) model load
print("### Chat-model load time, seconds\n")
print("| model | n_ctx | load s |\n|---|---|---|")
for g in rows["GENLOAD"]:
    print(f"| {g['model']} | {g['nCtx']} | {g['loadMs']/1000:.1f} |")
