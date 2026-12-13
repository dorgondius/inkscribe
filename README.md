<div align="center">
  <img src="public/inkscribe.svg" alt="Inkscribe logo" width="96" />
  <h1>Inkscribe</h1>
  <p><strong>A focused desktop workspace for screenplays, story structure, and the details in between.</strong></p>
  <p>
    <img alt="Stable release" src="https://img.shields.io/badge/status-stable-2e8b57" />
    <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24a38a" />
    <img alt="React 19" src="https://img.shields.io/badge/React-19-149eca" />
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178c6" />
  </p>
</div>

Write the scene. Shape the story. Keep the whole project close at hand.
Inkscribe is an open-source screenplay editor for Windows, macOS, and Linux,
built with React, TypeScript, and Tauri.

---

## The writing room

- **Write in screenplay form.** Work with structured script elements, automatic page layout, and editable title pages.
- **See the shape of the story.** Organize acts, sequences, and scenes with outline markers, beat cards, notes, and production tags.
- **Make room when you need it.** Minimize or expand the outline timeline with the arrow at the far right of its toolbar; the Outline header stays visible when minimized.
- **Keep projects portable.** Save and restore complete Inkscribe projects, with local autosave, configurable backups, and recent-project recovery.
- **Move between formats.** Import Final Draft FDX, Fountain, and plain text; export FDX and Fountain. (importing and exporting fdx and fountain still in beta)
- **Bring in visual references.** Insert images from files or the clipboard, then select and reorder them in the script.
- **Prepare a clean copy.** Print screenplay drafts, title pages, and reports.
- **Start with a structure.** Choose built-in screenplay, story, television, graphic-novel, and text templates, or make your own.

Inkscribe 1.0 is ready for public release. Final Draft template import remains
in beta, and some template layout details may not transfer. Keep backups of
important work.

---

## Get started

### Install a release package

Download the package for your operating system, then install it as follows:

