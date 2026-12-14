"""Federal lease expirations in the DC region, from GSA's public lease inventory.

Source: GSA Inventory of Owned and Leased Properties (IOLP), the ArcGIS service
behind https://www.iolp.gsa.gov (updated weekly by GSA, public domain / CC0).

Writes site/data/federal_leases.json:
  - by_year: leases expiring per market and year ("Past due" = expiration date has
    passed and the lease is still listed, usually a holdover or short extension)
  - top: the largest buildings with a GSA lease expiring before the end of the
    second calendar year from now

Markets follow ZIP codes: all of DC; Virginia ZIPs 201xx and 220xx-223xx
(Arlington, Alexandria, Fairfax, Loudoun, Prince William); Maryland ZIPs
207xx-209xx (Montgomery and Prince George's).

Run: python scripts/update_gsa.py   (GSA_FIXTURE=path.json to test offline)
"""
import datetime as dt
import json
import os
import pathlib
import sys
import urllib.parse
import urllib.request

DATA = pathlib.Path(__file__).resolve().parent.parent / "site" / "data"
SERVICE = "https://services1.arcgis.com/eBupDfPlEJK3mdAm/ArcGIS/rest/services/IOLP_NEW/FeatureServer/1"
FIELDS = ["STATE_CD", "ZIPCODE5", "Real_Property_Asset_type", "LEASE_EXPIRATION_DATE", "BUILDING_RSF",
          "STREET_ADDRESS", "Real_Property_Asset_Name", "CITY", "LEASE_NUM"]


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "dc-cre-tracker"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def fetch():
    if os.environ.get("GSA_FIXTURE"):
        return [f["attributes"] for f in json.loads(pathlib.Path(os.environ["GSA_FIXTURE"]).read_text())["features"]]
    rows, offset = [], 0
    while True:
        q = urllib.parse.urlencode({"where": "STATE_CD IN ('DC','VA','MD')", "outFields": ",".join(FIELDS),
                                    "returnGeometry": "false", "f": "json", "orderByFields": "OBJECTID",
                                    "resultOffset": offset, "resultRecordCount": 1000})
        page = get(f"{SERVICE}/query?{q}")
        if "error" in page:
            raise RuntimeError(page["error"])
        rows += [f["attributes"] for f in page["features"]]
        if not page.get("exceededTransferLimit") or not page["features"]:
            return rows
        offset += len(page["features"])


def nice(text):
    """'400 7TH ST SW' -> '400 7th St SW'."""
    keep = {"NW", "NE", "SW", "SE", "II", "III", "IV", "DC", "NCI", "NOAA", "USSS", "MWAA", "R3", "ITC"}
    words = []
    for w in (text or "").split():
        if w.upper() in keep:
            words.append(w.upper())
        else:
            words.append(w[:1].upper() + w[1:].lower())
    return " ".join(words)


def market(r):
    z, st = (r.get("ZIPCODE5") or "")[:3], r.get("STATE_CD")
    if st == "DC":
        return "Washington DC"
    if st == "VA" and (z == "201" or z in ("220", "221", "222", "223")):
        return "Northern Virginia"
    if st == "MD" and z in ("207", "208", "209"):
        return "Suburban Maryland"
    return None


def main():
    as_of = dt.datetime.now(dt.timezone.utc)
    try:
        layer = get(f"{SERVICE}?f=json")
        edited = layer.get("editingInfo", {}).get("dataLastEditDate")
        if edited:
            as_of = dt.datetime.fromtimestamp(edited / 1000, dt.timezone.utc)
    except Exception as e:
        print(f"(no layer metadata: {e})")
    if os.environ.get("GSA_FIXTURE"):
        as_of = dt.datetime(2026, 12, 4, tzinfo=dt.timezone.utc)
    rows = fetch()
    today = as_of.date()
    horizon = dt.date(today.year + 2, 12, 31)
    agg, tops, totals = {}, {}, {}
    for r in rows:
        m = market(r)
        if not m or r.get("Real_Property_Asset_type") != "BUILDING" or not r.get("LEASE_EXPIRATION_DATE"):
            continue
        exp = dt.datetime.fromtimestamp(r["LEASE_EXPIRATION_DATE"] / 1000, dt.timezone.utc).date()
        if exp < today:
            bucket = "Past due"
        elif exp.year == today.year:
            bucket = f"Rest of {today.year}"
        elif exp.year >= today.year + 6:
            bucket = f"{today.year + 6}+"
        else:
            bucket = str(exp.year)
        bld = (r.get("STREET_ADDRESS") or "") + "|" + (r.get("ZIPCODE5") or "")
        rsf = r.get("BUILDING_RSF") or 0
        a = agg.setdefault((m, bucket), {"leases": 0, "blds": {}})
        a["leases"] += 1
        a["blds"][bld] = rsf
        t = totals.setdefault(m, {"leases": 0, "blds": {}})
        t["leases"] += 1
        t["blds"][bld] = rsf
        if exp <= horizon:
            cur = tops.get(bld)
            count = (cur or {}).get("leases", 0) + 1
            if cur is None or exp.isoformat() < cur["expires"]:
                tops[bld] = {"market": m, "name": nice(r.get("Real_Property_Asset_Name")),
                             "address": nice(r.get("STREET_ADDRESS")), "city": nice(r.get("CITY")),
                             "building_rsf": round(rsf), "expires": exp.isoformat(),
                             }
            tops[bld]["leases"] = count
    if not agg:
        raise RuntimeError("no DC-region leases returned")
    order = ["Past due", f"Rest of {today.year}"] + [str(y) for y in range(today.year + 1, today.year + 6)] + [f"{today.year + 6}+"]
    by_year = [{"market": m, "bucket": b, "leases": v["leases"], "buildings": len(v["blds"]),
                "building_rsf": round(sum(v["blds"].values()))}
               for (m, b), v in sorted(agg.items(), key=lambda kv: (kv[0][0], order.index(kv[0][1])))]
    out = {"as_of": as_of.date().isoformat(), "buckets": order, "horizon": horizon.isoformat(),
           "totals": {m: {"leases": v["leases"], "buildings": len(v["blds"]),
                          "building_rsf": round(sum(v["blds"].values()))} for m, v in totals.items()},
           "by_year": by_year,
           "top": sorted(tops.values(), key=lambda t: -t["building_rsf"])[:12]}
    path = DATA / "federal_leases.json"
    new = json.dumps(out, indent=1)
    if not path.exists() or path.read_text() != new:
        path.write_text(new)
        print("updated federal_leases.json")
    else:
        print("unchanged federal_leases.json")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        print(f"kept the existing federal_leases.json ({e})")
        sys.exit(1)
