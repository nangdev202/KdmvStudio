# Kdmv Studio

A desktop video editor with Khmer captions, translation and dubbing. Built with
Electron, React and TypeScript; export runs through FFmpeg.

## Features

- Multi-track timeline: trim, split, ripple delete, copy, duplicate, undo and redo
- Speed and speed curves, transitions, keyframes, masks and chroma key
- Filters, color adjustments, video effects, stickers and text
- Voice recording, audio ducking, beat markers and waveforms
- Captions: automatic transcription, styling presets, SRT/ASS subtitle tools
- Khmer translation and dubbing from inside the editor
- Preview proxies for smoother playback, and MP4 export with FFmpeg
- Projects saved as `.capproj` files

## Minimum computer

- Intel i7 7th gen or better (8 threads or more)
- 8 GB RAM
- NVIDIA GeForce GTX 1050 (2 GB) or better

The app also runs without the graphics card, more slowly. Settings, then System,
shows what was found. The local VoxCPM2 voice needs a 6 GB card; Edge TTS works on any computer.

## Requirements

- [Node.js](https://nodejs.org) (tested with 26)
- [FFmpeg](https://ffmpeg.org), including `ffprobe`, for export and media processing
- [Python](https://www.python.org) (tested with 3.12), only for transcription,
  translation and voice generation

On Windows, FFmpeg can be installed with `winget install Gyan.FFmpeg`.

## Run

```sh
npm install
npm run dev
```

`npm install` also downloads the Electron program.

If `npm run dev` reports that another Vite dev process is running, stop that one,
or keep it and start only the window with `npx electron .`

## Docker

Docker provides a browser preview and a Linux desktop development container.
The browser preview does not have Electron's native file dialogs, media access,
or export features.

Run the browser preview:

```sh
docker compose up --build web
```

Open `http://localhost:5173`. The source folder is mounted into the container,
so edits reload automatically.

The Electron container requires Docker on a Linux desktop with an X11 display.
It maps the host's `~/Videos` directory to `/host-videos` for media and exports.
Allow local Docker containers to connect to the display, then run:

```sh
xhost +local:docker
docker compose --profile desktop up --build desktop
```

Close the app with its window controls or Ctrl+C. Revoke the display allowance
afterward with `xhost -local:docker`. GPU acceleration and access to devices
such as cameras are host and Docker configuration dependent. The Electron
container target is intended for Linux; use the regular `npm run dev` command
for native Windows and macOS development.

GitHub Actions runs the unit tests and production web build on Linux, Windows,
and macOS, and builds the browser preview Docker image on Linux.

## First start

The app checks for FFmpeg, Python and the Python packages, and offers to install
what is missing (with winget on Windows, Homebrew on macOS). Packages go into the
app's own Python environment. To run the check again, open Settings, then the
system section, and choose **Check requirements**.

## Windows installer

```sh
npm run dist:win
```

This creates `release\Kdmv Studio-Setup-<version>.exe`. The installer is not code
signed, so Windows SmartScreen may warn about it.

FFmpeg and Python are not included. The first-start check installs them.

## Reproducible builds

Use Node.js 26 and the committed `package-lock.json` on each platform. Start from
a clean generated build with `npm run clean`, install exactly the locked
dependencies with `npm ci`, then run the platform packaging script:

| Host | Command | Output |
| --- | --- | --- |
| Windows | `npm run dist:win` | NSIS `.exe` installer |
| macOS | `npm run dist:mac` | `.dmg` and `.zip` |
| Linux | `npm run dist:linux` | AppImage and `.deb` |

Build each installer on its native OS. macOS signing and notarization need the
appropriate Apple credentials; Windows signing likewise needs a configured
certificate. CI runs the same package commands on Windows, macOS, and Ubuntu and
stores unsigned outputs as workflow artifacts. FFmpeg and Python remain runtime
requirements and are not copied into these installers.

The package file allowlist includes app assets only and explicitly excludes
`.git` and `*.tsbuildinfo`. Docker builds apply `.dockerignore` for the same
metadata. For a repeatable Docker base image, set `NODE_IMAGE` to a Node 26
image digest before building; the default `node:26-bookworm-slim` tag is
convenient but can move as the image is updated.

```sh
docker build --target web --build-arg NODE_IMAGE=node:26-bookworm-slim -t kdmv-studio-web .
docker compose up --build web
```

The browser image is the Linux/Docker build target. Native Linux desktop
packaging uses `npm run dist:linux` on Ubuntu; the X11 desktop Compose profile
above is for development, not for producing an installer.

## Python tools

Create a virtual environment in the project folder. The app uses it automatically.

Windows (PowerShell):

```powershell
python -m venv .venv
.venv\Scripts\pip install -r scripts\requirements.txt
```

macOS and Linux:

```sh
python3 -m venv .venv
.venv/bin/pip install -r scripts/requirements.txt
```

Optional extras, not in `requirements.txt`:

| Package | Used for |
| --- | --- |
| `voxcpm`, `soundfile` | Local Khmer voice generation with VoxCPM2 |
| `google-genai` | Calling Gemini through its Python SDK |

## Translation and dubbing

1. Open **Translate** in the left tool rail and import a video, or use the selected clip.
2. Transcribe the audio, or import a UTF-8 `.srt` file.
3. Enter a Gemini API key and translate to Khmer. Edit `prompts/translate.txt`
   to change the translation instructions.
4. Generate a voice with Edge TTS or VoxCPM2, then apply it to the timeline or
   export a dubbed MP4.

These features can send data to online services. Subtitle text goes to Google for
translation (Gemini, or Google Translate for caption translation without a working
key). Edge TTS and gTTS send the text to be spoken to Microsoft and Google.
Remote VoxCPM2 sends the text and any voice sample to the server you set.

### Providers and keys

Settings holds the API keys, the Gemini model, each online provider's timeout and
retries, and **Test Connection** buttons. Keys are encrypted with the operating
system's secure storage. Where that is not available they last until the app closes.

Translate, Captions and Voiceover pick their provider through
`src/utils/aiRouter.ts`. A job meant for this computer or your own server goes to
an online service only when **Allow online fallback** is on. Captions can move
between Faster-Whisper and the built-in Whisper, which both run locally.

### Dubbing captions

In **Captions → Voiceover**, each line is spoken on its own. With VoxCPM2 a
speaker's first line becomes the voice sample for the rest of their lines. To
match subtitle timing, choose one of:

- **Pad with silence**: natural speed. A long line pushes the next one later.
- **Trim softly**: natural speed. A long line is cut to its slot with a fade.
- **Tempo stretch**: speed changes within the limits you set (0.9x to 1.25x by default).

Check captions on the Edit tab to redo only those, or use **Regenerate failed**.

## Color and delivery

**LUTs.** Load a 3D `.cube` file (up to 65 points, 0 to 1 input range) on a video
clip, or move it to an adjustment layer to grade everything under it. The preview
and the export use the same numbers. The preview shows up to three LUTs on one
picture.

**Scopes.** Switch on **Waveform** or **RGB Parade** over the preview.

**Loudness.** In the Audio panel or the Export window, measure the mix (LUFS and
true peak) and pick a target for YouTube, Shorts/TikTok or broadcast. The export
then normalises to it in two passes. With no target the mix is left alone.

**Render queue.** Add several outputs at once: H.264 master, 720p social copy,
ProRes 4444 or VP9 with transparency, and SRT/ASS files. They render one at a
time and keep going when the window is closed. On Windows, pausing uses
PowerShell to suspend FFmpeg. The queue is not kept after the app quits.

## Environment variables

All are optional.

| Variable | Purpose |
| --- | --- |
| `KDMV_PYTHON` | Python program to use instead of `.venv` |
| `KDMV_TTS_WORKER` | Optional path to the canonical Python TTS worker; defaults to `scripts/tts_worker.py` |
| `FFMPEG_PATH`, `FFPROBE_PATH` | Location of FFmpeg and ffprobe |
| `MUSIC_API_URL`, `MUSIC_API_KEY` | Service for music generation |
| `VOXCPM2_API_URL`, `VOXCPM2_API_KEY` | Optional OpenAI-compatible VoxCPM2 speech endpoint and bearer token |

For local VoxCPM2, install `voxcpm` in the Python environment selected by Kdmv Studio and make the VoxCPM2 weights available to Hugging Face. The worker keeps the model loaded while the app runs. If the package or weights are unavailable, local voiceover fails with the reason. It uses Edge TTS instead only when **Allow online fallback** is on. A remote server receives a cloning sample as `voice_profile.referenceAudioBase64`.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Space / K | Play or pause |
| J / L | Back / forward 1 second |
| ← / → | Step one frame |
| S or Ctrl+B | Split at playhead |
| [ / ] | Trim start / end to playhead |
| 0 | Zoom timeline to fit |
| M | Toggle beat marker |
| Delete / Shift+Delete | Delete / ripple delete |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| Ctrl+S / Ctrl+Shift+S | Save / save as |
| Ctrl+O | Open project |
| Ctrl+C / Ctrl+V | Copy / paste clip |
| Ctrl+D | Duplicate clip |

On macOS use ⌘ in place of Ctrl.

## Known limits

Export leaves out speed curves, keyframes on text, and masks. The app lists what
was skipped when the export finishes.

## Development

```sh
npm test          # unit tests
npm run build     # type check and build the interface
npx electron scripts/make-icon.cjs   # rebuild icons from public/icon.svg
```

| Path | Contents |
| --- | --- |
| `src/` | Interface, timeline and editing logic |
| `electron/` | Desktop shell, export, project files and media handling |
| `scripts/` | Python workers and icon script |
| `prompts/` | Translation prompt |
| `public/` | Icons and Khmer fonts |

### Where each job lives

Each job has one module. Change it there instead of adding a second copy.

| Job | Module |
| --- | --- |
| IPC channel handlers | `electron/main.cjs` |
| API exposed to the interface as `window.kdmv` | `electron/preload.cjs`, typed in `src/types/electron.d.ts` |
| MP4 export | `electron/ffmpegExport.cjs`, typed in `electron/ffmpegExport.d.cts` |
| Preview proxies and their cache | `electron/proxyManager.cjs` |
| Project files | `electron/projectIo.cjs` |
| Voice generation from text | `scripts/tts_worker.py`, started by `electron/audioGenerate.ts` |
| Caption (`.ass`) generation | `src/utils/assSubtitles.ts` |
| Finding Python, FFmpeg and ffprobe | `electron/tools.cjs` |

Python workers belong in `scripts/`; `tools.script()` only looks there.

### Build and packaging

- **Development** (`npm run dev`): Vite serves `src/` at `localhost:5173` and
  Electron loads it. The main process runs from `electron/` as written, with no
  compile step: `.cjs` directly, and `.ts` through Node's type stripping. Restart
  the app after changing anything in `electron/`.
- **Interface build** (`npm run build`): type checks `src/` (not `electron/`),
  then writes `dist/`.
- **Installer** (`npm run dist`): runs the build, then electron-builder. It copies
  `dist/`, `electron/`, `scripts/`, `prompts/`, `public/fonts/` and the icons,
  leaving out tests. The installed app serves `dist/` at the same
  `localhost:5173` address, without a server.

The installer does not include `src/` or `node_modules` packages that the main
process could load at run time, so code in `electron/` must not import either.
Add a folder to `build.files` in `package.json` if the main process starts
reading from it.
