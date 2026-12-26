# Waves 4 and 5 · tested scope

The [review register](verification.json) ties the original 30 issue bodies and 164 criteria to test sources, dependencies and outstanding checks. These issue fingerprints precede the expanded product handoffs on #107. The later [expanded review](../../../documentation/PRODUCT_TRACEABILITY.md) tracks Waves 6 and 7 separately.

## Engineering runs on 25–26 December 2026

- The full Python run passed 524 tests. The isolated concurrency suite passed nine cases. After the stream change, the targeted suite passed nine cases including one new notification regression. These counts describe separate runs with overlapping coverage. Starlette reported a TestClient deprecation warning.
- Branch measurements at the full run were 237/238 for the picture, 139/140 for simulation and 76/76 for option search. The generated API client, lint, all 145 Angular tests and the production build passed.
- The Chrome run passed 51 cases in 7.1 minutes. The four opt-in real-time Lantern cases ran separately, as detailed in the [Lantern verification record](../../storyboard-verification.md). All four passed their automated playback and order checks.
- The two-session North Hall check initially took 5,386 ms. After scoped commit notification, the visible record took 232 ms and Geography took 158 ms against the unchanged 2,000 ms threshold. These two readings do not establish sub-100 ms compliance.
- [Chrome](chrome-sessions.json) and [Edge](edge-sessions.json) each verified five isolated sessions, one winning write, four conflicts, cross-session CSRF denial, safe retry, revocation and unaffected peers. The earlier Firefox ESR 153.9.0 run verified role navigation, planning, approval history, review and Yard keyboard playback at 200% zoom.
- Package checks covered the 20 canonical fixtures, local graphics dependencies and two restored scopes. The [one-minute repeat](continuous-after-notification.json) delivered 20 intervals on both active assignments, with two paused. The [half-hour run](soak.json) preceded the final stream change.

The frozen Chrome build excludes simultaneous unrelated public login edits made after its capture. The Windows host had two physical cores and 8 GB of memory. The results apply to that machine and the named exercises. No independent observer, artwork owner or security authority is represented by these measurements. Release remains on hold.
