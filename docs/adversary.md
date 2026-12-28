# AI-01 · Offline service contention

**Unvalidated. Synthetic demonstration only.** The model represents a fictional queue competing for service slots. It has no operational purpose. It has no inputs for geography, movements, weapons, signals, tactics or human identity. It uses no network service, learned weights, training dataset or random draw. No action returned by the tree can write to the reported picture or change a schedule, approval, outcome or Lantern Basin story.

## Exercise workflow

1. Use a scoped planner on an open synthetic exercise with availability observations. In Baselines, capture a sealed snapshot. Its observation and receipt boundaries determine the input. A snapshot consisting solely of unknowns without any receipt is ineligible.
2. Open **Adversary model**. Check the local model version, origin, usage restrictions, limitations, engine and SHA-256. **Last refreshed** gives the time the app last retrieved the data. Under **Historical evaluation**, open **How to check historical outcomes** for the current approval status and review steps. Choose the baseline. Initial requests accept 0–1,000, arrivals per minute 0–100 and the duration 1–60 whole minutes.
3. Run the model. The status progresses from queued through running to a terminal state. Only an authorized scope with run permission can submit, repeat or cancel. The viewer can inspect a published trace. Cancel uses the current run version. A late worker cannot publish a cancelled, revoked or superseded lease.
4. Compare two runs at the same baseline instant, first with zero and then with three initial requests. The first outputs Idle. The second waits when no slot is visible, otherwise it submits one or two requests. Expand the original observations and compare the receipt sequence, observation time, receipt time and expiry against each decision.
5. Seek to another minute, replay a saved trace or repeat frozen inputs. Replay verifies and reads the original evidence. Repeat schedules a fresh job against the same pinned evidence and revision. Changing the active revision affects new requests only. A changed or absent revision, baseline or corrupt result blocks its use. Restore verified local content before retrying.

## Reading the results

A successful simulation finished its calculation. Replaying it verifies repeatability. **Saved model details** retains the validation state and input and model hashes from that run. There is no separate warning banner.

The optional **Historical evaluation** section applies to the installed model version across exercises. It answers one question. How well did the first simulated service request match independent observations? No approved report means there is no historical score to display. A signed review can show results that fell short of the agreed targets. The release decision is separate.

Choose **Refresh model and runs** after a reviewer replaces or withdraws a report. If the check fails, the page hides the scores. [Offline review instructions](offline-model-evaluation.md#sharing-a-reviewed-queue-summary) describe the evidence boundary and recovery steps.

## Frozen evidence and computation

The local engine `contention-tree-1` accepts only registered JSON data under `backend/aimi/dt/adversary/packages`. The SHA-256 pins live in `model.py`. Each version specifies the ordered selector, reasons, allowed fields, engine and rights. Version 1.0.0 requires at least two visible slots for a paired request. Version 1.1.0 requires three. No external paths, scripts or dynamic expressions are evaluated. Equal inputs and equal revisions must produce identical trace hashes.

Each in-scope recorded availability has an observed time, receipt, expiry and conflict flag. Receipt must be no later than capture. Only uncontested known-available items whose expiry is at or after the sampled instant count as slots. An assumption cannot repair an input. The first minute uses the initial backlog. Each subsequent minute uses the prior remainder plus new arrivals. An empty queue idles. A nonempty queue with no slot waits. The pair branch requires at least two waiting and the revision-specific capacity. Otherwise exactly one request is served. These quantities are abstract tokens. Other planning work and the actual exercise clock are unchanged.

The run commits the canonical input and trace hashes, model revision and engine, package and baseline identities, frozen observations, reasons, excluded count and validation state. Final publication rechecks authority, lease, generation, original hashes, each minute's eligible capacity, decision branch and queue accounting. Read paths verify the same evidence before serving saved output. Recorded observations, AI simulation and the absence of a recorded outcome are separate fields. Operators restore referenced package and model revisions with an archive. Missing revisions must remain unavailable.

All paths are scoped under `/api/v1/dt/exercises/{xid}/adversary`. Read `/model`, `/runs`, `/runs/{id}`, `/runs/{id}/result` and `/runs/{id}/replay`. Submit to `/runs`, `/runs/{id}/repeat` and `/runs/{id}/cancel` using the standard generation, session, CSRF and idempotency controls. Repeated idempotency keys replay the original response. The server and worker share the same immutable package revision. The model has no Lantern entry or binding.

## Evidence and release limits

The local test suite covers role isolation, deterministic repeat, a state-driven decision change at the same instant, exact freshness cutoffs, future receipts, stale workers, rejection of forged results, cancellation, restore, missing revisions and prior revisions. Run `python -m pytest tests/adversary` from the configured backend. For the complete browser workflow run `npx playwright test adversary.spec.ts` from a built frontend with the disposable local server.

No independent historical benchmark or rights approval is available. [The predeclared validation protocol](adversary-validation.md) records the evidence still required for #109.T5, #102 and #106. Synthetic software checks cannot satisfy those gates.
