# Sender recovery for Ops

[Project handoffs](README.md) · [Shared feature brief](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/handoffs/sender-recovery.md) · [HTTP contract](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/HTTP.md)

## Current contract

A sender-created transfer returns three different grants. Web keeps the recovery token in
the private sender URL fragment. Redeeming it rotates the write, receipt and recovery
tokens together. The old address stops working. This does not extend the deadline.
A Secure Copy sender must enter the original key again. Local queues cannot be recovered.

Windows checks and discards the recovery token. Reverse Copy uses a temporary invitation
and has no recovery grant. Never put sender credentials in a download URL or QR code.

## Verification

Follow the [delivery checks](../README.md#delivery-checks) on staging. Exclude tokens, claims and identifiers from diagnostics.
Run [RCV](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/TESTING.md#scenarios) with disposable data.
