#!/usr/bin/env python3
"""Rehearsal comparison of snapshot.php outputs taken while the source is LIVE (no freeze).

  python3 -I classify-diff.py <snapdir> <legacy dump start 'YYYY-MM-DD HH:MM:SS' WIB> <next.js dump start>

A table that differs counts as "live write" only when the SOURCE's UPDATE_TIME is after the dump start AND only data fields differ
(rows, content, AUTO_INCREMENT). Anything else (DDL, collation, a table without a later write) is UNEXPLAINED and fails the rehearsal.
At cutover, after the freeze, use compare.py instead: there every table must be identical.
"""
import glob, json, sys
snapdir, cut_legacy, cut_nx = sys.argv[1:4]
F = ("engine", "collation", "auto_increment", "rows", "content_hash", "columns_hash", "indexes_hash", "max_ai_col")
DATA = {"auto_increment", "rows", "content_hash", "max_ai_col"}
tot = {"tables": 0, "identical": 0, "live": 0, "unexplained": 0}
for t in sorted(glob.glob(f"{snapdir}/target-*.json")):
    db = t.rsplit("/", 1)[1][7:-5]
    s, d = json.load(open(f"{snapdir}/source-{db}.json")), json.load(open(t))
    st, dt = s.get("tables") or {}, d.get("tables") or {}
    cut = cut_legacy if "smart_kopkar" in db else cut_nx
    ident, live, un = 0, [], []
    for n in sorted(set(st) | set(dt)):
        a, b = st.get(n), dt.get(n)
        if a is None or b is None:
            un.append(f"{n}: missing on {'source' if a is None else 'target'}"); continue
        df = [f for f in F if a.get(f) != b.get(f)]
        if not df: ident += 1
        elif str(a.get("update_time") or "") > cut and set(df) <= DATA: live.append(n)
        else: un.append(f"{n}: {df} source_update={a.get('update_time')} rows {a.get('rows')}->{b.get('rows')}")
    objs = [k for k in ("schema", "triggers", "events", "foreign_keys") if s.get(k) != d.get(k)]
    tot["tables"] += len(dt); tot["identical"] += ident; tot["live"] += len(live); tot["unexplained"] += len(un)
    print(f"{db}: tables={len(dt)} identical={ident} live_writes={len(live)} unexplained={len(un)} differing_objects={objs}")
    for u in un: print("   ! " + u)
    if live: print("   live: " + ", ".join(live))
    for k in objs:
        a, b = s.get(k), d.get(k)
        if isinstance(a, list) and isinstance(b, list):
            for x, y in zip(a, b):
                if x != y: print(f"   {k}: " + str({f: (x.get(f), y.get(f)) for f in set(x) | set(y) if x.get(f) != y.get(f)} if isinstance(x, dict) else (x, y))[:300])
            if len(a) != len(b): print(f"   {k}: count {len(a)} -> {len(b)}")
        elif isinstance(a, dict) and isinstance(b, dict):
            print(f"   {k}: " + str({f: (a.get(f), b.get(f)) for f in set(a) | set(b) if a.get(f) != b.get(f)})[:400])
print("TOTAL", tot)
sys.exit(1 if tot["unexplained"] else 0)
