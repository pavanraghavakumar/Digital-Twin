# Digital Twin · connected exercise workflow

Engineering record for the Wave 6 additions #119–#123. The Wave 7 release requirements in [the tracker](https://github.com/pavanraghavakumar/Digital-Twin/issues/107) still apply.

## What changes for the operator

| Earlier workflow | Connected workflow |
|---|---|
| Start with a prepared exercise or import a package | Keep the existing catalogue or have an administrator draft a new synthetic exercise locally, edit it and explicitly approve publication. |
| Read the live register separately from the simulation | Map authorised availability updates, inspect their provenance and opt in at baseline capture. Subsequent changes require a revised baseline and a new run. |
| Select plans and start two additional analyses manually | Run compatible plans. The server reuses their shared inputs and queues the paired Monte Carlo and local scheduling study. Manual settings and reruns remain available. |
| Watch a generic scene and check results elsewhere | Open a saved projection or select a specific saved case. Follow the activity clock, map, staff, comparison and events in one replay. The separate battle library remains fictional. |
| Find the exercise again when changing steps | Open the numbered step in the top header to see the exercise, relevant baseline, option, run and all eight destinations. An assigned decision owner retains responsibility for a decision. |

The header shows the current step, for example **5/8 Simulation**. At narrower widths select the number alone. The menu contains **Previous**, the next applicable action and links to all stages. A saved comparison uses its reference run until a decision identifies a primary run. Opening the menu leaves the page in place. Select a link to navigate, click outside to close it or press **Escape** to return focus to the step button. The exercise brief and instructions remain on the Digital Twin workspace. The dashboard and exercise library have no workflow menu.

## Choose a generator

**Existing library.** Prepared exercises, plan editing, the simulation engine and local readiness advice work without either text generator. The scheduling model evaluates alternatives. It does not author exercises.

