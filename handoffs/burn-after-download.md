# Burn after download for Ops

[Project handoffs](README.md) · [Shared feature brief](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/handoffs/burn-after-download.md) · [HTTP contract](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/HTTP.md)

## Current contract

Burn starts off. The write grant authorizes changes by file UUID. A protected file has
one exclusive claim. Confirming it removes server access to the original and previews
and records a receipt. Repeating confirmation with the same claim is safe. A cancelled
or failed operation before confirmation must release its claim.

Warn recipients before downloading. Web confirms at browser handoff, so cancelling the
browser save afterwards can still consume a file. Android and Windows confirm after
saving. Burn never removes an existing local copy.

## Verification

Follow the [delivery checks](../README.md#delivery-checks) on staging. Exclude tokens, claims and identifiers from diagnostics.
Run [BA](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/TESTING.md#scenarios) with disposable data.
