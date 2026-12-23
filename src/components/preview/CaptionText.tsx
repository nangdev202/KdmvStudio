import type { TimelineClipState } from '../../types/editor';
import { evenWords, fontForLine, wordLines } from '../../utils/captionEdit';
import { computeTextAnimation } from '../../utils/textAnimations';
import { KHMER_CLUSTER } from '../../utils/khmerCaptions';

function sliceGraphemes(text: string, ratio: number): string {
  if (ratio >= 1) return text;
  // whole syllables: cutting inside one would show a loose subscript marker
  const units = text.match(KHMER_CLUSTER) ?? [];
  return units.slice(0, Math.max(1, Math.round(units.length * ratio))).join('');
}

export function CaptionText({ clip, time }: { clip: TimelineClipState; time: number }) {
  const style = clip.textStyle;
  const karaoke = clip.type === 'text' && style?.karaokeHighlight;
  const words = karaoke ? clip.captionWords ?? evenWords(clip.name, clip.startTime, clip.duration) : [];
  const second = clip.secondaryText;
  const anim = computeTextAnimation(style, Math.max(0, time - clip.startTime), clip.duration);
  const displayName = anim.visibleRatio !== undefined ? sliceGraphemes(clip.name, anim.visibleRatio) : clip.name;

  return (
    <span
      className="layer-text"
      style={{
        fontSize: `${(style?.fontSize ?? 42) / 10.8}cqmin`,
        color: style?.color,
        fontFamily: `'${(second ? fontForLine(clip.name, style?.fontFamily) : style?.fontFamily) ?? 'Kantumruy Pro'}', 'Kantumruy Pro', sans-serif`,
        WebkitTextStroke: `${((style?.stroke ?? 0) * 2) / 10.8}cqmin #0F0F12`,
        paintOrder: 'stroke fill',
        textShadow: style?.dropShadow ? '0 2px 5px #000' : 'none',
        background: style?.backgroundPill ? '#222228' : 'transparent',
        padding: style?.backgroundPill ? '6px 12px' : '0',
        borderRadius: 6,
        opacity: anim.opacity,
        transform: `translate(${anim.translateX / 10.8}cqmin, ${anim.translateY / 10.8}cqmin) scale(${anim.scale})`,
      }}
    >
      {karaoke
        ? wordLines(clip.name, words).map((line, n) => (
            <span className="caption-line" key={n}>
              {line.map((w, i) => (
                <span className={time >= w.start && time <= w.end ? 'karaoke-word active' : 'karaoke-word'} key={i}>
                  {w.word}
                  {/* Khmer words are written together; other words are spaced, as in the export */}
                  {/[\u1780-\u17FF]$/.test(w.word) && /^[\u1780-\u17FF]/.test(line[i + 1]?.word ?? '') ? '' : ' '}
                </span>
              ))}
            </span>
          ))
        : displayName}
      {second && (
        <span
          className="caption-second"
          style={{ color: style?.secondaryColor ?? '#00C4CC', fontFamily: `'${fontForLine(second, style?.fontFamily)}', 'Kantumruy Pro', sans-serif` }}
        >
          {second}
        </span>
      )}
    </span>
  );
}
