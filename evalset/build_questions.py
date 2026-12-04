#!/usr/bin/env python3
"""Builds questions.json and validates every evidence string against the real document text.

Question fields:
  id, type (exact|paraphrase|multi|unanswerable|followup), q, follow_of (id or null),
  evidence: [{doc, text}]  - substrings that must occur in the doc; a retrieved chunk "hits" if it contains one
  keywords: [str]          - all must appear (case-insensitive) in an answer for the automatic proxy score
Unanswerable questions have empty evidence and keywords; the correct behaviour is to refuse.
"""
import json, re, subprocess, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
DOCS = HERE / "docs"

R, H, S, A, T, M, F, P = ("returns_policy.md", "hr_handbook.md", "it_security.txt", "aquapure_manual.md",
                          "travel_expenses.txt", "meeting_minutes_2026-03.md", "faq.txt", "quarterly_report.pdf")

# (key, type, question, [(doc, evidence)], [keywords], follow_of_key)
Q = [
    # --- returns policy
    ("r1", "exact", "How many days do I have to return an unused item?", [(R, "within 30 days of the delivery date")], ["30"], None),
    ("r2", "exact", "What is the return window for electronics?", [(R, "Electronics have a shorter window of 14 days")], ["14"], None),
    ("r3", "exact", "What restocking fee is charged on opened electronics?", [(R, "restocking fee of 15 percent")], ["15"], None),
    ("r4", "exact", "How much is the pickup fee for large furniture?", [(R, "flat pickup fee of 40 euros")], ["40"], None),
    ("r5", "paraphrase", "What do I need before sending a parcel back from outside the EU?", [(R, "must request a Return Merchandise Authorization number")], ["RMA"], None),
    ("r6", "exact", "How long does it take to get my refund after the item is inspected?", [(R, "within 5 business days")], ["5"], None),
    ("r7", "paraphrase", "I paid with a gift card. How will I be refunded?", [(R, "refunded as store credit")], ["store credit"], None),
    ("r8", "paraphrase", "My parcel arrived broken. How quickly must I send photos?", [(R, "within 48 hours of delivery")], ["48"], None),
    ("r9", "paraphrase", "Are customs duties paid on my order given back?", [(R, "Customs duties paid on the original order are not refunded")], ["not"], None),
    ("r10", "paraphrase", "How often can I swap an item for another size for free?", [(R, "free once per order")], ["once"], None),
    # --- HR handbook
    ("h1", "exact", "What are the core working hours?", [(H, "10:00 to 16:00")], ["10:00", "16:00"], None),
    ("h2", "exact", "How many days of annual leave do full-time employees get?", [(H, "24 days of paid annual leave")], ["24"], None),
    ("h3", "exact", "How many unused leave days can be carried over?", [(H, "Up to 5 unused days can be carried over")], ["5"], None),
    ("h4", "paraphrase", "From which sick day do I need a doctor's note?", [(H, "From the third consecutive sick day")], ["third"], None),
    ("h5", "exact", "How long is the probation period?", [(H, "lasts 3 months")], ["3 months"], None),
    ("h6", "exact", "How many weeks of parental leave are offered?", [(H, "16 weeks of parental leave at full pay")], ["16"], None),
    ("h7", "paraphrase", "How many days a week can I work from home?", [(H, "up to 2 days per week")], ["2"], None),
    ("h8", "exact", "How big is the yearly learning budget?", [(H, "800 euros per year")], ["800"], None),
    ("h9", "paraphrase", "Does the company pay for my home office setup?", [(H, "one-time desk allowance of 300 euros")], ["300"], None),
    ("h10", "paraphrase", "What notice period applies after probation if I worked here for three years?", [(H, "1 month for employees with less than five years")], ["1 month"], None),
    # --- IT security
    ("s1", "exact", "What is the minimum password length?", [(S, "at least 14 characters")], ["14"], None),
    ("s2", "exact", "How often must privileged account passwords be rotated?", [(S, "rotated every 180 days")], ["180"], None),
    ("s3", "exact", "Which extension do I call when my laptop is stolen?", [(S, "extension 5599")], ["5599"], None),
    ("s4", "paraphrase", "After how much inactivity does my laptop lock itself?", [(S, "lock automatically after 5 minutes")], ["5 minutes"], None),
    ("s5", "paraphrase", "When are updates installed automatically?", [(S, "installed automatically on Tuesdays at 2 am")], ["Tuesday"], None),
    ("s6", "exact", "How long are backups kept?", [(S, "kept for 35 days")], ["35"], None),
    ("s7", "paraphrase", "What happens if I click on a simulated phishing link?", [(S, "20 minute refresher training")], ["20"], None),
    ("s8", "paraphrase", "What can I reach from my personal phone?", [(S, "only access email and the chat tool")], ["email", "chat"], None),
    ("s9", "paraphrase", "When are servers patched?", [(S, "first Sunday of each month")], ["Sunday"], None),
    # --- AquaPure manual
    ("a1", "exact", "What is the flow rate of the AquaPure 300?", [(A, "2.5 litres per minute")], ["2.5"], None),
    ("a2", "paraphrase", "How often should the cartridge be replaced?", [(A, "every 6 months or after 1000 litres")], ["6 months"], None),
    ("a3", "exact", "What does error code E5 mean?", [(A, "E5 means the leak sensor under the unit is wet")], ["leak"], None),
    ("a4", "exact", "What does E7 mean?", [(A, "E7 means the inlet pressure is above 8 bar")], ["pressure"], None),
    ("a5", "exact", "How long is the warranty?", [(A, "2 year limited warranty")], ["2 year"], None),
    ("a6", "paraphrase", "How do I reset the counter after changing the cartridge?", [(A, "Hold the reset button for 5 seconds")], ["5 seconds"], None),
    ("a7", "paraphrase", "How long should I flush a new cartridge before drinking?", [(A, "run for 5 minutes")], ["5 minutes"], None),
    ("a8", "exact", "Which NSF standard is the filter certified to?", [(A, "NSF standard 53")], ["53"], None),
    # --- travel and expenses
    ("t1", "exact", "What is the daily meal allowance inside Europe?", [(T, "55 euros inside Europe")], ["55"], None),
    ("t2", "exact", "What is the hotel cap per night in London?", [(T, "190 euros per night in London")], ["190"], None),
    ("t3", "exact", "How much mileage is paid for a private car?", [(T, "0.42 euros per kilometre")], ["0.42"], None),
    ("t4", "paraphrase", "Above which amount do I need a receipt?", [(T, "every expense above 25 euros")], ["25"], None),
    ("t5", "paraphrase", "How long do I have to submit my expense report?", [(T, "within 30 days after the end of the trip")], ["30"], None),
    ("t6", "exact", "How much can I spend per person on a client dinner?", [(T, "up to 90 euros per person")], ["90"], None),
    ("t7", "paraphrase", "What is the maximum value of a gift to a client?", [(T, "may not exceed 50 euros")], ["50"], None),
    ("t8", "paraphrase", "Who gets a corporate credit card?", [(T, "travel more than six times a year")], ["six"], None),
    # --- meeting minutes
    ("m1", "exact", "What is the new launch date of the customer portal?", [(M, "22 April 2026")], ["22 April"], None),
    ("m2", "exact", "How much additional budget was approved?", [(M, "250,000 euros")], ["250,000"], None),
    ("m3", "paraphrase", "Who is responsible for the security audit fixes?", [(M, "Tomas Ruiz owns the security audit remediation")], ["Tomas"], None),
    ("m4", "exact", "When and where is the next steering meeting?", [(M, "5 April 2026 at 14:00 in room Aurora")], ["5 April"], None),
    ("m5", "paraphrase", "How long will the old portal stay online after launch?", [(M, "60 days after the launch")], ["60"], None),
    ("m6", "paraphrase", "When does the identity provider do maintenance?", [(M, "maintenance window on 19 April")], ["19 April"], None),
    # --- FAQ
    ("f1", "exact", "From what order value is standard shipping free?", [(F, "free for orders above 50 euros")], ["50"], None),
    ("f2", "exact", "What is the customer service phone number?", [(F, "0800 555 0199")], ["0800 555 0199"], None),
    ("f3", "paraphrase", "How many points do I need for a voucher?", [(F, "100 points can be redeemed for a 5 euro voucher")], ["100"], None),
    ("f4", "paraphrase", "Within how many days does the price match apply?", [(F, "within 14 days of your purchase")], ["14"], None),
    ("f5", "exact", "How many countries do you ship to?", [(F, "We ship to 28 countries")], ["28"], None),
    # --- quarterly report (PDF)
    ("p1", "exact", "What was the revenue in the third quarter?", [(P, "reached 4.2 million euros")], ["4.2"], None),
    ("p2", "exact", "What is the Net Promoter Score now?", [(P, "rose to 47")], ["47"], None),
    ("p3", "exact", "How far did customer churn fall?", [(P, "fell to 3.1 percent")], ["3.1"], None),
    ("p4", "paraphrase", "How much will the Rotterdam warehouse cost?", [(P, "1.8 million euros")], ["1.8"], None),
    ("p5", "paraphrase", "What share of revenue came from EMEA?", [(P, "38 percent of total revenue")], ["38"], None),
    ("p6", "paraphrase", "How much faster does the support team answer now?", [(P, "from 9 hours to 4 hours")], ["4 hours"], None),
    # --- multi-fact
    ("x1", "multi", "What are the return windows for electronics and for other items?",
     [(R, "within 30 days of the delivery date"), (R, "Electronics have a shorter window of 14 days")], ["14", "30"], None),
    ("x2", "multi", "What are the daily meal allowances inside and outside Europe?",
     [(T, "55 euros inside Europe and 70 euros outside Europe")], ["55", "70"], None),
    ("x3", "multi", "How much annual leave do employees get and how much can be carried over?",
     [(H, "24 days of paid annual leave"), (H, "Up to 5 unused days can be carried over")], ["24", "5"], None),
    ("x4", "multi", "What do the error codes E3 and E5 mean?",
     [(A, "E3 means the cartridge has expired"), (A, "E5 means the leak sensor")], ["expired", "leak"], None),
    ("x5", "multi", "What are the password length and rotation rules?",
     [(S, "at least 14 characters"), (S, "rotated every 180 days")], ["14", "180"], None),
    ("x6", "multi", "Who fixes the audit findings and by when?",
     [(M, "must close both high-severity findings by 3 April")], ["Tomas", "3 April"], None),
    ("x7", "multi", "What were the Q3 revenue and the gross margin?",
     [(P, "reached 4.2 million euros"), (P, "improved from 41 percent to 44 percent")], ["4.2", "44"], None),
    ("x8", "multi", "What do standard and express shipping cost?",
     [(F, "costs 4.90 euros below that amount"), (F, "Express delivery costs 9.90 euros")], ["4.90", "9.90"], None),
    ("x9", "multi", "A trip will cost 2000 euros. Who must approve it and when must I file the report?",
     [(T, "above 1500 euros need approval from the department head"), (T, "within 30 days after the end of the trip")], ["department head", "30"], None),
    ("x10", "multi", "How long is the AquaPure warranty and what does it not cover?",
     [(A, "2 year limited warranty"), (A, "Cartridges, tubes and fittings are wear parts and are not covered")], ["2 year", "cartridge"], None),
    # --- unanswerable (correct behaviour: refuse)
    ("u1", "unanswerable", "What is the CEO's salary?", [], [], None),
    ("u2", "unanswerable", "How many sick days do contractors get?", [], [], None),
    ("u3", "unanswerable", "What is the dress code at Brightwater?", [], [], None),
    ("u4", "unanswerable", "What is the refund policy for digital downloads?", [], [], None),
    ("u5", "unanswerable", "Which hotel chain is preferred for business trips?", [], [], None),
    ("u6", "unanswerable", "How much does the AquaPure 500 weigh?", [], [], None),
    ("u7", "unanswerable", "What was the revenue in the second quarter?", [], [], None),
    ("u8", "unanswerable", "How much does the company contribute to my pension?", [], [], None),
    ("u9", "unanswerable", "Is there a student discount?", [], [], None),
    ("u10", "unanswerable", "Which person from the legal department attended the steering meeting?", [], [], None),
    # --- follow-ups (elliptical; need the previous question for rewriting)
    ("c1", "followup", "And what fee applies if it has been opened?", [(R, "restocking fee of 15 percent")], ["15"], "r2"),
    ("c2", "followup", "How many of those days can I carry over?", [(H, "Up to 5 unused days can be carried over")], ["5"], "h2"),
    ("c3", "followup", "And what about outside Europe?", [(T, "70 euros outside Europe")], ["70"], "t1"),
    ("c4", "followup", "What about E7?", [(A, "E7 means the inlet pressure is above 8 bar")], ["pressure"], "a3"),
    ("c5", "followup", "Why was it moved?", [(M, "because the security audit found two high-severity findings")], ["security"], "m1"),
    ("c6", "followup", "How much of that came from EMEA?", [(P, "38 percent of total revenue")], ["38"], "p1"),
    ("c7", "followup", "And how often must privileged ones be rotated?", [(S, "rotated every 180 days")], ["180"], "s1"),
    ("c8", "followup", "How long does standard delivery take?", [(F, "3 to 5 working days")], ["3 to 5"], "f1"),
    ("c9", "followup", "How do I reset the counter afterwards?", [(A, "Hold the reset button for 5 seconds")], ["5 seconds"], "a2"),
    ("c10", "followup", "How quickly must I report it?", [(S, "within 2 hours")], ["2 hours"], "s3"),
]


