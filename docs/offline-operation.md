# Disconnected installation and recovery

Applies to #114 and the independent #117 trial. [Local exercise results](measurements/disconnected-recovery.json) describe one Windows machine. Use the same platform, CPU architecture and supported Python build at each end. The signed bundle includes the application, local UI assets, migrations, fixtures, model packages and pinned runtime libraries. It does not install Windows, Python or a browser.

## Prepare trusted equipment

1. Approve and provision the matching CPython runtime, a local browser, verifier checkout and its locked Python environment from a trusted channel independent of the distribution media. Verify their supplier checksums and organisation approval before running them. Prepare with the [locked build](../README.md) and use a clean, approved package cache. Supply the public verification key via the trusted channel. Do not trust a key or verifier found on the media it will verify.
2. Use separate protected volumes for the live home, signing key, recovery key, backups and prior release. Require managed full-volume encryption covering the main database, companion database, temporary files, WAL, page file, logs, exports and recovery staging. Require restricted account ACLs and separate custodians. On Windows pre-provision private directories with inheritance restricted. File creation mode alone cannot demonstrate Windows ACL protection. Check effective permissions with the security reviewer. Disable outbound routes under the approved deployment policy. Retain loopback. This procedure does not enforce or attest host encryption, isolated networking or physical custody.
3. Reserve space for both the previous and next release, the stopped store, an uncompressed staging copy and a second recovered home. Keep the previous verified release and backup until the recovered copy passes tests. The paths below stand for existing trusted parent folders and new output names. Run from the trusted checkout. Never put a key value on a command line.

~~~powershell
$py = ".\backend\.venv\Scripts\python.exe"
& $py tools\offline.py signing-key K:\release\private K:\release\public
& $py tools\offline.py recovery-key R:\custody\recovery
& $py tools\offline.py prepare M:\release-24 K:\release\private
~~~

Generate keys once. The preparation command uses the local uv cache and locked package hashes by default. If a wheel is absent, stop and populate the approved cache on the preparation machine. Only that machine may use `--allow-download`. Never copy either private key into the release, installed home or backup folder. Record the manifest digest and trusted key identity separately.

## Install and run on the isolated machine

~~~powershell
$py = ".\backend\.venv\Scripts\python.exe"
& $py tools\offline.py verify M:\release-24 T:\trust\public
& $py tools\offline.py install M:\release-24 D:\runtime-24 T:\trust\public
& $py tools\offline.py verify D:\runtime-24 T:\trust\public
& C:\TrustedPython\python.exe -I -S -B D:\runtime-24\launch.py demo start --home D:\data-24 --port 18873
Invoke-RestMethod http://127.0.0.1:18873/api/v1/health
~~~

Check each exit code and stop on a failure. A signature failure, changed inventory, wrong platform, unsupported revision, unexpected link or copy mismatch invalidates the trial. Reacquire known-good media. Do not edit the manifest. The installer checks available space for the complete signed tree, verifies the staged copy and compares its signed manifest byte for byte with the approved source. A change to another signed release during the copy also fails. If another process creates the destination during staging, leave that folder intact and select a new name.

The isolated launcher loads the signed runtime libraries. Use a dedicated unprivileged account, rotate initial passwords on first sign-in and keep the home private. Verify the revision, worker and feed state. Inspect the current scope, authenticate as each assigned role and confirm denied access to other scopes. Release rehearsal uses only fictional data. Browser network evidence and independent egress monitoring are both required.

## Stop, protect and recover

Restore only to a new directory on the protected data volume. Both the temporary verification directory and the final destination must be outside the folder holding the encrypted backup and its subfolders. Keep the recovery key separate. On Windows, the tool limits newly generated private keys and restored service credentials to the current account. Run these steps as the intended service account.

Recovery ends every session that was still active in the backup. An older backup cannot show whether a user signed out after capture. After the restored service starts, sign in again with the authorised account. Preserve previous revocation dates and verify access assignments against the current roster before making the service available.

Provision an empty, access-controlled scratch directory on the protected data volume before rehearsing recovery. In this example it is `D:\recovery-check`. Keep it separate from backup media and keys. It must hold the temporary decrypted archive and the uncompressed set at the same time. Stop if any command returns a nonzero exit code.

~~~powershell
& C:\TrustedPython\python.exe -I -S -B D:\runtime-24\launch.py demo stop --home D:\data-24
& $py tools\offline.py protect D:\data-24 B:\copies\round-01.enc R:\custody\recovery
& $py tools\offline.py verify-backup B:\copies\round-01.enc D:\recovery-check R:\custody\recovery
& $py tools\offline.py restore B:\copies\round-01.enc D:\recovered-01 R:\custody\recovery
& C:\TrustedPython\python.exe -I -S -B D:\runtime-24\launch.py demo start --home D:\recovered-01 --port 18873
~~~

