#!/usr/bin/env python3
"""Build knowledge.db for LocalVoiceRAG on a PC.

    python ingest.py --input ./docs --output ./knowledge.db
    python ingest.py --output ./knowledge.db --test-query "how long is the warranty?"

Embeddings come from the same int8 ONNX export of sentence-transformers/all-MiniLM-L6-v2 that the Android app runs,
with the same WordPiece vocabulary, mean pooling and L2 normalisation. The files are downloaded once into tools/.cache.
"""
import argparse
import hashlib
import sqlite3
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np

REPO = "https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
MODEL_FILES = {  # local name: (url path, sha256)
    "all-MiniLM-L6-v2-int8.onnx": ("onnx/model_qint8_arm64.onnx", "4278337fd0ff3c68bfb6291042cad8ab363e1d9fbc43dcb499fe91c871902474"),
    "vocab.txt": ("vocab.txt", "07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3"),
}
CACHE = Path(__file__).resolve().parent / ".cache"
DIM = 384
MAX_TOKENS = 128  # same limit as WordPieceTokenizer.kt, including [CLS] and [SEP]
CHUNK_WORDS = 300
OVERLAP_WORDS = 40
EXTENSIONS = {".txt", ".md", ".pdf"}


def fetch_model() -> Path:
    CACHE.mkdir(exist_ok=True)
    for name, (remote, sha) in MODEL_FILES.items():
        target = CACHE / name
        if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest() == sha:
            continue
        print(f"Downloading {name} ...", file=sys.stderr)
        tmp = target.with_suffix(target.suffix + ".tmp")
        urllib.request.urlretrieve(f"{REPO}/{remote}", tmp)
        if hashlib.sha256(tmp.read_bytes()).hexdigest() != sha:
            tmp.unlink()
            sys.exit(f"Checksum mismatch for {name}")
        tmp.replace(target)
    return CACHE


class Embedder:
    def __init__(self):
        import onnxruntime as ort
        from tokenizers import BertWordPieceTokenizer

        cache = fetch_model()
        self.tokenizer = BertWordPieceTokenizer(str(cache / "vocab.txt"), lowercase=True)
        self.session = ort.InferenceSession(str(cache / "all-MiniLM-L6-v2-int8.onnx"), providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.session.get_inputs()}
        self.cls = self.tokenizer.token_to_id("[CLS]")
        self.sep = self.tokenizer.token_to_id("[SEP]")

    def _run(self, ids):
        ids = np.array([[self.cls, *ids, self.sep]], dtype=np.int64)
        feed = {"input_ids": ids, "attention_mask": np.ones_like(ids), "token_type_ids": np.zeros_like(ids)}
        hidden = self.session.run(None, {k: v for k, v in feed.items() if k in self.inputs})[0][0]
        return hidden.mean(axis=0)  # no padding, so a plain mean is the masked mean

    def embed(self, text: str) -> np.ndarray:
        """One normalised vector. Text longer than 128 tokens is split into windows whose vectors are averaged
        (weighted by length), so the end of a 300-word chunk still counts."""
        ids = self.tokenizer.encode(text, add_special_tokens=False).ids
        size = MAX_TOKENS - 2
        windows = [ids[i:i + size] for i in range(0, max(len(ids), 1), size)]
        total = np.zeros(DIM, dtype=np.float32)
        for w in windows:
            v = self._run(w)
            total += v / max(np.linalg.norm(v), 1e-12) * max(len(w), 1)
        return (total / max(np.linalg.norm(total), 1e-12)).astype("<f4")


def read_file(path: Path) -> str:
    if path.suffix.lower() == ".pdf":
        from pypdf import PdfReader

        return "\n".join(page.extract_text() or "" for page in PdfReader(str(path)).pages)
    return path.read_text(encoding="utf-8", errors="replace")


