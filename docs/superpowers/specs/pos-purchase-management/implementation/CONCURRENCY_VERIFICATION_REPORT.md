# Concurrency verification report

All results come from the isolated MariaDB 11.4 fixture, with separate connections per writer and real application adapters. Results were checked with independent SQL, not with the application's own reads.

## Locking design

| Rule | Purpose |
|---|---|
| Every Next.js writer locks the company row (`db_company … FOR UPDATE`) first | Writers of one company serialize, so the stock check and the delta update cannot interleave. One lock order means no lock cycles. |
| Then identity, supplier, document and item rows, in that order | Fixed order for the remaining locks |
| Stock changes are deltas checked against the five sources inside the transaction | A concurrent delta cannot be lost |
| Product adjustment carries a revision hash of the whole row, stock included | A stale absolute set fails with `PRODUCT_CHANGED` |
| Opname count sets `status_so = 1`; purchases refuse locked items with `ITEM_LOCKED` | Counting is not disturbed |
| Each guarded write reads the fence row with a shared lock; an ownership change takes the exclusive lock | A transfer waits for in-flight writes, and every later write sees the new owner |
| Commands carry a company-scoped idempotency key with a payload hash | Retries replay; the same key with a different payload is a conflict |
| Commands carry the expected document version | A stale edit fails with a version conflict |

## Results

| Scenario | Test | Outcome |
|---|---|---|
| Two concurrent receipts of the same item | `purchase-db.test.mjs`, benchmark | Both posted; stock = sum |
| Purchase and POS checkout on the same item | `purchase-db.test.mjs` | Stock equals the five sources |
| Purchase receipt and sales return, 6 rounds | cross-module test 1 | Both posted every round |
| Purchase receipt and opname count/approval, 6 rounds | cross-module test 2 | All four orderings observed; no lost or double count |
| Purchase receipt and product adjustment, 8 rounds | cross-module test 3 | Both orderings observed; the stale adjustment is refused |
| 15 mixed concurrent writes (purchase, POS, return, adjustment) | cross-module test 4 | No deadlock or timeout; only `PRODUCT_CHANGED` refusals; every item reconciled |
| Duplicate command key, concurrently | `purchase-db.test.mjs` | One effect; the other replays |
| Same key with a different payload | `purchase-db.test.mjs` | Conflict; no effect |
| Stale document version | `purchase-db.test.mjs`, actions browser | Refused; the screen offers a reload |
| Lost HTTP response, retried with the same key | Actions browser | One effect |
| Fault injected at each of 8 stages (header, detail, stock, master, payment, audit, revision, idempotency) | `purchase-db.test.mjs` | Whole transaction rolled back every time |
| Ownership transfer during an in-flight legacy transaction | `purchase-fence.test.mjs` | The transfer waits; later legacy writes are refused |
| Stale legacy absolute recompute | cross-module test 6 | Detected under legacy stock ownership; refused under Next.js stock ownership |

Last full run: `db-all-5.log`, 20/20 pass, 0 skipped, run sequentially (`--test-concurrency=1`).

## Known limits

1. **Legacy coexistence on stock is unsafe while the stock domain is legacy-owned.** Legacy PHP does not take the company lock. A stale legacy recompute can overwrite a Next.js delta. The Next.js writer detects the drift on its next write and refuses, but it cannot prevent it. The safe state needs the stock domain owned by Next.js, which also stops every legacy stock writer (POS, returns, opname, item edits) for that company. That is a separate cutover decision (P3-04).
2. A `db_company` lock serializes every write of one company. At the measured command times (about 10–25 ms on the fixture) that is acceptable for one store; it was not measured under production traffic.
3. Lock wait limits on production are unknown. The fence script itself sets `lock_wait_timeout = 3` s.
4. No race was run against real legacy PHP processes.
