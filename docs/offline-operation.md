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

Check each exit code and stop on a failure. A signature failure, changed inventory, wrong platform, unsupported revision, unexpected link or copy mismatch invalidates the trial. Reacquire known-good media. Do not edit the manifest. The install verifies the source and the staged copy before publishing into a new folder. The isolated launcher loads the signed runtime libraries. Use a dedicated unprivileged account, rotate initial passwords on first sign-in and keep the home private. Verify the revision, worker and feed state. Inspect the current scope, authenticate as each assigned role and confirm denied access to other scopes. Release rehearsal uses only fictional data. Browser network evidence and independent egress monitoring are both required.

## Stop, protect and recover

~~~powershell
& C:\TrustedPython\python.exe -I -S -B D:\runtime-24\launch.py demo stop --home D:\data-24
& $py tools\offline.py protect D:\data-24 B:\copies\round-01.enc R:\custody\recovery
& $py tools\offline.py restore B:\copies\round-01.enc D:\recovered-01 R:\custody\recovery
& C:\TrustedPython\python.exe -I -S -B D:\runtime-24\launch.py demo start --home D:\recovered-01 --port 18873
~~~

- Stop all writers first. Check the launcher is stopped and no independent process is using the stores. The protected snapshot includes `aimi.sqlite`, `aimi.information.sqlite3` when present, package content, archives and service credentials. The original human provisioning file is deliberately excluded. Keep rotated operator credentials under separate custody. Synthetic exercise reset and export remain distinct from full recovery.
- AES-GCM authenticates ordered frames and an end marker under a per-volume key derived using HKDF-SHA256 and fresh salt. Recovery checks integrity, schemas, scope relationships, hashes, archive references and the exact inventory in a private staging directory. It publishes a new directory after validation. Never overwrite a running or previous home.
- Compare inventory, active scopes, grants, retained evidence, history, generation, counts, last durable receipt, audit entries and projected versus recorded outcomes. Check one duplicate retry, permission denial and a recovery restart before switching the launcher's home. If any check fails, stop the candidate and restart the previous home with its compatible release. Document the incident and preserve the original backup.
- A full disk, unreadable key, unexpected version, invalid tag, truncated frame or malformed package is a failed recovery. Free space outside the protected home, use the matching approved release and escrowed key, then restore into another new directory. Lost keys cannot be reconstructed. Rotate by protecting a verified home under a new key and independently restoring that volume before retiring the old key.

## Status

The engineering exercise installed 1,629 verified files, authenticated, wrote 12 disposable records and retried the same inputs. After encrypting and restoring 80 files, the same account authenticated against a new home. Sequence 13, all 12 records, counts and the record digest matched. Both checks saw `v24_analysis`, a running worker and a paused feed. The 29 recovery tests include damaged media, wrong keys, key rotation, archive and package damage, copy faults and destination contention. Independent testing on authorised, physically disconnected machines, key custody, egress, storage encryption, installer trust, rights and disaster procedures remain open. No security certification is implied.
