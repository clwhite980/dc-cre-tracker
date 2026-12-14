"""Refresh neighborhood rents from Zillow Research's public ZORI files.

Runs every Monday from .github/workflows/deploy.yml (Zillow updates monthly, around
the 16th), and can be run by hand:
    python scripts/update_zillow.py

Writes site/data/rents.json. ZORI (Zillow Observed Rent Index) is a smoothed measure of
typical asking rent for all rental homes (apartments, condos and houses) in a ZIP code.
Source: Zillow Research, https://www.zillow.com/research/data/ (free to use with attribution).
If Zillow can't be reached, the existing file is kept.
"""
import csv
import io
import json
import pathlib
import re
import sys
import time
import urllib.request

DATA = pathlib.Path(__file__).resolve().parent.parent / "site" / "data"
BASE = "https://files.zillowstatic.com/research/public_csvs/zori/"
ZIP_FILES = ["Zip_zori_uc_sfrcondomfr_sm_month.csv", "Zip_zori_uc_sfrcondomfr_sm_sa_month.csv"]
METRO_FILES = ["Metro_zori_uc_sfrcondomfr_sm_month.csv"]
METRO_NAME = "Washington, DC"

# ZIP code -> (neighborhood label, market). Labels are the common names for the
# main rental areas in each ZIP; ZIP borders don't match neighborhoods exactly.
AREAS = {
    # Washington, DC
    "20001": ("Shaw / Mt Vernon Triangle", "Washington DC"),
    "20002": ("NoMa / H Street", "Washington DC"),
    "20003": ("Capitol Hill / Navy Yard", "Washington DC"),
    "20024": ("The Wharf / SW Waterfront", "Washington DC"),
    "20009": ("Dupont / Adams Morgan / U St", "Washington DC"),
    "20010": ("Columbia Heights", "Washington DC"),
    "20005": ("Logan Circle / Downtown", "Washington DC"),
    "20037": ("Foggy Bottom / West End", "Washington DC"),
    "20007": ("Georgetown", "Washington DC"),
    "20008": ("Cleveland Park / Woodley Park", "Washington DC"),
    "20011": ("Petworth / Brightwood", "Washington DC"),
    "20017": ("Brookland", "Washington DC"),
    "20019": ("East of the River (Ward 7)", "Washington DC"),
    "20020": ("Anacostia / Ward 8", "Washington DC"),
    # Northern Virginia
    "22209": ("Rosslyn", "Northern Virginia"),
    "22201": ("Clarendon / Courthouse", "Northern Virginia"),
    "22203": ("Ballston", "Northern Virginia"),
    "22202": ("Crystal City / National Landing", "Northern Virginia"),
    "22204": ("Columbia Pike", "Northern Virginia"),
    "22314": ("Old Town Alexandria", "Northern Virginia"),
    "22102": ("Tysons", "Northern Virginia"),
    "20190": ("Reston Town Center", "Northern Virginia"),
    "22031": ("Merrifield / Mosaic", "Northern Virginia"),
    "20147": ("Ashburn", "Northern Virginia"),
    # Suburban Maryland
    "20814": ("Bethesda", "Suburban Maryland"),
    "20852": ("North Bethesda / Pike & Rose", "Suburban Maryland"),
    "20910": ("Silver Spring", "Suburban Maryland"),
    "20850": ("Rockville", "Suburban Maryland"),
    "20878": ("Gaithersburg", "Suburban Maryland"),
    "20782": ("Hyattsville", "Suburban Maryland"),
    "20740": ("College Park", "Suburban Maryland"),
    "20745": ("Oxon Hill / National Harbor", "Suburban Maryland"),
}
DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def download(names):
    last = None
    for name in names:
        for attempt in range(2):
            try:
                print(f"  fetching {name} ...", flush=True)
                req = urllib.request.Request(BASE + name, headers={"User-Agent": "Mozilla/5.0 dc-cre-tracker"})
                with urllib.request.urlopen(req, timeout=60) as r:
                    return list(csv.reader(io.StringIO(r.read().decode("utf-8"))))
            except Exception as e:  # try again, then the next file name
                last = e
                print(f"  {name} failed: {e}", flush=True)
                time.sleep(3)
    raise RuntimeError(f"Zillow download failed: {last}")


def series(header, row):
    """Return [(YYYY-MM, value), ...] for one CSV row, oldest first, skipping blanks."""
    out = []
    for h, v in zip(header, row):
        if DATE.match(h) and v.strip():
            out.append((h[:7], round(float(v))))
    return out


def summarize(pts):
    if len(pts) < 13:
        return None
    cur_m, cur = pts[-1]
    vals = dict(pts)

    def back(n):
        y, m = int(cur_m[:4]), int(cur_m[5:])
        m -= n
        while m <= 0:
            y, m = y - 1, m + 12
        return vals.get(f"{y}-{m:02d}")
    y1, y3 = back(12), back(36)
    return {
        "month": cur_m, "rent": cur,
        "yoy": round((cur / y1 - 1) * 100, 1) if y1 else None,
        "chg_3y": round((cur / y3 - 1) * 100, 1) if y3 else None,
        "hist": [v for _, v in pts[-37:]],
    }


def main():
    try:
        rows = download(ZIP_FILES)
    except Exception as e:
        print(f"kept the existing rents.json ({e})")
        return 1
    header = rows[0]
    try:
        col = header.index("RegionName")
    except ValueError:
        print("kept the existing rents.json (unexpected file layout)")
        return 1
    areas = []
    for row in rows[1:]:
        z = row[col].zfill(5)
        if z not in AREAS:
            continue
        s = summarize(series(header, row))
        if not s:
            continue
        name, market = AREAS[z]
        areas.append({"zip": z, "name": name, "market": market, **s})
    if len(areas) < 8:
        print(f"kept the existing rents.json (only {len(areas)} areas found)")
        return 1
    metro = None
    try:
        mrows = download(METRO_FILES)
        mc = mrows[0].index("RegionName")
        for row in mrows[1:]:
            if row[mc] == METRO_NAME:
                metro = summarize(series(mrows[0], row))
    except Exception as e:
        print(f"  metro figure skipped ({e})")
    out = {"source": "Zillow Observed Rent Index (ZORI), all rental homes, smoothed",
           "as_of": max(a["month"] for a in areas), "metro": metro,
           "areas": sorted(areas, key=lambda a: -a["rent"])}
    path = DATA / "rents.json"
    new = json.dumps(out, indent=1)
    if not path.exists() or path.read_text() != new:
        path.write_text(new)
        print(f"updated rents.json ({len(areas)} areas, as of {out['as_of']})")
    else:
        print("unchanged rents.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
