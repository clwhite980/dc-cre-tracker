"""Refresh the tracker's economic data from FRED (Federal Reserve Bank of St. Louis).

Runs every Monday from .github/workflows/deploy.yml, and can be run by hand:
    python scripts/update_fred.py

It rewrites site/data/{weekly,national,macro,cre_delinquency}.json and
site/data/meta.json. The quarterly broker files (office, industrial,
multifamily, datacenter) are edited by hand and are never touched here.
"""
import csv
import datetime as dt
import io
import json
import pathlib
import sys
import time
import urllib.request

DATA = pathlib.Path(__file__).resolve().parent.parent / "site" / "data"
URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}&cosd={start}"


def fetch(sid, start):
    """Return [(date_str, float_or_None), ...] for one FRED series."""
    last_err = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(URL.format(sid=sid, start=start), headers={"User-Agent": "dc-cre-tracker/1.0"})
            with urllib.request.urlopen(req, timeout=60) as r:
                text = r.read().decode("utf-8")
            rows = list(csv.reader(io.StringIO(text)))
            out = []
            for date, val in rows[1:]:
                val = val.strip()
                out.append((date, None if val in ("", ".") else float(val)))
            if not out:
                raise ValueError(f"{sid}: no rows")
            return out
        except Exception as e:  # network hiccup: wait and retry
            last_err = e
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"Could not fetch {sid}: {last_err}")


def by_month(sid, start, rnd=None, as_int=False):
    vals = {}
    for d, v in fetch(sid, start):
        if v is not None:
            v = int(round(v)) if as_int else (round(v, rnd) if rnd is not None else v)
        vals[d[:7]] = v
    return vals


def write(name, obj):
    path = DATA / f"{name}.json"
    new = json.dumps(obj, indent=1)
    old = path.read_text() if path.exists() else None
    if new != old:
        path.write_text(new)
        print(f"updated {name}.json")
        return True
    print(f"unchanged {name}.json")
    return False


def months_from(start_year):
    today = dt.date.today()
    y, m = start_year, 1
    while (y, m) <= (today.year, today.month):
        yield f"{y}-{m:02d}"
        m += 1
        if m == 13:
            y, m = y + 1, 1


def main():
    changed = False

    # Weekly series: rolling ~13 months.
    start = (dt.date.today() - dt.timedelta(days=396)).isoformat()
    weekly_ids = [
        ("treasury_10y", "WGS10YR", None), ("mortgage_30y", "MORTGAGE30US", None),
        ("claims_us", "ICSA", "int"), ("claims_dc", "DCICLAIMS", "int"),
        ("claims_va", "VAICLAIMS", "int"), ("claims_md", "MDICLAIMS", "int"),
        ("bank_cre_loans_bn", "CREACBW027SBOG", 1),
    ]
    weekly = []
    for name, sid, kind in weekly_ids:
        for d, v in fetch(sid, start):
            if v is None:
                continue
            v = int(round(v)) if kind == "int" else (round(v, kind) if isinstance(kind, int) else v)
            weekly.append({"series": name, "date": d, "value": v})
    changed |= write("weekly", weekly)

    # National monthly series since 2024.
    ff = by_month("FEDFUNDS", "2024-01-01")
    cpi = by_month("CPIAUCSL", "2024-01-01")
    pay = by_month("PAYEMS", "2024-01-01", as_int=True)
    ur = by_month("UNRATE", "2024-01-01")
    national = [{"month": m, "fed_funds": ff.get(m), "cpi": cpi.get(m), "payrolls_k": pay.get(m), "us_unemployment": ur.get(m)}
                for m in months_from(2024) if any(s.get(m) is not None for s in (ff, cpi, pay, ur))]
    changed |= write("national", national)

    # DC metro monthly series since 2024.
    gs10 = by_month("GS10", "2024-01-01")
    dcu = by_month("WASH911URN", "2024-01-01")
    dcn = by_month("WASH911NA", "2024-01-01")
    dcf = by_month("SMU11479009091000001SA", "2024-01-01", rnd=1)
    macro = [{"month": m, "treasury_10y": gs10.get(m), "dc_unemployment": dcu.get(m), "dc_nonfarm_k": dcn.get(m), "dc_federal_k": dcf.get(m)}
             for m in months_from(2024) if any(s.get(m) is not None for s in (gs10, dcu, dcn, dcf))]
    changed |= write("macro", macro)

    # CRE loan delinquency, quarterly since 2019.
    dq = [{"quarter": f"{d[:4]}-Q{(int(d[5:7]) - 1) // 3 + 1}", "delinquency": v}
          for d, v in fetch("DRCRELEXFACBS", "2019-01-01") if v is not None]
    changed |= write("cre_delinquency", dq)

    if changed:
        (DATA / "meta.json").write_text(json.dumps({"refreshed": dt.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
