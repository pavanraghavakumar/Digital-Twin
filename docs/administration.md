# Local administration and audit history

**Guided exercise collection.** The [guided exercise upgrade](exercise-collection.md#installation-and-preservation) adds missing collection codes only to provisioned demos with installation receipts for both North Hall and Glass Yard predating setup. Only active original demo assignments that covered every initial exercise and have no revocation qualify for new scopes. Global grants stay global. Sign in again after an affected account changes. Review restricted assignments under **Users**.

Use these procedures for a synthetic demonstration on a single computer. Run the commands from `backend` with the locked environment. Set `AIMI_HOME` to a private local directory outside the source tree. The default is `~/.aimi`.

## Provision accounts

```powershell
uv run --frozen aimi seed
uv run --frozen aimi create-admin --username backup-admin --display-name "Backup administrator"
```

The first command provisions the demo identities. The second is optional and creates a separate human administrator. Both install the reviewed v2.4 role and permission data in the existing SQLite tables. The migration checks scope kinds and rejects unexpected privileges or service assignments. Neither command accepts or prints passwords.

| Initial username | Role | Where it applies |
| --- | --- | --- |
| `admin` | `PLATFORM_ADMIN` | Global account, setting, archive and exercise management |
| `auditor` | `SECURITY_AUDITOR` | Global read-only audit history |
| `demo-planner` | `DT_PLANNER` | Assigned exercise planning, runs, control and reports |
| `demo-owner` | `DT_DECISION_OWNER` | Decisions in assigned exercises |
| `reviewer` | `DT_REVIEWER` | Reviews in assigned exercises |
| `viewer` | `DT_VIEWER` | Read-only operational views in assigned exercises |
| `ingest` | `INGEST_SERVICE` | Unattended feed work and report submission in assigned exercises |

When explicitly seeding an existing demonstration, pass one `--scope <logical-id>` per intended exercise to limit initial exercise assignments. Omitting that option uses all exercises present at first setup. An empty store creates the seven accounts and the two global grants. The administrator must grant exercise roles when exercises become available. A logical ID stays the same during reset even though the active generation changes.

The setup transaction records a completion event. A second seed leaves renamed accounts, updated passwords and revoked grants unchanged. It never reissues a password, recreates a revoked grant or grants a new exercise on rerun. A name collision or pre-existing credential file stops a first setup without replacing the existing material. Check the store and previous setup before attempting recovery. Preserve existing files until their relationship to the store has been established.

### Handle initial credentials

- `credentials.json` contains the six initial human username and password pairs. A separately created administrator gets an `admin-<username>.json` file. Open these files only in the local owner account. Transfer the initial password privately to the intended person.
- Each human must sign in and change the initial password before rehearsal. Use a different password of 10 to 256 characters. The change invalidates existing sessions. Sign back in to verify the resulting permissions. Retire the initial human credential files once all changes are confirmed.
- `service-credentials.json` contains only the unattended username and password. Keep it available to the local launcher across restarts. The service authenticates with the local launch context and cannot use a human password-change dialog. Never copy this material into a browser, report, ticket, command argument, archive or log.
- The files are created exclusively with a protected ACL for the current Windows user or POSIX mode `0600`. Do not share the runtime directory. The human and service bindings are checked independently of usernames. A disabled service cannot resume publication merely by restarting.

If the launcher reports that feed sign-in is disabled or temporarily locked, the dashboard remains available with degraded health. An administrator can check the unattended account under **Users**. Re-enable it only if publication should resume, or allow a temporary lock to expire. The launcher retries with a fresh sign-in challenge after the server's delay. Health remains offline until the next authenticated contact. A healthy feed can still be paused when no assigned exercise is running. Check the exercise grant before changing the credentials.

## Manage access

Sign in with a global management account. Search by the exact user ID or text in the username or display name. The management list contains active assignments and the logical exercise ID, code and name needed to grant access. It omits operational evidence, password hashes and session material.

1. Create the account with a unique case-insensitive username, a display name and an initial password. Usernames allow 1 to 64 ASCII letters, digits, periods, underscores or hyphens. Display names contain 1 to 120 nonblank characters after trimming. A new human account has no grants and must change its password.
2. For each grant, select the target account and role. Choose the logical exercise for a scoped role. Global administrator and auditor grants take no exercise. Only the unattended account can be given `INGEST_SERVICE`. It cannot receive human roles.
3. Review the target and session consequences. A grant, revocation or disablement revokes all current sessions for that account in the same database transaction. A duplicate live grant fails. Revoking requires a nonblank reason of at most 500 characters. Revoked rows remain searchable through their original operation and related audit entries.
4. Reload a changed account before acting again. A version conflict returns the current version. Compare it with the draft and retry deliberately using the refreshed version.

A viewer grant in one exercise never extends planner authority to it. Membership does not give visibility into another exercise. Revoking and then reissuing the same assignment creates a new grant. Old requests cannot resume with that grant, so sign in again and reload the exercise. An administrator needs an independent identity to approve an operational decision. An option author cannot approve their own plan by changing roles. Only the security auditor can read full decision history.

## Operating settings

The initial settings are `default_page_size` for user lists and `audit_page_size` for audit history. Each accepts an integer from 1 through 200 and defaults to 50. The API still accepts an explicit page limit within those bounds. Security timeouts and authentication policy are fixed. Unknown keys and non-integer values are rejected. A successful save records the prior and new values, actor, role, time and operation ID.

## Inspect history

Sign in as a security auditor. Filter by actor ID, action, object type, object ID, logical scope, exercise generation, operation ID, or an inclusive UTC time range. Each entry shows the acting identity, role, wall time, applicable exercise time, recorded reason and redacted before and after values. Unknown actors stay unknown. The recorded role and generation do not change when assignments are revoked or a reset or restore activates a different generation.

Results use descending event sequence. A cursor is bound to the actor and filters. It also pins the last visible sequence so subsequent appends do not shift the current search. A paginated account search likewise excludes newly created accounts until refreshed. Edits to existing accounts remain visible. Begin a fresh search to include newer events or accounts. API time filters require ISO 8601 with an explicit offset and at most millisecond precision.

## Integrate a new route

- Authenticate requests with the session and CSRF checks. Declare `require(permission)` and recheck the required action on the writing connection before any cached response or mutation. Resolve the logical scope and generation with `access_scope`. Use `verify_child` with both the child and parent for nested lookups, including assets and replay. Treat missing and foreign IDs identically.
- Constrain SQLAlchemy statements with `table.c.exercise_id.in_(permitted_generations(user_id, permission))` before counting, aggregating, sorting or limiting. Apply the same predicate to totals and pages. Read authorization and results in the same database snapshot.
- Use `check_approval` inside the decision transaction with the actual option version. The guard checks authorship from the stored option, version and generation. Scoped writes recheck the grant and active generation at publication.
- Supply an immutable `aimi.core.history.Actor` and call `append` on the business connection. An audit failure rolls back the mutation and any session revocation or live event. Log only the action and IDs. Pass allowlisted metadata instead of a request body. Never attach a password, token or report text. The HTTP boundary records denials after rollback. Non-HTTP callers can use `reject` on a fresh transaction. Record a rejection only once.

The management endpoints are under `/api/v1/admin`. Send a quoted user version in `If-Match` for account edits, grants and revocations, and the quoted setting version for a setting update. Successful writes return an updated representation and `ETag`. All administrative JSON responses identify the synthetic data origin.

## Reproduce the checks

```powershell
uv run --frozen python -m pytest tests/test_permissions.py tests/test_history.py tests/test_admin.py tests/test_transaction.py tests/test_worker.py -q
```

These tests use temporary local stores, two logical exercises and separate session records. They check both allowed and denied operations, authorization before SQL counts, stale generations, self-approval, private credential files, transactional rollback, cursor stability and historical role preservation. They do not substitute for rehearsal sign-off by the people assigned to each role.


## Exercise packages and recovery

A fresh `aimi demo start` loads both examples before initial account setup. An already provisioned home retains its current catalogue and permissions. To add the examples separately, run these commands from `backend` and choose unused output paths.

```powershell
uv run --frozen aimi build-package ../fixtures/EX-NORTH-01 "$env:TEMP/north.aimiex"
uv run --frozen aimi build-package ../fixtures/EX-YARD-01 "$env:TEMP/yard.aimiex"
```

The builder checks a full installation in a disposable database before writing the archive. Keep the entire source directory together. Update the package version when any bytes change. A scene must match its package version. Existing output files are preserved. Import the ZIP bytes under the administrator account, assign each required exercise role and the scoped service, then open the exercise. Planners can import a new version within an existing assignment. Confirm the current generation before replacing it. An identical package is safe to retry. A conflicting version or corrupt file leaves the active generation intact. Check the field named in the error and the import log before retrying.

Starting or changing a feed is independent of changing pages and playing a local tour. A pending interval finishes before a pause. If contact stops for ten seconds, inspect the last confirmation and missing parts. Check the launcher, service assignment, matching credentials and package checksums. A renewed lease resumes missing parts. A blocked scenario needs verified content before restarting. If manual exercise time passes a scripted receipt, continue manually or reset that exercise before starting its automated story.

Before a reset, identify the scope, generation and exercise name. A planner can reset one assigned exercise. For a whole-demo reset use the global administrator screen or run the following command against the intended private home. Type each displayed name exactly. Cancelling leaves all generations active.

```powershell
uv run --frozen aimi demo reset --home "$env:AIMI_HOME" --username admin
uv run --frozen aimi rebuild-projections --check --home "$env:AIMI_HOME"
```

Set `AIMI_HOME` first or omit both `--home` arguments to use the default. A verified rollback archive precedes the switch. Scoped clients reload the new generation. A global reset also revokes sessions. If storage verification fails, free space or restore missing verified files and retry after reloading the scope list. After interruption, restart the launcher on the same home. It resolves the recovery journal before starting publishers. Preserve the store and rollback archive if verification fails. The projection check reports drift without replacing evidence.