def chunk_words(text: str, size: int = CHUNK_WORDS, overlap: int = OVERLAP_WORDS):
    words = text.split()
    for start in range(0, len(words), size - overlap):
        yield " ".join(words[start:start + size])
        if start + size >= len(words):
            break


def build(input_dir: Path, output: Path):
    files = sorted(p for p in input_dir.rglob("*") if p.is_file() and p.suffix.lower() in EXTENSIONS)
    if not files:
        sys.exit(f"No .txt, .md or .pdf files in {input_dir}")
    embedder = Embedder()
    tmp = output.with_suffix(output.suffix + ".tmp")
    tmp.unlink(missing_ok=True)
    db = sqlite3.connect(tmp)
    db.execute("CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT, content TEXT, embedding BLOB)")
    # Per-source position of each chunk, kept beside the main table so its schema stays exactly as specified.
    db.execute("CREATE TABLE chunk_index (chunk_id INTEGER PRIMARY KEY REFERENCES chunks(id), position INTEGER)")
    total = 0
    for path in files:
        name = path.relative_to(input_dir).as_posix()
        n = 0
        for position, content in enumerate(chunk_words(read_file(path))):
            blob = embedder.embed(content).tobytes()
            assert len(blob) == DIM * 4
            row = db.execute("INSERT INTO chunks (source, content, embedding) VALUES (?, ?, ?)", (name, content, blob))
            db.execute("INSERT INTO chunk_index VALUES (?, ?)", (row.lastrowid, position))
            n += 1
        if n == 0:
            print(f"  {name}: no text found (a scanned PDF needs OCR), skipped", file=sys.stderr)
        else:
            print(f"  {name}: {n} chunk(s)")
        total += n
    db.commit()
    db.close()
    tmp.replace(output)
    print(f"Wrote {total} chunks from {len(files)} file(s) to {output}")
    return embedder


def test_query(db_path: Path, query: str, embedder=None, top_k: int = 3):
    embedder = embedder or Embedder()
    embedder.embed("warm up")  # model start-up is not part of query latency
    db = sqlite3.connect(db_path)

    start = time.perf_counter()
    q = embedder.embed(query)
    rows = db.execute("SELECT id, embedding FROM chunks").fetchall()
    matrix = np.frombuffer(b"".join(r[1] for r in rows), dtype="<f4").reshape(len(rows), DIM)
    scores = matrix @ q  # both sides are unit vectors, so the dot product is the cosine
    best = np.argsort(-scores)[:top_k]
    hits = []
    for i in best:
        source, content, position = db.execute(
            "SELECT c.source, c.content, x.position FROM chunks c LEFT JOIN chunk_index x ON x.chunk_id = c.id WHERE c.id = ?",
            (rows[i][0],),
        ).fetchone()
        hits.append((float(scores[i]), source, position, content))
    ms = (time.perf_counter() - start) * 1000
    db.close()

    print(f'\nQuery: "{query}"  ({len(rows)} chunks searched in {ms:.1f} ms)')
    for rank, (score, source, position, content) in enumerate(hits, 1):
        print(f"{rank}. score {score:.3f}  {source} #{position}\n   {content[:200]}{'...' if len(content) > 200 else ''}")


def main():
    ap = argparse.ArgumentParser(description="Build the LocalVoiceRAG knowledge database.")
    ap.add_argument("--input", type=Path, help="folder with .txt, .md or .pdf files")
    ap.add_argument("--output", type=Path, default=Path("knowledge.db"))
    ap.add_argument("--test-query", help="print the top 3 chunks for this question")
    args = ap.parse_args()

    if not args.input and not args.test_query:
        ap.error("give --input to build, --test-query to search, or both")
    embedder = None
    if args.input:
        if not args.input.is_dir():
            ap.error(f"{args.input} is not a folder")
        embedder = build(args.input, args.output)
    if args.test_query:
        if not args.output.exists():
            ap.error(f"{args.output} does not exist; build it with --input first")
        test_query(args.output, args.test_query, embedder)


if __name__ == "__main__":
    main()
