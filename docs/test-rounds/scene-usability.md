# Practice scenes and recorded locations

27 December 2026 IST · developer verification on Windows

## Which view should I use?

| I want to… | Open | What changes |
| --- | --- | --- |
| Try different outcomes in Land, Sea or Air | 3D Combat → Battle Library → a practice scenario | The game samples 1,000 trials automatically and replays one selected trial. Open Monte Carlo for the distribution. Next phase recalculates future choices. |
| Play a short game against the built-in rules | 3D Combat → Go to six-turn practice → Valley crossing | Choose Advance, Defend or Regroup. Check the response and score after each turn. This separate game does not run the statistical model. |
| Inspect the exercise's reported locations and status | Area map → an area → Linked items | The map displays the location attached to each visible report. Selecting an item changes the details panel. It does not start a practice game. |

No practice command updates exercise history. No source positions are inferred. A missing position stays in the list until a position is reported. North Hall's **Coordination desk** fixture has four records at the **same** registered point, E 700 m, N 100 m. The map groups them and lets the operator switch the selected reference. The icon illustrates the selected record. Its outline does not measure the size of a real building.

## Visual checks

- **Valley crossing.** Open Valley, Blue, Red or Overhead. Select a vehicle name to inspect it, use the orbit and zoom controls, then press Home to reset the camera. The opening view shows both teams. Intervening trees and structures clear the line of sight to the vehicles. The Practice only label stays on the camera bar. [See both teams after two moves](screens/scene-usability/combat-close-1440.png).
- **Practice library.** Use Follow to inspect a model. Cinema expands the scene and keeps the score, time and camera controls in view. Escape restores the side panel without changing the chosen trial or cursor. Overhead fits the visible formation. [Inspect ground spacing](screens/scene-usability/cinema-ridge-1440.png), [a carrier group](screens/scene-usability/cinema-strait-1440.png) or [an aircraft](screens/scene-usability/cinema-canyon-1440.png). See the [sampling guide](../battle-sampling.md) for the calculation and its limits.
- **Area map.** Fit positions frames the points. Full area shows the registered boundary. The north arrow and grid spacing update when the camera turns or zooms. Search for a reference and use Reset to restore the camera. [Inspect the four coordination records](screens/scene-usability/desk-records-1440.png) and [the narrow view](screens/scene-usability/desk-map-360.png).

## What was checked

The production build and lint completed. All 288 frontend tests in 35 files passed on the isolated candidate. The [model envelope checks](../../frontend/src/app/dt/encounters/models.spec.ts) cover 11 model types. [Clearance tests](../../frontend/src/app/dt/encounters/staging.spec.ts) use rotated boxes and the playback transforms. They check 24 scenarios × 3 variations × 181 instants for both a normal run and a run with all units remaining on screen. A further 24 × 60 checks vary individual playback clocks. An early run caught overlapping rotors in Midnight pass. Spacing was increased and all sampled checks passed. These are sampled observations. They do not guarantee continuous collision avoidance at every possible time or camera angle.

Chrome passed the six Valley checks, two existing player checks, the full-library check and five sampling and cinema checks. The subsequent [recorded area browser check](../../frontend/e2e/record-map.spec.ts) also passed. It covers the four references at one position, changing the displayed record, zoom, rotation, reset, search, empty results, keyboard use, scoped automated accessibility checks and layouts at 1,280, 720 and 360 CSS pixels. The screenshots use disposable accounts and the isolated frontend. Colours and navigation in the local workspace can differ while its separate interface changes are in progress.

To repeat the checks from the frontend directory, build the production bundle, leave AIMI_BASE_URL unset and use the disposable database runner.

    npm run lint
    npm test
    npm run build
    npm run e2e -- e2e/combat.spec.ts e2e/encounters.spec.ts e2e/library-guidance.spec.ts e2e/scene-sampling.spec.ts e2e/record-map.spec.ts --workers=1

These are developer observations. The independent browser, display hardware, accessibility, rights and human reviews in the [release checklist](ticket-review.md) remain open.
