# Coordinated JWT, Wi-Fi and database credential maintenance

This is a one-time operator tool, not an application startup migration. The existing runtime derives its Wi-Fi AES-256-GCM key from `JWT_SECRET`. The tool preserves the current `ivHex:tagHex:cipherHex` format, re-encrypts every saved nonempty home Wi-Fi value with the new JWT, and rotates the actual current PostgreSQL role password in the same transaction. Runtime secret validation is unchanged.

The reviewed source is `server/src/ops/credential-maintenance.ts`; the server Docker build already copies its compiled `dist/ops/credential-maintenance.js`. Importing the module starts no maintenance, server, MQTT, dotenv or application pool. Invoking the executable explicitly is required.

## Prepare before approving a live apply

1. Obtain an independent database backup and test its restore. Keep the exact old JWT paired with the old encrypted data in restricted recovery storage. Do not paste either credential into source, chat, shell history or command arguments.
2. Prepare the pinned application release and its managed configuration update. Generate independent new random JWT and database secrets. The JWT must pass existing policy (at least 32 bytes, no placeholders). The new database password must pass existing production policy (at least 24 bytes, no placeholders) and be printable ASCII without spaces; random base64url is suitable. Existing weak credentials are accepted only as maintenance inputs.
3. Stop/drain every old API instance and every worker that can write homes before applying. Keep them stopped until the managed runtime settings have been replaced. A database table lock protects the transaction, but an old process could write old-key ciphertext again after commit.
4. Use the pinned Linux API image on the existing private database network. Mount an existing private recovery directory with durable POSIX permission support. Choose a new absolute backup filename that does not exist. Do not recreate database volumes or rerun initialization scripts.

The operator must approve the maintenance outage, actual role-password rotation, re-encryption and resulting sign-in invalidation. Preparing or testing this tool does not authorize or perform those live actions.

For this stack, prepare a **one-off Portainer container** with the pinned image `ghcr.io/neurolinxdeveloper-0369/neuro-series-workspace-api:<approved-full-release-sha>`. Attach only the existing network `smart-workspace-app_default`, publish **no ports**, set entrypoint `node`, and set command `dist/ops/credential-maintenance.js` for the default dry-run. The container is a maintenance process and must not use the normal API startup command.

Set the nonsecret expected values to `NEURO_MAINT_EXPECT_DATABASE=neurolinx_smart_workspace` and `NEURO_MAINT_EXPECT_ROLE=neurolinx_admin`. The old URL must target `smart-workspace-db:5432/neurolinx_smart_workspace` with that existing role and its actual existing password. Prepare credentials privately in the approved managed configuration workflow; entering those values is a manual credential step, not permission to execute a live rotation.

Before apply, arrange a persistent private host directory, for example `/srv/neuro-credential-recovery`, restricted to the operator (mode0700), and bind-mount it read/write at `/recovery`. Choose `NEURO_MAINT_BACKUP_PATH=/recovery/rotation-<unique-operation-label>.json`; the file must not already exist. Confirm full-backup restorability and stop all writers, obtain the user's explicit approval, then change only the one-off command to `dist/ops/credential-maintenance.js --apply --acknowledge-maintenance`. A stopped container's writable layer is not the recovery mount. No live command or credential change is authorized by this document.

## Inputs and execution

Inject these variables through an approved private environment/secret mechanism; do not supply secret values in CLI arguments. The tool does not read dotenv files or the application's `DATABASE_URL`/`JWT_SECRET` automatically.

| Variable | Meaning |
| --- | --- |
| `NEURO_MAINT_OLD_DATABASE_URL` | Existing database URL with the existing role/password. Username and database must exactly match the expected inputs. |
| `NEURO_MAINT_OLD_JWT_SECRET` | Exact old JWT value that encrypted the stored Wi-Fi values, without trimming or normalization. |
| `NEURO_MAINT_NEW_JWT_SECRET` | Different new strong runtime JWT secret. |
| `NEURO_MAINT_NEW_DB_PASSWORD` | Different new strong raw database password. |
| `NEURO_MAINT_EXPECT_DATABASE` | Exact expected database name, confirmed independently. |
| `NEURO_MAINT_EXPECT_ROLE` | Exact expected current login role. Both session user and current user must match. Cross-role rotation is refused. |
| `NEURO_MAINT_BACKUP_PATH` | Apply only: absolute, previously nonexistent filename under the private mounted recovery directory. |

