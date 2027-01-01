# Snap Copy Ops handoffs

[Lifecycle and status definitions](../AGENTS.md#handoff-lifecycle)

Status describes the linked scope on `main`. Confirm deployment or store availability separately.

[Deployment guide](../README.md) · [Project suite](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/handoffs/project-suite.md)

| Handoff | Status | Where to resume |
| --- | --- | --- |
| [SQLite WAL](sqlite-wal.md) | Implemented | Verify the clean deployment procedure and restart behaviour with `node --test scripts/config.spec.mjs`. |
| [Sender recovery](sender-recovery.md) | Planned | Recover private sender status with a one-time code. |
| [Transfer receipts](transfer-receipts.md) | Planned | Verify private status updates after a confirmed save. |
| [Burn after download](burn-after-download.md) | Planned | Verify protected reads and cleanup after a confirmed save. |

Use the [SQLite WAL runbook](sqlite-wal.md) for every API deployment, including same-build
redeployments and rollbacks. Stop the service, clear both upload roots and SQLite, and install
a fresh schema. A routine restart keeps the existing store.

Rehearse the [deployment and restart tests](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/TESTING.md#sqlite-wal-recovery)
on isolated storage before deploying.
