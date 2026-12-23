export type StickerCategory = 'Social' | 'Khmer' | 'Callouts' | 'Badges';

export interface StickerPreset {
  id: string;
  name: string;
  category: StickerCategory;
  svg: string;
}

const wrap = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 256" width="512" height="256">${body}</svg>`;

export const STICKER_PRESETS: StickerPreset[] = [
  {
    id: 'subscribe',
    name: 'Subscribe',
    category: 'Social',
    svg: wrap(
      `<rect x="36" y="58" width="440" height="140" rx="28" fill="#E62117" stroke="#FFFFFF" stroke-width="8"/>
       <polygon points="96,98 96,158 148,128" fill="#FFFFFF"/>
       <text x="292" y="146" text-anchor="middle" fill="#FFFFFF" font-family="Inter, sans-serif" font-weight="800" font-size="48">SUBSCRIBE</text>`
    ),
  },
  {
    id: 'like-badge',
    name: 'Like',
    category: 'Social',
    svg: wrap(
      `<rect x="76" y="58" width="360" height="140" rx="70" fill="#00C4CC" stroke="#0F0F12" stroke-width="8"/>
       <text x="256" y="148" text-anchor="middle" fill="#0F0F12" font-family="Inter, sans-serif" font-weight="800" font-size="56">LIKE ★</text>`
    ),
  },
  {
    id: 'follow-pill',
    name: 'Follow',
    category: 'Social',
    svg: wrap(
      `<rect x="66" y="64" width="380" height="128" rx="64" fill="#18181C" stroke="#00C4CC" stroke-width="8"/>
       <text x="256" y="146" text-anchor="middle" fill="#00C4CC" font-family="Inter, sans-serif" font-weight="800" font-size="52">+ FOLLOW</text>`
    ),
  },
  {
    id: 'live-tag',
    name: 'LIVE',
    category: 'Social',
    svg: wrap(
      `<rect x="116" y="68" width="280" height="120" rx="22" fill="#E11D48"/>
       <circle cx="168" cy="128" r="16" fill="#FFFFFF"/>
       <text x="282" y="146" text-anchor="middle" fill="#FFFFFF" font-family="Inter, sans-serif" font-weight="800" font-size="54">LIVE</text>`
    ),
  },
  {
    id: 'khmer-hello',
    name: 'សួស្តី!',
    category: 'Khmer',
    svg: wrap(
      `<rect x="48" y="48" width="416" height="156" rx="34" fill="#F59E0B" stroke="#0F0F12" stroke-width="10"/>
       <text x="256" y="148" text-anchor="middle" fill="#0F0F12" font-family="Kantumruy Pro, Khmer OS Siemreap, sans-serif" font-weight="800" font-size="68">សួស្តី!</text>`
    ),
  },
  {
    id: 'khmer-follow',
    name: 'តាមដាន',
    category: 'Khmer',
    svg: wrap(
      `<rect x="36" y="54" width="440" height="148" rx="74" fill="#00C4CC" stroke="#FFFFFF" stroke-width="8"/>
       <text x="256" y="148" text-anchor="middle" fill="#061415" font-family="Kantumruy Pro, Khmer OS Siemreap, sans-serif" font-weight="800" font-size="60">ចុច តាមដាន</text>`
    ),
  },
  {
    id: 'khmer-thanks',
    name: 'អរគុណ!',
    category: 'Khmer',
    svg: wrap(
      `<rect x="52" y="54" width="408" height="148" rx="28" fill="#6B3FA0" stroke="#F4F4F6" stroke-width="8"/>
       <text x="256" y="148" text-anchor="middle" fill="#FFFFFF" font-family="Kantumruy Pro, Khmer OS Siemreap, sans-serif" font-weight="800" font-size="62">អរគុណ!</text>`
    ),
  },
  {
    id: 'khmer-special',
    name: 'ពិសេស!',
    category: 'Khmer',
    svg: wrap(
      `<polygon points="256,16 296,76 376,66 350,130 404,180 330,194 316,246 256,210 196,246 182,194 108,180 162,130 136,66 216,76" fill="#EF4444" stroke="#FDE047" stroke-width="8"/>
       <text x="256" y="148" text-anchor="middle" fill="#FFFFFF" font-family="Kantumruy Pro, Khmer OS Siemreap, sans-serif" font-weight="800" font-size="52">ពិសេស!</text>`
    ),
  },
  {
    id: 'arrow-right',
    name: 'Cyan Arrow',
    category: 'Callouts',
    svg: wrap(
      `<path d="M40 104 H320 V52 L472 128 L320 204 V152 H40 Z" fill="#00C4CC" stroke="#0F0F12" stroke-width="8" stroke-linejoin="round"/>`
    ),
  },
  {
    id: 'highlight-ring',
    name: 'Focus Ring',
    category: 'Callouts',
    svg: wrap(
      `<ellipse cx="256" cy="128" rx="200" ry="96" fill="none" stroke="#FACC15" stroke-width="14" stroke-dasharray="28 14"/>`
    ),
  },
  {
    id: 'rec-frame',
    name: 'REC Indicator',
    category: 'Callouts',
    svg: wrap(
      `<rect x="106" y="64" width="300" height="128" rx="18" fill="#0F0F12CC" stroke="#FFFFFF" stroke-width="5"/>
       <circle cx="164" cy="128" r="20" fill="#EF4444"/>
       <text x="292" y="146" text-anchor="middle" fill="#FFFFFF" font-family="ui-monospace, monospace" font-weight="700" font-size="54">REC</text>`
    ),
  },
  {
    id: 'new-badge',
    name: 'NEW ✨',
    category: 'Badges',
    svg: wrap(
      `<rect x="86" y="56" width="340" height="144" rx="26" fill="#FACC15" stroke="#0F0F12" stroke-width="10"/>
       <text x="256" y="148" text-anchor="middle" fill="#0F0F12" font-family="Inter, sans-serif" font-weight="900" font-size="60">NEW ✨</text>`
    ),
  },
  {
    id: 'pro-tip',
    name: 'PRO TIP',
    category: 'Badges',
    svg: wrap(
      `<rect x="56" y="58" width="400" height="140" rx="24" fill="#0F172A" stroke="#00C4CC" stroke-width="8"/>
       <text x="256" y="148" text-anchor="middle" fill="#00E0E8" font-family="Inter, sans-serif" font-weight="800" font-size="54">⚡ PRO TIP</text>`
    ),
  },
  {
    id: 'part-1',
    name: 'PART 1',
    category: 'Badges',
    svg: wrap(
      `<rect x="76" y="60" width="360" height="136" rx="20" fill="#FFFFFF" stroke="#0F0F12" stroke-width="10"/>
       <text x="256" y="148" text-anchor="middle" fill="#0F0F12" font-family="Inter, sans-serif" font-weight="900" font-size="58">PART 1</text>`
    ),
  },
];

export function stickerDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Rasterizes an SVG sticker to a transparent PNG ArrayBuffer so FFmpeg exports it cleanly. */
export async function renderStickerPng(svg: string, width = 512, height = 256): Promise<ArrayBuffer> {
  const url = stickerDataUrl(svg);
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Could not load sticker SVG.'));
    img.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.drawImage(img, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not encode sticker PNG.');
  return blob.arrayBuffer();
}

