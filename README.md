# KdmvStudio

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
npm run dist
```

This creates `release\KdmvStudio-Setup-<version>.exe`. The installer is not code
signed, so Windows SmartScreen may warn about it.

FFmpeg and Python are not included. The first-start check installs them.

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

## Environment variables

All are optional.

| Variable | Purpose |
| --- | --- |
| `KDMV_PYTHON` | Python program to use instead of `.venv` |
| `FFMPEG_PATH`, `FFPROBE_PATH` | Location of FFmpeg and ffprobe |
| `MUSIC_API_URL`, `MUSIC_API_KEY` | Service for music generation |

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