**Default offline generator.** Install the CPU build of [llama.cpp b13753](https://github.com/ggml-org/llama.cpp/releases/tag/b13753) and the [Qwen2.5 0.5B Instruct Q4_K_M GGUF](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) for the account running the application. They are separate from the repository. Copy them from reviewed media on disconnected machines. On Windows the default directory is `%LOCALAPPDATA%\AIMI\language`. Override the directory with `AIMI_CREATOR_HOME` for a separate installation. Keep the executable and its matching libraries together.

| Relative location | File to verify before installation | SHA-256 |
|---|---|---|
| `llama-b13753\llama-completion.exe` and its libraries | `llama-b13753-bin-win-cpu-x64.zip` | `497db552506fef476baed254a461ad7c5d2979d437202d23b1ab2cb7b0887d59` |
| `qwen2.5-0.5b-instruct-q4_k_m.gguf` | The GGUF file | `74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db` |

The service checks the model digest before local inference. It uses constrained JSON, a temporary local prompt, a time limit and one generation slot per process. Invalid local output gets one more attempt. Unavailable weights, unsupported quantities or invalid output cause a visible error. There is no automatic switch to an online model. A small model may produce generic prose or a poor objective. Check names, quantities, objectives, time limits and conditions before approving a draft.

**Optional DeepSeek.** On a Windows service, open **Demo management → Create Exercise with AI → Configure DeepSeek** as a platform administrator. Use localhost or an authorised HTTPS deployment. Enter the key in the masked field, then choose **Save key**. The controls also replace or remove it. A Windows user-protected file named `provider.dpapi` belongs to the service account and is separate from the exercise store. Instances sharing that Windows account and directory share this configuration. Configure it separately after a move or recovery. A deployment using `AIMI_DEEPSEEK_KEY_FILE` instead controls its own file and disables in-app key management. Never put credentials in an exercise, screenshot, log, ticket or source file.

Leave `AIMI_CREATOR_PROVIDER` at its default `local` to retain local-first selection. An explicitly configured `deepseek` deployment still requires consent. Select DeepSeek and approve each transmission of the fictional prompt and any draft being regenerated. The integration uses the [DeepSeek JSON response interface](https://api-docs.deepseek.com/guides/json_mode/). The server constructs a fixed request to the provider and never adds account rosters, records or exercise history. Do not type private information into the description or draft. External generation needs connectivity and may incur provider charges. For a disconnected installation, leave the key unconfigured.

## Demonstrate the journey

1. Sign in with the existing authorised credentials. From the dashboard open **Exercises** for an assigned exercise, or open **Demo management** as the administrator to author one.
2. Select **Create Exercise with AI**. Describe a fictional Army equipment readiness drill with three workshops, two maintenance teams, five vehicles, limited supplies and changing weather. Generate a draft. Check the domain, site names, counts, objective, weather, staffing limit, delay, tasks and instructions. Edit or regenerate a single field. Undo restores its previous value.
3. Choose an existing exercise as the source of assignments. Use a team with separate eligible planners, decision owners and reviewers and a feed service. **Validate exercise** performs a trial installation in a separate store. Review every assignment, confirm and save within 15 minutes. A changed draft, team, generation or expired preview requires fresh validation. Publication allocates a new `EX-AI-` code and preserves previous scopes. Plan the save with the team because affected users must sign in again after their grants change.
4. Sign in as an assigned planner. Find the new code under **Exercises** and open the twin. Expand the brief's **Step-by-step guide**. Inspect the initial picture, mapped sites, teams and transport. Start the synthetic feed with pause points enabled. At five exercise minutes leave it paused and inspect the changes. Review any authorised business sources separately. The availability mapping can affect a new snapshot. Other fields remain context. Resolve conflicts first.
5. Capture a baseline with the selected evidence. Inspect the generated alternatives, staffing and timing. Run at least two distinct option versions under the same baseline, objective, compatible conditions and horizon. Check progress, failures and any retry action. A single eligible run waits for another alternative.
6. Inspect the automatic study. It evaluates 2,000 shared delay draws per plan and preserves 24 detailed paired cases for inspection, playback and local model input. The additional 128-case generated exercise study varies delay and staff availability. Use manual analysis for different assumptions. Conditional success frequencies, confidence intervals and the learned scheduling estimate answer different questions. A case outside the model's support must stay labelled as such.
7. Select a saved run or an explicitly ranked case. Open **Play in 3D**. Check the baseline and option identity, play, pause, jump to an event and switch plans at the same exercise time. Saved task intervals drive progress. Terrain, paths and models are illustrations. A missing location remains in the task list. Graphics loss leaves the timeline and text usable. There is no calculated combat outcome.
8. Compare, then have the assigned decision owner review the exact comparison and record the decision. Approval leaves the feed paused. At this point a new exercise has no execution attempt and no recorded finish time.
9. Return as the planner to **Site picture**. Resume the feed to start the approved attempt. At the ten-minute pause inspect the remaining reports. Under **Prepared updates**, check the exercise code, generation and effective time of **Synthetic field completions**. Apply the update once when appropriate. The three activity observations were created separately from the chosen plan. An exercise with transport also receives the final position report.
10. Open **Decision review** in a separate reviewer session. Check the approved plan, execution attempt, recorded finish, effort and source reports against the projection. Add notes and generate the after-action report. Keep incomplete observations visible. New live evidence requires a new baseline and new results, leaving the original decision and review intact.

## Implementation and verification

The administrator routes are `GET /api/v1/dt/creator` and `POST` to its `/provider`, `/generate`, `/validate` and `/save` children. The server requires both role and exercise management rights. Writes require CSRF and idempotency headers. Only the server determines exercise identifiers, file placement, assignments and permissions. Generated exercises use the existing package format, SQLite tables, feed, baselines, projections, archive and audit infrastructure. No new external service or hardware is required for the offline workflow.

The editor accepts 1–8 places, 1–15 teams, 0–40 vehicles, 2–5 distinct events and three distinct activities. The range for the deadline is 20–180 minutes, staffing 2–20 and delay 1–60 minutes. The model writes structured intent. The package compiler derives one of six illustrative environments, resource placements, plans, constraints, feed changes and reproducible analysis inputs. Weather text provides context. The numerical stress assumptions determine simulated variation.

For repeatable browser testing use a disposable store with no `AIMI_BASE_URL`. From `frontend` with the production build available, set `AIMI_PYTHON` to the backend virtual environment's Python, `AIMI_BROWSER=chrome`, `AIMI_CREATOR_E2E=1` and `AIMI_CREATOR_PROVIDER=local`. Run `node tools/e2e.mjs e2e/creator.spec.ts --workers=1`. The dedicated test needs real installed model files. It never opts into external processing. The default CI checks run without a paid provider. The tests use UI interactions for generation, editing, approval and playback and authenticated API calls for the feed, capture, projection submission and comparison setup.

### Evidence and limits

- Before the defence-only change, an administrator in an isolated Chrome test configured the protected provider through the UI, consented once and generated a maritime draft with two islands, three crews and four boats. Preview, validation and save succeeded. The field cleared after saving. No provider credentials or real exercise data are test fixtures. The newer defence workflow has its own [evidence record](defence-training.md).
- The backend creator, authorisation matrix and journey selection passed 55 checks. The subsequent 43-test creator run included the preview expiry, inaccessible scope, repeated event and key protection checks. These suites overlap. The offline evaluator passed 70 checks after the legacy result digest correction, including altered paired evidence.
- During development an older result acquired an empty optional field on the wire. The evaluator now reconstructs the stored payload and verifies every populated outlook. A second defect read an unbound area before the baseline was ready. The map now waits for the selected saved baseline. Its SVG also overrides the global icon height.
- No inference test establishes field accuracy, independent security acceptance, sustained event throughput, latency, graphics performance on deployment equipment or human sign-off. Those gates remain separate.
