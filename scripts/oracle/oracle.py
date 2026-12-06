"""Independent oracle for the Kasauti engine (Developer A).

Written separately from src/engine (different language, exact Fractions) so a mistake in
the engine is not repeated here. Produces src/engine/oracle-cases.json:
  - named cases from the plan (golden, refund, per-gram making, as-is rate, lump credit,
    missing data) plus blocking cases (unsupported piece, conflicting purity, ...)
  - seeded random cases

Run:  python3 scripts/oracle/oracle.py
Every expected amount is an exact fraction "n/d", or null with the reasons it is unavailable.
"""
import json, random, sys
from fractions import Fraction as F
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "src" / "engine" / "oracle-cases.json"


class NA:
    def __init__(self, *reasons):
        self.reasons = set(reasons)


def comb(f, *xs):
    bad = [x for x in xs if isinstance(x, NA)]
    if bad:
        return NA(*set().union(*[b.reasons for b in bad]))
    return f(*xs)


def tot(xs):
    return comb(lambda *v: sum(v, F(0)), *xs)


def expected(case):
    r = case["rate"]
    if r["taxIncluded"]:
        R = NA("rate_includes_gst")
    else:
        R = F(r["price"]) / (F(r["per"]) * F(r["ppt"]) / 1000)
    pieces = {p["key"]: p for p in case["pieces"]}

    def purity(p):
        if p["nonGold"] != "none":
            return NA("unsupported_piece")
        vals = [F(v) for v in p["fineness"]]
        if not vals:
            return NA("no_purity_evidence")
        if len(set(vals)) > 1:
            return NA("conflicting_purity")
        return vals[0]

    def gw(p):
        return F(p["net"]) if p["net"] is not None else F(p["gross"])

    def fine(p):
        pu = purity(p)
        if isinstance(pu, NA):
            return NA(*(pu.reasons | (R.reasons if isinstance(R, NA) else set())))
        return comb(lambda r: gw(p) * pu / 1000 * r, R)

    old = []
    for q in case["old"]:
        if q["kind"] == "fineness_deduction":
            p = pieces[q["piece"]]
            fv = fine(p)
            ded = comb(lambda x: x * F(q["pct"]) / 100, fv)
            cr = comb(lambda a, b: a - b, fv, ded)
        elif q["kind"] == "rate_per_gram":
            p = pieces[q["piece"]]
            w = p["gross"] if q["appliesTo"] == "gross" else p["net"]
            cr = NA("net_weight_missing") if w is None else F(w) * F(q["rpg"])
            fv = fine(p)
            ded = comb(lambda a, b: a - b, fv, cr)
        else:
            fv = tot([fine(pieces[k]) for k in q["pieces"]])
            cr = F(q["rupees"])
            ded = comb(lambda a, b: a - b, fv, cr)
        old.append(dict(fine=fv, credit=cr, deduction=ded))

    new = []
    for q in case["new"]:
        p = pieces[q["piece"]]
        ref = fine(p)
        if q["grpg"] is not None:
            gold = NA("unsupported_piece") if p["nonGold"] != "none" else gw(p) * F(q["grpg"])
            prem = comb(lambda a, b: a - b, gold, ref)
        else:
            gold, prem = ref, F(0)
        wst = F(0) if q["wastage"] is None else comb(lambda g: g * F(q["wastage"]) / 100, gold)
        mk = q["making"]
        if mk["kind"] == "pct_of_gold":
            making = comb(lambda g: g * F(mk["val"]) / 100, gold)
        elif mk["kind"] == "per_gram":
            making = gw(p) * F(mk["val"])
        else:
            making = F(mk["val"])
        new.append(dict(gold=gold, ref=ref, premium=prem, wastage=wst, making=making))

    before = tot([x for n in new for x in (n["gold"], n["wastage"], n["making"])])
    gst_base = tot([x for n in new for x in (n["gold"], n["making"])])  # confirmed base: gold + making
    g = case["gst"]
    if g["kind"] == "pct":
        gst = comb(lambda b: b * F(g["pct"]) / 100, gst_base)
    elif g["kind"] == "billed_amount":
        gst = F(g["rupees"])
    else:
        gst = NA("gst_amount_unknown")
    other = sum((F(o) for o in case["other"]), F(0))
    bill = tot([before, gst, other])
    credit = tot([o["credit"] for o in old])
    cash = comb(lambda a, b: a - b, bill, credit)
    cost = dict(
        deductions=tot([o["deduction"] for o in old]),
        premium=tot([n["premium"] for n in new]),
        wastage=tot([n["wastage"] for n in new]),
        making=tot([n["making"] for n in new]),
        gst=gst,
        other=other,
    )
    cost["total"] = tot(list(cost.values()))

    # Fine grams per side (spec G_old, G_new): net weight x purity / 1000.
    def grams(side):
        out, bad = F(0), set()
        for p in case["pieces"]:
            if p["side"] != side:
                continue
            pu = purity(p)
            if isinstance(pu, NA):
                bad |= pu.reasons
            else:
                out += gw(p) * pu / 1000
        return NA(*bad) if bad else out

    # Display adjustments (REQ-12): rounded total minus the sum of the rounded lines shown.
    def r0(x):
        if isinstance(x, NA):
            return None
        a = abs(x)
        n = (2 * a.numerator + a.denominator) // (2 * a.denominator)  # half up on magnitude
        return -n if x < 0 else n

    def adj(total, parts):
        t = r0(total)
        ps = [r0(p) for p in parts]
        if t is None or any(p is None for p in ps):
            return None
        return t - sum(ps)

    bill_parts = [x for n in new for x in (n["gold"], n["wastage"], n["making"])] + [gst] + [F(o) for o in case["other"]]
    cr = r0(credit)
    adjs = dict(
        bill=adj(bill, bill_parts),
        credit=adj(credit, [o["credit"] for o in old]),
        cash=None if isinstance(cash, NA) or cr is None or r0(bill) is None else r0(cash) - (r0(bill) - cr),
        cost=adj(cost["total"], [cost[k] for k in ("deductions", "premium", "wastage", "making", "gst", "other")]),
    )

    # Availability (spec P2.6, REQ-02/04): written from the spec table, not from the engine.
    probs = {}
    for p in case["pieces"]:
        if p["nonGold"] != "none":
            probs[p["key"]] = "unsupported"
        elif not p["fineness"]:
            probs[p["key"]] = "no_basis"
        elif len(set(F(v) for v in p["fineness"])) > 1:
            probs[p["key"]] = "conflicting"
    separately = {q["piece"] for q in case["old"] if q["kind"] != "lump_credit"}
    side = {p["key"]: p["side"] for p in case["pieces"]}
    other_na = set()
    for m in (cash, cost["total"]):
        if isinstance(m, NA):
            other_na |= m.reasons - {"unsupported_piece", "no_purity_evidence", "conflicting_purity"}
    if not probs:
        state = "AVAILABLE" if not other_na else "UNAVAILABLE"
    elif all(v == "unsupported" and side[k] == "old" and k in separately for k, v in probs.items()) and not other_na:
        state = "PARTIAL"
    else:
        state = "UNAVAILABLE"

    return dict(rate=R, old=old, new=new, gst=gst, before=before, other=other,
                bill=bill, credit=credit, cash=cash, cost=cost,
                fine=dict(old=grams("old"), new=grams("new")),
                adjust={k: (None if v is None else str(v)) for k, v in adjs.items()},
                availability=state)


