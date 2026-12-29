# Minecraft-mini

**▶ [Play now](https://father-son-gameshop.github.io/minecraft-mini/)** Online, your world is saved in your own browser.

*A game from [Father & Son Game Shop](https://github.com/father-son-gameshop).*

A small single-player voxel game in the browser, built with TypeScript, [three.js](https://threejs.org/) and Vite.
Explore a generated world, mine and build, and watch out for hostile neighbours.

![A house in the forest, with people nearby and the hotbar of blocks](docs/images/house.png)

## Features

- Generated block world with a house near the start
- Break and place blocks, including glass, stairs, doors and torches that light up; obsidian takes longer to break
- Inventory hotbar and crafting
- People (some hostile) and animals; melee and bow combat, health and respawn
- Day and night cycle
- Server-side save while the dev server runs, and a Reset World button

## Controls

| Input | Action |
|---|---|
| W A S D | Move |
| Space | Jump |
| Mouse | Look (click to capture the mouse) |
| Left mouse | Attack, or break a block (hold for obsidian) |
| Right mouse | Place a block, open or close a door, or shoot with the bow |
| 1 to 9 | Pick a hotbar slot (or click any slot) |
| C | Crafting panel |
| P | Pause / resume (the game also pauses when you stop moving) |

## How to run

Needs Node.js.

```
npm install
npm run dev    # then open the address Vite prints
npm test       # unit tests (Vitest)
```
