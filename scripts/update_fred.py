"""Refresh the tracker's economic data from FRED (Federal Reserve Bank of St. Louis).

Runs every Monday from .github/workflows/deploy.yml, and can be run by hand:
    python scripts/update_fred.py

It rewrites site/data/{weekly,national,macro,cre_delinquency,leading,office_jobs}.json and
site/data/meta.json. If the FRED_API_KEY environment variable is set (a free key from
fredaccount.stlouisfed.org), it uses the official FRED API, which is far more reliable
from GitHub's servers than the public CSV download. The quarterly broker files (office, industrial,
multifamily, datacenter) are edited by hand and are never touched here.
"""
import csv
import os
import datetime as dt
import io
import json
import pathlib
import sys
import time
import urllib.request

DATA = pathlib.Path(__file__).resolve().parent.parent / "site" / "data"
URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}&cosd={start}"
API = ("https://api.stlouisfed.org/fred/series/observations?series_id={sid}"
       "&observation_start={start}&file_type=json&api_key={key}")
KEY = os.environ.get("FRED_API_KEY", "").strip()
FIXTURE = os.environ.get("FRED_FIXTURE")  # local test file: {"SID": "first|last|v1,v2,..."}
_fixture = None


def _from_fixture(sid, start):
    global _fixture
    if _fixture is None:
        _fixture = json.loads(pathlib.Path(FIXTURE).read_text())
    first, _, vals = _fixture[sid].split("|")
    y, m, d = map(int, first.split("-"))
    vals = vals.split(",")
    weekly = sid in ("WGS10YR", "MORTGAGE30US", "ICSA", "DCICLAIMS", "VAICLAIMS", "MDICLAIMS", "CREACBW027SBOG")
    out, day = [], dt.date(y, m, d)
    step = 3 if sid in ("SUBLPDRCSN", "SUBLPDRCSM", "SUBLPDRCSC", "COMREPUSQ159N", "DRCRELEXFACBS") else 1
    for v in vals:
        if day.isoformat() >= start:
            out.append((day.isoformat(), float(v) if v else None))
        if weekly:
            day += dt.timedelta(days=7)
        else:
            mm = day.month - 1 + step
            day = dt.date(day.year + mm // 12, mm % 12 + 1, 1)
    return out


def fetch(sid, start):
    """Return [(date_str, float_or_None), ...] for one FRED series."""
    if FIXTURE:
        return _from_fixture(sid, start)
    last_err = None
    for attempt in range(2):
        try:
            print(f"  fetching {sid} ...", flush=True)
            if KEY:
                with urllib.request.urlopen(API.format(sid=sid, start=start, key=KEY), timeout=20) as r:
                    obs = json.loads(r.read().decode("utf-8"))["observations"]
                out = [(o["date"], None if o["value"] in ("", ".") else float(o["value"])) for o in obs]
                if not out:
                    raise ValueError(f"{sid}: no rows")
                return out
            req = urllib.request.Request(URL.format(sid=sid, start=start), headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 dc-cre-tracker",
                "Accept": "text/csv,*/*"})
            with urllib.request.urlopen(req, timeout=20) as r:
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
            print(f"  {sid} failed: {e}", flush=True)
            time.sleep(3)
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


HIST_YEAR = 2021          # 5+ years of monthly history, for the "how unusual" ranges
HIST = f"{HIST_YEAR}-01-01"


def months_from(start_year):
    today = dt.date.today()
    y, m = start_year, 1
    while (y, m) <= (today.year, today.month):
        yield f"{y}-{m:02d}"
        m += 1
        if m == 13:
            y, m = y + 1, 1


def build_weekly():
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
    return weekly


def build_national():
    ff = by_month("FEDFUNDS", HIST)
    cpi = by_month("CPIAUCSL", HIST)
    pay = by_month("PAYEMS", HIST, as_int=True)
    ur = by_month("UNRATE", HIST)
    return [{"month": m, "fed_funds": ff.get(m), "cpi": cpi.get(m), "payrolls_k": pay.get(m), "us_unemployment": ur.get(m)}
            for m in months_from(HIST_YEAR) if any(s.get(m) is not None for s in (ff, cpi, pay, ur))]


