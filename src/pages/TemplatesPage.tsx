import { PageShell } from './PageShell';
import { useProjectStore } from '../store/useProjectStore';
import type { AspectRatio } from '../types/editor';
import { textClip } from '../utils/textPresets';

const templates: { name: string; about: string; ratio: AspectRatio; clips: () => ReturnType<typeof textClip>[] }[] = [
  { name: 'Short video', about: 'Vertical, with a hook at the top and a caption below.', ratio: '9:16', clips: () => [textClip('Title', 0, 3, { text: 'Wait for it…', y: -600 }), textClip('Subtitle', 3, 4, { text: 'Tell them what happens', y: 620 })] },
  { name: 'YouTube intro', about: 'Widescreen title, then a lower third with your name.', ratio: '16:9', clips: () => [textClip('Title', 0, 3, { text: 'Episode title' }), textClip('Lower third', 3, 4)] },
  { name: 'Khmer greeting', about: 'Square greeting: Khmer first, then English.', ratio: '1:1', clips: () => [textClip('Khmer title', 0, 3), textClip('Subtitle', 3, 3, { text: 'Hello and welcome', y: 0 })] },
  { name: 'Product post', about: 'Square, with a product name and a call to action.', ratio: '1:1', clips: () => [textClip('Title', 0, 3, { text: 'Product name', y: -360 }), textClip('Subtitle', 3, 3, { text: 'Order today', y: 360 })] },
];

export function TemplatesPage() {
  const newFromTemplate = useProjectStore(s => s.newFromTemplate);
  return <PageShell title="Templates">
    <p className="muted">A template sets the frame size and titles. Import your own video and music afterwards.</p>
    <div className="home-actions">{templates.map(t => <button key={t.name} onClick={() => newFromTemplate(t.clips(), t.ratio)}>
      <i className="template-frame" style={{ aspectRatio: t.ratio.replace(':', '/') }}>{t.ratio}</i><b>{t.name}</b><span>{t.about}</span></button>)}</div>
  </PageShell>;
}