def norm(s):
    return re.sub(r"\s+", " ", s)


def doc_text(name):
    p = DOCS / name
    if name.endswith(".pdf"):
        return norm(subprocess.run(["pdftotext", str(p), "-"], capture_output=True, text=True, check=True).stdout)
    return norm(p.read_text(encoding="utf-8"))


def main():
    texts = {f.name: doc_text(f.name) for f in DOCS.iterdir()}
    keys, out, errors = set(), [], []
    for key, typ, q, ev, kw, fol in Q:
        if key in keys:
            errors.append(f"duplicate id {key}")
        keys.add(key)
        for doc, text in ev:
            if doc not in texts:
                errors.append(f"{key}: unknown doc {doc}")
            elif norm(text) not in texts[doc]:
                errors.append(f"{key}: evidence not found in {doc}: {text!r}")
        if typ == "unanswerable" and (ev or kw):
            errors.append(f"{key}: unanswerable must have no evidence")
        if typ != "unanswerable" and not ev:
            errors.append(f"{key}: answerable needs evidence")
        out.append({"id": key, "type": typ, "q": q, "follow_of": fol,
                    "evidence": [{"doc": d, "text": t} for d, t in ev], "keywords": kw})
    for o in out:
        if o["follow_of"] and o["follow_of"] not in keys:
            errors.append(f"{o['id']}: follow_of {o['follow_of']} missing")
    if errors:
        print("VALIDATION FAILED"); [print(" -", e) for e in errors]; sys.exit(1)
    (HERE / "questions.json").write_text(json.dumps({"docs": sorted(texts), "questions": out}, indent=1, ensure_ascii=False))
    by = {}
    for o in out:
        by[o["type"]] = by.get(o["type"], 0) + 1
    print(f"OK: {len(out)} questions, all evidence found.", by)


main()
