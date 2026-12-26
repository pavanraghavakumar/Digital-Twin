# Valley crossing

Open **3D Combat** in an account with exercise read access. The six-turn simulation runs in this tab. It never publishes a report, changes an exercise, or invokes the AI-01 worker. The local game rules are deterministic. Each turn compares the available moves by their next score and uses remaining energy to break ties. The replay shows the same move and response without applying the result twice. Closing the page discards play history.

## Map sources

The local base layer covers approximately 460 metres square in Wyoming. Both exports use the same geographic bounds, a Web Mercator output grid and north at the top. The road, scenery, units and effects are simulated. They do not describe activity at the source location.

- The [USGS NAIP Plus aerial export](https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?bbox=-110.6628624%2C43.6919304%2C-110.6571376%2C43.6960696&bboxSR=4326&imageSR=3857&size=768%2C768&format=jpg&f=image) is stored unchanged as `combat-aerial.jpg`.
- The [USGS 3DEP elevation export](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?bbox=-110.6628624%2C43.6919304%2C-110.6571376%2C43.6960696&bboxSR=4326&imageSR=3857&size=161%2C161&format=tiff&f=image&pixelType=F32&compression=NONE&interpolation=RSP_BilinearInterpolation) supplies 161 × 161 heights. Each unsigned byte in `combat-elevation.bin` stores the nearest 4 cm step above 2028 m in row-major order. The renderer subtracts the centre height and interpolates between neighbouring samples. Quantisation precision does not indicate survey accuracy.

Both files ship with the web app. The detailed scene uses WebGL 2. If the browser cannot initialise it, the software renderer shows simplified vehicle models with the same positions, actions and scores. Select a vehicle to centre the zoom, or use **Retry 3D** to try hardware rendering again. Neither renderer makes external requests.
