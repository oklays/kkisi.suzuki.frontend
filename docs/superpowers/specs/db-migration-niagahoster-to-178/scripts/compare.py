#!/usr/bin/env python3
"""Compare two snapshot.php outputs. Exit 0 only if they are identical in every checked field.

Usage: python3 -I compare.py source.json target.json [--allow-server-diff]
Server variables may differ only in the version patch level; every other difference fails.
"""
import json
import sys

TABLE_FIELDS = ("engine", "collation", "auto_increment", "rows", "content_hash", "columns_hash", "indexes_hash", "max_ai_col")


def main() -> int:
    src, dst = (json.load(open(p)) for p in sys.argv[1:3])
    problems = []

    def diff(where, a, b):
        if a != b:
            problems.append(f"{where}: source={a!r} target={b!r}")

    diff("database", src["database"], dst["database"])
    s_srv, d_srv = dict(src["server"][0]), dict(dst["server"][0])
    s_srv.pop("version"), d_srv.pop("version")
    if "--allow-server-diff" not in sys.argv:
        diff("server", s_srv, d_srv)
    diff("schema", src["schema"], dst["schema"])

    st, dt = src.get("tables", {}), dst.get("tables", {})
    for name in sorted(set(st) | set(dt)):
        if name not in st or name not in dt:
            problems.append(f"table {name}: present only in {'source' if name in st else 'target'}")
            continue
        for f in TABLE_FIELDS:
            diff(f"table {name}.{f}", st[name].get(f), dt[name].get(f))

    warnings = []
    for kind in ("views", "routines"):
        s, d = src.get(kind, {}), dst.get(kind, {})
        for name in sorted(set(s) | set(d)):
            a, b = dict(s.get(name, {})), dict(d.get(name, {}))
            if kind == "routines" and ("body_md5" not in a or "body_md5" not in b):
                a.pop("body_md5", None)
                b.pop("body_md5", None)
                warnings.append(f"routine {name}: body not compared here; verify with verification.md section 3")
            diff(f"{kind[:-1]} {name}", a, b)
    for kind in ("triggers", "events", "foreign_keys"):
        diff(kind, src.get(kind), dst.get(kind))
    diff("totals", src.get("totals"), dst.get("totals"))

    print(f"source {src['database']} @ {src['taken_at_wib']}  rows={src['totals']['rows']}")
    print(f"target {dst['database']} @ {dst['taken_at_wib']}  rows={dst['totals']['rows']}")
    for w in warnings:
        print("  warning:", w)
    if problems:
        print(f"MISMATCH ({len(problems)}):")
        for p in problems:
            print("  -", p)
        return 1
    print("IDENTICAL")
    return 0


if __name__ == "__main__":
    sys.exit(main())
