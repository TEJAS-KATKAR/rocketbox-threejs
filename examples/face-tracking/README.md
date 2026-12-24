# Face tracking with MediaPipe

Drives an avatar's face from a webcam with [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker), which reports the 52 ARKit blendshapes (51 of them, without `tongueOut`) and a head transform. `blendshapes.js` maps every MediaPipe name to the avatar's `AK_…` shape in a table written out in full; `main.js` smooths the scores and turns the head bone.

No build step: three.js comes from a CDN through an import map, and MediaPipe (`@mediapipe/tasks-vision` 1.4.0) from jsDelivr, loaded only when the camera starts.

![Screenshot (fake input)](screenshot.jpg)

## Privacy

The camera starts only when you press **Start camera**. The video stays on the device: MediaPipe runs in the page (WebAssembly and WebGL), and no frame is uploaded or stored. Starting the camera downloads MediaPipe's code from jsDelivr and its face model from Google's storage (`storage.googleapis.com/mediapipe-models/…`); those requests carry no video.

MediaPipe itself also sends a usage log to Google (`POST https://odml.pa.googleapis.com/v1/log`): about once a minute while the camera runs, and once more when you stop it. In two runs (8 s and 150 s, headless Chromium 160 on macOS with its fake camera device) the body was roughly 100 to 200 bytes. It held MediaPipe's version (`1.4.0`), the platform (macOS, web), the task and its running mode, timings and frame counts, and no image, face landmarks or blendshape scores. The fake camera shows no face, so the runs alone could not prove that last part: the code of the MediaPipe 1.4.0 bundle does, since it builds the message from those counters and timings only. `@mediapipe/tasks-vision` 1.4.0 has no option to turn the log off. Google describes these metrics in [MediaPipe's privacy notice](https://developers.google.com/edge/mediapipe/solutions/privacy).

## Try it without a camera

**Try without a camera** (or `?fake` on the URL) feeds sine-wave blendshapes and a swaying head through the same mapping and smoothing, in MediaPipe's output shape.

## Run it

```
face-tracking/
  index.html  main.js  blendshapes.js  framing.js
  avatars/Male_Adult_01.mid.glb
```

From this folder, fetch the avatar from the project site and serve the page:

```bash
node ../fetch-avatars.mjs face-tracking
npx serve .        # any static server; the camera needs localhost or https
```

Or skip the download and add `?base=https://ch-bas.github.io/rocketbox-threejs/` to the page URL. Other `?base=<url>` values load the files from another origin (cross-origin requests need `Access-Control-Allow-Origin: *`).

## Check it

From the repository root, with Chromium installed for Playwright:

```bash
node --test examples/face-tracking/framing.test.mjs
FACE_AVATAR=/path/to/Male_Adult_01.mid.glb node examples/face-tracking/smoke.mjs
```

You can omit `FACE_AVATAR` if the avatar is in `out/`. The check runs the camera start, stop, and source switching with Chromium's fake camera and a local tracker stub. It doesn't use a webcam or send frames anywhere.

## Notes

- **Mirror** (on by default) swaps `Left` and `Right` and flips the head's turn and tilt, so the avatar moves like your reflection. Off, it moves like a person facing you.
- Face shapes do not turn the head: the head transform goes on the `Bip01 Head` bone (`Bip01_Head` after GLTFLoader), as a world-space turn expressed in the bone's own frame, limited to about 50°.
- The scores are smoothed exponentially; raw tracker output twitches.
- A real camera is still needed to check MediaPipe detection quality; the smoke test verifies the camera controls headlessly.
