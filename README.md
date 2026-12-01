# ApexELS32 v1.2

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-GTA%20V%20%7C%20LSPDFR-1f6feb.svg)](#features)
[![Runtime](https://img.shields.io/badge/RPH-net48%20x64-2ea043.svg)](#requirements)
[![Author](https://img.shields.io/badge/Author-Pherem%20Sicario-f0883e.svg)](#license--credits)

**Universal ELS (`extra_1`–`extra_9`) + 32-Siren DLS Engine** for GTA V LSPDFR, built with bundled 3D `.wav` sirens, first-person cabin muffling, dual HUD themes, smart AI fleet sync, and zero-dependency panic integration.

> **Installation & Setup:** See **[INSTALL_GUIDE.md](INSTALL_GUIDE.md)** for full installation steps, legacy ELS/DLS cleanup, and optional mod integrations.

---

## Requirements

* **[RAGE Plugin Hook (RPH)](https://ragepluginhook.net/Downloads.aspx)** — Installed in `Grand Theft Auto V/`.
* **[RAGENativeUI](https://github.com/alexguirre/RAGENativeUI/releases)** — Place `RAGENativeUI.dll` in your `Grand Theft Auto V/` root folder (required for the `F9` Studio menu).
* **Optional Supported Plugins:** [LSPDFR](https://www.lcpdfr.com/downloads/gta5mods/g17media/7792-lspd-first-response/), [GrammarPolice](https://www.lcpdfr.com/downloads/gta5mods/scripts/28003-grammar-police/), [Ultimate Backup](https://www.bejoijo.com/post/ultimate-backup), [Policing Redefined](https://www.lcpdfr.com/downloads/gta5mods/scripts/46559-policing-redefined/), and [Callout Interface](https://www.lcpdfr.com/downloads/gta5mods/scripts/37164-callout-interface/) (all detected automatically via runtime reflection with zero `.dll` reference errors if omitted).

---

## Features

* **Universal ELS + 32-Siren DLS Engine:** Auto-detects cruisers with `siren1`–`siren32` bones or classic `extra_1`–`extra_9` meshes (`SECL` traffic advisor, `WRNL` warning/grille, `PRML` primary bar), with damage-safe extra toggling (`ExtraRepairPatch`) and optional `.xml` VCF support.
* **3D Street & Wall Light Bounce:** Projects dynamic red, blue, and amber environmental light onto roads and walls when ELS extras flash.
* **Bundled & Custom 3D `.WAV` Audio:** Ships with `wail.wav`, `yelp.wav`, `priority.wav`, `airhorn.wav`, and `panic.wav` in `Config/Sirens/Default/`, featuring distance falloff, stereo panning, Doppler shift, and first-person cabin muffling when windows are intact.
* **Dual HUD Themes & Live 8-LED Strip (`F9`):** Switch live between **ModernApex** and **ClassicElsPanel** (`LSTG / SECL / WRNL / PRML`), resize/reposition the box, and tune per-channel masks, colors, and BPMs.
* **Smart AI Sync & Zero-Lib LSPDFR Hooks:** Syncs nearby AI cruisers' stages, tones, scene park-kill, and automatic traffic-stop / pursuit stages, plus Code 99 panic hooks for Policing Redefined, Ultimate Backup, GrammarPolice, and CalloutInterface.

---

## Quick Controls

| Key / Input | Action |
| :--- | :--- |
| `J` / `D-Pad Left` | Cycle lighting stage up (`0 -> 1 -> 2 -> 3`) |
| `K` | Cycle lighting stage down |
| `G` / `D-Pad Down` | Mute / unmute siren audio |
| `1` / `2` / `3` | Select Wail / Yelp / Priority tone |
| `4` | Toggle Dual Siren mode |
| `Hold T` | Momentary Manual Wail while muted |
| `Hold Y` / `Hold L3` | Airhorn (`Tap L3` cycles tone) |
| `;` | Toggle Cruise Lights (`CRS`) |
| `U` | Cycle Traffic Advisor direction (`Center-Out`, `Left`, `Right`, `Warn Split`, `Off`) |
| `]` / `[` | Toggle Takedowns (`TKDN`) / Alley Lights (`ALLY`) |
| `Shift + Backspace` | Trigger / clear Code 99 Panic |
| `F9` | Open ApexELS32 Studio Menu |

---

## License & Credits

* **Author:** Pherem Sicario
* **License:** Released under the [MIT License](LICENSE).