def build_macro():
    gs10 = by_month("GS10", HIST)
    dcu = by_month("WASH911URN", HIST)
    dcn = by_month("WASH911NA", HIST)
    dcf = by_month("SMU11479009091000001SA", HIST, rnd=1)
    return [{"month": m, "treasury_10y": gs10.get(m), "dc_unemployment": dcu.get(m), "dc_nonfarm_k": dcn.get(m), "dc_federal_k": dcf.get(m)}
            for m in months_from(HIST_YEAR) if any(s.get(m) is not None for s in (gs10, dcu, dcn, dcf))]


def build_delinquency():
    return [{"quarter": quarter(d), "delinquency": v}
            for d, v in fetch("DRCRELEXFACBS", "2019-01-01") if v is not None]


def quarter(d):
    return f"{d[:4]}-Q{(int(d[5:7]) - 1) // 3 + 1}"


def build_leading():
    """Leading indicators: bank lending standards, CRE prices, DC-metro permits, building costs."""
    sloos = {}
    for col, sid in [("nonres", "SUBLPDRCSN"), ("multifamily", "SUBLPDRCSM"), ("construction", "SUBLPDRCSC")]:
        for d, v in fetch(sid, "2016-01-01"):
            sloos.setdefault(quarter(d), {"quarter": quarter(d)})[col] = v
    prices = [{"quarter": quarter(d), "yoy": round(v, 1)} for d, v in fetch("COMREPUSQ159N", "2016-01-01") if v is not None]
    tot = dict((d[:7], v) for d, v in fetch("WASH911BPPRIVSA", "2019-01-01"))
    one = dict((d[:7], v) for d, v in fetch("WASH911BP1FHSA", "2019-01-01"))
    months = sorted(m for m in tot if tot[m] is not None and one.get(m) is not None)
    permits = []
    for i, m in enumerate(months):
        multi = tot[m] - one[m]
        row = {"month": m, "total": round(tot[m]), "multi": round(multi)}
        if i >= 11:
            row["multi_12m"] = round(sum(tot[k] - one[k] for k in months[i - 11:i + 1]))
        permits.append(row)
    ppi = dict((d[:7], v) for d, v in fetch("WPUIP2312301", "2019-01-01"))
    costs = []
    for m in sorted(ppi):
        if ppi[m] is None:
            continue
        prev = f"{int(m[:4]) - 1}{m[4:]}"
        row = {"month": m, "index": ppi[m]}
        if ppi.get(prev):
            row["yoy"] = round((ppi[m] / ppi[prev] - 1) * 100, 1)
        costs.append(row)
    return {"lending": sorted(sloos.values(), key=lambda r: r["quarter"]), "cre_prices": prices,
            "permits": permits, "costs": costs}


def build_office_jobs():
    """Office-using private jobs in the DC metro (seasonally adjusted, thousands)."""
    cols = [("prof_business_k", "WASH911PBSV"), ("financial_k", "WASH911FIRE"), ("information_k", "WASH911INFO")]
    data = {c: by_month(sid, "2019-01-01", rnd=1) for c, sid in cols}
    months = sorted(set().union(*[set(v) for v in data.values()]))
    rows = []
    for m in months:
        row = {"month": m}
        row.update({c: data[c].get(m) for c, _ in cols})
        if all(row[c] is not None for c, _ in cols):
            rows.append(row)
    return rows


def main():
    changed, failed = False, []
    for name, build in [("weekly", build_weekly), ("national", build_national),
                        ("macro", build_macro), ("cre_delinquency", build_delinquency),
                        ("leading", build_leading), ("office_jobs", build_office_jobs)]:
        print(f"{name}:", flush=True)
        try:
            changed |= write(name, build())
        except Exception as e:  # keep the existing file if FRED can't be reached
            failed.append(name)
            print(f"kept the existing {name}.json ({e})", flush=True)
    if changed:
        (DATA / "meta.json").write_text(json.dumps({"refreshed": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}))
    return 1 if len(failed) == 6 else 0


if __name__ == "__main__":
    sys.exit(main())
