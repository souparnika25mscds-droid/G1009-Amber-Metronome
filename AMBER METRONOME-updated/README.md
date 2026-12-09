# G1009: AMBER METRONOME

A 2D HTML5 Canvas and JavaScript platformer-puzzle game set inside a mysterious fossilized amber cavern filled with glowing golden resin, ancient clockwork pendulums, petrified trees, trapped prehistoric insects, animated underground water, and magical amber crystals.

## Project Structure

- `index.html` — Game viewport, HUD, and all 8 screen overlays (Main Menu, Level Select, Instructions, Gameplay, Pause, Level Complete, Game Over, Final Victory).
- `style.css` — Responsive 16:9 desktop layout with dark cavern & golden amber styling.
- `game.js` — `requestAnimationFrame` loop, Web Audio procedural sound engine, particle system, cavern renderer, 5 handcrafted levels, and reusable `Player`, `Platform`, `Pendulum`, `Weight`, `PressurePlate`, `Water`, `Obstacle`, `Crystal`, and `MetronomeGoal` classes.
- `assets/` — Custom SVG emblems and icons (`amber-crystal.svg`, `fossil-insect.svg`, `metronome-emblem.svg`).

## Controls

- **Move Left / Right:** `A` / `D` or `←` / `→`
- **Jump:** `W` or `↑`
- **Slide Pendulum Weight Left / Right:** `Q` / `E`
- **Move Weight Toward Center (Faster Tempo):** `S` or `↓`
- **Confirm Rhythm:** `Space`
- **Mouse Drag:** Click and drag pendulum weights directly on the canvas
- **Switch Active Node:** `Tab` or `1`–`4`
- **Pause:** `P` or `Esc`
- **Restart Chamber:** `R`
- **Toggle Audio:** `M`

## Levels

1. **1. Amber Awakening** — Two-node metronome tutorial, slow platforms, low water, no drips.
2. **2. Fossil Rhythm** — Two nodes, differing platform speeds, 10s rising water, submergeable lower lever, basic resin drips.
3. **3. Submerged Mechanism** — Three-node metronome, shifting tempos, rising/falling paths, water management, resin drips.
4. **4. Resin Storm** — Multi-node mechanisms, faster cadence shifts, hardening resin drips, narrow ledges, 3 lives & 95s timer.
5. **5. Amber Heart Challenge** — Four-node pendulum system, rapidly shifting tempos, 10s rising water, hardening resin, and Final Victory.

## Running Locally

Open `index.html` in a modern browser, or serve the folder with any static HTTP server:

```bash
python -m http.server 8080
```

Then visit `http://localhost:8080`.
