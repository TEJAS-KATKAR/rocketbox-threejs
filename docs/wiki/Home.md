# rocketbox-threejs

The [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) avatars, converted to optimised glTF for three.js, with a small loader for face shapes, animation and levels of detail. [Live demo](https://ch-bas.github.io/rocketbox-threejs/).

![Rocketbox avatars posed with the converted clips](https://raw.githubusercontent.com/ch-bas/rocketbox-threejs/main/docs/images/hero.webp)

<p align="center">
  <a href="https://ch-bas.github.io/rocketbox-threejs/"><img src="https://raw.githubusercontent.com/ch-bas/rocketbox-threejs/main/docs/demo/gallery-desktop.jpg" alt="The demo's gallery" width="400"></a>
  <a href="https://ch-bas.github.io/rocketbox-threejs/"><img src="https://raw.githubusercontent.com/ch-bas/rocketbox-threejs/main/docs/demo/viewer-desktop.jpg" alt="The demo's viewer" width="400"></a>
</p>

## What it is

Microsoft Rocketbox is a library of 115 rigged, MIT-licensed human avatars with facial blendshapes, made for research and VR. The upstream repository is archived. Its sources are 3ds Max FBX files and uncompressed TGA textures, 10.24 GB in all (GB of 2^30 bytes), and one avatar's sources run from 37 MB to 230 MB.

This project does three things:

- **A conversion pipeline** (Blender, then glTF-Transform) that turns each avatar into small `.glb` files: 1.12 MB on average at the default `mid` level and 0.51 MB at `low`, measured on all 115 avatars (MB of 2^20 bytes).
- **Shared animation clips**: 25 clips (idles, walks, sitting, gestures, everyday actions) converted for both Rocketbox skeletons.
- **A loader library**, `rocketbox-threejs` (TypeScript, no dependencies beyond three.js), that loads an avatar by name, sets face shapes by name, plays clips with crossfades and in-place walking, fits clips to each body, switches detail levels by distance and frees shared GPU resources safely.

The files are plain glTF. They load with three.js's own `GLTFLoader` plus `MeshoptDecoder`; the loader library is a convenience, not a requirement.

## Who it is for

three.js developers who need people in a scene: architecture walkthroughs, games, simulations, VR and research prototypes, face-tracking and lip-sync demos. Some familiarity with `GLTFLoader`, `SkinnedMesh` and `AnimationMixer` helps.

## Status

Phases 1, 2 and 3 are done: all 115 avatars convert, 0 fail, in four levels (`high`, `mid`, `low`, `full`); 25 shared animation clips play on every avatar, from one file per skeleton (1.32 MB female, 1.46 MB male); and the loader library is written and tested. The files are packaged as one zip per level plus an animations zip in the GitHub release `v0.1.0` on the [releases page](https://github.com/ch-bas/rocketbox-threejs/releases), and the loader is on npm as `rocketbox-threejs`. See [[Roadmap]].

## Where to go next

| If you want to… | Read |
| --- | --- |
| Put an avatar in a scene | [[Getting started]] |
| Start from working code: plain HTML, Vite, React Three Fiber, face tracking | [examples/](https://github.com/ch-bas/rocketbox-threejs/tree/main/examples) |
| See which avatars exist and how they are named | [[The avatar library]] |
| Pick between `high`, `mid`, `low` and `full` | [[Levels of detail and file sizes]] |
| Drive the face: expressions, lip sync, face tracking | [Face shapes](Face-shapes) |
| Play the shared clips, or your own, on the Biped skeleton | [[Rig and animation]] |
| Understand what the pipeline does to the FBX files | [[How the conversion works]] |
| Fix hair sorting, colours, shadows, crowd performance | [[Materials and rendering tips]] |
| Build the `.glb` files yourself | [[Building from source]] |
| Licence, hosting, React Three Fiber, KTX2 | [[FAQ]] |

The API reference lives in the repository: [docs/api.md](https://github.com/ch-bas/rocketbox-threejs/blob/main/docs/api.md).
