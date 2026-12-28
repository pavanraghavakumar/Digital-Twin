# Digital Twin workspace review

This review covers the Angular workspace and the local 3D renderer. It uses synthetic exercises and disposable accounts. The browser checks run against the local Python API, worker and SQLite store. Earlier measurements, recorded exercise evidence and independent acceptance decisions remain unchanged.

## Navigation and permissions

The six demo roles share the same local sign-in. A forced password update must finish before workspace routes open. Each menu contains only permitted links. An unassigned account can inspect its own account and receives an access message for restricted pages. A service identity cannot sign in to the browser.

| Assignment | Pages in the sidebar | Scope |
| --- | --- | --- |
| Platform administrator | 10 | System overview, Users, Role assignments, Account readiness, Exercise operations, Demo management, Settings and three personal account views |
| Security auditor | 10 | Audit history, Activity trends, Authentication, Access changes, Exercise events, Actor activity, Operation trace and three personal account views |
| Planner, decision owner, reviewer or viewer | 19 on North Hall | Dashboard, Exercises, 3D Combat, 13 exercise pages and three personal account views. Read and write actions depend on the current generation and server grants. |

Open **Exercises** to change exercise. The menu stays in the same order within that selection. An exercise can offer an Area map or a 3D scene. Lantern Basin has a smaller feature set. The current route stays highlighted for details, batch histories and rehearsal pages. Saved comparisons and replays appear inside the exercise page. Collapsing the sidebar preserves its actions and accessible names. Browser tab titles use the page name and product branding.

### New destinations

| Route | What to do |
| --- | --- |
| `/account/profile` | Check the signed-in identity, platform roles and assignment counts. Verify the session again to refresh the details. |
| `/account/access` | Read permissions by workspace. Choosing another grant here does not change the selected exercise. |
| `/account/security` | Compare idle expiry with the final session deadline. Save work before entering the current password and confirming a replacement. A successful change signs the account out. |
| `/admin/role-assignments` | Search accounts on the server. Narrow the current page by role and scope. Review a grant before revoking it. Use the user directory to add one. |
| `/admin/account-readiness` | Filter for disabled accounts, missing grants, password changes, active human users or service accounts. Open the appropriate account action with an authorized role. |
| `/admin/exercise-operations` | Inspect package version, sequence, feed state and contact time for a generation. Feed controls require a separate grant. |
| `/admin/audit/activity` | Compare events by UTC day or action. Expand a group to inspect an event. |
| `/admin/audit/authentication` | Separate sign-ins, rejected attempts, lockouts and password changes. |
| `/admin/audit/access` | Check account and role changes, affected users and reasons. |
| `/admin/audit/exercises` | Trace exercise records by scope and generation. Use the recorded exercise time where available. |
| `/admin/audit/actors` | Review actions by actor, then search for that actor across dates. |
| `/admin/audit/operations` | Read event order and correlation IDs for one operation. Search by operation or object ID. |

The management and audit totals describe the retrieved page before local filtering. Use pagination and server filters for larger histories. From and To are inclusive UTC dates. Audit screens are read-only. No new permissions, integration endpoints, database tables or external downloads are required.

## Screen guide

| Screen | What to check |
| --- | --- |
| Sign in and first sign-in | Check field errors, password visibility, keyboard submission and the forced password change. Sign out and confirm the protected view is gone. |
| Profile and access unavailable | Open the profile by keyboard. Check assigned exercise count, session details and sign out. An unassigned account receives the access message without links to protected data. |
| Navigation | Check the expanded sidebar, icon rail and phone drawer. The active link stays visible as the list scrolls. The account actions stay below the scrollable links. Escape returns focus to the menu trigger. |
| Dashboard | Read All exercises, Open exercises, Running feeds and Needs review. These are totals across assignments. They do not receive keyboard focus or change the list. Use the separate status and domain selectors, chart legend and search field. Clear the filters to return to the full list. |
| Exercises | Search by name, code or objective. Narrow by domain and status. Check the single assignment layout and the ten-exercise directory. Open How to run or an available workspace link. |
| Digital twin | Check exercise generation, report totals, available baselines, projected results and the approved decision. An account with read access alone cannot launch a write. |
| Site picture | Read the availability totals. Narrow results applies another condition to the current set. Change the Availability field and choose Apply to replace a condition. Clear removes filters. Review evidence, prepared updates, area changes and the feed controls. |
| Live records and Report conflicts | Check source history, incoming updates, reconciliation, replay by receipt and unresolved report search. Empty lists explain what can be changed. |
| Area map and 3D scene | Match records to the accessible list, select a pin and inspect evidence. A malformed height cannot suppress a valid record at the same location. Slope shading uses the existing exercise mesh at both detail levels. No coordinates, elevations or geometry budgets were changed. |
| 3D Combat and playback | Check the library, practice instructions, controls, score history and saved-run view. The interface keeps practice, projections and recorded evidence distinct. Metal and armour receive local shading under overhangs. The valley uses the packaged daylight panorama on capable devices and a lightweight sky if unavailable. Aircraft shadows stay at ground height. These visual changes do not alter the simulation. |
| Baselines | Check empty guidance, current evidence, assumptions and confirmation before capture. |
| Plan options | Check the reference plan, generated options, versions and editor. The live selection stays scoped to the exercise. |
| Simulation runs and results | Open prerequisites through separate links. Check progress, saved output and replay. An objective has three display states, Met, Missed and Not evaluated. The last applies when the result is absent. |
| Compare results | Two completed runs and at least one successful reference must exist to enable saving. Selections are checked again on submit. Search for a run, choose a reference, save and inspect the results. |
| Scenario analysis | Check paired study setup, Monte Carlo output, AI advice, evidence and the effect of failed cases. |
| Adversary model | Review the model identity, limitations, branch preview, simulation history and trace. The validation warning remains visible. |
| Decisions and Decision review | Check owner-only approval, retained comparisons, execution attempts, timeline navigation and the projected and recorded outcomes. |
| System overview | Check service state, runtime fields, table, chart and sample detail. At phone width each runtime value has its own row. |
| Users and roles | Read totals for the loaded accounts. Use the separate search and account status controls. Check create, role, scope, reason, revoke and disabled-account flows. |
| Settings | Check current values and version, input bounds, unsaved changes and update conflict handling. |
| Demo management | Check package import, exercise controls, recovery and archive actions with an administrator. |
| Audit history | Check actor, time and event filters, pagination, immutable event details and auditor-only access. |

