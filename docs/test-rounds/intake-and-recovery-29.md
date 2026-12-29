# Intake, recovery and planning checks · 29 December 2026

**Release remains on hold.** This is an engineering rehearsal using synthetic exercises on temporary hosted Windows machines. All identified builds, test paths and outcomes below are scoped to the recorded revision. Retain the [earlier measurements](../measurements/december-29.md) as a separate run. Neither run certifies the presentation laptop or a physically disconnected site.

## Wave 6 · #115 ingestion and #116 synchronisation

### 29 December 2026 · [e191398](https://github.com/pavanraghavakumar/Digital-Twin/commit/e19139876b7df57d5299f644378a96f1c6febda8)

**100,100 entities recovered on both runs. The 100,000 events/s gate failed on both runs.** A dedicated bounded bulk writer and sequence-indexed replay were exercised with authenticated loopback HTTP on two separate Windows 2025 runners (2 cores, 16 GiB each). Each trial scheduled six million synthetic arrivals over 60 seconds.

| Trial | Submitted | Held back | Confirmed in 60 s | Confirmed after | Total seconds | Durable/s | Reconciled receipts | Audited batches | Mixed filter p95 ms | Peak sampled service RSS MiB | Peak sampled store MiB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| [A](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52555903313/job/162610140970) | 92,000 | 5,908,000 | 88,000 | 4,000 | 61.838 | 1,487.75 | 192,101 | 195 | 564.93 | 247.5 | 727.6 |
| [B](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52556083828/job/162610773818) | 72,000 | 5,928,000 | 68,000 | 4,000 | 62.625 | 1,149.70 | 172,101 | 175 | 1442.92 | 247.3 | 679.5 |

* A submitted 1,533.33/s, deferred 98,466.67/s and confirmed 1,466.67/s inside the offer window. B submitted 1,200/s, deferred 98,800/s and confirmed 1,133.33/s in that window. Each had a maximum of four pending batches. Deferred arrivals never reached the service. They are excluded from accepted work.
* After drain all submitted events were accepted and persisted. Each burst recorded zero server errors, failed batches, retries or missing acknowledgements and zero replayed batches. The receipt counts include 100,100 initial entries and one area move. Its separate duplicate retry was recognised once per trial and the counts remained 399 / 351 / 250.
* Checked 1,000, 10,000, a reopen at 50,050, 100,000 and a final reopen at 100,100. Reconciled history and audit counts, integrity and restored scope. The highest verified size was 100,100. Trial B exceeded the one-second mixed read budget.

[Separate 30-minute endurance](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52556083828/job/162610774361) offered 50/s across two planner sessions and a reviewer. All 90,000 receipts and 3,600 batches reconciled at 10,000 records, 25 repeats were recognised after reopen and sequence 90,002 advanced to 90,003. No retries. Peak sampled service RSS 210.5 MiB and store 268.5 MiB. 40 cycles ran late. HTTP write p95 was 101.72 ms, p99 505.06 ms and maximum 12,786.85 ms. Read p95 was 18.94 ms, p99 209.03 ms and maximum 11,605.31 ms.

The successful low-rate recovery does not establish maximum intake or visible display speed. #116 reports separate browser observations. #105 and #106 must retain the measured shortfall, stalls and remaining hardware and assessment work.

### Five foreground sessions

Each browser used two planners, a viewer, a reviewer and a decision owner. Each write had five visible observations. No missing or duplicate deliveries were reported. The application measures a matching list row and map marker followed by two browser frames. Physical display latency remains unmeasured. The strict target requires **every** observation below 100 ms.

| Trial | ≥100 ms | Median ms | p95 | p99 | Maximum |
|---|---:|---:|---:|---:|---:|
| [A Chrome](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52555903313/job/162610140970) | 10 / 1250 | 41.30 | 49.60 | 90.40 | 130.00 |
| [A Edge](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52555903313/job/162610140970) | 12 / 1250 | 43.60 | 53.50 | 94.80 | 120.30 |
| [B Chrome](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52556083828/job/162610773818) | 17 / 1250 | 44.20 | 61.90 | 120.10 | 150.00 |
| [B Edge](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52556083828/job/162610773818) | 36 / 1250 | 44.30 | 59.60 | 128.00 | 231.40 |

