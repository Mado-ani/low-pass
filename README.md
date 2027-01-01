# Low Pass

Arcade canyon flying in the browser. Three.js, TypeScript and Vite. No image, model or audio files.

## Run it

Needs Node 20.19 or later.

    npm install
    npm run dev

`--host` is on, so you can open the printed network address on a phone.

## Two players

**Same Wi-Fi or phone hotspot:** on a computer, run

    npm install
    npm run lan

and open the address it prints on both phones. After the install no internet is needed.
If a phone cannot connect, allow Node through the computer's firewall for private networks.

**Inside Claude:** the page build uses the artifact's live room, over the internet.

**Anywhere, with just a link:** put the project on a web host that runs Node and supports WebSockets.

- Build command: `npm ci --include=dev && npm run build:online`
- Start command: `npm start`

`render.yaml` holds these settings for Render. Open the site, tap Race a friend, then Send race
link. Each link is its own race for two, and its five-digit code can be typed in instead. The host must run a single instance, because
races live in its memory.

Portal builds hide the button.

The player who joined first picks **Race** (canyon) or **Dogfight** (open country). Rules are in the
`RACE` and `FIGHT` blocks of `src/duel.ts`. Each jet is simulated on its own player's
device, and the device being shot at decides whether a missile hit.

## Build for a portal

| Command | Output | Ads |
|---|---|---|
| `npm run build:web` | `dist/web` | none |
| `npm run build:crazygames` | `dist/crazygames` | CrazyGames SDK v3 |
| `npm run build:poki` | `dist/poki` | Poki SDK v2 |

Zip the contents of the folder and upload it. If the SDK fails to load, the game runs without ads.
The portal builds have not been run inside either portal's test tool yet. Do that before submitting.

## Where things are

| File | What it holds |
|---|---|
| `src/main.ts` | Flight model, scoring, camera, HUD, screens. Start with the `TUNE` block |
| `src/world.ts` | Terrain, river, sky. `pathX` sets the canyon's bends, `canyonWidth` its width |
| `src/land.ts` | Dogfight country: city, villages, farms, roads, river, mountains |
| `src/course.ts` | Gates, bridges, arches, river stacks and their collision |
| `src/jets.ts` | The four jets: shape, speed, turn rate, price, paint |
| `src/audio.ts` | Synthesised engine, wind, boom and chimes |
| `src/fx.ts` | Particles, wingtip vapour, Mach cone |
| `src/input.ts` | Keyboard, mouse aim, touch stick |
| `src/duel.ts` | Two-player race: pairing, rival jet, missiles |
| `src/instruments.ts` | Rear-view mirror and map |
| `src/link.ts` | The two ways to connect players |
| `src/portal.ts` | CrazyGames and Poki adapters |

## Testing the course

In the browser console, `lowpass.auto = true` and then `lowpass.begin()` makes the autopilot fly a scored run.
