import type { PreviewOverlay } from '../../utils/effects';

export function EffectOverlays({ overlays }: { overlays: PreviewOverlay[] }) {
  return <>{overlays.map((o, i) => <i key={i} className={`fx-${o.kind}`} style={{ opacity: o.opacity, backgroundColor: o.color }} />)}</>;
}
