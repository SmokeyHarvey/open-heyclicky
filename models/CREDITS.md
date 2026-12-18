# Model library credits

The 16 free 3D models in this folder. Each is a US Government work with no copyright, or is marked public domain / CC0 1.0 by its author. None of them needs attribution; the credits are kept as a record and for a credits screen.

All files were downloaded from their original public sources on 2026-12-15 and checked to be binary glTF 2.0 (`.glb`) with nothing outside the file.

| name | title | author / source | licence | original | changes |
|---|---|---|---|---|---|
| astronaut | Astronaut | NASA 3D Resources | US Government work, no copyright (NASA media guidelines) | https://github.com/nasa/NASA-3D-Resources/tree/master/3D%20Models/Astronaut | none (already Draco compressed by NASA) |
| space_shuttle | Space Shuttle (D) | NASA 3D Resources | as above | https://github.com/nasa/NASA-3D-Resources/tree/master/3D%20Models/Space%20Shuttle%20(D) | none (already Draco compressed by NASA) |
| saturn_v | Saturn V | NASA 3D Resources | as above | https://github.com/nasa/NASA-3D-Resources/tree/master/3D%20Models/Saturn%20V | none |
| satellite | Landsat 8 | NASA 3D Resources | as above | https://github.com/nasa/NASA-3D-Resources/tree/master/3D%20Models/Landsat%208 | none (already Draco compressed by NASA) |
| earth | Earth with Clouds 3D Model | NASA Science | US Government work, no copyright (NASA media guidelines) | https://science.nasa.gov/resource/earth-with-clouds-3d-model/ | textures resized from 4096x3072 to 2048x1536 and the colour map stored as JPEG (quality 88) with glTF-Transform, to bring the file from 18.9 MB to 1.6 MB; geometry unchanged |
| heart | Human Heart 3d Model (3DPX-022787) | Sourav Pan, provided by Biology Notes Online, via NIH 3D | Public Domain / CC0 1.0 (as marked by the uploader) | https://3d.nih.gov/entries/3DPX-022787 | none (the uploader's own GLB) |
| person | Man | Quaternius, via Poly Pizza | CC0 1.0 | https://poly.pizza/m/HMnuH5geEG | none |
| car | Car | Quaternius, via Poly Pizza | CC0 1.0 | https://poly.pizza/m/Cz6yDaUcM9 | none |
| helicopter | Helicopter | kazuma, via Poly Pizza | CC0 1.0 | https://poly.pizza/m/EQJ2MECUbx | none |
| ship | Cruise Ship | Quaternius, via Poly Pizza | CC0 1.0 | https://poly.pizza/m/yq9EKmEmfC | none |
| dog | Shiba Inu | Quaternius, via Poly Pizza | CC0 1.0 | https://poly.pizza/m/y4wdQpg767 | none |
| cat | Cat | Quaternius, via Poly Pizza | CC0 1.0 | https://poly.pizza/m/qKICY6xla2 | none |
| horse | Horse | Quaternius, via Poly Pizza | CC0 1.0 | https://poly.pizza/m/qvTrSG9pZF | none |
| bird | Bird | Quaternius, via Poly Pizza | CC0 1.0 | https://poly.pizza/m/gYYC0gYMnw | none |
| shark | Shark | Quaternius, via Poly Pizza | CC0 1.0 | https://poly.pizza/m/YYsK3gRCBZ | none |
| tree | Tree | Quaternius, via Poly Pizza | CC0 1.0 | https://poly.pizza/m/qZtx0AHhcy | none |

Some files use Draco mesh compression (`KHR_draco_mesh_compression`) or WebP textures (`EXT_texture_webp`), as their sources published them. Load them with three.js's `GLTFLoader` and a `DRACOLoader`.

## No endorsement

NASA, NIH and the Smithsonian do not endorse this project. Their names appear here only to credit the source of a model, and their logos and insignia are not used.
