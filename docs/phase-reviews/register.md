# Scope, owners and exit conditions

This is the 25 December 2026 planning baseline for [issue 14](https://github.com/pavanraghavakumar/Digital-Twin/issues/14). See the [hold decision](wave-1.md), [criteria review](acceptance.md) and [graphics inventory](../graphics-budget/README.md). These tables reproduce the reviewed issue requirements. A planning assignment does not establish actual delivery, approved rights, staff availability or a signature.

Use all 21 interim answers for the synthetic demonstration. Their non-consecutive identifiers are intentional. Reconcile any newly supplied original feature specification with the sponsor before changing the baseline. Keep real sources, operational deployment, Predictive Maintenance exchange, trained AI, targeting and opposing-force modelling outside this scope. Direct any request to expand it to the product owner.

## Work remaining by role

| Role | All phases | Phase 0 allocation | Phases 1–6 allocation | Re-estimate above |
| --- | ---: | ---: | ---: | ---: |
| Backend | 67 | 7 | 60 | 80.4 |
| Angular | 59 | 5 | 54 | 70.8 |
| 3D artist | 75 | 6 | 69 | 90 |
| Animator | 75 | 6 | 69 | 90 |
| QA | 54 | 4 | 50 | 64.8 |
| **Person-days** | **330** | **28** | **302** | **396 with contingency** |

These are allowances. The 302 days exclude unfinished Phase 0 reviews and any rework. Add measured remaining work after the asset and technical leads review the estimates. A failed licence, new artwork or any role exceeding its baseline by more than 20% triggers re-estimation even when the overall total fits. The current plan reserves 66 person-days of contingency. Its longest assignment spans 84 working days, or 21 weeks at four focused days a week. Week 17 for the walkthrough and weeks 25–26 for the final demo remain forecasts. No actual labour times were supplied.

## Software and content sequence

| Phase | Scope | Software evidence required for exit | Accountable lead |
| --- | --- | --- | --- |
| 0 | Foundation | Build twice, test visibility and atomicity, verify migration and restore, review the machine and price representative assets | Technical lead |
| 1 | Essential | Local access, exercise assignments, identity and role checks, package ingestion and rights-checked domain samples | 3D lead with access owner |
| 2 | Essential | Reports, picture, feed and live updates, linked ground evidence and selectable Glass Yard placement checks | Angular lead |
| 3 | Essential | Deterministic simulation, comparison, option versions, saved-run replay and preliminary cross-domain motion | Backend lead |
| 4 | Essential | Decision and review trail, both authored stories, both return paths and recovery on the target laptop | QA lead |
| 5 | Advanced | Air and maritime decisions, analytics, seeded cases, delay tests, volume checks, full tour and budget review | Animation lead |
| 6 | Integrated | Restore the frozen offline package, repeat the entire suite and full presenter rehearsal, verify accessibility and low-memory recovery | QA lead and owner |

A Core preview must name missing Advanced analytics, complete air and harbour inventories, cross-domain animation, full-scale timing, the frozen content restore and integrated presenter tests. A preview does not reduce final scope. Use the [wave plan](../../documentation/IMPLEMENTATION_WAVES.md) for issue dependencies and serial integration points.


## The 21 demo defaults and decision owners

| ID | Question | Answer used in the demo | Who answers it for real-world use |
| --- | --- | --- | --- |
| UR-01 | Which document governs this revision? | This revision consolidates both v2.3 drafts. Use the original specification and approved additions recorded in 1.5. | Project sponsor |
| UR-02 | Red-force behaviour modelling is a published capability with no requirement. Is it wanted? | Excluded. DR-14 uses two scripted encounters and saved arrival schedules (5.16). | Product owner |
| UR-03 | Are the published speed, latency and entity figures contractual? | No; the DT-F04 and DT-F11 targets apply | Product owner |
| UR-04 | Should Digital Twin exchange data with Predictive Maintenance? | No exchange | Product owner |
| UR-05 | Which marking and accreditation rules apply? | Both synthetic banners and Section 4 controls for the laptop demonstration | Security authority |
| UR-06 | Local accounts, directory or smart card? Is a second factor required? | Local accounts, one factor | Security authority |
| UR-07 | Password, lockout and session limits? | Values in Section 4.1 | Security authority |
| UR-08 | How long are records and files retained? | Active records and audit history remain available. Keep the last five verified archives per scope and referenced content under Section 11. | Records authority |
| UR-09 | What outage and data loss are acceptable? | Recover the last verified state under Section 11. Confirmed intervals are durable and incomplete work resumes from receipts. | Operations |
| UR-10 | How many users and how much data must the system support? | One laptop, up to five signed-in sessions | Operations |
| UR-11 | Will the system ever receive live sources, not only prepared reports? | Synthetic feed and prepared packages, through the report API | Product owner |
| UR-13 | Record types, reporting intervals and domain list? | Defined in each package; land, maritime, air | Exercise staff |
| UR-16 | May a person link an unresolved report to a record? | No; flagged only | Exercise staff |
| UR-17 | Who manages exercises, schedules and resets? | Planner within assignments, administrator for management and global reset, service account for batch publication. See 4.3. | Exercise staff |
| UR-18 | May recorded outcomes be entered by hand? | No; prepared updates and the synthetic feed only | Exercise staff |
| UR-24 | Is random sampling needed? | Keep defined cases for F09 and add an explicitly selected, seeded readiness sample under DR-20. | Product owner |
| UR-25 | Does "AI-assisted" require a trained model? | Answered by the demo brief: no. Rule-based search and simulation are kept. | Product owner |
| UR-27 | Is volume encryption enough, or must the database file itself be encrypted? | No encryption beyond the laptop's own | Security authority |
| UR-29 | Required languages, browsers and accessibility standard? | English; current Chrome, Edge and Firefox ESR; WCAG 2.2 AA as the design target | Product owner |
| UR-30 | Is there a response-time requirement for the 1,000-record picture? | One second at the 95th percentile, as an engineering target | Product owner |
| UR-33 | Who prepares and signs exercise packages, and who holds the key? | Project team, using the command-line builder, with checksums and no signature | Security authority |


## Provisional effort by phase and role

| Phase | Backend | Angular | 3D artist | Animator | QA | Person-days | Lead and checkpoint |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 · Foundation | 7 | 5 | 6 | 6 | 4 | 28 | Technical lead · clean build, schema trial, representative models |
| 1 · Access and asset preparation | 6 | 5 | 9 | 8 | 4 | 32 | 3D lead · verified rights, rigs and versioned model catalogue |
| 2 · Reports and Glass Yard | 13 | 12 | 16 | 14 | 9 | 64 | Angular lead · connected evidence and complete yard |
| 3 · Simulation and replay | 12 | 11 | 9 | 10 | 7 | 49 | Backend lead · repeatable North Hall comparisons |
| 4 · Review and Lantern Basin | 10 | 8 | 11 | 12 | 9 | 50 | QA lead · original story, changed arrival, recovery |
| 5 · Air, harbour and analytics | 13 | 12 | 18 | 18 | 11 | 72 | Animation lead · both domain decisions, tour and measurements |
| 6 · Acceptance | 6 | 6 | 6 | 7 | 10 | 35 | QA lead · restored package, tests and presenter rehearsal |
| **Total** | **67** | **59** | **75** | **75** | **54** | **330** | **All 21 demo requirements** |


## Integration sequence for features and demonstrations

| Feature | Needs first | Why |
| --- | --- | --- |
| DT-F02 | DT-F01 | The picture is a projection of reports |
| DT-F03 | DT-F02 | Shows the same state |
| DT-F04 | DT-F02, and assumptions from DT-F01 | A baseline captures the picture |
| DT-F05 | DT-F04 | Options are evaluated by the simulator |
| DT-F06 | DT-F04, F05 | Compares runs of option versions |
| DT-F07 | DT-F01, F04, F06 | Reviews reports, projections and decisions |
| DT-F08 | Import and open/close controls at the start; the full workflow needs DT-F01 to F07 | All exercise data arrives in packages |
| DT-F09, DT-F10 | DT-F04, F06 | Sets of simulator runs |
| DT-F11 | DT-F02 | The same picture at volume |
| Feed (DR-02) and live screens (DR-03) | DT-F01, F02 | Uses report ingestion, the clock and the event stream |
| Demo story (DR-05) | DT-F01 to F08, feed | Runs the whole Essential process |
| Animated site and mobility (DR-11, DR-12, DR-15–18) | Package import, DT-F01–03, scoped feeds | Register the assets and verify the source state before movement |
| Option replay and story (DR-13, DR-14) | DT-F04, F06, F07 and local content | Reconstruct the correct projection or authored timeline |
| Reference checks (DR-19–21) | DT-F01, F02, F04, F05, F09, F11 | Exercise source profiles, seeded cases and separate benchmarks |


## Software and asset checkpoints

| Phase | Work and exit condition |
| --- | --- |
| 0 · Prototype | Confirm the full inventory in 5.14. Prototype a person, tracked vehicle, building, aircraft, radar, ship and water surface. Measure model costs and loading on the actual laptop. Assign owners, review rights, estimate effort by family and agree a budget. |
| 1 · Asset preparation | Review proportion, pivots, skeletal rigs, attachments, materials, animation states, damaged variants and three detail levels. Validate one local package of each domain with no external downloads. |
| 2 · Ground scene | Assemble Glass Yard, its buildings, personnel, fleet and equipment. Bind reports to models, verify movement and shared selection. Pass DR-11.T1, DR-12.T1 and DR-15.T1 for the land package. |
| 3 · Option replay | Connect saved activities to both playback entry points. Pass DR-13.T1 for the three readiness plans. Review preliminary air and harbour animations against the shared model contract. |
| 4 · Fictional chapter | Validate two saved arrival schedules, shared visuals, contact, captions and deadline frames. Pass DR-14.T1–T4, both return paths and the ground-scene laptop test. |
| 5 · Air, harbour and analysis | Finish all inventory items and the overview. Repeat the earlier tests with every scene, case, delay and revision. Pass DR-16–20, record DR-21 and verify laptop budgets. |
| 6 · Integrated review | Freeze content checksums, restore a clean offline package and repeat the full suite, guided tour, low-memory test and original story. |


## Risk register and required responses

| # | Limitation or risk | Effect | Response |
| --- | --- | --- | --- |
| 1 | The demo could be mistaken for a system ready for use | Decisions based on invented data | Banner on every screen, synthetic label on the data, and Section 13.2 |
| 2 | SQLite allows one writer at a time | The feed, worker and users could wait for each other | Short transactions, one batch every three seconds, and the 30-minute laptop run |
| 3 | Database runtime differs from the approved build | Recovery or concurrency tests become unreliable | Pin the verified Python/SQLite pair and refuse unsupported runtimes at startup (2.3) |
| 4 | The laptop sleeps, restarts or runs out of space during a demo | The story stops | Batches are repeated safely after a restart; the demo guide covers power and disk settings |
| 5 | Users act at different speeds during the story | Figures differ from Section 6 | Pause points stop the clock at exact times |
| 6 | Published scale (100,000+ entities, under 100 ms) has not been shown on this stack | Expectations may exceed the specified targets | State the DT-F04 and DT-F11 targets. Do not commit to the published figures (UR-03). |
| 7 | Large option searches are not exhaustive | The best option might not be found | The result says so, and planners can edit options |
| 8 | Simulation results depend on the activity data | Projections could be trusted too far | Projected labels, visible assumptions, and after-action comparison |
| 9 | 3D needs WebGL | Some laptops or remote sessions block it | The linked list gives the same information; check the demo laptop in Phase 0 |
| 10 | Model preparation takes longer than estimated or licences restrict offline use | Incomplete site at rehearsal | Review the inventory in Phase 0, reuse modular parts and reserve time to replace unapproved assets |
| 11 | Dense models and effects exhaust laptop graphics memory | Stutter or lost graphics context | Profile the busiest view early, reduce detail as in 5.13 and retest on the presentation laptop |
| 12 | Late reports or clock mixing misrepresent evidence | Live and projected positions disagree with their sources | Show mode, basis and time, use separate clocks and reconcile each replay with its saved run |
| 13 | Viewers mistake the forecast for live advice or link battle damage to staffing | Readiness choices acquire a false consequence | Label the preview Scripted forecast, show the wrong prediction in B and let the presenter play either ending from the same saved decision |
| 14 | Camera cuts or smoke hide who fired and what changed | Viewers lose track of the teams | Review the sequence at 1× on the laptop, keep a fixed overview available and retain legible damage symbols after effects fade |
| 15 | A previous ending leaks into the next replay | The second story starts with damage or an early verdict | Restore the shared opening and verify both orders against a single manifest |
| 16 | A feed, reset or restore crosses exercise boundaries | An unrelated decision or clock is disrupted | Check role, exercise, generation, lease and receipt in one transaction. Test concurrent resets. |
| 17 | Assets go missing after upgrade or archive rotation | A historical replay displays the wrong model | Pin manifests, restore into staging and retain all referenced files |
| 18 | Motion or timing differs across views | The presenter sees an arrival before its report | Check time sources, receipt order, cues, attachments and fallback against the same track |
| 19 | Sample frequencies or reference numbers are misread as verified predictions or throughput | Viewers overestimate the demonstration | Display assumptions, sample counts, measured results and untested comparisons separately |
| 20 | Too much artwork, water or weather overloads the laptop | Dropped frames or interrupted tour | Profile each family in Phase 0, stream the selected area, enforce detail budgets and test the low preset |


## Demo security, backup and performance boundaries

| Area | In the demo | Real-world use would still need |
| --- | --- | --- |
| Network | One laptop, local connections only, no HTTPS | Server setup, HTTPS and certificates, firewall, network approval |
| Stored data | The laptop's own protection | Encrypted database, files and backups, with key management |
| Sign-in | Passwords, short lockout, longer sessions | Organisation directory or smart card, second factor, approved password and session limits |
| Decision history | Append-only tables | Tamper-evident hash chain or external store, regular verification, agreed retention |
| Exercise packages | Checksums | Digital signatures and key custody |
| Software supply | Fixed library versions | List of components, vulnerability scanning, signed releases |
| Security testing | Login, roles, access limits, form and file checks | Independent security test, accreditation, classification markings |
| Backup | Verified local database and file snapshots by scope, before reset, migration or restore and on request | Independent storage, recovery objectives and scheduled recovery drills |
| Performance | Measured laptop gates and separate public-reference workloads on synthetic inputs | Representative sustained load, latency and system integration validation |
| Logs | Local file | Central collection, alerts and review |
| Data sources | Synthetic feed and prepared packages | Approved connections to real sources, data-quality checks, and handling rules for real information |


## Defect severity and handling

| Severity | Meaning | Rule |
| --- | --- | --- |
| Critical | Wrong or invented result shown as correct, data lost, access outside scope, or a decision record changed | Stop other work on that feature and fix now |
| High | A requirement or acceptance criterion fails | Fix before the phase ends |
| Medium | The task can be completed, but with difficulty or a workaround | Fix before the phase ends |
| Low | Wording, spacing or a minor visual fault | Fix before the final version |
