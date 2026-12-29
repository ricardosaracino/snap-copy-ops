# SQLite WAL for Snap Copy Ops

[Ops handoffs](README.md) · [Current layout](../README.md#production-layout) · [API handoff](https://github.com/ricardosaracino/snap-copy-api/blob/main/handoffs/sqlite-wal.md) · [Roadmap](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/ROADMAP.md#sqlite-wal)

**Staging and recovery plan for existing v2 transfers.** The production template remains
unchanged. The candidate API moves transfer access, file deadlines and Secure manifests to
SQLite. Original files, previews and upload staging stay under the two current roots. Rehearse
the migration on an isolated host with synthetic Standard, Secure and Reverse Copy transfers.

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
   file root-only. Add the server setting to the template and deployed environment when deploying
   the SQLite-capable API. Do not expose the path through web settings.
3. Schedule a maintenance window. Close ingress, drain uploads and downloads and stop the
   single API process before import. A restart ends Reverse Copy writes. Published originals
   stay readable after recovery and an active sender may need a new QR code.
4. Preserve the original retention setting and take a coordinated private snapshot of both
   upload roots with timestamps, permissions and legacy metadata intact. Include the database
   when already initialized. Verify the recovery copy before changing storage.
5. Use the candidate API's explicit first-install procedure on a verified database directory.
   Record its identity outside replaceable builds. Import each mode using the
   [API cutover procedure](https://github.com/ricardosaracino/snap-copy-api/blob/main/handoffs/sqlite-wal.md#cutover-and-recovery).
   Reject unsafe paths, malformed records or mismatched totals. No manual SQL edits.
6. Before retiring legacy metadata, compare transfer and file counts by mode, used and reserved
   bytes, original file deadlines and sender deadlines. Include files close to expiry. Require
   a repeatable import after an interrupted run. Preserve the rollback copy outside live storage.
7. Start the API with ingress closed. Require a compatible database identity, schema and
   completed reconciliation. Verify the engine and schema version, WAL mode and per-connection
   `synchronous=FULL`, `foreign_keys=ON` and `busy_timeout=5000` through private startup diagnostics.
   Stop a failed restart loop. Never auto-initialize an empty database during recovery.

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

- Check upload, list, preview, download, replacement, deletion and expiry in both modes. Use a
  pre-migration link and its original write token. Verify that an authenticated renewal leaves
  earlier file deadlines unchanged and that an expired file disappears before the next sweep.
- Restart with an empty and a populated Reverse Copy transfer. Verify the empty one is reclaimed,
  the populated one remains readable and neither accepts new writes. Confirm normal live updates
  after a new receive session starts.
- Verify that new transfers create no `access.json` files. Test cleanup failures, capacity limits
  and safe recovery from interruption using the [DB exercise](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/TESTING.md#sqlite-wal-recovery).
- Monitor free disk and inodes, WAL size over time, checkpoint progress, sustained busy or locked
  errors, commit latency, failed cleanup and restart count. Use aggregate metrics only. Keep the
  default automatic checkpoints initially. Investigate long reads if checkpoint progress stalls.
- If space runs low, pause new admissions, preserve transfer state and recover capacity outside the
  live database. Never delete or rotate WAL or SHM files, schedule blind truncation or run a vacuum
  on an almost-full volume.

### Secure manifest checks

Follow the [API manifest handoff](https://github.com/ricardosaracino/snap-copy-api/blob/main/handoffs/secure-manifest.md).
Only reopen traffic after completing these checks against the candidate build in staging.

1. Before retiring `access.json` and `manifest.json`, compare each imported digest, deadline,
   receive marker and validated manifest with its source in a private verification process.
   Report only totals and mismatch counts. Keep unmodified originals in the protected rollback copy.
2. Verify that Standard rows have no manifest. For Secure rows distinguish a pending upload
   from a populated `transfers.manifest_json`. A pending publication retains its reservation.
   Stop the import if a source manifest exists but fails validation.
3. Use a client to open a pre-migration Secure link with the original key. Check the filename,
   decrypted preview and downloaded content after restart. Confirm an uploaded file still works
   when the manifest arrives later. An identical retry returns `204` and a conflict returns `409`.
4. Confirm new transfers create neither JSON file. Expire one of two files and verify the
   remaining file still unlocks. Delete the transfer and verify the manifest is inaccessible.
   Never put keys, links, JSON bodies or SQL row dumps in the rollout report.

## 4. Backups and recovery

Avoid routine long-lived copies of short-lived transfer metadata. Review droplet snapshot scope and
retention as well. For an approved migration, use the [SQLite Online Backup API](https://sqlite.org/backup.html)
or a verified SQLite-aware backup tool. Keep snapshots outside the deploy and upload trees under
private access. Verify a separate restore, record the schema and delete the copy after the approved
recovery window. Never copy only the live database file.

The database and upload roots must describe the same instant. For a coordinated backup,
close ingress, drain the API and stop all writers before capturing both roots and the database.
During restore, keep the service isolated. Verify identity, schema, integrity, ownership, inventory
and absolute deadlines. Reconcile changes since the snapshot. Never restore deleted files, reopen
expired access or extend a deadline. Keep uncertain transfers unavailable.

## 5. Rollback criteria

| Failure                                       | Response                                                                                                                                                                                             |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Import or verification fails before reopening | Keep traffic stopped. Restore the original application, environment and matching untouched storage snapshot. Verify old links, quotas and expiry before resuming.                                    |
| Writes or renewals occurred after cutover     | Keep a SQLite-compatible reader. Stop writes and fix forward or use a tested reverse migration at the current state. A code-only downgrade or stale snapshot risks lost uploads and restored access. |
| Database missing, incompatible or corrupt     | Stop the restart loop. Verify the volume and database identity. Recover a consistent database and file set in isolation. Never reconstruct credentials from directory names.                         |
| File removal fails                            | Keep expired and deleted data inaccessible. Retain its disk charge, monitor pending cleanup and verify the next sweep retries safely.                                                                |

Record staging results, downtime, recovery decisions and sign-off in the deployment review.
Do not include transfer identifiers, tokens, filenames, manifest bodies, passphrases or database dumps.
