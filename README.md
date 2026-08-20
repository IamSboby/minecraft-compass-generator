# Minecraft Compass Generator

## Overview

Minecraft Compass Generator is a dependency-free browser tool for studying two compass rendering systems: the legacy procedural rasterizer and a discrete 32-frame renderer. It supports both `Angle → Compass` generation and `Compass → Angle` texture matching, runs directly from `index.html`, and exports native 16×16 PNG files.

**Live Demo:** https://iamsboby.github.io/minecraft-compass-generator/

## Features

- Real-time numeric and slider-based angle input
- Legacy procedural rendering over the original historical 16×16 compass base texture
- Runtime discovery of all 104 signatures produced by the literal rasterizer
- Refined angular boundaries, including intervals that cross 360° → 0°
- A prebuilt collection of 32 immutable direction frames
- Exact and approximate reverse texture matching with an independent Procedural/Pre-rendered selector
- Automatic reverse lookup from a PNG or the current compass
- PNG import, nearest-neighbor conversion, and 16×16 PNG export
- Side-by-side rendering comparison
- Pixel grid, coordinate overlay, and generated-point diagnostics
- Shareable `angle` and `mode` URL parameters
- Responsive desktop, tablet, and mobile layout

## Rendering Modes

| Feature | Procedural | Pre-rendered |
|---|---|---|
| Rendering | Generated from angle | Selects a prepared frame |
| Direction input | Continuous | Continuous, then quantized |
| Visual outputs | 104 calculated signatures | 32 indexed frames |
| Direction spacing | Variable raster ranges | 11.25° |
| Texture resolution | 16×16 | 16×16 |

### Procedural Rendering

Procedural mode starts with the original historical 16×16 compass base texture, then evaluates the needle equations for the requested direction and writes the resulting red and grey pixels over that unchanged base. The browser calculates the signature of every sampled result, groups identical 256-pixel signatures, and refines each transition with binary search.

### Pre-rendered Rendering

Pre-rendered mode prepares exactly 32 frames during initialization. After that collection exists, input changes only quantize the direction and select an existing frame; they do not redraw the needle. This models the architectural distinction between continuous rasterization and indexed compass assets.

## Angle to Compass

Enter any finite angle, including negative values and values above 360°. Rendering normalizes the value into `[0°, 360°)` while retaining the requested value in the interface and URL. Fine and coarse adjustment buttons cover ±0.1°, ±1°, and ±10°.

The current view reports the requested and normalized directions, radians, selected texture or frame, rendered representative direction, valid range, and colored-pixel counts. **Download PNG** exports the exact internal 16×16 canvas without display scaling.

## Compass to Angle

The reverse lookup accepts an exact 16×16 PNG or reuses the compass currently shown above. There is no drawing step: selecting either source starts matching automatically. Larger or smaller PNG files trigger a warning and an explicit nearest-neighbor conversion option.

Its own selector chooses the comparison system independently from the forward generator. Procedural lookup compares against the calculated unique-texture database and reports every separated angular interval belonging to an exact signature. Pre-rendered lookup compares only against the prepared 32-frame collection.

## Procedural Algorithm

The rasterizer uses these constants:

```text
NX = 8.5
NY = 7.5
SCALE_X = 0.3
SCALE_Y = 0.15
```

For an angle in radians, `sin(angle)` and `cos(angle)` form the direction components. A short grey crosspiece is plotted for indices −4 through 4. The main needle is plotted for indices −8 through 16, with the negative half grey and the non-negative half red.

Coordinate conversion uses truncation toward zero, matching Python `int()` for these floating-point values. JavaScript therefore uses `Math.trunc()` and never substitutes `Math.floor()`.

Because the calculated points are written to integer coordinates on a 16×16 raster, many nearby angles produce identical pixels. The application samples the full circle at 0.01° increments, compares all 256-pixel signatures, refines every observed transition, and verifies that the literal equations contain **104 distinct signatures**.

The historical reference animation linked by the Minecraft Wiki contains 102 unique sprites, which is the count commonly quoted by the documentation. A direct exhaustive evaluation of the published equations produces two additional stable signatures. They occur around 68.27°–69.63° and 128.69°–128.94° and are absent from that reference animation. This project reports the calculated result instead of discarding valid rasterizations to force the documented count.

## 32-Frame Compass System

The frame renderer divides a complete turn into 32 directions:

```text
360° / 32 = 11.25° per frame
```

Its pipeline is deliberately different:

```text
Procedural:  angle → calculate pixels
Pre-rendered: angle → quantize direction → select prepared frame
```

The prepared frames are indexed from 0 through 31. Each card in the frame atlas shows its central direction and selection interval.

## Angular Quantization

Angles are normalized with:

```javascript
((angle % 360) + 360) % 360
```

Nearest-frame selection offsets the normalized direction by half a frame before division:

```javascript
Math.floor((angle + 5.625) / 11.25) % 32
```

Consequently, each selection boundary lies 5.625° from its frame center. Frame 0 owns the wraparound interval from 354.375° through 5.625°.

## Texture Matching

Each texture is represented by an ordered signature of 256 packed RGBA pixels. Exact matching uses signature lookup. Approximate matching uses Hamming distance:

```text
distance = number of pixel positions with different RGBA values
```

When no exact entry exists, the interface lists the five closest textures or frames, their representative directions, and their pixel differences.

## Project Structure

```text
.
├── index.html   # Accessible application structure
├── style.css    # Responsive pixel-art presentation
├── assets/
│   └── legacy-compass-base.png # Original historical 16×16 base texture
├── script.js    # Rendering, databases, matching, and PNG tools
├── README.md    # Technical and usage documentation
└── .gitignore   # Local operating-system and log files
```

## Running Locally

Open `index.html` in a modern browser. No installation, build command, package manager, local server, or network connection is required.

Optional URL parameters restore a particular view:

```text
index.html?angle=127.36&mode=procedural
index.html?angle=127.36&mode=pre-rendered
```

## GitHub Pages

The project uses only relative static assets and is compatible with GitHub Pages project hosting. The published site serves the `main` branch from the repository root.

## Validation

The startup checks cover the calculated procedural count, frame count, nearest-frame boundaries, truncation behavior, and representative inputs including 0°, 90°, 180°, 270°, 359.99°, 360°, negative angles, values above 360°, and decimal angles. Browser testing additionally covers mode switching, URL restoration, both galleries, automatic reverse matching, independent lookup-system selection, import/export, responsive layout, and console errors.

## References

- [Minecraft Wiki — Compass](https://minecraft.wiki/w/Compass)
- [Minecraft Wiki — Procedural animated texture generation](https://minecraft.wiki/w/Procedural_animated_texture_generation)
- [Minecraft Wiki — Procedural animated texture generation / Compasses](https://minecraft.wiki/w/Procedural_animated_texture_generation/Compasses)
- [Processed Minecraft asset history — misode/mcmeta](https://github.com/misode/mcmeta)

Minecraft is a trademark of Microsoft. This independent technical viewer is not affiliated with or endorsed by Mojang Studios or Microsoft.
