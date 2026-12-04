#!/usr/bin/env python3
"""Builds the HARD corpus: near-duplicate documents (3 product manuals, 3 country return policies)
that differ only in their numbers, plus questions that are only answerable from the right variant.
Writes docs/ and ../questions_hard.json. Validates that every evidence string is unique to its document."""
import json, re, sys
from pathlib import Path
HERE = Path(__file__).resolve().parent
DOCS = HERE / "docs"; DOCS.mkdir(exist_ok=True)

MODELS = {  # name: flow, cartridge months, litres, warranty yrs, max bar, E3 days, E5 mm, flush min, reset s, tank l, noise dB
    "300": dict(flow="2.5", mo=6, litres=1000, war=2, bar=8, flush=5, reset=5, tank=4, db=38, filt="0.5 micron"),
    "500": dict(flow="3.8", mo=9, litres=1500, war=3, bar=9, flush=8, reset=7, tank=6, db=41, filt="0.3 micron"),
    "700": dict(flow="5.2", mo=12, litres=2400, war=5, bar=10, flush=10, reset=10, tank=9, db=44, filt="0.1 micron"),
}
def manual(n, m):
    return f"""# AquaPure {n} User Manual

## Specifications

The AquaPure {n} delivers a flow rate of {m['flow']} litres per minute and has a {m['tank']} litre storage tank. It filters down to {m['filt']} and runs at {m['db']} dB. The maximum inlet pressure of the AquaPure {n} is {m['bar']} bar.

## Cartridge replacement

The AquaPure {n} cartridge must be replaced every {m['mo']} months or after {m['litres']} litres, whichever comes first. After changing the cartridge on the AquaPure {n}, hold the reset button for {m['reset']} seconds until the light blinks twice. Flush a new AquaPure {n} cartridge by letting water run for {m['flush']} minutes before drinking.

## Error codes

On the AquaPure {n}, E3 means the cartridge has expired and must be replaced. E5 means the leak sensor under the unit is wet; switch the AquaPure {n} off and dry the base. E7 means the inlet pressure is above {m['bar']} bar and a pressure reducer is needed.

## Warranty

The AquaPure {n} comes with a {m['war']} year limited warranty. Cartridges, tubes and fittings are wear parts and are not covered.
"""
C = {  # country: window, electronics window, restock %, pickup eur, refund days, photos hours, currency note
    "Germany": dict(f="de", win=30, el=14, rs=15, pick=40, rd=5, ph=48, rma="RMA-DE", cur="euros"),
    "France": dict(f="fr", win=45, el=21, rs=10, pick=55, rd=10, ph=72, rma="RMA-FR", cur="euros"),
    "United Kingdom": dict(f="uk", win=28, el=10, rs=20, pick=35, rd=7, ph=24, rma="RMA-UK", cur="pounds"),
}
def policy(c, v):
    return f"""# Brightwater Returns Policy for {c}

## Return window

Customers in {c} may return unused items within {v['win']} days of the delivery date for a full refund. Electronics bought in {c} have a shorter window of {v['el']} days. Items marked as final sale cannot be returned.

## Fees

Opened electronics returned in {c} are charged a restocking fee of {v['rs']} percent of the purchase price. Large furniture items carry a flat pickup fee of {v['pick']} {v['cur']} in {c}.

## Refunds

Refunds in {c} are issued to the original payment method within {v['rd']} business days after the returned item is inspected. Gift card purchases are refunded as store credit.

## Damaged items

If an item arrives damaged in {c}, the customer must send photos within {v['ph']} hours of delivery. Return labels for {c} carry the prefix {v['rma']} followed by six digits.
"""
for n, m in MODELS.items():
    (DOCS / f"aquapure_{n}.md").write_text(manual(n, m))
for c, v in C.items():
    (DOCS / f"returns_{v['f']}.md").write_text(policy(c, v))

