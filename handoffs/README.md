# Snap Copy Ops handoffs

[Deployment guide](../README.md) · [Project suite](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/handoffs/project-suite.md)

Use the [SQLite WAL runbook](sqlite-wal.md) for every API deployment, including same-build
redeployments and rollbacks. Stop the service, clear both upload roots and SQLite, and install
a fresh schema. A routine restart keeps the existing store.

Rehearse the [deployment and restart tests](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/TESTING.md#sqlite-wal-recovery)
on isolated storage before deploying.