- **Windows (`.exe`)**: run executable after downloading.
- **macOS (`.dmg`)**: open the disk image and drag Inkscribe to Applications.
- **Debian/Ubuntu (`.deb`)**: open the package with your package manager, or run `sudo apt install ./filename.deb` from its folder (replace `filename.deb` with the downloaded file's name).
- **Fedora/RHEL (`.rpm`)**: open the package with your package manager, or run `sudo dnf install ./filename.rpm` from its folder (replace `filename.rpm` with the downloaded file's name).
- **Linux (`.AppImage`)**: make the file executable with `chmod +x filename.AppImage`, then run `./filename.AppImage`.

---

## Build from source

These instructions are for development and creating release packages, not for
installing a downloaded package.

### Built with

React · TypeScript · Vite · Tauri · Rust

The desktop shell lives in `src-tauri/`; the editor and screenplay model are in
`src/`.

### Requirements

- Node.js 20 or newer and npm
- Rust toolchain
- Windows: Visual Studio C++ build tools and WebView2 Runtime
- macOS: Xcode Command Line Tools
- Linux: Tauri's system dependencies for your distribution; see the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

### Run locally

Run the desktop app:

```sh
npm install
npm run tauri:dev
```

The first launch builds the Rust desktop shell and may take a few minutes.

Run the browser preview:

```sh
npm install
npm run dev
```

Open the local address printed by Vite. Browser mode is useful for previewing
the interface; desktop file access and some project workflows require Tauri.

### Build release packages

Build a release package for the current machine:

```sh
npm run tauri:build
```

On Linux, build `.deb`, `.rpm`, and AppImage packages:

```sh
npm run tauri:build:linux
```

On macOS, build a universal disk image with Xcode tools installed:

```sh
npm run tauri:build:mac
```

### Reproducible dependency install

Use `npm ci` to remove the existing `node_modules` folder and install the exact
dependency versions recorded in `package-lock.json`. This gives clean builds
consistent dependencies; use `npm install` when intentionally changing
dependencies and updating the lockfile.

```sh
npm ci
```

### Build output and app icon

Build artifacts are written under `src-tauri/target/`. Platform-specific
packages must be built on their target operating system. The app icon source is
`public/inkscribe.svg`; regenerate the Tauri platform icons from it with:

```sh
npm exec -- tauri icon public/inkscribe.svg --output src-tauri/icons
```

### Troubleshooting builds

If a build reports a missing native npm binding (for example, a Rollup or Tauri
CLI platform package), run `npm ci` from the project root to reinstall the
platform-specific dependencies. Do not reuse `node_modules` copied from another
operating system or CPU architecture.

---

## Keyboard shortcuts

| Action                       | Windows / Linux                    | macOS                              |
| ---------------------------- | ---------------------------------- | ---------------------------------- |
| New document                 | `Ctrl+N`                           | `Cmd+N`                            |
| Save screenplay              | `Ctrl+S`                           | `Cmd+S`                            |
| Find & Replace                | `Ctrl+F`                           | `Cmd+F`                            |
| Toggle Focus Mode             | `Alt+Shift+F`                       | `Alt+Shift+F`                      |
| Show / hide Navigator          | `Alt+Shift+N`                       | `Alt+Shift+N`                      |
| Open / close Smart Navigator   | `Alt+Shift+S`                       | `Alt+Shift+S`                      |
| Cycle element type            | `Tab` / `Shift+Tab`                | `Tab` / `Shift+Tab`                |
| Next element / line break     | `Enter` / `Shift+Enter`            | `Enter` / `Shift+Enter`            |
| Duplicate element             | `Ctrl+D`                           | `Cmd+D`                            |
| Toggle dual dialogue          | `Ctrl+Shift+D`                     | `Cmd+Shift+D`                      |
| Copy selection                | `Ctrl+C`                           | `Cmd+C`                            |
| Cut selection                 | `Ctrl+X`                           | `Cmd+X`                            |
| Paste                         | `Ctrl+V`                           | `Cmd+V`                            |
| Save a copy                   | `Ctrl+Shift+S`                     | `Cmd+Shift+S`                      |
| Print / PDF                   | `Ctrl+P`                           | `Cmd+P`                            |
| Export Final Draft            | `Ctrl+Shift+F`                     | `Cmd+Shift+F`                      |
| Export Fountain               | `Ctrl+Shift+E`                     | `Cmd+Shift+E`                      |
| Previous / next scene         | `Alt+Shift+↑` / `Alt+Shift+↓`      | `Alt+Shift+↑` / `Alt+Shift+↓`      |
| Previous / next dialogue cue | `Alt+Shift+←` / `Alt+Shift+→`      | `Alt+Shift+←` / `Alt+Shift+→`      |

---

---

## Version history

### v1.0 — Public release

- Added Smart Navigator, Undo and Redo controls, a dedicated Edit Formatting page, and a Settings page.
- Added a dual-dialogue system and expanded resizing controls throughout the workspace.
- Fixed Ctrl+A so it no longer selects text across the entire app when focus is outside an editable field.
- Fixed the Restore Layout button bug.

### v0.7b — Margins and interface refinements

- Standardized screenplay page margins for new and imported projects across all screenplay element types.
- Kept page headers and footers in fixed positions.
- Improved light-mode readability and refined the text-size, margin, and status-bar controls.
- Reorganized the status bar, moving Hide/Show Navigator to the left and page and scene counts beside zoom.
- Moved Edit formatting beside the page counter above the script and enlarged the Back to Script button.

### v0.6b — Script editor additions

- Expanded screenplay element widths to use the available page area in the editor, print, and PDF output.
- Automatically fit dialogue text to its wrapped lines so none is clipped.
- Made Select All deletion and cut remove screenplay elements while preserving embedded images.
- Pressing Backspace in an empty script element now removes that element.
- Refined light mode with softer colors and coordinated sage and blue accents.

### v0.5b — Saving, desktop layout, and platform builds

- Made automatic backup folders use each project's title and backup files use readable date-and-time names; existing backups are carried over automatically.
- Improved saving and backups with clearer, more human-readable information.
- Fixed PDF export and printing on Windows and macOS.
- Updated build support for Linux (.deb, .rpm, and AppImage), macOS, and Windows.
- Added the ability to minimize and expand the outline timeline.
- Improved the interface layout for desktop and laptop screens.
- Refined script-page zoom so pages scale and remain centered in the editor.

### v0.4b — Home, navigation, and recovery refinements

- Added a startup home page with recent projects and templates.
- Added beta support for importing Final Draft-compatible templates.
- Hardened the close dialog and home page button.
- Implemented a new app icon.
- Added more fluid motion to tab navigation.
- Hardened backup restore with missing-file detection and recovery guidance.
- Preserved access to recent files across app restarts and saved recovery backups before discarding unsaved changes.

### v0.3b — Save, recovery, and interface refinements

- Refined project saving with Ctrl+S / Cmd+S and added Ctrl+N / Cmd+N to create a new screenplay.
- Added configurable backup locations and project backup restore.
- Added recent projects with recovery guidance when a saved project cannot be found or accessed.
- Fixed timeline, ribbon, and startup layout glitches, including timeline sizing and scroll behavior.
- Fixed image importing, selection, and manipulation issues.
- Fixed sprint timer controls and related button behavior.
- Improved script-wide select, copy, cut, and paste to preserve project metadata and layout settings.

### v0.2b — Functions and saving

- Added outline markers, beat cards, notes, production tags, and editable title-page details.
- Resized text and timeline.
- Added image insertion from files or the clipboard; images are optimized and embedded in the project.
- Added image selection, drag-and-drop and button-based reordering, and copy/cut/paste controls.
- Added local autosave and complete Inkscribe project save, backup, and restore.
- Added Final Draft FDX, Fountain, and plain-text import, plus FDX and Fountain export.
- Added print layouts for reports and desktop Save As, browser downloads, and Ctrl+S / Cmd+S support.
- Added the About page and help section / user guide.

### v0.1b — Initial screenplay editor

- Established the screenplay-writing workspace and structured screenplay elements.
- Added screenplay draft and title-page print layouts.
- Added the outline of app and tab layout (file, edit, etc.).
- Added local autosave and the first complete Inkscribe project save and restore workflow.

---

## License

Inkscribe is licensed under the GNU General Public License, version 3 or any later version.
See [LICENSE](./LICENSE) for the full license text.