Q = []
def add(key, typ, q, doc, ev, kw, fol=None):
    Q.append((key, typ, q, [(doc, ev)] if doc else [], kw, fol))
for n, m in MODELS.items():
    d = f"aquapure_{n}.md"
    add(f"p{n}a", "exact", f"What is the flow rate of the AquaPure {n}?", d, f"flow rate of {m['flow']} litres per minute", [m['flow']])
    add(f"p{n}b", "exact", f"How often must the AquaPure {n} cartridge be replaced?", d, f"every {m['mo']} months", [f"{m['mo']} months"])
    add(f"p{n}c", "paraphrase", f"How long is the warranty on the AquaPure {n}?", d, f"{m['war']} year limited warranty", [f"{m['war']} year"])
    add(f"p{n}d", "paraphrase", f"For how long do I run water through a fresh cartridge on the AquaPure {n}?", d, f"{m['flush']} minutes before drinking", [f"{m['flush']} minutes"])
    add(f"p{n}e", "exact", f"What does E7 mean on the AquaPure {n}?", d, f"above {m['bar']} bar", [str(m['bar'])])
    add(f"p{n}f", "paraphrase", f"How long do I hold the reset button on the AquaPure {n}?", d, f"hold the reset button for {m['reset']} seconds", [f"{m['reset']} seconds"])
    add(f"p{n}g", "exact", f"How large is the storage tank of the AquaPure {n}?", d, f"{m['tank']} litre storage tank", [str(m['tank'])])
for c, v in C.items():
    d = f"returns_{v['f']}.md"
    add(f"c{v['f']}a", "exact", f"How many days do customers in {c} have to return an unused item?", d, f"within {v['win']} days of the delivery date", [str(v['win'])])
    add(f"c{v['f']}b", "exact", f"What is the return window for electronics in {c}?", d, f"shorter window of {v['el']} days", [str(v['el'])])
    add(f"c{v['f']}c", "exact", f"What restocking fee applies to opened electronics in {c}?", d, f"restocking fee of {v['rs']} percent", [str(v['rs'])])
    add(f"c{v['f']}d", "paraphrase", f"How much does furniture pickup cost in {c}?", d, f"flat pickup fee of {v['pick']} {v['cur']}", [str(v['pick'])])
    add(f"c{v['f']}e", "paraphrase", f"How fast are refunds paid out in {c}?", d, f"within {v['rd']} business days", [str(v['rd'])])
    add(f"c{v['f']}f", "paraphrase", f"How soon after delivery must I send photos of a broken parcel in {c}?", d, f"within {v['ph']} hours of delivery", [str(v['ph'])])
# unanswerable: variant does not exist / fact absent
for i, q in enumerate(["What is the flow rate of the AquaPure 900?", "How many days do customers in Spain have to return an unused item?",
                       "What is the noise level of the AquaPure 1000?", "What restocking fee applies in Italy?",
                       "Does the AquaPure 500 support Wi-Fi?", "What is the pickup fee for furniture in Ireland?"], 1):
    Q.append((f"hu{i}", "unanswerable", q, [], [], None))

norm = lambda s: re.sub(r"\s+", " ", s)
texts = {f.name: norm(f.read_text()) for f in DOCS.iterdir()}
errs, out = [], []
for key, typ, q, ev, kw, fol in Q:
    for doc, t in ev:
        hits = [k for k, x in texts.items() if norm(t) in x]
        if hits != [doc]:
            errs.append(f"{key}: evidence {t!r} found in {hits}, wanted only [{doc}]")
    out.append({"id": key, "type": typ, "q": q, "follow_of": fol, "evidence": [{"doc": d, "text": t} for d, t in ev], "keywords": kw})
if errs:
    print("\n".join(errs)); sys.exit(1)
(HERE.parent / "questions_hard.json").write_text(json.dumps({"docs": sorted(texts), "questions": out}, indent=1))
print(len(out), "questions;", len(texts), "docs")
