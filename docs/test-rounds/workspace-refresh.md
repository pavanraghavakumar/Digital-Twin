# Digital Twin workspace review

This review covers the Angular workspace and the local 3D renderer. It uses synthetic exercises and disposable accounts. The browser checks run against the local Python API, worker and SQLite store. Earlier measurements, recorded exercise evidence and independent acceptance decisions remain unchanged.

## Navigation and permissions

The six roles share the same local sign-in. A forced password update must finish before workspace routes open. Each menu contains only permitted links. An unassigned account can inspect its own account and receives an access message for restricted pages. A service identity cannot sign in to the browser.

| Assignment | Pages in the sidebar | Scope |
| --- | --- | --- |
| Platform administrator | 11 | Dashboard, System overview, Users, Role assignments, Account readiness, Exercise operations, Scenario management, Settings and three personal account views |
| Security auditor | 11 | Dashboard, Audit history, Activity trends, Authentication, Access changes, Exercise events, Actor activity, Operation trace and three personal account views |
| Planner, decision owner, reviewer or viewer | 19 on North Hall | Dashboard, Exercises, 3D Combat, 13 exercise pages and three personal account views. Read and write actions depend on the current generation and server grants. |

When signing in, all six roles start on **Dashboard** after any mandatory password change. The brand link returns to the same page. A user with several roles sees distinct dashboard names. The app checks administrative access first, followed by audit access and then exercise access.

| Dashboard | Scope of the figures |
| --- | --- |
| `/admin/dashboard` | Shows account readiness for up to 200 accounts and identifies a partial sample. Each role counts a user once even when the role spans multiple exercises. |
| `/admin/audit/dashboard` | Shows totals for the same rolling 24-hour window. The activity chart uses up to 100 recent events. Open Audit history for original events. |
| `/dt/dashboard` | Shows the signed-in user's authorised exercise assignments and their report status. Changing an exercise takes place in Exercises. |

The user directory and access lists use a friendly name for the built-in installer. Technical identifiers, editable usernames, original audit reasons and signed model packages remain intact. Inspect the original event for its precise identifier and reason. Scenario management is available at `/admin/settings/scenarios`. The previous address redirects there.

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
| Exercises | Search by name, code or objective. Narrow by domain and status. Check the single assignment layout and the ten-exercise directory. Open How to run, scroll inside the panel and press Escape. Check that focus returns to the original card and the grid stays in place. Open Manage on an authorised account and verify cancellation before trying a workspace link. |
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
| Scenario management | Check package import, exercise controls, recovery and archive actions with an administrator. |
| Audit history | Check actor, time and event filters, pagination, immutable event details and auditor-only access. |

## Reading the graphs

Charts always show a 3D projection. Read the front face or top ring against the exact values in the legend, accessible labels and table. The shaded faces show depth and carry no additional quantity. Use the filters or the domain legend to narrow the activity list. The KPI cards only display totals. The table and missing-data messages remain available when a graph cannot render.

| Graph | Reading the display |
| --- | --- |
| Dashboard | Point to a ring segment to see its share of all assignments. Click a segment or legend entry to filter the list. Rotate, tilt and reset the chart without filtering. Report quality uses open exercises as the denominator. Unknown counts stay unknown. |
| Digital twin | Select a slice of the ring or a status row to inspect availability. Drag to rotate or tilt. Use the arrow keys to check all four counts and shares, including zeros. Check freshness separately. |
| System overview | Select Chart. Point to a staff-minute bar, tap it or use the record numbers to inspect the value and basis. A zero remains selectable at the origin. Use Table to check missing entries. |
| Scenario analysis | Expand completion or effort statistics. Select a column or use the arrow keys to read its count and percentage. Page through long distributions. Bin counts use the observations for that statistic. |
| Activity trends | Choose UTC day or action. A bar measures the share of events in the current page. Open its row to inspect individual events. |

## Visual checks

The app uses the locally installed IBM Plex Sans face for headings, data, controls and dialogs. The dashboard, planning views, maps and administration screens share title and caption sizes. Focused fields use a single inset edge with a soft outer highlight. Invalid fields retain their error color and high-contrast mode uses the system highlight.

The responsive checks cover 1920×1080, 1536×864, 1366×768, 1280×720, 1024×768, 768×1024, 1024×576, 853×480, 640×360 and 360×800. The three short desktop viewports approximate zoom by changing the CSS viewport. Browser-native zoom is a separate check.

