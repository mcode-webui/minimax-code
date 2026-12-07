# Session state is a ledger plus a SQLite projection

Recorded 2026-12-04. The decision predates this record; the date says which account is older,
not when the decision was made.

A session is stored twice. The record is an append-only JSONL ledger of typed events —
`session.created`, `session.metadata_updated`, `session.deleted`, `message.display_upserted`,
`message.pi_history_appended`, `message.pi_history_replaced`, `message.state_deleted`,
`message.turn_retracted`, `media.file_api_uploaded`, `session.snapshot_created` — each carrying a
watermark. The read model is a SQLite projection that can be rebuilt from that ledger by replay from
its watermark, and a periodic whole-record snapshot bounds how much replay a cold start costs.
`sessions/writer/live-session-writer.ts` is the only writer and keeps all three in step;
`LedgerBackedLocalSessionStore` reads the projection and writes through the writer.

The alternative was SQLite alone. It was rejected because a projection is code, and code has bugs: a
wrong column, a missed update or a bad schema step would be unfixable without a data migration, because
nothing else holds the original sequence of events. Storing only files was rejected for the opposite
reason — a list view or a search would have to read every session to answer, which is the cost the
projection exists to remove.

## Consequences

Everything that writes session state goes through the writer, and a code path that updates SQLite
directly has quietly made the record unrecoverable. A cold start may have to replay from the last
snapshot, so the snapshot interval is a recovery-time decision, not a cache-tuning one. An append that
cannot be acknowledged is raised as `LOCAL_SESSION_LEDGER_COMMIT_UNCERTAIN` rather than retried
blindly: a duplicate event silently corrupts a replay, so uncertainty is reported as uncertainty.

## See also

- [`../architecture/design.md`](../architecture/design.md) — § State ownership.
- [`../architecture/boundaries.md`](../architecture/boundaries.md) — the storage rules.