See the [individual stage distributions and every late trial](https://github.com/pavanraghavakumar/Digital-Twin/issues/116#issuecomment-8191411393). Keep the host, browser, trial and session together. Do not add percentiles or infer display throughput from intake counts.

## Wave 7 · #77 feed recovery

### 29 December 2026 · [e191398](https://github.com/pavanraghavakumar/Digital-Twin/commit/e19139876b7df57d5299f644378a96f1c6febda8)

The two active exercises and all 15 inactive controls were checked together. An old assertion in the harness expected two inactive controls. The repaired check enumerates the full inactive set and compares generations, clocks and receipts before and after the rehearsal.

| Windows run | Wall time | Confirmed A / B | p95 intervals A / B | Longest interval A / B |
|---|---:|---:|---:|---:|
| [1×](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52555897327/job/162610120785) | 60 s | 20 / 20 | 3.049 / 3.167 s | 3.049 / 3.167 s |
| [4×, story pauses disabled](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52555897327/job/162610120772) | 1,800 s | 598 / 598 | 3.270 / 3.052 s | 12.578 / 9.696 s |

The 1× threshold is 18 per active exercise. The 4× runs each advanced exactly 598 × 360 simulated seconds. Both jobs recorded zero missing or duplicate reports, gaps or reissued intervals. The long wall intervals remain visible above. These are hosted Windows results.

[Interruption and restart](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52555897327/job/162610120785) preserved sequence 102 and exposed zero reports after reservation, each part and rollback. After lost acknowledgement, reconnect found the same sequence 306, one 360-second clock increment and 204 distinct references. The other generation stayed intact.

[Clock and feed tests](https://github.com/pavanraghavakumar/Digital-Twin/blob/e19139876b7df57d5299f644378a96f1c6febda8/backend/tests/test_wave3.py) cover 90, 180 and 360-second windows, shortening at a stop, leases and delayed evidence. [Execution tests](https://github.com/pavanraghavakumar/Digital-Twin/blob/e19139876b7df57d5299f644378a96f1c6febda8/backend/tests/test_decision_path.py) bind the 09:26 observation to the 09:40 receipt interval, check Fast inspection at 09:49 and restrict Lean outcomes to the approved attempt. The [HTTP walkthrough](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52555897327/job/162610120785) completed Fast twice and Lean once. Fast finishes the full plan at 09:54 and Lean at 09:59.

**Still open** for the full R2 assessment, power and process evidence on the presentation laptop and a named reviewer for the example and both edge cases. Hosted runs alone cannot sign off that laptop.

## Wave 7 · #105 operator checks and #106 release decision

1. The [feature run](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52559857255/job/162623919463) on [6dab8e8](https://github.com/pavanraghavakumar/Digital-Twin/commit/6dab8e8ece4408647c9857b68862ce32f9552374) passed all 20 automated feature assertions. The [engineering record](https://github.com/pavanraghavakumar/Digital-Twin/blob/6dab8e8ece4408647c9857b68862ce32f9552374/docs/test-rounds/README.md) describes what is still required. Repeat the complete suite on any later candidate. The first [broader browser run](https://github.com/pavanraghavakumar/Digital-Twin/actions/runs/52555878389) recorded two planning failures. Verify that Retry stays focused across a live change, a changed form cancels a pending request, and one click submits one run with the selected baseline and option. Do this on disposable data.
2. Follow the [handover checks](https://github.com/pavanraghavakumar/Digital-Twin/issues/80#issuecomment-8191338431) and [recovery procedure](../recovery.md). Compare the restored exercise, revision, historic decision, correction, permissions, assets and audit trail before resuming a feed. Two hosted [install and recovery checks](https://github.com/pavanraghavakumar/Digital-Twin/issues/114#issuecomment-8191439604) used test credentials and software isolation. They provide no independent assessment, physical disconnection or production key approval.
3. Use a scoped planner and a sealed baseline for the [offline queue model](../adversary.md). Confirm the saved engine version, digest, origin, rights and historical review status. With zero arrivals, compare zero and three initial requests. Check the first action, expanded observations and reason. Reopen the original trace after repeating the frozen inputs. If assets are missing, preserve the unavailable state. No approved historical evaluation is on file. The fictional Lantern score and scripted effects cannot validate either local model.
4. Demonstrate only synthetic training. The exercise feed and authorised business records exclude physical devices, direct sensor ingestion and military protocols. Recommendations require a human decision. No result supports operational recommendations. Keep [external model review](../adversary-validation.md), security review, observer answers, visual and device checks, and the performance gates open. Record the revision, hardware, power settings, reviewer, failures and repeat results for each outstanding gate in [the tracker](https://github.com/pavanraghavakumar/Digital-Twin/issues/107).
