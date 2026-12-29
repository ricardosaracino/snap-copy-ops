# SQLite WAL for Snap Copy Ops

[Ops handoffs](README.md) · [Current layout](../README.md#production-layout) · [API handoff](https://github.com/ricardosaracino/snap-copy-api/blob/main/handoffs/sqlite-wal.md) · [Roadmap](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/ROADMAP.md#sqlite-wal)

**Proposed rollout for a future API build.** This document does not install SQLite or change the
running service. Rehearse the steps in staging with synthetic transfers before authorizing production.

## Deployment target

| Item                 | Proposed operating rule                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Host                 | One Rocky Linux droplet, one `snapcopy-api` process and a local filesystem                                         |
| Process              | Existing `snapcopy:snapcopy` service under `/opt/snapcopy/api`                                                     |
| Server configuration | Add `DATABASE_PATH=/var/lib/snapcopy/v2/database/snapcopy.db` to `/etc/snapcopy/api.env` when the API supports it  |
| Storage              | Private `database/` directory alongside `uploads/` and `secure-uploads/`, outside web and deployment trees         |
| Files                | SQLite manages `snapcopy.db`, `snapcopy.db-wal` and `snapcopy.db-shm`. Sidecars may disappear after a clean close. |
| Network              | No separate database daemon, listener, proxy rule, firewall change or Cloudflare change for SQLite                 |

The [service unit](../snapcopy-api.service) already permits writes under `/var/lib/snapcopy` with
`ProtectSystem=strict`. Keep that boundary. Keep the database and sidecars out of both upload roots
because the API sweeps them for expired files. Never use a network mount or a shared database across
droplets. Keep code, environment and database backups separate.

## 1. Prepare a staging host

Verify the absolute paths and all parent directories first. Stop if a path is a link, points to an
unexpected volume or contains an unrecognized database. Use a private local directory owned by the
service account. Preserve the existing upload directories and their permissions.

**Staging droplet · root · Bash · working directory `/`**

```bash
id snapcopy
namei -l /var/lib/snapcopy/v2
findmnt -T /var/lib/snapcopy/v2
df -h /var/lib/snapcopy/v2
df -i /var/lib/snapcopy/v2
```

After confirming the expected volume and a new directory, provision it once.

**Staging droplet · root · Bash · working directory `/`**

```bash
install -d -m 0700 -o snapcopy -g snapcopy /var/lib/snapcopy/v2/database
runuser -u snapcopy -- test -w /var/lib/snapcopy/v2/database
```

Reserve headroom beyond the shared upload limit for the database, WAL growth, migrations, snapshots
and ordinary system activity. The current template allows 10 GiB of transfer storage. Measure peak
usage before setting alerts. Check owner, directory traversal, restrictive file creation and SELinux
denials under the actual service. Do not weaken confinement to solve a permission issue.

## 2. Roll out the storage layer

1. Confirm the candidate API build supplies a compatible SQLite binding for the production Node
   runtime. Check the **engine loaded by the API**, including the [WAL-reset fix](https://sqlite.org/wal.html)
   in SQLite 3.51.3 or later, or a verified patched build. The system CLI is optional.
2. Follow the existing [deployment procedure](../README.md#deployment) for build and environment
   backups, including `/opt/snapcopy/api.bak` and `/etc/snapcopy/api.env.bak`. Keep the environment
   file root-only. Add the server setting to the template and deployed environment in the future
   implementation change. Do not expose the path through web settings.
3. Keep new policies off. Drain active writes. A service restart briefly interrupts both sharing
   modes and ends active Reverse Copy write sessions. Warn operators that phones may need fresh QR
   codes. Coordinate uploads and snapshots before any schema migration.
4. On the first install, use the candidate's explicit initialization procedure only after proving
   the volume is fresh. Require a recorded database identity for every later start. If the expected
   file disappears, stop and investigate. Never auto-initialize a replacement during recovery.
5. Start the single API instance using the existing service workflow. For a change limited to the
   environment file, restart the service without reloading the unit. Require migration, restoration
   and policy reconciliation to finish before readiness. Stop a failed restart loop and review
   private logs before retrying.
6. Verify the engine and schema version, WAL mode and per-connection `synchronous=FULL`,
   `foreign_keys=ON` and `busy_timeout=5000` through API startup diagnostics. A separate CLI
   connection cannot verify the API connection's settings.

## 3. Verify and monitor

**Staging droplet · root · Bash · working directory `/`**

```bash
service snapcopy-api status --no-pager --lines=0
systemctl show snapcopy-api -p ActiveState -p SubState -p NRestarts
du -sh /var/lib/snapcopy/v2/database
df -h /var/lib/snapcopy/v2
df -i /var/lib/snapcopy/v2
```

If a compatible `sqlite3` CLI is installed, inspect the existing file in a maintenance window.
Use the service identity and read-only access. The expected results are `wal`, the approved schema
version if tracked via `user_version`, `ok` and no foreign-key violations. Never publish raw output.

**Staging droplet · root · Bash · working directory `/`**

```bash
runuser -u snapcopy -- sqlite3 -readonly /var/lib/snapcopy/v2/database/snapcopy.db \
  'PRAGMA journal_mode; PRAGMA user_version; PRAGMA quick_check; PRAGMA foreign_key_check;'
```

- Exercise upload, list, preview, download, delete and expiry for Standard and Secure transfers.
  Verify encrypted filenames and manifests stay intact and published Reverse Copy files survive a
  restart with writes closed. Test [DB recovery](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/TESTING.md#sqlite-wal-recovery)
  with disposable data before enabling receipts, then repeat the burn-specific cases before burn.
- Monitor free disk and inodes, WAL size over time, checkpoint progress, sustained busy or locked
  errors, commit latency, failed cleanup and restart count. Use aggregate metrics only. Keep the
  default automatic checkpoints initially. Investigate long reads if checkpoint progress stalls.
- If space runs low, pause new admissions, retain revocation state and recover capacity outside the
  live database. Never delete or rotate WAL or SHM files, schedule blind truncation or run a vacuum
  on an almost-full volume.

## 4. Backups and recovery

Avoid routine long-lived copies of short-lived transfer metadata. Review droplet snapshot scope and
retention as well. For an approved migration, use the [SQLite Online Backup API](https://sqlite.org/backup.html)
or a verified SQLite-aware backup tool. Keep snapshots outside the deploy and upload trees under
private access. Verify a separate restore, record the schema and delete the copy after the approved
recovery window. Never copy only the live database file.

A database snapshot does not include uploaded files. For a coordinated recovery point, stop new
work, drain writers and capture both storage roots with the database at the same point. Keep ingress
closed during restore. Validate identity, schema, integrity, deadlines, consumption markers and disk
inventory before reopening. A snapshot taken before a burn could restore access to a consumed file.
If later revocations cannot be proven, quarantine the affected files and keep them inaccessible.

## 5. Rollback criteria

| Failure                                        | Response                                                                                                                                                                   |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migration or identity check fails              | Stop the API restart loop. Preserve the volume and logs. Correct the cause or restore a verified compatible state in isolation.                                            |
| New API fails before protected transfers exist | Roll back code and environment together using the existing guide after confirming schema compatibility and unchanged ordinary data.                                        |
| Receipts or burn already in use                | Disable new policy creation. Retain an enforcement-capable reader and cleanup job. Never roll back to a build that can serve protected bytes without checking their state. |
| Disk removal fails after a confirmed burn      | Keep reads denied, retain pending cleanup and retry. Confirm storage accounting recovers before declaring success.                                                         |

Record staging results, downtime, recovery decisions and sign-off in the deployment review.
Do not include transfer identifiers, tokens, filenames, passphrases or database dumps.