def enc(x):
    if x is None or isinstance(x, str):
        return x
    if isinstance(x, NA):
        return {"na": sorted(x.reasons)}
    return f"{x.numerator}/{x.denominator}"


def encode(e):
    if isinstance(e, dict):
        return {k: encode(v) for k, v in e.items()}
    if isinstance(e, list):
        return [encode(v) for v in e]
    return enc(e)


# ---------- named cases ----------

def golden(**over):
    c = dict(
        id="golden", note="Plan CHK-01: synthetic R 14,100/g pure; bangles 30 g @833, chain 10 g @916, 2% deduction; necklace 40 g @916, making 12%, GST 3%",
        rate=dict(price="14100", per="1", ppt="1000", taxIncluded=False),
        pieces=[
            dict(key="bangles", side="old", gross="30", net=None, nonGold="none", fineness=["833"]),
            dict(key="chain", side="old", gross="10", net=None, nonGold="none", fineness=["916"]),
            dict(key="necklace", side="new", gross="40", net=None, nonGold="none", fineness=["916"]),
        ],
        old=[dict(kind="fineness_deduction", piece="bangles", pct="2"), dict(kind="fineness_deduction", piece="chain", pct="2")],
        new=[dict(piece="necklace", grpg=None, making=dict(kind="pct_of_gold", val="12"), wastage=None)],
        gst=dict(kind="pct", pct="3"),
        other=[],
        shop=dict(billTotal="595977", credit="471885", cash="124093"),
    )
    c.update(over)
    return c


