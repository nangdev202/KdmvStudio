# Design System — CapCut Pro-Style Video Editor

All components, panels, tracks, and modals MUST follow these tokens and reuse the shared primitives in `src/components/ui/`. Do not introduce arbitrary hex colors, default browser inputs, or inconsistent spacing.

## 1. Color Tokens
- **App / Timeline Lane Background:** `#0F0F12` (`bg-app`)
- **Panel Background (Sidebar, Inspector, Header):** `#18181C` (`bg-panel`)
- **Elevated Surface (Cards, Inputs, Modals):** `#222228` (`bg-surface`)
- **Borders / Dividers:** `#2C2C35` (`border-subtle`, always `1px solid`)
- **Primary Accent (Active state, Playhead, Export button):** `#00C4CC` (`accent`, hover `#00E0E8`)
- **Text Primary:** `#F4F4F6` (`text-main`)
- **Text Secondary / Muted:** `#8E8E98` (`text-muted`)

### Timeline Track Colors
- **Video Clip Header:** `#1E4D6B`
- **Audio Clip Header:** `#2F6F4E`
- **Text / Subtitle Clip Header:** `#B85D19`
- **Effect / Overlay Clip Header:** `#6B3FA0`

## 2. Typography & Density
- **UI Font Family:** `var(--font-ui)` = `"Kantumruy Khmer", Inter, sans-serif`. All Khmer text uses Kantumruy Pro, bundled in `public/fonts` (SIL OFL); "Kantumruy Khmer" is the same files limited to Khmer letters.
- **Titles:** `--text-title` 24px, `--text-display` 30px. Dense controls keep the desktop sizes below.
- **Khmer text:** line-height at least `1.55`; never break or truncate inside a syllable (`KHMER_CLUSTER` in `utils/khmerCaptions.ts`).
- **Caption burn-in:** a Khmer font with no file available is replaced by Kantumruy Pro (`withAvailableFonts`).
- **Numeric / Timecode Font:** Monospace with `tabular-nums` so numbers never jitter during playback
- **Base Desktop Density:** `12px`–`13px` labels; compact `28px`–`32px` control heights for inspector inputs and toolbar buttons

## 3. Radii & Elevation
- **Timeline Clips:** `4px`
- **Buttons & Inputs:** `6px`
- **Modals & Floating Popovers:** `10px` (with backdrop blur on modals)

## 4. Shared UI Primitives (`src/components/ui/`)
Reuse these instead of writing custom one-off controls:
- `<Button>` (`primary`, `secondary`, `ghost`, `icon`)
- `<SliderInput>` (thin `#2C2C35` track, `#00C4CC` fill, inline `tabular-nums` readout)
- `<PanelSection>` (collapsible accordion with `1px` `#2C2C35` bottom border)
- `<Tabs>` (icon-over-label for Left Sidebar; underline style for Right Inspector)
- `<Modal>` (centered `#18181C` dialog with `#2C2C35` border and backdrop blur)