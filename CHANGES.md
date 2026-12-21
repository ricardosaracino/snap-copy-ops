# Changelog

## Unreleased

### Added

- Consolidate production settings and deployment steps for Snap Copy Web and the Snap Copy API.
- Document how to stage and roll back builds, check both sharing modes and verify the public site.
- Add the project guidelines, privacy policy and MIT license.

### Technical Changes

- Keep one Nginx configuration for the static site and both API routes, including CSP nonces, upload limits, transfer headers and cache rules.
- Check the documented configuration and links with local Node.js tests.