Default dry-run, with no persistent writes or recovery file:

```sh
node dist/ops/credential-maintenance.js
```

Approved apply, after stopping all writers and preparing the private backup mount:

```sh
node dist/ops/credential-maintenance.js --apply --acknowledge-maintenance
```

The dry-run also takes the transaction advisory lock and `SHARE ROW EXCLUSIVE` lock on `public.homes`; it can briefly block home writers. It verifies the connected database/current/session role and authenticates every saved GCM ciphertext, then rolls back. A wrong old key or malformed/tampered ciphertext stops the operation before any row or role write. Null and empty Wi-Fi values remain unchanged.

Apply first verifies the entire set and prepares verified replacement ciphertext in memory. It exclusively creates and fsyncs a mode0600 recovery file and its directory before SQL mutation. Existing files and symlink targets are refused. Unsupported permission/directory-fsync behavior fails closed before changes; use the Linux image rather than Windows for a real apply. The recovery file contains only old encrypted Wi-Fi rows, home IDs and operation/database/role/fingerprint metadata. It contains no plaintext Wi-Fi values, JWT, database URL, raw password or SCRAM verifier. It is still sensitive and is not a substitute for the full database backup.

Within one transaction, the tool updates the Wi-Fi rows and installs a client-generated `SCRAM-SHA-256` verifier using `ALTER ROLE` for the exact current role. The raw new database password never appears in SQL. Database logs may record the verifier, so protect those logs as credential material. Existing home update triggers may update home timestamps; the tool does not disable triggers.

After an acknowledged commit it opens a fresh connection with the new password and verifies identity, then requires a fresh old-credential connection to fail with PostgreSQL invalid-password code `28P01`. Trust/certificate authentication, acceptance of the old credential, or another error cannot prove password rotation and returns a safe post-commit verification failure.

Output is limited to mode, operation ID and counts. Driver exceptions, connection URLs, ciphertexts and credentials are not printed. Do not enable shell tracing or publish database logs while operating the tool.

## Complete deployment and handle failures

After successful apply, update managed `JWT_SECRET` to the new JWT, `DATABASE_URL` with the new password URL-encoded exactly once, and `POSTGRES_PASSWORD` with the same raw password. The latter is a Compose initialization seed; the tool has already changed the actual existing database role. Preserve host/database identity and the existing volume. Start the pinned API only after these managed settings agree, then verify application/database access and the exact deployed revision.

JWT rotation invalidates existing user and OTA administrator sessions and database deletion-preview tokens. Users must sign in again. Homes, accounts and the Wi-Fi plaintext values are preserved. Because the AES format is unchanged, a compatible prior application image can use the **new JWT and new database URL**; rolling back an image does not require undoing this migration or restoring weak secrets.

Before commit, errors cause a transaction rollback of both row changes and role changes; a completed recovery artifact may remain. If commit acknowledgement is lost, the state is explicitly unknown. A post-commit verification failure means rotation committed but authentication proof failed. In either case keep the API stopped, retain both secret sets and the protected artifact, and reconcile current ciphertext fingerprints and fresh authenticated connectivity with an administrator. Do not automatically rerun, restore ciphertexts alone, restore old secrets, or start an old configuration. The recovery artifact records fingerprints of the exact before/after encrypted sets for this reconciliation.

## Offline validation

`server/test/credential-maintenance.test.mjs` uses inert clients and checks flags, policy, backup exclusivity, complete prevalidation, rollback, SCRAM derivation, sanitized errors and authentication-negative-control behavior. Its POSIX file-mode test is skipped on Windows.

`server/test/credential-maintenance.integration.test.mjs` requires explicit `NEURO_CREDENTIAL_TEST_ADMIN_URL` pointing to disposable loopback PostgreSQL. It creates and removes only unique fixture databases/roles. It refuses to claim password proof unless a wrong password is rejected. Optional `NEURO_CREDENTIAL_TEST_PGDATA` permits a temporary SCRAM HBA rule scoped only to those fixture names, restored in `finally`; use it only with a dedicated stopped/free test cluster. It verifies preserved Wi-Fi, no mutation with a wrong old key, transaction rollback on a role-change failure, blocked concurrent writers, fresh new-password success and old-password rejection. It does not contact production, MQTT, hardware or message providers.
