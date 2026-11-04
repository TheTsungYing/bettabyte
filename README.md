# BettaByte

English | [繁體中文](README.zh-TW.md)

**BettaByte** (中文名：數位鬥魚) is an animated desktop wallpaper for Windows. It runs as a web wallpaper in [Lively Wallpaper](https://www.rocksdanister.com/lively/) and shows a 3D aquarium (Three.js / WebGL) with one autonomous betta fish. The fish has senses, moods and habits, and it slowly adapts to how you treat it. Realism comes from animation, natural motion and betta-specific habits, not from heavy machine learning: behaviour is built from interpretable mechanisms (utility scoring, needs and moods, steering behaviours), and "learning" is just trust, habituation, time-of-day and place memory.

![The betta swimming in open water by day](docs/images/day.jpg)

| Dusk | Night |
| --- | --- |
| ![At dusk the light turns warm gold and the fish settles among the leaves](docs/images/dusk.jpg) | ![At night the fish sleeps in the Anubias under faint blue moonlight](docs/images/night.jpg) |

## Status

All six phases of the [roadmap](docs/roadmap.md) are done (`v0.5.0`): the fish swims, senses, decides, keeps betta habits and slowly learns how you treat it, in an aquarium with caustics, light shafts, drifting specks and an Anubias tied to driftwood.

## Features

- Shader-driven swimming with burst-and-glide motion, and long fins that trail, ripple and overshoot
- Light from the surface: caustics on the sand, plants and fish, soft light shafts and drifting specks; warm gold at dawn and dusk, faint blue moonlight at night
- Senses: a field of view with a rear blind spot, a lateral line (the fish is startled by fast mouse movement behind it), and a memory of where the cursor was last seen
- Needs and moods: hunger, energy, fear, curiosity and trust, plus a day/night cycle and sleep
- Betta habits: surfacing for air, resting on leaves, flaring at its reflection, building bubble nests, and a begging dance at feeding time
- Interaction: the fish can follow, investigate or flee the cursor; click the water surface to feed it, or tap the glass
- A personality that adapts over days: trust, habituation, and learning your feeding times and favourite spots
- Lightweight: a 10 Hz AI tick, an adaptive frame rate (20/30/60 fps), and automatic pausing while a fullscreen app is running

## Getting started (development)

Requirements: Node.js 22+.

```bash
npm install
npm run dev
```

The Vite dev server starts at <http://localhost:5173>.

## Using with Lively Wallpaper

Requirements: Windows 10/11 and [Lively Wallpaper](https://www.rocksdanister.com/lively/).

- **Develop live:** while `npm run dev` is running, add a wallpaper in Lively from the URL `http://localhost:5173`. Code changes hot-reload on your desktop.
- **Install a build:** run `npm run package`, then drag `release/bettabyte-<version>.zip` into Lively.

Settings exposed in Lively: a Feed button, click interaction on/off, day and night (light timer with lights-on/off hours, or follow the sun in Taiwan), fps cap (20/30/60), render scale, and a debug overlay.

### Let the fish remember you

The fish learns how you treat it over days: trust, your feeding times, its favourite spots, its bubble nest. By default Lively wipes a web wallpaper's storage every time the wallpaper starts, so the fish would meet you as a stranger after every restart. To keep its memory:

1. Open Lively's **Settings > Wallpaper > Web browser** and turn on **Disk cache**.
2. Apply BettaByte again (restarting Lively is not needed).

Without it the fish still learns, but only until the wallpaper restarts. Its inborn nature stays the same either way.

### Updating without losing your fish

Lively keeps a wallpaper's data with the folder it is installed in. Importing a new zip creates a new folder, which means a new fish with no memory. To update, copy the new build (`dist/` plus `lively/*.json` and `lively/thumbnail.jpg`) over the files in the existing wallpaper folder under `%LOCALAPPDATA%\Lively Wallpaper\Library\wallpapers\`, then apply the wallpaper again. If the settings changed (new entries in `LivelyProperties.json`), first delete the wallpaper's copy under `Library\SaveData\wpdata\` so Lively picks up the new file.

The library card shows the bundled thumbnail. Avoid **Edit** on the card: it replaces the thumbnail with a screenshot of the moment.

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Start the Vite dev server (http://localhost:5173) |
| `npm run build` | Typecheck, then build to `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm test` | Run the Vitest suite once |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run lint` | Lint and check formatting with Biome |
| `npm run lint:fix` | Apply Biome's automatic fixes |
| `npm run typecheck` | Run the TypeScript compiler without emitting files |
| `npm run package` | Build, then zip to `release/bettabyte-<version>.zip` |

## Project structure

```
src/sim/       pure TypeScript simulation (senses, needs, decisions, learning) — no Three.js, no DOM
src/render/    Three.js rendering — reads sim state only
src/platform/  Lively bridge, input, loop, pause detection, storage
src/debug/     debug overlay
lively/        Lively metadata (LivelyInfo.json, LivelyProperties.json)
docs/          vision, roadmap, ADRs, pitfalls, plans (Traditional Chinese)
GLOSSARY.md    domain language shared by docs and code (Traditional Chinese)
AGENTS.md      instructions for AI coding agents (CLAUDE.md imports it)
```

The tech stack is TypeScript (strict), Three.js, Vite, Vitest, Biome and simplex-noise, with no UI framework.

## Documentation

- [`docs/vision.md`](docs/vision.md): what BettaByte is and what it is not
- [`docs/roadmap.md`](docs/roadmap.md): the phased plan
- [`docs/adr/`](docs/adr/): architecture decision records
- [`AGENTS.md`](AGENTS.md): conventions and rules for AI coding agents

The documents under `docs/` are written in Traditional Chinese.

## Contributing

Commits follow [Conventional Commits](https://www.conventionalcommits.org/), for example `feat(sim): add lateral-line startle`. Valid scopes are `sim`, `render`, `platform`, `debug`, `docs` and `build`.

## License

[MIT](LICENSE) © 2026 TsungYing