## Dashboard and exercise guides

After any required password update, planners, decision owners, reviewers and viewers start on the [Dashboard](screens/workspace/dashboard-domains-1440.png). The brand returns them there. Choose **View exercises** to open the directory. Administrators start on **Dashboard** with account readiness and role coverage. Each account counts once per role across exercises. For large directories the screen states how many accounts were checked. Auditors start on **Dashboard** with sign-ins, failed sign-ins, lockouts and events over the previous 24 hours. The action breakdown uses the most recent 100 events at most. Both roles retain direct access to their own worklists. The brand returns to the same dashboard as sign-in. Stale exercise links still return to the directory for a fresh selection.

**How to run** opens a [side panel](screens/workspace/exercise-directions-1440.png). On [small screens](screens/workspace/assignment-guide-390.png) the panel uses the available width. The steps scroll independently. Each step opens the exercise and generation shown in the guide. The **Manage** menu appears only for an authorised manager of an open exercise. Choosing **Close** still requires confirmation.

### Local verification on 30 December 2026

- All six interactive roles reached **Dashboard** after signing in through Chrome. A mandatory password change still takes precedence. The administrator and auditor dashboards use separate permissions and queries.
- On the local installation, Chrome checked 96 combinations of page, state and role at widths of 1536, 1280, 768 and 390 CSS pixels. This gave 384 layout checks. The review included desktop and phone captures, visible labels, accessible names and horizontal overflow. The reviewed pages showed no horizontal overflow or obsolete demonstration labels. Original identifiers and verbatim historical evidence remain available for inspection.
- The production build, lint, strict TypeScript checks, 778 frontend unit tests and four example preparation tests passed. Across this revision cycle, 93 distinct repository browser tests passed in Chrome, counting repeat runs once. The affected administration and audit views were checked again after the last wording changes.
- The offline creator completed equipment and air exercises on a disposable store with the installed local model. The tests covered scheduled updates, paired analysis, 3D replay, graphics recovery, approval and recorded review. An earlier equipment run timed out waiting for the **Typical** sample after closing the replay. The isolated repeat and both creator tests passed. The browser test now checks the focus handoff and the open sample panel before selecting a result. A separate 30-second UI action timeout distinguishes stalled controls from model generation.
- The checks used synthetic exercises. Independent model validation, security review, other browser configurations and performance gates require separate evidence.

### Local verification on 28 December 2026

- Production build, lint and Angular type checks passed. All 420 frontend tests passed in 58 files.
- Chrome passed 53 checks across access, dashboard, North Hall, record map, role pages, shell and workspace layout. The guide and menu checks compared every card’s position and size at widths of 1440, 390 and 320 pixels. The focused rerun checked the last instruction, footer actions, package replacement cancellation, keyboard focus and exercise reset. All three repeat checks passed. A Windows connection reset logged during the first exercise reset did not recur on the repeat.
- Chrome checked all ten guided exercises, their scoped links, stable card geometry, keyboard access, reflow and 3D scene selection. The Ridge Pass workflow also covered paired trials, recommendations, saved playback, approval and review.
- A separate check on the running local service verified the selected navigation item for all six demo roles, the 12 assignments for each exercise role, and sign-out. It made no changes to exercise records.
- The local runtime check matched 146 assets and 120 API routes. The database reported `v24_analysis`, with the worker and feed running. The entry file SHA-256 was `ad40ad7c9fa09b23d28722c4a157d2767c5bbaece027e50ea29c10ce3ef0c82d`.

These checks cover the local build. Independent acceptance, latency, throughput, security and model validation retain their existing gates.

## Earlier verification · 3D charts at `0af7c0f`

The entry file for that run had SHA-256 `5c555b754d57aa3708e2f07a707fc01b070d3697dc933675486ec3929a22293e`. The build used the API and worker sources from `381c3be`. The checks used temporary stores and authorized sessions. The local service check visited existing accounts and signed out without editing exercises.