## Reading the graphs

Use **3D** to see the projected chart and **2D** for a flat comparison. Both choices use the same source data. Neither mode changes filters, samples or saved decisions. The visual depth carries no numerical meaning.

| Graph | Reading the display |
| --- | --- |
| Dashboard | The top of the ring divides all assignments by domain. The legend gives exact counts and filters the activity list. Report quality uses open exercises as the denominator. Unknown counts stay unknown. |
| Digital twin | The sections of the bar show mutually exclusive availability states. Stale and unreported are separate freshness indicators. |
| System overview | Select Chart. Read the front face against the staff-minute axis. A zero remains at the origin. Use Table to check missing entries and the basis of each example. |
| Scenario analysis | Read the evaluated case count and interval next to each frequency. Expand completion or effort statistics to see the distribution. Bin counts use the number of observations for that statistic. |
| Activity trends | Choose UTC day or action. A bar measures the share of events in the current page. Open its row to inspect individual events. |

## Visual checks

The app uses the locally installed IBM Plex Sans face for headings, data, controls and dialogs. The dashboard, planning views, maps and administration screens share title and caption sizes. Focused fields use a single inset edge with a soft outer highlight. Invalid fields retain their error color and high-contrast mode uses the system highlight.

The responsive checks cover 1920×1080, 1536×864, 1366×768, 1280×720, 1024×768, 768×1024, 1024×576, 853×480, 640×360 and 360×800. The three short desktop viewports approximate zoom by changing the CSS viewport. Browser-native zoom is a separate check.

## Verification record

The production web entry has SHA-256 `2c97944dce1d8e7444b8a08ba2e3120cdbb3a348ffc3da41440e6c8ab07acf9a`. These checks used the candidate UI over the API and fixtures from `6517496`, with the disconnected rehearsal changes in this revision. The local browser runs used installed browsers. The checks overlap in coverage.

| Check | Result |
| --- | --- |
| Angular production build, lint and type checks | Passed. All 407 frontend tests passed across 56 files. |
| Chrome, charts and role pages | 9 passed. Includes both projection modes, route authorization, status selection and keyboard use. |
| Chrome, exercise collection | 13 passed. Three checks cover keyboard use, small screens and the dashboard. Ten workflows cover terrain, paired trials, advice, saved playback, approval and review, one per exercise. |
| Chrome, workspace | 29 passed. Includes first-use password changes, expired sessions, revoked permissions, two-tab state, account actions, all ten layout sizes, map selection, practice playback, graphics recovery and training. |
| Windows offline checks | 41 tests passed with one dependency deprecation warning. The [disconnected rehearsal](../measurements/disconnected-workspace.json) verified signed media, both restored stores, session revocation, duplicate receipts, denied admin access and identical served assets. The initial restart needed additional disk space. The rerun used the same free-space requirement. |
| Installed Chrome 159.0.8154.113 on the running local service | Six successful sign-ins and sign-outs, 31 route visits. Checked menu identity, unique links, active route, overflow, dashboard controls, chart toggles and the served script. No uncaught errors, external HTTP requests or unexpected response codes were observed by this check. |
| Edge | 10 passed. Includes the dashboard, digital twin, system chart, two management roles and the layout matrix. |
| Firefox ESR 153.9.0 | Local WebDriver checks passed for keyboard navigation, planning, audit, settings, 3D practice, Yard playback and the dashboard. Both the dashboard and example table were checked at native 125%, 150% and 200% zoom. The dashboard probe originally looked for a flat gradient after switching back to 3D. The corrected probe checks the gradient while 2D is active and the six SVG surfaces in 3D. |

Headless Firefox emitted browser-internal graphics and window teardown messages. These checks did not verify hardware acceleration. The local review gallery contains 123 current captures with 66 earlier images available for comparison. Several earlier checks timed out during machine suspension or concurrent jobs. Repeat runs passed without relaxing the assertions. These results provide engineering evidence for #103, #104, #107 and #114. They do not establish independent acceptance, hardware graphics performance, security certification, AI accuracy or the synchronization and throughput targets.

### Selected screenshots

[Dashboard with ten exercises](screens/workspace/ten-exercise-dashboard-1440.png) · [Phone dashboard](screens/workspace/ten-exercise-dashboard-390.png) · [Staff effort](screens/workspace/staff-effort-3d-1440.png) · [Activity trends](screens/workspace/admin-audit-activity-1366.png) · [Exercise operations](screens/workspace/admin-exercise-operations-1366.png) · [Availability by record](screens/workspace/twin-start-1440.png) · [Land practice](screens/workspace/battle-land-1440.png) · [Sea practice](screens/workspace/battle-sea-1440.png) · [Air practice](screens/workspace/battle-air-1440.png)
