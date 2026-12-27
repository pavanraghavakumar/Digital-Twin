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

Build the current frontend, then run this command from the repository root with the locked development environment, an existing private scratch folder and the local dependency cache. The script has no option to connect to an operator home or an existing service.

~~~powershell
& .\backend\.venv\Scripts\python.exe tools\rehearse_disconnected.py D:\private-test
~~~

The rehearsal prepares signed media with downloads disabled, verifies and installs it, runs the installed entry point on loopback, rotates a temporary planner password and submits 12 synthetic records. It stops that installation, encrypts both databases, checks a temporary restore and recovers into a second home. It checks integrity, foreign keys and logical contents including history before restart, signs in with the rotated password, compares every projected field and verifies the installed tree again. Its JSON report excludes credentials and record contents. Keep the report with the candidate hash. A nonzero exit requires investigation. This test uses temporary keys on one machine. Independent verification of network isolation, media custody, clean-cache installation and recovery on approved hardware remains mandatory.

## Status

The focused installer and recovery checks use disposable signed media and synthetic stores. Run these checks from `backend` with the locked development interpreter.

~~~powershell
& .\.venv\Scripts\python.exe -m pytest -q tests/test_offline_recovery.py -k "release_signature or install_pins or verify_backup"
~~~

The checks cover swapping between two correctly signed releases, a competing destination, insufficient space, temporary recovery of both stores, wrong-key handling, invalid database content inside an intact encrypted volume, and cleanup. Independent verification still requires an actual disconnected launch, operator authentication and recovery under #114 and #117.

The earlier engineering exercise installed 1,629 verified files, authenticated, wrote 12 disposable records and retried the same inputs. After encrypting and restoring 80 files, the same account authenticated against a new home. Sequence 13, all 12 records, counts and the record digest matched. Both checks saw `v24_analysis`, a running worker and a paused feed. The 29 recovery tests in that round included damaged media, wrong keys, key rotation, archive and package damage, copy faults and destination contention. Independent testing on authorised, physically disconnected machines, key custody, egress, storage encryption, installer trust, rights and disaster procedures remain open. No security certification is implied.
