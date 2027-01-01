# Sender recovery for Ops

[Project handoffs](README.md) · [Shared feature brief](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/handoffs/sender-recovery.md) · [HTTP contract](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/HTTP.md)

## Goal

A transfer UUID identifies the session. A random six-digit code restores read-only status for up to ten minutes, capped by transfer expiry. Rotate it on use without extending its lifetime. Five bad guesses disable recovery only. Never expose the code in a URL, QR, log or persistent client storage.

Secure Copy still requires the original key for local decryption. A code cannot restore write access, queued files, previews or keys. Keep the current writer independent of the status grant.

## Next steps

Review the reverse proxy and the [SQLite runbook](sqlite-wal.md) before rollout. Bypass caching for private routes. Exclude credentials, request bodies and identifiers from logs and traces. Exercise throttling and redaction with synthetic transfers. Confirm ordinary restarts preserve attempt limits. Follow the empty-store policy for API deployments.

## Verification

Planned. The current baseline has no sender recovery flow. Run [RCV](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/TESTING.md#scenarios) against both Standard and Secure Copy before rollout.
