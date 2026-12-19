#!/usr/bin/env python3
"""Extract root-level objects from a cPanel "Download a MySQL Database Backup" dump (mysqldump format), for objects the app users
cannot dump (rehearsal 2 finding): stored procedures (definer root@localhost) and triggers (need TRIGGER privilege).
Streams line by line (the smart_kopkar dump is ~1 GB uncompressed; never load it into memory on the shared host).

  python3 -I extract-objects.py routines <dump.sql.gz> > routines.sql
  python3 -I extract-objects.py triggers <dump.sql.gz> > triggers.sql
Each block keeps its own SET sql_mode / character set lines and DEFINER, exactly as the dump wrote it.
"""
import gzip, re, sys
kind, path = sys.argv[1], sys.argv[2]
if kind not in ("routines", "triggers"): sys.exit("kind: routines | triggers")
w = sys.stdout.write; w("SET NAMES utf8mb4;\n"); count = 0
with gzip.open(path, "rt", encoding="utf-8", errors="surrogateescape") as f:
    if kind == "routines":
        inside = False
        for l in f:
            if l.startswith("-- Dumping routines for database"): inside = True
            elif inside and (l.startswith("-- Final view structure") or l.startswith("/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE")): break
            if inside:
                w(l)
                if re.match(r"^CREATE DEFINER=.* PROCEDURE ", l): count += 1
    else:
        block = None
        for l in f:
            if l.startswith("/*!50003 SET @saved_cs_client"): block = [l]; continue
            if block is not None:
                block.append(l)
                if l.startswith("/*!50003 SET collation_connection  = @saved_col_connection"):
                    n = sum(1 for x in block if "TRIGGER" in x and "CREATE" in x)
                    if n: w("".join(block)); count += n
                    block = None
                elif len(block) > 2000: block = None          # not a trigger block
print(f"{kind}: {count}", file=sys.stderr)
