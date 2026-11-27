# Animates AR – page 15 demo

Web AR demo: point a phone at page 15 of *The House That Hope Built* and Bam Bam climbs out of a hole in the page, waves and talks.

- Static site, no build step. Deploy the repo root to Vercel (HTTPS is required for the camera).
- Image tracking: MindAR 1.2.5 (`vendor/mindar`), rendering: three.js r160 (`vendor/three`).
- `assets/page15.mind` – compiled image target for page 15.
- `assets/bambam.glb` – panda model with `idle`, `climb`, `wave`, `talk` animations (Mixamo).
- `assets/voice.mp3` – voiceover.
- Tuning values (size, position on the page, timings) are in `CFG` at the top of `app.js`.
