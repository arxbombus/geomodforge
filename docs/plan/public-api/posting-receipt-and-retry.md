---

type: Plan
title: Posting receipt and retry
description: Campaign receipts, replay, integrity attribution and post-commit fault tests.
status: draft
sources:

- id: game-api
  resource: "Installed Geoplanetical 1.2.2, renderer and simulation-worker bundles, public code mod guide and example SDK."

---

# Posting receipt and retry

The A4 receipt and replay proofs below are deferred. Gate A reports unknown credit outcomes and allows a fresh read.

The worker issues a campaign epoch and owner-bound client identity. Serialize each client's monotonically increasing sequence and canonical command arguments. At the native posting boundary record a discriminated receipt (posted with transaction ID and both balances, unchanged, or rejected) and attribute the rules change before invoking any mod hook or serializing the response. Keep the last receipt until acknowledged; permit one outstanding sequence per client. Return that receipt on identical replay, reject changed arguments for the same sequence, and reject retired sequences or epochs before dispatch. A renderer generation change keeps the campaign-owned client identity and outstanding sequence alive. A disconnected UI shows unknown until it retrieves the receipt; a balance read alone cannot identify a posting. A worker lost before reconciliation ends the epoch and forbids automatic resubmission.

For build 27160664, check attribution in the serialized worker command after replay lookup and before a nonzero posting. Inspect membership in usedCheatIds directly. If the owner is absent and the record already contains 64 IDs, cache a rejected receipt with code integrityRecordFull and explain in the UI that this campaign cannot record another mod owner. Return before native posting, hooks or Qhr's rules-marking path. This preserves recorded history and prevents an unattributed ledger change. The native helper sets rulesMarked even when it skips insertion at capacity. A present owner already satisfies membership, so proceed without consuming a slot. An absent owner with rulesMarked already set cannot be attributed by that helper either; reject before posting if attribution cannot be established.

A4 exercises two full 64-ID records in separate paused campaigns using an otherwise valid credit. With the owner absent, assert that `rulesMarked` is false immediately before submitting, after the rejection, and again after replaying the identical sequence. Require the same integrityRecordFull receipt, unchanged cash, marker and IDs, zero new journal entries and zero hook calls. With the owner already present, require the original posted receipt and transaction ID on retry, one cash increase, one balanced entry in the reopened journal, one hook call and the same 64 IDs. Compare the full ID list before and after each run.

Run each A4 post-commit fault case in a fresh paused campaign. Before posting, verify rulesMarked is clear and the test owner is absent from the native campaign integrity record. At entry to an A4 diagnostic post-commit hook, independently read the worker-owned posted receipt and native integrity state. Record the sequence, transaction ID, set marker and attributed owner before throwing in one case or returning and dropping the response in the other. Keep the simulation paused throughout replay so daily dispatch cannot set the marker. Retry the identical request, then reuse its sequence with conflicting arguments. Check the returned transaction ID, exactly one balanced entry in the reopened native save, the same attributed owner and no repeated hook. Count attribution calls at the adapter boundary and require exactly one across the original request and retries. Repeat set against a stale renderer projection.
