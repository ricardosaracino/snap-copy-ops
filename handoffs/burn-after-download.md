# Burn after download for Ops

[Project handoffs](README.md) · [Shared feature brief](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/handoffs/burn-after-download.md) · [HTTP contract](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/HTTP.md)

## Goal

Burn defaults off. A sender can toggle **Burn all** and individual fire icons. Apply the setting before publication for queued files. Lock changes during a claim. Explain that only a confirmed save removes the server copy. Unsupported clients must decline protected originals.

After saving, use **Burning** in the pending colour and show burning and burned counts. Retry an uncertain confirmation with the same claim. Once deletion is confirmed, remove the row and preview on both sides. Keep the totals and completion summary even for an empty list. Never delete the saved destination.

## Next steps

Use [the SQLite runbook](sqlite-wal.md) on isolated storage. Exercise two concurrent requests, interrupted saving and a restart between logical removal and cleanup. Verify no original or preview remains accessible. Never downgrade a protected read. API redeployments and rollbacks require a fresh store.

## Verification

Planned. The current baseline has no enforced burn setting. Run [BA](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/TESTING.md#scenarios) against both Standard and Secure Copy before rollout.