def named():
    g = golden()
    cases = [g]
    cases.append(golden(id="refund", note="Old gold worth more than new: shop pays the family",
        pieces=[dict(key="necklace-old", side="old", gross="100", net=None, nonGold="none", fineness=["916"]),
                dict(key="ring", side="new", gross="10", net=None, nonGold="none", fineness=["916"])],
        old=[dict(kind="fineness_deduction", piece="necklace-old", pct="2")],
        new=[dict(piece="ring", grpg=None, making=dict(kind="pct_of_gold", val="12"), wastage=None)], shop={}))
    cases.append(golden(id="per-gram-making", note="Golden with making ₹1,500 per gram",
        new=[dict(piece="necklace", grpg=None, making=dict(kind="per_gram", val="1500"), wastage=None)], shop={}))
    cases.append(golden(id="as-is-rate", note="Bangles bought at shop's ₹11,500 per gram of gross weight; chain by % deduction",
        old=[dict(kind="rate_per_gram", piece="bangles", rpg="11500", appliesTo="gross"), dict(kind="fineness_deduction", piece="chain", pct="2")], shop={}))
    cases.append(golden(id="lump-credit", note="One lump ₹4,50,000 for both old pieces",
        old=[dict(kind="lump_credit", pieces=["bangles", "chain"], rupees="450000")], shop={}))
    cases.append(golden(id="missing-gst", note="GST included but amount unknown: bill, cash and cost unavailable, never 0",
        gst=dict(kind="included_unknown"), shop=dict(billTotal="595977")))
    cases.append(golden(id="rate-includes-gst", note="Rate includes GST: every value that uses the rate is unavailable",
        rate=dict(price="14523", per="1", ppt="1000", taxIncluded=True), shop={}))
    cases.append(golden(id="unsupported-piece", note="Bangles have stones: their credit is blocked",
        pieces=[dict(key="bangles", side="old", gross="30", net=None, nonGold="stones", fineness=["833"])] + g["pieces"][1:], shop={}))
    cases.append(golden(id="conflicting-purity", note="Chain: shop says 916, old hallmark says 875",
        pieces=[g["pieces"][0], dict(key="chain", side="old", gross="10", net=None, nonGold="none", fineness=["916", "875"]), g["pieces"][2]], shop={}))
    cases.append(golden(id="no-purity", note="New necklace has no purity record",
        pieces=g["pieces"][:2] + [dict(key="necklace", side="new", gross="40", net=None, nonGold="none", fineness=[])], shop={}))
    cases.append(golden(id="net-weight-missing", note="Per-gram offer on net weight, no net weight given",
        old=[dict(kind="rate_per_gram", piece="bangles", rpg="11500", appliesTo="net"), dict(kind="fineness_deduction", piece="chain", pct="2")], shop={}))
    cases.append(golden(id="shop-rate-wastage-other", note="Shop's own ₹13,500/g on the necklace, 8% wastage, billed GST, hallmark fee and a discount",
        new=[dict(piece="necklace", grpg="13500", making=dict(kind="lump", val="25000"), wastage="8")],
        gst=dict(kind="billed_amount", rupees="18000"), other=["45", "-500"], shop=dict(billTotal="626545")))
    cases.append(golden(id="ibja-rate", note="Rate as IBJA quotes it: ₹1,41,000 per 10 g of 999 (R = 14,114.11…, not 14,100)",
        rate=dict(price="141000", per="10", ppt="999", taxIncluded=False), shop={}))
    cases.append(golden(id="net-weight-stated", note="Shop states net weights below gross (plain gold)",
        pieces=[dict(key="bangles", side="old", gross="30.250", net="30.000", nonGold="none", fineness=["833"]),
                g["pieces"][1], dict(key="necklace", side="new", gross="40.120", net="40.000", nonGold="none", fineness=["916"])], shop={}))
    cases.append(golden(id="spec-test-04", note="Plan TEST-04: old 100 g @916, new 20 g @916, 2% deduction, 12% making, 3% GST (family receives)",
        pieces=[dict(key="old", side="old", gross="100", net=None, nonGold="none", fineness=["916"]),
                dict(key="new", side="new", gross="20", net=None, nonGold="none", fineness=["916"])],
        old=[dict(kind="fineness_deduction", piece="old", pct="2")],
        new=[dict(piece="new", grpg=None, making=dict(kind="pct_of_gold", val="12"), wastage=None)], shop={}))
    cases.append(golden(id="unsupported-in-lump", note="Plan TEST-27: unsupported old piece inside one combined credit: UNAVAILABLE",
        pieces=[dict(key="bangles", side="old", gross="30", net=None, nonGold="lac", fineness=["833"])] + g["pieces"][1:],
        old=[dict(kind="lump_credit", pieces=["bangles", "chain"], rupees="450000")], shop={}))
    # Settlement direction near zero (A-13). Bill = 40 g x 13,500 + 25,000 making + 18,000 GST = 5,83,000.
    def settle(cid, note, lump):
        return golden(id=cid, note=note,
            old=[dict(kind="lump_credit", pieces=["bangles", "chain"], rupees=lump)],
            new=[dict(piece="necklace", grpg="13500", making=dict(kind="lump", val="25000"), wastage=None)],
            gst=dict(kind="billed_amount", rupees="18000"), shop={})
    cases.append(settle("settle-zero", "Credit equals the bill: no cash changes hands", "583000"))
    cases.append(settle("settle-plus-40p", "Family owes 40 paise: shown as no cash (under ₹1)", "582999.6"))
    cases.append(settle("settle-minus-30p", "Shop owes 30 paise: shown as no cash (under ₹1)", "583000.3"))
    cases.append(settle("settle-plus-50p", "Family owes exactly 50 paise: rounds half-up to ₹1 to pay", "582999.5"))
    cases.append(settle("settle-minus-50p", "Shop owes exactly 50 paise: rounds to ₹1 to receive", "583000.5"))
    return cases