- Stop all writers first. Check the launcher is stopped and no independent process is using the stores. The protected snapshot includes `aimi.sqlite`, `aimi.information.sqlite3` when present, package content, archives and service credentials. The original human provisioning file is deliberately excluded. Keep rotated operator credentials under separate custody. Synthetic exercise reset and export remain distinct from full recovery.
- AES-GCM authenticates ordered frames and an end marker under a per-volume key derived using HKDF-SHA256 and fresh salt. Recovery checks integrity, schemas, scope relationships, hashes, archive references and the exact inventory in a private staging directory. It publishes a new directory after validation. Never overwrite a running or previous home.
- `verify-backup` runs the same restore checks as `restore` in a temporary directory. It reports a file count after cleanup. It never starts services, changes the launcher's home or contacts the network. Verify that the scratch directory is empty afterward. An interruption may leave sensitive staging files on disk. Secure the volume and follow the approved cleanup procedure before retrying. Temporary cleanup does not establish secure erasure.
- Compare inventory, active scopes, grants, retained evidence, history, generation, counts, last durable receipt, audit entries and projected versus recorded outcomes. Check one duplicate retry, permission denial and a recovery restart before switching the launcher's home. If any check fails, stop the candidate and restart the previous home with its compatible release. Document the incident and preserve the original backup.
- A full disk, unreadable key, unexpected version, invalid tag, truncated frame or malformed package is a failed recovery. Free space outside the protected home, use the matching approved release and escrowed key, then restore into another new directory. Lost keys cannot be reconstructed. Rotate by protecting a verified home under a new key and independently restoring that volume before retiring the old key.

## Rehearse an isolated recovery

Build the current frontend, then run this command from the repository root with the locked development environment, an existing private scratch folder and the approved preparation cache. Allow space for two releases, two disposable homes, recovery staging and the launcher's 10 GB free-space requirement. The script has no option to connect to an operator home or an existing service.

~~~powershell
& .\backend\.venv\Scripts\python.exe tools\rehearse_disconnected.py D:\private-test
~~~

1. Preparation uses the locked dependencies in the builder's cache with downloads disabled. It signs the media with a disposable key and removes that temporary private key before client installation. No externally supplied signing or recovery material is used in this exercise.
2. A separate client process starts with fresh temporary home, profile and cache paths. The test requires empty uv, pip, npm and XDG caches before installation and after recovery. It excludes inherited proxy settings, user Python paths and the builder's package cache from the client environment. The independently provisioned verifier checks the signature and copies the release. The application uses the base CPython interpreter, isolated signed launcher and packaged libraries.
3. The harness supplies the explicit `--rehearse-loopback` launcher option and a private directory for evidence. Ordinary launches leave this additional module off the import path. In rehearsal mode, a Python socket check permits numeric loopback endpoints. The signed launcher and its API, worker and feed load the same signed check. The verifier and recovery commands load their own trusted copy. Each process must reject synthetic connection and DNS audit events before writing a readiness marker. The test matches live service identities, command lines and creation times against the launcher's registry and checks each service marker on both starts. Missing checks and unexpected denied requests fail the trial, including requests whose exceptions application code handled. The report includes aggregate results without addresses, credentials or record contents.
4. The test rotates a disposable planner password, submits 12 synthetic records and stops the stack. It encrypts both databases, checks a temporary restore and recovers into a second home. It compares integrity, foreign keys and every logical row, including audit history. The only expected change is a restore-time revocation date on previously open sessions. A request with the old session must return HTTP 401. The test signs in with the rotated password. Both logins must receive an explicit permission denial when requesting the administrator's user list.
5. The restored planner resubmits all 12 original reports under a new request key. Every receipt must retain its original ID, record link and sequence. No report may be accepted again or quarantined. The projection, generation and sequence must remain unchanged. Both launches check the API contract and all served assets. The final signed inventory and manifest must match the originally approved release byte for byte.

Keep the JSON report with the candidate manifest digest. Investigate a nonzero exit. Exit code 78 from a rehearsal service means its signed Python startup check could not initialize. The trial does not modify the firewall, network adapters or machine configuration. Python socket checks cannot attest native libraries, browser traffic or operating-system isolation. An empty client package cache does not prove a clean build cache or an independently provisioned target machine. Independent disconnected installation, physical egress monitoring, storage encryption, media custody and recovery on approved hardware remain mandatory.

## Status

The focused installer and recovery checks use disposable signed media and synthetic stores. Run these checks from `backend` with the locked development interpreter.

~~~powershell
& .\.venv\Scripts\python.exe -m pytest -q tests/test_offline_recovery.py -k "release_signature or install_pins or verify_backup"
& .\.venv\Scripts\python.exe -m pytest -q tests/test_disconnected_rehearsal.py
~~~

The checks cover swapping between two correctly signed releases, a competing destination, insufficient space, temporary recovery of both stores, wrong-key handling, invalid database content inside an intact encrypted volume, and cleanup. The small signed launcher fixture also tests service child startup, guard tampering, missing evidence, caught socket denials and contaminated client caches. Independent verification still requires an actual disconnected launch, operator authentication and recovery under #114 and #117.

The earlier engineering exercise installed 1,629 verified files, authenticated, wrote 12 disposable records and retried the same inputs. After encrypting and restoring 80 files, the same account authenticated against a new home. Sequence 13, all 12 records, counts and the record digest matched. Both checks saw `v24_analysis`, a running worker and a paused feed. The 29 recovery tests in that round included damaged media, wrong keys, key rotation, archive and package damage, copy faults and destination contention. Independent testing on authorised, physically disconnected machines, key custody, egress, storage encryption, installer trust, rights and disaster procedures remain open. No security certification is implied.
