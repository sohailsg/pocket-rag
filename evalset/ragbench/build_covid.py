#!/usr/bin/env python3
"""Build an on-device eval set from RAGBench / covidqa (galileo-ai/ragbench).

Each retrieved passage becomes one Markdown file ("# Title" + passage), so the app ingests it exactly like a
user's .md document. Questions keep only rows whose reference answer was judged supported by its documents
(adherence_score True) and that have annotated relevant sentences. Evidence = the start of each relevant sentence.

usage: python3 build_covid.py [N_QUESTIONS=60] [SPLIT=test]
"""
import hashlib, json, re, sys
from pathlib import Path
from datasets import load_dataset

N = int(sys.argv[1]) if len(sys.argv) > 1 else 60
SPLIT = sys.argv[2] if len(sys.argv) > 2 else "test"
HERE = Path(__file__).parent
DOCS = HERE / "docs"
DOCS.mkdir(exist_ok=True)

ds = load_dataset("galileo-ai/ragbench", "covidqa")[SPLIT]
rows = [r for r in ds if r["adherence_score"] and r["all_relevant_sentence_keys"] and len(r["response"].split()) >= 6]
step = max(1, len(rows) // N)
rows = rows[::step][:N]

norm = lambda s: re.sub(r"\s+", " ", s).strip()
files = {}  # sha -> (name, text)
questions = []
for r in rows:
    names = []
    sent = {}  # key -> (doc name, text)
    for d, sents in enumerate(r["documents_sentences"]):
        title = norm(sents[0][1]).removeprefix("Title:").strip() if sents else ""
        body = [norm(t).removeprefix("Passage:").strip() if i == 1 else norm(t) for i, (k, t) in enumerate(sents[1:], start=1)]
        text = f"# {title}\n\n" + " ".join(body)
        sha = hashlib.sha1(text.encode()).hexdigest()[:10]
        name = f"cv_{sha}.md"
        files[sha] = (name, text)
        names.append(name)
        for i, (k, t) in enumerate(sents):
            sent[k] = (name, norm(t).removeprefix("Passage:").strip())
    ev = []
    for k in r["all_relevant_sentence_keys"]:
        if k in sent and len(sent[k][1]) >= 25:
            ev.append({"doc": sent[k][0], "text": sent[k][1][:60]})
    ev = ev[:5]
    if not ev:
        continue
    multi = len({e["doc"] for e in ev}) > 1
    questions.append({
        "id": f"cv{r['id']}", "type": "multi" if multi else "exact", "q": norm(r["question"]), "follow_of": None,
        "evidence": ev, "keywords": [], "reference": norm(r["response"]),
    })

for name, text in files.values():
    (DOCS / name).write_text(text + "\n")
out = {"docs": sorted(n for n, _ in files.values()), "questions": questions}
for dest in (HERE / "questions_covid.json", HERE.parent.parent / "RagApp/src/eval/questions_covid.json"):
    dest.write_text(json.dumps(out, indent=1))
tot = sum(len(t) for _, t in files.values())
print(f"{len(questions)} questions ({sum(q['type']=='multi' for q in questions)} multi-document), {len(files)} documents, {tot/1000:.0f} k chars, avg {tot//len(files)} chars/doc")