# ---------- random cases ----------

def rnd_dec(rng, lo, hi, dp):
    """Random decimal string in [lo, hi] with at most dp places, in the store's canonical form."""
    v = rng.randint(int(lo * 10 ** dp), int(hi * 10 ** dp))
    sign = "-" if v < 0 else ""
    a = abs(v)
    whole, frac = divmod(a, 10 ** dp)
    tail = str(frac).rjust(dp, "0").rstrip("0") if dp else ""
    s = f"{whole}.{tail}" if tail else str(whole)
    return "0" if s == "0" else sign + s


def random_cases(n, seed=20261206):
    rng = random.Random(seed)
    out = []
    for i in range(n):
        tax = rng.random() < 0.05
        rate = dict(price=rnd_dec(rng, 5000, 160000, 2), per=rng.choice(["1", "10", "8"]), ppt=rng.choice(["1000", "999", "995", "916"]), taxIncluded=tax)
        pieces, old, new = [], [], []
        n_old, n_new = rng.randint(1, 3), rng.randint(1, 2)
        for k in range(n_old + n_new):
            side = "old" if k < n_old else "new"
            gross = rnd_dec(rng, 0.5, 120, 3)
            net = None
            if rng.random() < 0.2:
                net = rnd_dec(rng, 0.1, float(F(gross)), 3)
                if F(net) > F(gross) or F(net) == 0:
                    net = gross
            nongold = "none" if rng.random() > 0.08 else rng.choice(["stones", "lac", "filled", "other"])
            r = rng.random()
            fin = [] if r < 0.04 else ([rng.choice(["916", "833", "750", "999.9"])] * rng.randint(1, 2) if r < 0.93 else ["916", "875"])
            pieces.append(dict(key=f"p{k}", side=side, gross=gross, net=net, nonGold=nongold, fineness=fin))
        olds = [p["key"] for p in pieces if p["side"] == "old"]
        if len(olds) >= 2 and rng.random() < 0.15:
            old.append(dict(kind="lump_credit", pieces=olds, rupees=rnd_dec(rng, 1000, 2000000, 2)))
        else:
            for kkey in olds:
                f = rng.random()
                if f < 0.6:
                    old.append(dict(kind="fineness_deduction", piece=kkey, pct=rnd_dec(rng, 0, 15, 2)))
                else:
                    has_net = next(p for p in pieces if p["key"] == kkey)["net"] is not None
                    applies = rng.choice(["gross", "net"]) if (has_net or rng.random() < 0.15) else "gross"
                    old.append(dict(kind="rate_per_gram", piece=kkey, rpg=rnd_dec(rng, 3000, 16000, 2), appliesTo=applies))
        for p in pieces:
            if p["side"] != "new":
                continue
            mk = rng.choice([("pct_of_gold", rnd_dec(rng, 0, 30, 2)), ("per_gram", rnd_dec(rng, 0, 3000, 2)), ("lump", rnd_dec(rng, 0, 80000, 2))])
            new.append(dict(piece=p["key"], grpg=rnd_dec(rng, 5000, 16000, 2) if rng.random() < 0.25 else None,
                            making=dict(kind=mk[0], val=mk[1]), wastage=rnd_dec(rng, 0, 12, 2) if rng.random() < 0.3 else None))
        gk = rng.random()
        gst = dict(kind="pct", pct=rng.choice(["3", "0", "1.5"])) if gk < 0.8 else (dict(kind="billed_amount", rupees=rnd_dec(rng, 0, 50000, 2)) if gk < 0.93 else dict(kind="included_unknown"))
        other = [rnd_dec(rng, -2000, 2000, 2) for _ in range(rng.randint(0, 2))]
        out.append(dict(id=f"random-{i:03d}", note="seeded random", rate=rate, pieces=pieces, old=old, new=new, gst=gst, other=other, shop={}))
    return out


def main():
    cases = named() + random_cases(400)
    for c in cases:
        c["expected"] = encode(expected(c))
    # One case per line: small file, readable diffs.
    body = ",\n".join(json.dumps(c, ensure_ascii=False, separators=(",", ":")) for c in cases)
    OUT.write_text("[\n" + body + "\n]\n", encoding="utf-8")
    print(f"wrote {len(cases)} cases to {OUT}")


if __name__ == "__main__":
    main()