| Check | Result |
| --- | --- |
| Production frontend | Build, Angular lint and type checks passed. 407 tests passed in 56 files. The chart mode component and the flat series were removed. |
| Chart and role checks in Chrome | 7 passed. They check the visible SVG surfaces, projected sides, actual bar painting, exact numbers and absence of chart mode controls. They also cover loading, permission boundaries and interrupted refresh. |
| Exercise collection in Chrome | 13 passed. Includes the dashboard, ten exercise workflows, histogram projection, keyboard use, playback, approval and review. |
| Firefox ESR | Both local checks passed. Includes all three zoom levels, the six-domain chart, filters, keyboard sign-in, role permissions, practice and playback. The headless browser produced internal graphics and teardown diagnostics. |
| Six live accounts in Chrome | 31 visits passed on rerun after an initial sign-in timeout. No unexpected HTTP responses, external requests or uncaught page errors were observed. |
| Concurrency | Five Chrome sessions produced one update and four version conflicts. An earlier build had one inconclusive group of archive response codes after revocation. The new build rejected the revoked account and retained the other four. All 250 follow-up archive requests in 50 concurrent groups returned the expected status. The earlier mismatch was not reproduced. |
| [Signed installation and restore](../measurements/disconnected-charts.json) | Both stores and the restored service were checked. The running local service matched all 146 web assets, 120 API routes and the expected schema. |
| Comparison regression | The initial full run exposed a layout test that assumed an empty run history. It now checks eligible runs against the signed-in user's complete paginated API response. The standalone layout case and the case after the Fast 1 planning flow passed. The prerequisite notice and disabled button are required when a valid pair is unavailable. |

Independent reviewer sign-off, accelerated presentation hardware, security approval, model validation and the performance targets remain open. Disconnected software rehearsal is limited to the environment described in its evidence file.

## Earlier workspace checks at 718f29d

The production web entry has SHA-256 `2c97944dce1d8e7444b8a08ba2e3120cdbb3a348ffc3da41440e6c8ab07acf9a`. These checks used the candidate UI over the API and fixtures from `6517496`, with the disconnected rehearsal changes in this revision. The local browser runs used installed browsers. The checks overlap in coverage.

| Check | Result |
| --- | --- |
| Angular production build, lint and type checks | Passed. All 407 frontend tests passed across 56 files. |
| Chrome, charts and role pages | 9 passed. Includes chart rendering, route authorization, status selection and keyboard use. |
| Chrome, exercise collection | 13 passed. Three checks cover keyboard use, small screens and the dashboard. Ten workflows cover terrain, paired trials, advice, saved playback, approval and review, one per exercise. |
| Chrome, workspace | 29 passed. Includes first-use password changes, expired sessions, revoked permissions, two-tab state, account actions, all ten layout sizes, map selection, practice playback, graphics recovery and training. |
| Windows offline checks | 41 tests passed with one dependency deprecation warning. The [disconnected rehearsal](../measurements/disconnected-workspace.json) verified signed media, both restored stores, session revocation, duplicate receipts, denied admin access and identical served assets. The initial restart needed additional disk space. The rerun used the same free-space requirement. |
| Installed Chrome 159.0.8154.113 on the running local service | Six successful sign-ins and sign-outs, 31 route visits. Checked menu identity, unique links, active route, overflow, dashboard controls, the charts and the served script. No uncaught errors, external HTTP requests or unexpected response codes were observed by this check. |
| Edge | 10 passed. Includes the dashboard, digital twin, system chart, two management roles and the layout matrix. |
| Firefox ESR 153.9.0 | Local WebDriver checks passed for keyboard navigation, planning, audit, settings, 3D practice, Yard playback and the dashboard. The dashboard and example table were checked at native 125%, 150% and 200% zoom. |

Headless Firefox emitted browser-internal graphics and window teardown messages. These checks did not verify hardware acceleration. The local review gallery contains 123 current captures with 66 earlier images available for comparison. Several earlier checks timed out during machine suspension or concurrent jobs. Repeat runs passed without relaxing the assertions. These results provide engineering evidence for #103, #104, #107 and #114. They do not establish independent acceptance, hardware graphics performance, security certification, AI accuracy or the synchronization and throughput targets.

### Selected screenshots

[Dashboard with ten exercises](screens/workspace/ten-exercise-dashboard-1440.png) · [Phone dashboard](screens/workspace/ten-exercise-dashboard-390.png) · [Staff effort](screens/workspace/staff-effort-3d-1440.png) · [Activity trends](screens/workspace/admin-audit-activity-1366.png) · [Exercise operations](screens/workspace/admin-exercise-operations-1366.png) · [Availability by record](screens/workspace/twin-start-1440.png) · [Monte Carlo distributions](screens/workspace/collection-monte-carlo-1440.png) · [Land practice](screens/workspace/battle-land-1440.png) · [Sea practice](screens/workspace/battle-sea-1440.png) · [Air practice](screens/workspace/battle-air-1440.png)
