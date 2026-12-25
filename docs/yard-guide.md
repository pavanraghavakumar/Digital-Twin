# Glass Yard training area

**SYNTHETIC DATA · DEMONSTRATION** / **FICTIONAL SCENARIO**

Glass Yard is an independently assigned land exercise on a fictional 150 × 100 metre grid. The local package is `EX-YARD-01` version `1.0.0`. Sign in with an assigned viewer or planner, open **Exercises**, then choose **Training areas** for Glass Yard. A planner with feed control can start and pause the feed. All three viewing modes are read-only.

## Inspect an area

1. Choose a permitted area. The header gives the confirmed exercise clock, generation and feed state. **Assigned exercises** lists each permitted exercise separately when the user has several assignments. **Unspecified** keeps records without an assigned area available.
2. The portable generator is selected on first entry. Search by name, reference, team or category. Select a row, a model or its minimap marker to inspect it. Amber marks the selection. A white marker during interpolation identifies the last measured position. The panel gives numerical coordinates, observation and receipt times, status, freshness and age.
3. In **Live · Recorded**, choose **Open report history**, then an **Original** button to inspect its source. Historical position receipts are listed separately. A registered location without a confirmed fix has no invented pose. An unknown report or gap is called out. Decorative bridge and terrain entries have model information and no readiness state.
4. Choose `GY-HQ-01`, then **Open briefing display** for the current scoped summary and interior camera. **Close briefing** returns focus to its trigger. The room belongs to headquarters and adds no building. The same summary is available without WebGL.
5. Use **Layers and detail** to toggle the five layers. The default is Medium. Low retains the entire cast, replacing excess detail with individually selectable proxies. Selecting one promotes it. High unlocks after 30 consecutive sampled frames under 34 ms that fit their budgets. Post-cull metrics include the minimap. Sustained expensive frames progressively simplify reflections, shadows, particles, surfaces and resolution.

## Play and review

| Mode | What advances | Evidence |
| --- | --- | --- |
| Live · Recorded | Committed exercise clock and incoming reports | Latest authorised picture. Movement is bounded by observed endpoints. |
| Track replay · Recorded | Independent cursor from the opening to the last confirmed receipt, capped at 90 seconds | Position receipts no later than the cursor. Unreceived points and their history stay hidden. |
| Yard tour · Scripted | Independent authored 90-second rehearsal | Scripted cues, poses, attachments and captions. No exercise writes. |

At 1×, one presentation second represents 30 exercise seconds. **Play**, **Pause**, **Previous event**, **Next event**, timeline and 0.5×, 1×, 2× or 4× operate only the local player. **Reset playback** opens the first pose paused, restores 1× and fits the camera. Playback holds at the end. **Close playback** returns to Live, refreshes the snapshot and focuses the selected item. The exercise feed has its own controls in the page header. A local pause does not pause the feed.

| Time | Check |
| --- | --- |
| 0–15 s | Drivers board stationary vehicles, gate opens, teams form up and generators are off. |
| 15–35 s | Select the tank on the bridge, then the carrier and the forklift. At 30 s the pallet and its one crate are attached to the forks. |
| 35–60 s | Inspect work at the hall and generator panel. The generator starts at 45 s. The medics load a training stretcher. The pallet is released at 50 s. |
| 60–90 s | The tank is parked at the service bay, drivers disembark and teams regroup. The final frame holds. |

## Keyboard, recovery and scope

- Tab to the linked list and use Enter or Space to select. All playback, layer and camera commands have labelled controls. Focus the canvas for arrow keys, plus or minus to zoom, Home to fit and F to focus. Pointer users can orbit by dragging and pan with Shift-drag.
- The operating system's reduced-motion setting is honoured. **Reduced motion** also toggles stable poses and captioned still descriptions. The layout stacks records and details on narrow screens.
- With WebGL unavailable use the markers, linked list, time slider, captions and source history. A lost context pauses playback. **Retry graphics** or **Retry in Low detail** rechecks access and the package before recreating the surface at the same actor and cursor.
- A transient outage retains the last confirmed permitted snapshot. Gaps and stale locations stop unsupported movement. Reconnect or choose **Retry area** for a fresh snapshot. Assignment loss, sign-out or generation replacement clears protected state. There is no persistent browser copy of the scene.
- Bookmarks are scoped to exercise and generation in memory. Returning to an authorised exercise restores the mode, selection, filter and cursor. A fresh page opens paused. Changing area or local playback never resets the exercise clock.

See the [versioned inventory](yard-inventory.md) and [verification record](yard-review.md) for package scope and remaining review gates.
