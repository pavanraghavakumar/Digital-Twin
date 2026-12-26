# Planning and execution integration round

**Engineering review by Codex, 25–26 December 2026. Independent acceptance pending.** Use the [planning review](../../phase-reviews/wave-4.md) for the six F04–F06 examples, [execution review](../../phase-reviews/wave-5.md) for F07–F08 and R2–R4, and [Lantern checks](../../storyboard-verification.md) for DR-14. The [issue register](../../phase-reviews/waves-4-5/verification.json) identifies the local candidate and every source criterion. Its remaining-review entries include requirements that explicitly call for later-phase work.

## Findings and retests

The following findings arose in the integration round. The impact ratings are engineering assessments. An independent reviewer must still confirm each repair on the proposed release. Reproduce them using a disposable installation. Never attach a credential, cookie, lease token, unredacted browser trace or private store.

| Impact | Reproduction | Repair and regression evidence |
| --- | --- | --- |
| High | With Geography and the report list open together, one full Chrome run needed 5,386 ms to display a confirmed report. The limit is 2,000 ms. | Wake all local subscribers for that exercise and generation immediately after the database commits. Keep a timed poll for other writers and lost wakeups. The stream regression checks both subscribers, rollback, generation isolation and cleanup. The [repeat feed trial](../../phase-reviews/waves-4-5/continuous-after-notification.json) measures delivery separately from browser rendering. |
| High | Reload a restored exercise whose manual clock was running. Time during storage was included. | Rebase the running clock at activation. Check the exact captured time plus new elapsed time in test_restore_running_clock_excludes_archive_downtime. |
| High | Restore a paused or pending confirmation while a reservation is discarded. The clock could still indicate feed mode. | Reconcile the clock with the cancelled reservation. Check pausing and awaiting-confirmation states in test_cancelled_feed_reservation_also_releases_exercise_clock. |
| High | Interrupt restore before activation after filling the five-archive window. An extra rollback persisted indefinitely. | Discard the operation and safely recheck retention. Real child-process exits cover staging, activation and collection. A damaged rollback cannot retire the last verified copy. |
| High | Apply an old prepared record after an approval, or advance the manual clock during a paused attempt. Earlier knowledge or a scheduled receipt could be displaced. | Preserve the source observation, enforce receipt and clock boundaries, and prevent manual advance while an attempt is active. Check both directions of the replay cursor and reject forked corrections in test_prepared_correction_is_scoped_atomic_and_receipt_ordered. |
| High | Race a revision or fault the audit insert while approving a saved comparison. | The evidence set is sealed, failed writes roll back, and exactly one competing successor wins. See test_dt_f06_a2 and the independent owner browser profile. |
| Medium | Open a saved projection from a comparison and return after the asynchronous renderer loads. Keyboard focus could be lost. | Restore the original launch control after the dialog closes. The Fast browser regression checks focus and the preserved cursor. |
| Medium | Change a Lantern branch while reading the fixed overview at narrow width. Side text could move the scene. | Reserve consistent stage space, retain the visible banner and check fixed bounds, captions, initial speed and reset. See DR-14 visual records. |
| High | On the create-user dialog, enter data immediately after opening on a heavily loaded device. Delayed autofocus could move temporary password input into the visible username. | Activate the focus trap on opening. The account test verifies focus, username integrity, a masked password of the expected length, and the duplicate-name response without logging the temporary value. |
| Test harness | Resume immediately while the assumption dialog is returning focus. A browser click could miss the Start control. | Wait for the dialog to close and focus to return. Use Enter and assert the feed-start response before checking 09:30. Repeat Fast twice and Lean once. |
| Test harness | The historical pre-decision oracle was pinned to 1.0.0. A newer scenario failed its version assertion. | Keep the original oracle and add the 1.0.1 version with identical pre-decision expectations. Check scoped counts, report times and activity bindings. |

## Review boundary

The controller and presentation checks ran on a local two-core, 8 GB Windows machine using loopback. Disk exhaustion used controlled failure injection. Process-loss tests used disposable child processes. The asset trial used locally rendered sample rigs. The North Hall projected models and paths are illustrative. They are separate from approved production artwork.

Use the [round template](../round.template.json) to collect the independent named review, UTC timestamps, candidate and package revisions, observed outputs, screenshots where applicable, and correlation IDs for any failed requests. The automated evidence does not supply a human identity, an unaided run, full rights approval, a power-cut trial or a presentation hardware result.
