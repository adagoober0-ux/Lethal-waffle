# Lethal Ape

Original browser game: scavenge scrap in a dark arena with an ape monster hunting by sound.
All models, sounds and maps are procedural. No assets from Gorilla Tag or Lethal Company.

## Run locally
    node server.js
    # open http://localhost:3000  (needs Node 18+, no npm install)

## Deploy a public server (Render, free tier works)
1. Push this folder to a GitHub repo.
2. Render: New > Web Service > pick the repo.
3. Runtime: Node. Build command: (leave empty). Start command: `node server.js`.
4. Deploy. Share the https URL. WebSockets and HTTPS (required for VR) work out of the box.
Fly.io / Railway / any VPS work too: just run `node server.js` and set PORT.

## Controls
- Desktop: WASD, mouse (click to lock), Space jump, Shift sprint, E grab/deliver.
- Phone: left side drag = move, right side drag = look, JUMP / GRAB / RUN buttons.
- VR (Quest browser etc.): open the URL, press "Enter VR". Move only with your hands (no thumbstick walking); right stick snap-turns,
  trigger grabs/delivers. Gorilla-style locomotion: push against the ground or walls with your hands, let go to launch, climb by pulling down on walls and boxes.
  Squeeze the grip next to scrap to hold it in that hand; release the grip mid-swing to throw it. Scrap thrown onto the green pad counts as delivered.

## Rules
First launch starts the tutorial. Online: bring scrap to the green pad to hit the quota.
The monster hears you within 13m, or 32m if you sprint. Standing above 3.4m keeps you out of reach.

## Known limits
- Player positions are client-trusted (no anti-cheat).
- Rooms are in server memory; restarting the server ends all rooms.
- Not tested on a real headset or phone; only the server and syntax were tested here.

## Playing in VR (Quest etc.)
WebXR needs HTTPS (or localhost). Two easy ways:
1. Deploy to Render (steps above), open the https URL in the Quest Browser, press "Enter VR" at the bottom.
2. USB test: enable developer mode, run `node server.js` on your PC, then `adb reverse tcp:3000 tcp:3000`
   and open http://localhost:3000 in the Quest Browser.
