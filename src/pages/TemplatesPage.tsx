import { PageShell } from './PageShell';
import { useProjectStore } from '../store/useProjectStore';
import type { AspectRatio } from '../types/editor';
import { textClip } from '../utils/textPresets';

const templates: {
  name: string;
  tag: string;
  about: string;
  ratio: AspectRatio;
  clips: () => ReturnType<typeof textClip>[];
}[] = [
  {
    name: 'TikTok / Reels Hook',
    tag: 'Social 9:16',
    about: 'Vertical frame with a bold top hook and bottom Khmer/English caption slot.',
    ratio: '9:16',
    clips: () => [
      textClip('Title', 0, 3, { text: 'Wait for it…', y: -600 }),
      textClip('Subtitle', 3, 4, { text: 'Tell them what happens', y: 620 }),
    ],
  },
  {
    name: 'Khmer Dubbed Short',
    tag: 'Khmer 9:16',
    about: 'Vertical short pre-styled for Noto Sans Khmer captions and voiceover.',
    ratio: '9:16',
    clips: () => [
      textClip('Khmer title', 0, 3, { text: 'សួស្តីអ្នកទាំងអស់គ្នា', y: -540 }),
      textClip('Subtitle', 3, 4, { text: 'នេះជាវីដេអូបកប្រែជាភាសាខ្មែរ', y: 580 }),
    ],
  },
  {
    name: 'YouTube Intro',
    tag: 'Widescreen 16:9',
    about: 'Clean widescreen episode opener followed by a lower-third nameplate.',
    ratio: '16:9',
    clips: () => [
      textClip('Title', 0, 3, { text: 'Episode Title' }),
      textClip('Lower third', 3, 4),
    ],
  },
  {
    name: 'Podcast / Interview',
    tag: 'Widescreen 16:9',
    about: 'Landscape layout with speaker lower-third and subtitle safe-zone cue.',
    ratio: '16:9',
    clips: () => [
      textClip('Lower third', 0.5, 4, { text: 'Guest Speaker · Host' }),
      textClip('Subtitle', 4.5, 4, { text: 'Key takeaway quote here', y: 380 }),
    ],
  },
  {
    name: 'Khmer Greeting Card',
    tag: 'Square 1:1',
    about: 'Square social post with bilingual Khmer heading and English follow-up.',
    ratio: '1:1',
    clips: () => [
      textClip('Khmer title', 0, 3),
      textClip('Subtitle', 3, 3, { text: 'Hello and welcome', y: 0 }),
    ],
  },
  {
    name: 'Product Promo',
    tag: 'Square 1:1',
    about: 'Square showcase with product headline and call-to-action footer.',
    ratio: '1:1',
    clips: () => [
      textClip('Title', 0, 3, { text: 'Product Name', y: -360 }),
      textClip('Subtitle', 3, 3, { text: 'Order today', y: 360 }),
    ],
  },
];

export function TemplatesPage() {
  const newFromTemplate = useProjectStore((s) => s.newFromTemplate);
  return (
    <PageShell title="Templates">
      <div className="hm-wrap">
        <p className="muted" style={{ margin: '0 0 16px' }}>
          Pick a template to configure canvas aspect ratio and starter titles. Import your video or open Translate
          afterwards.
        </p>
        <div className="tpl-grid">
          {templates.map((t) => (
            <button key={t.name} className="tpl-card" onClick={() => newFromTemplate(t.clips(), t.ratio)}>
              <div className="tpl-preview">
                <i className="tpl-frame" style={{ aspectRatio: t.ratio.replace(':', '/') }}>
                  {t.ratio}
                </i>
                <span className="tpl-tag">{t.tag}</span>
              </div>
              <div className="tpl-body">
                <b>{t.name}</b>
                <span>{t.about}</span>
              </div>
            </button>
          ))}
        </div>
      </div>
    </PageShell>
  );
}
