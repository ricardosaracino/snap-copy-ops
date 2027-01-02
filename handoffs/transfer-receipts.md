# Transfer receipts for Ops

[Project handoffs](README.md) · [Shared feature brief](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/handoffs/transfer-receipts.md) · [HTTP contract](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/HTTP.md)

## Current contract

All original downloads require a claim. A sender uses the receipt bearer for private
status and a short-lived ticket for the `receipt` scope. Its changes include additions,
deletions and burn edits. A sender needs no second listing subscription. Reconcile over
HTTPS after each subscription or reconnection.

Web confirms after receiving and, if necessary, decrypting the file and requesting a
browser download. Android and Windows confirm after saving. A receipt identifies the
file, confirmation time and burn result. It cannot establish identity or prove that a
recipient kept or opened the file. Previews never count.

## Verification

Follow the [delivery checks](../README.md#delivery-checks) on staging. Exclude tokens, claims and identifiers from diagnostics.
Run [TR](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/TESTING.md#scenarios) with disposable data.
