# Animates AR – page 15 demo

Web AR demo with two triggers:
- Page 15 of *The House That Hope Built*: the panda climbs out of a hole in the page, waves and talks.
- Alpha Taxis beer mat: Ged (from the Liverpool-Gang game) climbs out and dances.

- Static site, no build step. Deploy the repo root to Vercel (HTTPS is required for the camera).
- Image tracking: MindAR 1.2.5 (`vendor/mindar`), rendering: three.js r160 (`vendor/three`).
- `assets/targets.mind` – compiled image targets (0 = page 15, 1 = beer mat).
- `assets/bambam.glb` – panda model with `idle`, `climb`, `wave`, `talk` animations (Mixamo).
- `assets/voice.mp3` – voiceover.
- `assets/ged.glb`, `ged_dance.json` – copied from Liverpool-Gang; `ged_climb.json` – the panda's climb retargeted onto Ged.
- Per-character tuning (size, position, hole, sequence) is in `CHARACTERS` at the top of `app.js`.
