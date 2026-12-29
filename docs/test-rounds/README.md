# Test rounds and acceptance evidence

The [30 December engineering review](release-observations-30.md) records exercise walkthroughs, repeated playback, recovery results and the outstanding throughput and visible update limits.

See the [sequential review procedure](wave-handoff.md) for the Wave 4–7 gate identifiers, candidate fingerprint and local runner. Synthetic exercise captures keep the original origin. Separate independent review summaries use the redacted-review origin and must omit all private observations.

Run the following from `backend` using the locked environment. The first command tests the harness. The second lists the 20 product tests without executing them.

```powershell
uv run --frozen python -m pytest tests/acceptance/
uv run --frozen python -m pytest tests/acceptance/criteria.py --collect-only
```

## Prepare a round

### Run all 20 automated feature checks

Use a clean main checkout with the locked backend environment and a fresh production Angular build. The following PowerShell commands run the four capture suites in one session, then read the resulting observations back through the named acceptance suite. Choose a new local directory on each attempt. The restart exercise uses a disposable installation and a temporary loopback port.

```powershell
$py = Join-Path $PWD 'backend/.venv/Scripts/python.exe'
$env:PYTHONPATH = "$PWD\backend;$PWD\tools"
$dir = Join-Path $PWD ("artifacts/engineering-reviews/features-" + [guid]::NewGuid())
& $py tools/capture_review.py --all-features --output $dir
if ($LASTEXITCODE) { throw 'The capture did not finish. Inspect pytest.log.' }
$prior = $env:AIMI_ACCEPTANCE_RUN
try {
    $env:AIMI_ACCEPTANCE_RUN = Join-Path $dir 'round.json'
    & $py -m pytest backend/tests/acceptance/criteria.py -q
    if ($LASTEXITCODE) { throw 'The saved measurements did not verify.' }
} finally {
    $env:AIMI_ACCEPTANCE_RUN = $prior
}
```

The **Exercise rehearsals** workflow on main offers the same check with `features_only` selected. Download `rehearsal-features` and keep its revision alongside the report. The capture rejects missing files, unexpected files, reused destinations, mismatched digests and source changes during the run. The regular `--wave` selection continues to accept only Waves 4, 5 and 6.

F01–F03 use real API records, evidence and area reads, a saved assumption and a one-millisecond freshness transition. The label check reads the Angular component's label for the returned basis. Verify the rendered label separately in the browser. F04–F11 retain the planning, execution, restart and analysis suites. Each capture identifies the fixture, generation, build, timestamp and measured fields. A successful automated round must still report outstanding checks in `engineering.json`. It supplies no human signatures, physical isolation evidence or approval to release.

### Collect the remaining review evidence

1. Copy [round.template.json](round.template.json) to a new local evidence directory. Replace the build, reviewer, UTC start in milliseconds, phase and synthetic package SHA-256 with observed values. Pin the fixture files by running `uv run --frozen python -c "from aimi.core.verification import pins; print(pins())"`. Keep the input, expected and registry hashes in the report. Never put credentials, session headers or real report contents in the packet.
2. Use [the registry](../../fixtures/acceptance/registry.json) for the criterion, owning issue, expected behaviour, demo and regression IDs and screen reviewers. The synthetic [test inputs](../../fixtures/acceptance/inputs.json) pin a seed, clock and 20 scenarios. The [expected snapshots](../../fixtures/acceptance/expected.json) specify the normalized result fields. Inject the fixture clock, stable IDs and local package into the appropriate real feature adapter. Store captures outside the input tree. Never copy the expected result into a product capture.
3. Put each applicable ID in `required_checks` before starting. Include each available feature and screen, feed checks and relevant manual reviews. Phase 6 additionally requires every registry entry, all 11 feature IDs, `offline-laptop`, `restart`, `walkthrough-and-reset` and `full-clean-repeat`. Partial evidence must remain partial. Keep one build and one set of package and scenario revisions throughout.
4. Run pure and property tests, real-file migration and concurrency, HTTP and generated-client checks, role and scope checks, Angular and multi-profile Playwright, then offline, restart and physical laptop trials. Rerun affected features and dependent features after repairs. Record reference measurements independently from the engineering targets.
5. For each check record the reviewer, acting role, generation, preconditions, exact action and status. Use `untested`, `blocked`, `flaky` or `failed` with an explanation for any check without a reproducible pass. Mark a skipped test `untested` and supply the reason. Only mark `passed` when the capture exists and the named reviewer has checked it.

## Check evidence

Every passing observation names a relative JSON artifact inside the round directory and the SHA-256 of its bytes. The artifact must include `build`, `criterion`, `generation`, `package_sha256`, `data_origin` set to `synthetic`, and a nonempty `observed` object. Use unique JSON fields and finite numbers. Include a top-level `captured_at` in UTC milliseconds at or after the round’s `started_at`. This timestamp is mandatory for every phase 6 capture so old evidence cannot be reused for the final clean round.

For the 20 product tests the observation must match the pinned normalized fields. For DT-F04.A1 also include two `queue_inclusive_ms` values and two `result_sha256` digests. Both times must include submission through persistence and be at most 60,000 ms. Both output digests must match.

For every other check, include the reviewer’s explicit `observed.result` set to `passed` and a nonempty `observed.evidence` string identifying the trace, screenshot or test report. Expanded product observations also require the measured fields in the sequential procedure. Record any other outcome with its reason in the round report and leave that check open. Reviewers still inspect the referenced material and judge visual quality, accessibility and presentation.

```powershell
$env:AIMI_ACCEPTANCE_RUN = (Resolve-Path .\evidence\round.json).Path
uv run --frozen python -m aimi.core.verification $env:AIMI_ACCEPTANCE_RUN
uv run --frozen python -m pytest tests/acceptance/criteria.py
```

The named acceptance suite is explicit because it requires real captures from the later product waves. It fails when evidence is missing. The Wave 1 harness tests exercise duplicate and missing mappings, a one-millisecond freshness regression, changed captures, stale fixture hashes, missing results, timing and review safeguards. They do not establish that future product screens work.

## Findings and retest

Use [the finding template](finding.template.json) in the round’s `findings` list. Open a matching tracker entry with the same reproduction and evidence. Set `closure` to null until the fix is independently retested. Use UTC milliseconds for each timestamp. A Critical defect stops affected work immediately. High and Medium defects must close before phase exit. Low defects must close before final acceptance. A scope request goes to the product owner in `change_requests`, with the request, reviewer and owner set to `product owner`.

Before fixing, make an automated regression fail and record it in `regressions_added`. Identify and repair the cause, check other screens for the same failure and assign someone other than the developer to retest. Record all affected feature IDs and any manual or automated evidence. For example, a DT-F02 fix also needs DT-F03 through DT-F11. The final report requires a full new round after the last defect closes. A new defect or changed candidate reopens that cycle. Keep earlier reports with their original build identifiers.
