# 3D Combat

## Watching a practice battle

Choose **Practice scenarios** and a Land, Sea or Air card. Use **Next
exchange** to pause on a shot. The back arrow beside it jumps to the
previous exchange. Both controls work on the enlarged blueprint too.
They use the current trial and leave your choices intact. A saved schedule
replay uses its own task times and has no fictional exchanges.

Use the wheel or **+** and **−** to zoom while the camera tracks the action.
Drag to orbit or focus the scene and press the
left and right arrow keys. **Reset view** or **Home** restores the selected
camera at the current time. **Director** frames an exchange, **Follow**
tracks the selected unit, and **Cinema** makes more room for the scene.
Press Escape to leave Cinema. To review the same moment from above, pause
playback and choose **Enlarge** on the blueprint, then **Top view**.

Click **Director** again to stop automatic movement and keep the current
framing. Drag to orbit, drag with the right mouse button to pan, and use
the wheel or **−** to zoom out. Stepping through exchanges keeps this view.
Click **Director** to resume automatic tracking.

**Director** opens on the objective unit, follows the exchanges and shows
other active units between chapters. Try the road convoy in **Dust ridge**,
the flight deck in **Carrier strait** and the helicopter in **Midnight pass**.
Land vehicles and ships change pace by scenario. Aircraft fly their own
circuits. Rain in **Black squall** and snow in **White valley** and
**Glacier run** follow the replay clock. These effects are off with reduced
motion. They have no effect on scoring or saved schedules.

**Sound** starts muted. Click the speaker during a battle to enable the
offline effects, then adjust **Battle volume**. The mix keeps firing in
the foreground. Vehicle engines follow the movement of the formation,
rotors continue during a hover and footsteps stop at cover. Pausing or
jumping to a different time silences the previous action. Mute at any
time with the same speaker button.

In **Lantern Basin**, select a story and enable **Story volume** with
the speaker. In the 1.1.0 safety drill an amber beacon signals a fault.
Check the marked vehicles against the maintenance list and map. Only
movement sounds play in this drill. Archived 1.0.0 stories keep their
original hit labels, firing sounds and impact effects. The helicopter
parked on the marked pad is scenery. It stays silent and does not take
part in either story. Select the pad in the 3D yard to move closer,
then drag to orbit. **Reset view** restores the shot.

For a longer game choose **Extended** above the 24 library cards. It
doubles the time of each phase at normal playback speed. Each side gets
twice as many exchange opportunities while eligible units remain, with
half damage per hit rounded to the nearest point. The game rotates through
available participants and samples its own trials. Compare scores within
one mode. **Standard** keeps the original duration and scoring. Saved
exercise games, six-turn practice and projected results keep their own clocks.

Try **Land → Orchard line → Watch patrol**. The camera follows a group
from just before its next shot. With reduced motion, the player pauses
on the exchange. Select **A1 · Foot patrol** in **Follow unit** first to
prioritise that group's exchanges. If no shots remain the control wraps to
the first one. It only appears in runs where a patrol fires.

Each patrol marker represents four or five figures. They kneel behind
the lower sandbag wall. The lead figure and some companions stand, aim
and duck again while vehicles continue on their own paths. The muzzle
flash and recoil follow the simulated shot. Drag to orbit around the group.
**Overhead** shows both
teams and the space between the barriers and the vehicle lanes.
**Station square** uses concrete bases and **White valley** has
snow-covered bags. Cover and individual poses are visual details in a
fictional game. They do not predict real movement, protection or outcomes.

## Valley crossing

Open **3D Combat** in an account with exercise read access. The six-turn simulation runs in this tab. Select a tank to follow it, use the wheel to zoom and press **Home** to see the crossing again. The forest and distant ridges are fictional scenery. The game never publishes a report, changes an exercise, or invokes the AI-01 worker. The local game rules are deterministic. Each turn compares the available moves by their next score and uses remaining energy to break ties. The replay shows the same move and response without applying the result twice. Closing the page discards play history.

## Map sources

The local base layer covers approximately 460 metres square in Wyoming. Both exports use the same geographic bounds, a Web Mercator output grid and north at the top. The road, scenery, units and effects are simulated. They do not describe activity at the source location.

- The [USGS NAIP Plus aerial export](https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?bbox=-110.6628624%2C43.6919304%2C-110.6571376%2C43.6960696&bboxSR=4326&imageSR=3857&size=768%2C768&format=jpg&f=image) is stored unchanged as `combat-aerial.jpg`.
- The [USGS 3DEP elevation export](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?bbox=-110.6628624%2C43.6919304%2C-110.6571376%2C43.6960696&bboxSR=4326&imageSR=3857&size=161%2C161&format=tiff&f=image&pixelType=F32&compression=NONE&interpolation=RSP_BilinearInterpolation) supplies 161 × 161 heights. Each unsigned byte in `combat-elevation.bin` stores the nearest 4 cm step above 2028 m in row-major order. The renderer subtracts the centre height and interpolates between neighbouring samples. Quantisation precision does not indicate survey accuracy.

Both files ship with the web app. The detailed scene uses WebGL 2. If the browser cannot initialise it, the software renderer shows simplified vehicle models with the same positions, actions and scores. Select a vehicle to centre the zoom, or use **Retry 3D** to try hardware rendering again. Neither renderer makes external requests.
