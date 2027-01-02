# SQLite WAL for Snap Copy Ops

[Deploy the API](../README.md#deploy-the-api) · [Environment](../api.env) · [Service](../snapcopy-api.service) · [API schema](https://github.com/ricardosaracino/snap-copy-api/blob/main/src/database/schema.ts) · [Project suite](https://github.com/ricardosaracino/snap-copy-proposal/blob/main/handoffs/project-suite.md)

**Every API deployment starts empty.** Announce the interruption first. All current links,
QR codes, write tokens, manifests and server copies stop working, even if they have time left.
Recipients keep their downloaded copies. There is no migration or transfer data recovery.

| Event | Action |
| --- | --- |
| First installation, new API build, same-build redeploy or API rollback | Stop the API, clear all three private directories and run the target installer once. |
| Service restart, crash recovery, reboot or configuration-only restart | Reopen and validate the existing database. Keep unexpired files and their deadlines. Receive intake, event tickets and sockets end. |
| Web-only or proxy-only change | Leave transfer storage alone. |
| Unexpected startup failure | Keep traffic closed, stop a restart loop and investigate. Never reset automatically. |

## Deployment target

The [API storage implementation](https://github.com/ricardosaracino/snap-copy-api/blob/main/handoffs/sqlite-wal.md)
uses one local SQLite database for Standard, Secure and Reverse Copy. The current build uses
**schema 4**. The build owns the complete schema. Do not run individual SQL drops, change
`user_version`, import metadata, or edit the running database. Replacing the dedicated store
offline and running the installer recreates every table, constraint and index together.

| Private setting | Production path | Cleared on each API deployment |
| --- | --- | --- |
| `UPLOAD_DIR` | `/var/lib/snapcopy/v2/uploads` | Standard originals, both preview sizes and partial uploads |
| `SECURE_UPLOAD_DIR` | `/var/lib/snapcopy/v2/secure-uploads` | Encrypted originals, previews and partial uploads |
| `DATABASE_PATH` | `/var/lib/snapcopy/v2/database/snapcopy.db` | Database, matching `.identity`, WAL, shared memory and journal files |

Use three dedicated local directories, owned by `snapcopy:snapcopy` with mode `0700`.
Database files must be private (`0600`). Keep them outside the app, web root and backups.
Use no symlinks, nested mounts, network shares or second API process. The service permits
writes under `/var/lib/snapcopy`. Keep the parent directories under administrative control.
Only the four [public settings](../README.md#public-transfer-settings) belong in the browser.

## 1. Prepare a staging host

Rehearse this procedure on a disposable host with the same layout before a release.
Use the [API build requirements](https://github.com/ricardosaracino/snap-copy-api/blob/main/README.md#local-development)
and check the actual service binary. SQLite is embedded in Node. No separate daemon or
SQLite command-line tool is needed. The embedded engine must be **3.51.3 or newer**.

**Droplet · Bash as root · any directory**

```bash
/usr/bin/node -p 'process.version + " / SQLite " + process.versions.sqlite'
systemctl show snapcopy-api -p User -p Group -p WorkingDirectory -p EnvironmentFiles -p ReadWritePaths
df -h --output=target,avail,pcent,iavail,ipcent /var/lib/snapcopy/v2
```

Confirm the service account, working directory and environment match the table and the
[unit](../snapcopy-api.service). Check that no overrides change the paths. Review the
root-only production environment privately. Do not source it in a shell. Keep enough free
bytes and inodes for simultaneous uploads, generated previews, SQLite, WAL growth and builds.
The upload budget does not cap total filesystem use.

## 2. Roll out the storage layer

**Destructive step for API deployments only.** Keep public traffic closed. Finish the
[build upload and dependency install](../README.md#deploy-the-api) or
[restore the selected build](../README.md#roll-back) first. The API must be stopped.
Finish any changes to the unit and environment without restarting. Confirm the three
directories contain only disposable Snap Copy data and that no other writer or SQLite
tool is running. Use the exact production layout above. Stop on any mismatch.

**Droplet · Bash as root · `/opt/snapcopy/api`** — Run this block once per deployment.
It checks every target before deleting anything and runs cleanup and initialization with
the service account. The transient unit reads the same root-only environment as the API.
The final command runs the compiled installer behind `npm run db:init`.

```bash
(
  set -euo pipefail
  cd /opt/snapcopy/api
  [[ $(systemctl show snapcopy-api -p LoadState --value) == loaded ]]
  [[ $(systemctl show snapcopy-api -p ActiveState --value) == inactive ]]
  [[ -s dist/main.js && -s dist/openapi.yaml && -s dist/database/install.js && -s dist/database/sqlite.worker.js && -d node_modules ]]
  [[ $(stat -c '%U:%a' /etc/snapcopy/api.env) == root:600 ]]
  if grep -q REPLACE_BEFORE_DEPLOY_DO_NOT_COMMIT /etc/snapcopy/api.env; then exit 1; fi
  systemd-run --unit=snapcopy-db-init --wait --pipe --collect \
    --property=User=snapcopy --property=Group=snapcopy --property=UMask=0077 \
    --property=WorkingDirectory=/opt/snapcopy/api \
    --property=EnvironmentFile=/etc/snapcopy/api.env \
    /bin/bash -seuo pipefail <<'RESET'
base=/var/lib/snapcopy/v2
[[ $NODE_ENV == production && $WEB_ROOT == /var/www/snapcopy/ ]]
[[ $UPLOAD_DIR == "$base/uploads" && $SECURE_UPLOAD_DIR == "$base/secure-uploads" ]]
[[ $DATABASE_PATH == "$base/database/snapcopy.db" ]]
[[ -r dist/main.js && -r dist/openapi.yaml && -r dist/database/install.js && -r dist/database/sqlite.worker.js ]]
/usr/bin/node -e '
  const [a,b,c] = process.versions.sqlite.split(".").map(Number)
  if (!(a > 3 || (a === 3 && (b > 51 || (b === 51 && c >= 3))))) process.exit(1)
'
dirs=("$base/uploads" "$base/secure-uploads" "$base/database")
for dir in "${dirs[@]}"; do
  [[ -d $dir && -w $dir && -x $dir && $(realpath -e -- "$dir") == "$dir" ]]
  [[ $(stat -c '%U:%G:%a' -- "$dir") == snapcopy:snapcopy:700 ]]
  awk -v d="$dir" '$5 == d || index($5, d "/") == 1 {exit 1}' /proc/self/mountinfo
done
for dir in "${dirs[@]}"; do
  find "$dir" -xdev -mindepth 1 -delete
  leftover=$(find "$dir" -mindepth 1 -printf x -quit)
  [[ -z $leftover ]]
done
exec /usr/bin/node dist/database/install.js
RESET
)
```

The three directories remain in place. Hidden entries such as `.incoming` and `.thumbs`
are removed too. Expect exit code zero and `Initialized SQLite <engine>, schema 4` for the
current build. On failure, **keep the API stopped**. Check the failing step and correct it.
If initialization partially completed, repeat the entire offline reset for this deployment.
Never delete SQLite sidecars while any process has the database open.

Return to [Deploy the API](../README.md#deploy-the-api) for the separate start command.
Do not put this block in `ExecStartPre`, a startup hook, boot job or restart policy.

## 3. Verify and monitor

1. Check [startup](../README.md#api-and-transfer-access) twice, across the restart interval.
   Expect `SQLite <engine>, schema 4, WAL enabled` for the current API. Verify one stable
   process and no growing restart count. Startup verifies the identity, schema, WAL, foreign
   keys, full synchronization, checkpoint settings and integrity checks.
2. Before accepting new shares, try a disposable pre-deployment read link in both modes.
   The API must return `404`. Old credentials must grant no access. Confirm public settings
   expose no database or filesystem details. Exercise the checks below with fresh transfers.
3. In staging, restart the same service without deploying. Verify original file UUIDs,
   deadlines, downloads and Secure unlock survive. Old Receive writes and tickets must fail.
   Now deploy that same build again and verify the new test transfers are gone.
4. Track available bytes and inodes, database and WAL size, cleanup errors, restart counts,
   transaction failures and repeated `503` responses. Investigate queue saturation, long
   readers, a second writer, storage permissions and disk pressure before retrying. Keep
   transfer links, paths containing identifiers, credentials and manifest content out of reports.

### File UUID checks

- Match upload and list entries by `uuid`. Download, preview and delete using the transfer
  UUID and file UUID under the correct mode. Check Standard large previews separately.
- Publish the same stored name again. Expect a fresh file UUID. The old UUID returns `404`
  and cannot delete the replacement. Wrong transfer or mode returns `404`. Malformed file
  UUIDs return `400`. Mutations still require a valid token.
- Renew transfer access and check the first file expires on its original deadline. Verify
  cleanup handles originals and thumbnails. Test Web, Android and Windows together.

### Secure manifest checks

Publish an encrypted file before its manifest. Expect `404` on the missing manifest,
`201` on first publication, `204` on identical retry and `409` on conflict. Read the object
and unlock locally. Check that a wrong key fails. Use the encrypted filename for decryption.
A service restart retains the manifest. An API deployment clears it with the transfer.

### Receive checks

Test browser and native receiving. Check for a real `101` upgrade through the public proxy
at `/api/v2/events` and a successful ticket subscription. Verify reconnection refreshes the
list and stopping intake revokes writes. The [Nginx template](../snapcopy.conf) forwards
upgrades on that exact path. Repeat the [delivery checks](../README.md#delivery-checks)
through the public proxy and exercise manual refresh with upgrades blocked.

On ordinary restart, schema 4 retains unexpired files, sender grant digests, receipts
and completed claims. It drops unfinished streaming claims. Reverse Copy invitations and
their private access end. Every API deployment clears all of this state.

## 4. Backups and recovery

Back up only builds and configuration using the [deployment guide](../README.md#deployment).
Keep the private environment backup root-only. Never include uploaded files, the database
directory or transfer metadata in deployment backups. Files cleared by a deployment cannot
be recovered from a build backup. A failed ordinary restart is a diagnostic event. Inspect
the first error, identity, permissions, storage paths, embedded engine and available capacity.
Do not edit the schema version, wipe storage or run the installer to repair a restart.

## 5. Rollback criteria

Keep traffic closed if installation fails, the service loops, the schema or WAL checks fail,
old data survives deployment, or either sharing mode fails its smoke tests. For an API
rollback, restore the previous verified build and matching clients. Recheck the environment
and repeat [the offline reset](#2-roll-out-the-storage-layer) with that build's installer.
Verify its expected schema and both modes before reopening. If the build lacks a compatible
installer or UUID contract, keep the API offline and correct the release. Never restore old
access records, database files or uploads.
