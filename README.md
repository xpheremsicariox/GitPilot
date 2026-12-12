<p align="center"><img src="assets/apex-banner.svg" alt="GitPilot — Created by Pherem Sicario" width="100%"></p>

# GitPilot

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Architecture](https://img.shields.io/badge/Architecture-100%25%20Client--Side-1f6feb.svg)](#security--privacy)
[![Storage](https://img.shields.io/badge/Auth-RAM--Only%20%7C%20Zero%20Backend-2ea043.svg)](#security--privacy)
[![PWA](https://img.shields.io/badge/Mobile-Installable%20PWA-f0883e.svg)](#quick-start)

**GitPilot** is a lightweight, mobile-first, open-source GitHub client and build staging suite designed to manage repositories, stage folders/archives, monitor GitHub Actions, and download compiled build artifacts directly from a smartphone—with **zero backend servers** and **RAM-only token handling**.

---

## Features

* **Dynamic Multi-User Repo & Branch Picker:** Authenticate with a GitHub Personal Access Token (`ghp_...` or `github_pat_...`) to load your profile, repositories, and branches automatically—or enter any `owner/repo` manually.
* **Mobile Folder & `.ZIP` Build Staging:** Extract `.zip` archives on the fly, stage nested folder trees (`src/`, `Config/`, `.github/workflows/`, etc.), and send a batch of files to GitHub. GitPilot commits files individually, so GitHub rate limits can interrupt large batches.
* **Live GitHub Actions Monitor & Artifact Downloader:** Track workflow runs in real time with status badges and download compiled `.zip` / `.dll` build artifacts directly to your device.
* **Installable Mobile PWA:** Works offline-ready as an Android/iOS home-screen app via GitHub Pages.

---

## Upload limits

Each ZIP can contain up to **500 usable files**. GitPilot skips ignored entries such as `.git/` and `node_modules/` before counting. The ZIP can be up to **60 MB** with **50 MB** of extracted files.

Individual files can be up to **5 MB for text** or **25 MB for binary data**, including files inside ZIPs. The repository editor supports text files up to 5 MB. The optional server accepts up to 500 files and 50 MB of file data per deployment, measured before Base64 encoding. All limits use decimal MB (1,000,000 bytes).

---

## Security & Privacy

* **100% Client-Side Execution:** GitPilot runs entirely in your browser and communicates directly with `https://api.github.com`.
* **RAM-Only Token Memory:** Your GitHub token lives strictly in active JavaScript memory for your current tab session—never written to `localStorage`, `sessionStorage`, cookies, or external servers.

---

## Quick Start

1. Open the live web app at **`https://xpheremsicariox.github.io/GitPilot/`** (or tap **Add to Home Screen / Install App** in your mobile browser).
2. Generate a GitHub Personal Access Token with `repo` and `workflow` scopes and paste it into the auth bar.
3. Select a repository and branch, stage files or a `.zip` package, and push or monitor your Actions builds.

---

## License

Released under the [MIT License](LICENSE) by **Pherem Sicario**.
