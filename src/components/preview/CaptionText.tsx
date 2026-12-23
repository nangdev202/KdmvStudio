import type { TimelineClipState } from '../../types/editor';
import { evenWords, fontForLine, wordLines } from '../../utils/captionEdit';

export function CaptionText({ clip, time }: { clip: TimelineClipState; time: number }) {
  const style = clip.textStyle;
  const karaoke = clip.type === 'text' && style?.karaokeHighlight;
  const words = karaoke ? clip.captionWords ?? evenWords(clip.name, clip.startTime, clip.duration) : [];
  const second = clip.secondaryText;
  return <span className="layer-text" style={{
    fontSize: `${(style?.fontSize ?? 42) / 10.8}cqmin`, color: style?.color,
    fontFamily: second ? fontForLine(clip.name, style?.fontFamily) : style?.fontFamily,
    WebkitTextStroke: `${style?.stroke ?? 0}px #0F0F12`, textShadow: style?.dropShadow ? '0 2px 5px #000' : 'none',
    background: style?.backgroundPill ? '#222228' : 'transparent', padding: style?.backgroundPill ? '6px 12px' : '0', borderRadius: 6,
  }}>
    {karaoke
      ? wordLines(clip.name, words).map((line, n) => <span className="caption-line" key={n}>{line.map((w, i) => <span className={time >= w.start && time <= w.end ? 'karaoke-word active' : 'karaoke-word'} key={i}>{w.word}{' '}</span>)}</span>)
      : clip.name}
    {second && <span className="caption-second" style={{ color: style?.secondaryColor ?? '#00C4CC', fontFamily: fontForLine(second, style?.fontFamily) }}>{second}</span>}
  </span>;
}
