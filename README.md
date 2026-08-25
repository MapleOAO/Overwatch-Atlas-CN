# Overwatch Atlas

《守望先锋》世界观交互图鉴的简体中文派生版本，包含时间线、关系图鉴、世界地图、资料馆和对话剧场。

本仓库把 [DiegoSolanoC/Overwatch-Atlas](https://github.com/DiegoSolanoC/Overwatch-Atlas) 作为英文内容、功能更新和原始素材来源；国服译名、简体中文内容、性能改造和优化素材作为可重放的本地派生层维护。上游同步规则见 [`docs/UPSTREAM.md`](docs/UPSTREAM.md)，翻译来源与审校口径见 [`docs/localization/SOURCES.md`](docs/localization/SOURCES.md)。

## Features

- **3D Interactive Globe**: Navigate events on Earth, Moon, and Mars
- **Event Management**: View and manage timeline events with detailed information
- **Transport System**: Visualize connections between cities via planes, trains, and boats
- **Music Player**: Background music with multiple tracks
- **Color Palettes**: Switch between blue and gray color schemes
- **Event Filtering**: Filter events by heroes and factions
- **Responsive Design**: Works on desktop and mobile devices

## Local Development

### Prerequisites

- Node.js 20.11 或更高版本
- pnpm 11.19（版本由 `packageManager` 固定）

### Setup

1. 克隆中文 fork（远端 fork 创建前，可直接使用当前工作树）：
```bash
git clone <中文-fork-url>
cd Overwatch-Atlas-CN
```

2. 安装依赖：
```bash
pnpm install --frozen-lockfile
```

3. 启动本地服务器：
```bash
pnpm start
```

   On Windows you can instead double-click **`start-server.bat`** in the repo root: it regenerates the asset manifest, stops anything already listening on port 8000, starts **`node src/server.js`** in a separate console window, then opens the site in Chrome (or your default browser).

4. Open your browser and navigate to:
- `http://localhost:8000/` - Main application (index.html)
- `http://localhost:8000/index.html` - Same app (explicit path; `/main` still works as a legacy alias)
- `http://localhost:8000/test` - Test page with component loader
- `http://localhost:8000/map` - Map view

### Quality gates

```bash
pnpm l10n:audit
pnpm assets:audit -- --check
pnpm upstream:audit
pnpm build:pages
```

新克隆先运行 `pnpm upstream:setup` 配置只读英文源；检查更新使用 `pnpm upstream:check`，该命令只 fetch 并生成分类报告，不会合并。不要把 `origin` 指向英文仓库，也不要向只读的 `upstream` 推送。

## GitHub Pages Deployment

The application is configured to work on GitHub Pages. Follow these steps to deploy:

### 1. Enable GitHub Pages

**Option A — GitHub Actions (recommended)**  
1. Go to **Settings** → **Pages** → **Build and deployment** → **Source**: **GitHub Actions**.  
2. Push to `main` / `master`; the workflow `.github/workflows/deploy.yml` runs **`npm run build:pages`** (regenerates `src/data/platform/manifest.json` and copies a clean tree into **`_site/`** without `.git` / `node_modules`) and publishes **`_site`**.  
3. First run: approve the **github-pages** environment if GitHub prompts you.

**Site URL**  
Project Pages are served at `https://<user>.github.io/<repository-name>/` (this repo: **`Overwatch-Atlas`**). Optional: **Settings → Pages → Custom domain** for a branded host instead of the `github.io` path.

**Option B — Deploy from a branch**  
1. Go to **Settings** → **Pages**  
2. Under **Source**, select **Branch** → `main` (or `master`) → **/ (root)**  
3. Before pushing, run **`npm run build:pages`** (or `node scripts/generate-manifest.js`) so `src/data/platform/manifest.json` matches your `src/assets/` folders.  
4. Click **Save**

### 2. Verify Files

Make sure these paths exist in the repo (typical GitHub Pages tree):
- `index.html` — timeline app (GitHub Pages root + local `/`; dev server also serves the same file for legacy `/main*`)
- `404.html` — SPA-style fallback where used
- `.nojekyll` — disables Jekyll on GitHub Pages
- `src/styles/app.css` and `src/styles/` — global CSS entry and partials
- `src/` — application JavaScript (features, controllers, services)
- `src/data/` — JSON by feature (`event-system/`, `story-archive/`, `codex/`, `worldview/`, `platform/`); paths in `src/data/registry.js`
- `src/assets/` — images, audio, models (e.g. `src/assets/images/Misc/Atlas News.webp`)
- `scripts/` — Node helpers (`generate-manifest`, Pages prep, codex/data tools); see **`scripts/README.md`**. CI uses **`npm run build:pages`**, which regenerates **`src/data/platform/manifest.json`** before copying to **`_site/`**

### 3. Access Your Site

After enabling GitHub Pages, your site will be available at:
```
https://<your-username>.github.io/<repository-name>/
```

For example (project site):
```
https://diegosolanoc.github.io/Overwatch-Atlas/
```
GitHub serves the site under **`/<repository-name>/`**, so renaming the repository updates that path. The old URL usually redirects for a while after a rename.

### 4. Important Notes for GitHub Pages

- **Edit Mode**: The application automatically detects when running on GitHub Pages and disables edit/delete functionality for events. This prevents users from modifying data on the live site.
- **Local Storage**: User preferences (color palette, music state) are saved in browser localStorage and will persist across sessions.
- **Event Data**: Story timeline loads from `src/data/event-system/timeline-events.json`. On GitHub Pages, users can view events but cannot edit them (edit buttons are hidden).
- **Codex connections**: Topology and connection metadata ship in `src/data/codex/codex-labels.json` (v5, includes `connections[]`). On Pages, Gallery connection **Save** updates **localStorage** in that browser only; use **Codex Export** + a git push from localhost to publish metadata for everyone. Run **`pnpm build:pages`** before pushing — it validates codex v5 and copies a clean `_site/` tree (no `src/server.js` or `scripts/`).
- **File Paths**: All file paths are relative (no leading `/`), so the site works the same on both localhost and GitHub Pages. Asset paths with spaces (e.g. `Atlas News.webp`) use URL-encoded form (`Atlas%20News.webp`) in HTML for compatibility.
- **Parity with local**: The following are built to look and behave the same on GitHub Pages as locally:
  - **Footer**: Atlas News image (red trapezoid) and sliding headlines ticker appear after the timeline loads (`footer.timeline-loaded`).
  - **Number buttons (1–10)**: Pagination and event-number button styles (including marker-hover highlight) are in `src/styles/features/event-system/event-pagination.css` and load via `src/styles/app.css`.
  - **Button layouts**: Desktop and mobile layouts (zoom, music, palette, event manager, filters, etc.) are in `src/styles/entry.css`, `src/styles/features/world/globe.css`, and `src/styles/mobile/viewport.css`; all loaded via relative imports.
- **Root files**: Ensure `.nojekyll` exists in the repo root so GitHub Pages does not run Jekyll. Ensure optimized files under `src/assets/` and generated data under `src/data/` are committed.

## Design documentation

For an in-depth description of modes, the shared event system, codex/world view behavior, APIs, and keyboard shortcuts, see **[`docs/DESIGN.md`](docs/DESIGN.md)**.

For **refactoring guidelines** (scope, conventions, review habits), see **[`docs/deslop.md`](docs/deslop.md)**. For **GitHub Pages deploy checks**, see **[`docs/GITHUB_PAGES_CHECKLIST.md`](docs/GITHUB_PAGES_CHECKLIST.md)**.

## Project Structure (high level)

```
Overwatch-Atlas/
├── index.html, 404.html              # HTML (timeline shell + GitHub Pages 404 → index)
├── .nojekyll                         # GitHub Pages: disable Jekyll
├── .gitignore
├── package.json, pnpm-lock.yaml      # pnpm / CI
├── README.md
├── start-server.bat                  # Windows: manifest + server window + browser (optional)
├── scripts/                          # Node tooling (see scripts/README.md)
├── src/
│   ├── styles/app.css, styles/       # Global CSS bundle + partials (linked from index.html)
│   ├── script.js                     # Bootstrap script (linked from index.html)
│   ├── server.js                     # Local dev HTTP server (port 8000)
│   ├── data/                         # Shipped JSON (events, codex, manifest, …)
│   ├── assets/                       # Images, audio, models
│   └── features/                     # Application modules (globe, timeline, codex, …)
├── docs/                             # Design and refactor notes
├── .github/                          # CI (e.g. Pages deploy)
└── _site/                            # GitHub Pages output (generated; not usually committed)
```

**Root is intentionally small.** `index.html`, `404.html`, and `.nojekyll` belong at the repo root for GitHub Pages. `package.json` / lockfile must stay at the root for npm. `start-server.bat` stays at the root so double‑click starts in the correct directory without extra path glue.

Older one-off folders (`Music/`, root `data/`, etc.) are not part of the current tree; prefer **`src/assets`** and **`src/data`**.

## Browser Compatibility

- Chrome/Edge (recommended)
- Firefox
- Safari
- Opera

Note: Some features may require modern browser support for ES6 modules and WebGL.

## License

Original work by Blizzard Entertainment. This project is for educational/non-commercial use.

## Credits

- **Three.js**: 3D graphics library
- **Overwatch**: Original game and lore by Blizzard Entertainment


