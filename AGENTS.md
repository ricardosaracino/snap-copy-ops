# Agent instructions for Snap Copy Ops

## Start here

[README](README.md) · [Privacy policy](PRIVACY.md) · [License](LICENSE) · [Handoffs](handoffs/README.md) · [Changelog](CHANGES.md)

Before editing, run `git status --short` and review the relevant diff. Preserve unrelated changes.

| Task                | Where to start                                                                                                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production settings | Compare [Nginx](snapcopy.conf), the [service unit](snapcopy-api.service) and the [environment template](api.env) with the [production layout](README.md#production-layout).       |
| Transfer storage    | Check the [SQLite runbook](handoffs/sqlite-wal.md) before editing deployment or rollback instructions. API deployments start empty. Ordinary restarts preserve the current store. |
| Verification        | Run `node --test scripts/config.spec.mjs scripts/check-apk.spec.mjs` locally. The tests read README headings, examples and file links. Report any live checks separately.                                    |

## Current contract and clean deployments

- No backward compatibility and no migrations. Keep one current API, event protocol, client
  format and complete database schema. Remove superseded code, adapters and examples.
  Update tests and affected documentation in the same change. Never negotiate a legacy format.
- Coordinate breaking changes across the suite. Every API deployment or rollback starts
  with empty transfer storage and the target schema. Follow the
  [Ops reset procedure](https://github.com/ricardosaracino/snap-copy-ops/blob/main/handoffs/sqlite-wal.md).
  Ordinary restarts reuse the current store. Never reset on startup or erase users’ saved copies.
- In Snap Copy Web, use Angular `@defer` only for the header's popup menus. Keep the
  triggers available immediately and open the requested menu on the first click or keypress.
  Render dialogs, key prompts and transfer views directly. Never use RxJS `defer()`.
  Cover cancellation, cleanup and retries in tests.

## Git permissions

- Leave edits unstaged for review by default. A request to commit authorizes staging and committing the requested work. A request to push also authorizes the necessary commit and a normal push to the requested branch, including `main` when specified.
- Apply permission only to the repositories and changes in the current request. For a multi-project request, check each repository separately. Preserve unrelated staged, unstaged and untracked work.
- Review the diff, run applicable checks and verify the destination before pushing. If the remote advances, inspect the new commits and revalidate the combined result. Verify the remote commit and report any failed or skipped checks.
- Get separate explicit authorization for history rewrites, force pushes, tags, releases, signing, store submissions and deployments. A Git push alone grants none of these permissions.

## Handoff lifecycle

Use the [handoff index](handoffs/README.md) as the source of status. Read the relevant brief and check the current branch before resuming work. Keep one row per brief and update it in the same change as the work.

- **Planned** records a proposal. **In progress** means work has started. **Blocked** names the dependency and what would unblock it.
- **Partial** separates working behaviour from outstanding scope. **Implemented** requires a link to the implementation or delivered document and verification evidence. Record release status separately.
- **Archived** retains the history of a retired or superseded item. Link its replacement or explain why it ended. Reopen the existing item if work resumes.

For a new brief, use `handoffs/<topic>.md`. Record the goal, owning component, current behaviour, remaining work, relevant files, checks and results, and the next concrete action. Keep secrets and personal data out of examples. Use the existing guide directly when it already covers the topic.

## Project scope

Treat other projects as read-only unless the current request explicitly includes them. The web and API repositories own their source, local development
settings and build commands. This repository owns the production deployment guide.

## Answering questions

Answer questions without running commands or making changes unless the user asks you to act.
When intent is unclear, answer the question and stop.

## Operations documentation

- Keep `snapcopy.conf`, `snapcopy-api.service` and the `api.env` template at the project root.
  Link all three files from `README.md`. Preserve section names linked
  from the web and API projects, or provide working links for the previous names.
- Distinguish the browser's public build settings from the API's runtime settings. Use example
  values for credentials. Keep real environment files, private keys, logs and uploads out of Git.
- Use `/etc/snapcopy/api.env` for the production API's systemd `EnvironmentFile` and
  `/etc/snapcopy/api.env.bak` for its backup. Keep the API working directory at `/opt/snapcopy/api`.
- Use `/var/www/snapcopy/` for the Nginx root, API `WEB_ROOT` and browser build. Keep the
  web backup outside the public directory at `/var/www/snapcopy.bak`.
- Identify the working directory and machine for each command. Explain downtime, recovery and
  checks for both sharing modes when changing deployment steps.
- Format SSH and SCP examples for Windows CMD (including CMD in Cmder), PowerShell 7+ and Bash.
  Double-quote the entire remote command, including remote `&&`, and avoid local expansion.
  Put each local `ssh` or `scp` step on its own line. In `cmd` fences, end each nonfinal
  step of a chain with `&& ^` and start the next line without indentation. Include a matching
  PowerShell 7+ and Bash block with `&&` at each break. Label Bash-only examples separately.
- Run `node --test scripts/config.spec.mjs scripts/check-apk.spec.mjs` and `git diff --check` before handing back changes.
  Report what passed and what could not be verified. The tests read documentation locally.
- Do not connect to a live host, change infrastructure or deploy a release unless the user
  explicitly requests it. Keep access tokens, transfer identifiers and private data out of output.
- Use the project’s Markdown and EditorConfig conventions. For `PRIVACY.md`, use one title, a
  `Last updated: YYYY-MM-DD` line, second-level sections and `<support@snapcopy.cc>`. Preserve
  existing section IDs on edits.

## Documentation and handoff

- Keep the README introduction and navigation above the detailed sections. Preserve section anchors, examples and third-party notices. Keep policy dates and stable section IDs intact when reformatting.
- Check relative links, heading targets and the final diff. Keep policy wording and licensing terms intact during layout changes.
- Summarize the change, checks run, remaining risks and next step if work is unfinished. Distinguish local validation from actions actually taken on a host.

## Commit messages

- For uncommitted work, suggest one commit message.
- For similar changes across Snap Copy projects, follow the user's example or a recent matching
  commit in a related repository. Reuse the title, bullet wording, and order for shared changes.
- Adapt only the version and project-specific details. Include only changes made during this task.
- Start with a concise, descriptive title summarizing the overall changes.
- Separate the title from the bullet points with a blank line.
- Format supporting details as bullet points using `-`.
- Use concise, imperative language (Add, Fix, Update, Remove, Refactor).
- Use one bullet point per logical change.
- Group related changes together.
- Avoid unnecessary implementation details.
- Do not include conventional commit prefixes, emojis, trailing periods, or AI attribution.
- Provide the entire commit message in a single code block for easy copying.

### Version bump example

```text
Bump application version to 1.2.0

- Update package version and synchronize the lockfile
- Record the version change in the changelog
```

## Changelog and release notes

Maintain two changelog files in the project root. Operations-only changes belong in
`CHANGES.md`. Keep `CHANGES_STORE.md` empty until there is a confirmed user-facing release.

- `CHANGES.md` — Complete GitHub release history without store restrictions.
- `CHANGES_STORE.md` — User-facing release notes for the in-app modal.

### During development

- Record pending changes under `## Unreleased` in `CHANGES.md`. If missing, create it with
  `# Changelog` and `## Unreleased`.
- Update `CHANGES_STORE.md` automatically for user-facing changes when the target version is known.
  If the next version is unclear, keep pending changes in `CHANGES.md` until it is confirmed.
- Consolidate related changes and avoid duplicate entries.
- Update existing entries when refining the same feature.
- Remove pending entries for reverted changes.
- Preserve unrelated entries and previously published release history.
- Keep version numbers consistent across both files.
- Never require a separate request to update either changelog.

### GitHub release notes (CHANGES.md)

- Maintain a comprehensive history without character limits.
- Include features, improvements, bug fixes, performance optimizations, security updates, breaking changes, dependency updates, and technical improvements.
- Include relevant architectural, infrastructure, and build changes.
- Document clean deployment and coordinated release steps.
- Use descriptive Markdown bullet points.
- Group changes under the following headings, omitting empty sections.
  - `### Added`
  - `### Improved`
  - `### Fixed`
  - `### Removed`
  - `### Security`
  - `### Breaking Changes`
  - `### Technical Changes`
- Format entries for direct use in GitHub Releases.

### In-app release notes (CHANGES_STORE.md)

- Start each release with `## Release VERSION`, for example `## Release 1.0.1`. Leave a blank line,
  then write a flat list of short bullets starting with a hyphen and a space.
- Use only version headings and bullets. Omit the file title, `Unreleased`, draft labels, dates,
  category headings, and store metadata.
- Treat 1.0.1 as the initial release. Describe what people can do in the app. For later versions,
  include only features, improvements, and fixes users will notice since the previous release.
- Write in plain language, with one idea per bullet. Leave out technical details, maintenance,
  tests, and promotional language.

### Store submissions

Apply these rules only when preparing a separate store submission. Keep the in-app notes intact.

- **Google Play**
  - Maximum 500 Unicode characters per language.
  - Include the appropriate Play Console locale tags on separate lines.
  - Avoid promotional language.

- **Chrome Web Store**
  - Provide a short version heading and concise bullet points.
  - Preserve the existing store listing description.

- **Microsoft Store**
  - Maximum 1,500 characters for the What's New section.
  - Leave the section blank for the first submission.

### When preparing a release

1. Verify the target version against the project's release configuration.
2. If unclear, report the discrepancy and leave entries under `## Unreleased` in `CHANGES.md`.
3. Compare changes against the last published version when available.
4. In `CHANGES.md`, move only this release's entries from `## Unreleased` to `## [VERSION] - Draft`.
5. Use `## Release VERSION` in `CHANGES_STORE.md` only for versions with user-facing changes.
6. Reuse existing version headings, keep releases newest first, and verify that the notes agree.
7. Check each store submission's character limit per version, including spaces and line breaks.
8. Once published, replace `Draft` with the release date (`YYYY-MM-DD`) only in `CHANGES.md`.

### Release restrictions

- Never invent changes, version numbers, or release dates.
- Never automatically increment version numbers.
- Never apply store restrictions to `CHANGES.md`.
- Never modify previously published release history unless explicitly requested.
- Follow [Git permissions](#git-permissions) for commits, pushes and releases.
