# Changelog

## Unreleased

## [2.0.0] - Draft

### Added

- Consolidate production settings and deployment steps for Snap Copy Web and the Snap Copy API.
- Document how to stage and roll back builds, check both sharing modes and verify the public site.
- Add the project guidelines, privacy policy and MIT license.

### Improved

- Link the standalone Nginx site and API environment template from the deployment guide. Document how to stage both with `scp`, keep the Mailtrap token on the server and roll back configuration changes.

### Breaking Changes

- Switch the public API from `/api` to `/api/v2` for Standard Share, Secure Share and support requests. Rebuild the web app, check the Cloudflare cache bypass and switch Nginx with both builds. Restore the matching configuration and builds on rollback.

### Technical Changes

- Record version 2.0.0 in `VERSION` and check the deployment guide against it.
- Keep one Nginx configuration for the static site and both API routes, including CSP nonces, upload limits, transfer headers and cache rules.
- Check the configuration files, README links and `scp` destinations with local Node.js tests.
