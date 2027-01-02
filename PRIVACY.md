# Snap Copy Ops Privacy Policy

Last updated: 2027-01-02

This repository documents how to run Snap Copy. The examples use placeholder credentials.
You can read the guide and run its local checks without providing files, transfer links or
personal information.

## Repository activity <!-- #repository -->

GitHub hosts this repository. Information you include in an issue, commit or pull request is
visible to people with access to it. Remove credentials, transfer links, file names, email
addresses and identifying details from logs and screenshots before sharing them.

## Files and sharing <!-- #files -->

The [Snap Copy Privacy Policy](https://snapcopy.cc/privacy-policy) describes how the hosted
service handles Standard Share, Secure Share and support requests. Keep uploaded files,
previews, transfer keys and sender tokens out of this repository. Use disposable test files
when checking a deployment.

## Storage and deletion <!-- #retention -->

The API enforces a deadline for each uploaded file. The deployment procedure also clears
all Standard and Secure uploads, previews, temporary files, SQLite metadata and Secure
manifests on every API deployment or rollback. Existing shares can end before their usual
expiry. Routine restarts retain unexpired files. Exclude transfer data from deployment
backups. This procedure leaves downloaded copies, Git history, support mail and logs unchanged.

## Infrastructure and logs <!-- #providers -->

The example uses Cloudflare for traffic delivery and DigitalOcean for hosting. Servers and
proxies may process IP addresses, requested paths and browser information. The example disables
Nginx access logging for the API, event upgrades and the client shell used by transfer
links. Edge and error logs can still include paths. Keep authorization headers, claims,
request bodies and WebSocket frames out of diagnostics. Restrict access to those logs and remove identifying details before
sharing diagnostics.

## Contact and updates <!-- #contact -->

Send privacy questions to <support@snapcopy.cc>. Leave keys, tokens and shared files out of
your message. Updates to this policy will appear here with a revised date.
