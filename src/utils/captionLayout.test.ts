import { describe, expect, it } from 'vitest';
import { boxColor, frameSize, placeClips, positionSpots, scopeIds, styleClips } from './captionLayout';
import { buildAssSubtitles } from './assSubtitles';

const clip = (id: string, patch: any = {}): any => ({
  id, trackId: 't1', type: 'text', src: '', name: 'សួស្តី', startTime: 0, duration: 1, inPoint: 0, outPoint: 1,
  transform: { x: 0, y: 432, scale: 1, rotation: 0, opacity: 1 }, captionLanguage: 'km', textStyle: { fontSize: 42 }, ...patch,
});

describe('caption layout', () => {
  const clips = [clip('a'), clip('b'), clip('title', { captionLanguage: undefined }), clip('locked', { trackId: 't2' })];

  it('reaches every unlocked caption, but never a title', () => {
    expect([...scopeIds(clips, 'a', true, new Set(['t2']))]).toEqual(['a', 'b']);
    expect([...scopeIds(clips, 'a', false)]).toEqual(['a']);
    expect([...scopeIds(clips, 'title', true)]).toEqual(['title']);
  });

  it('moves and restyles only the clips in scope', () => {
    const moved = placeClips(clips, new Set(['a', 'b']), { y: -405 });
    expect(moved.map((c) => c.transform.y)).toEqual([-405, -405, 432, 432]);
    const styled = styleClips(clips, new Set(['b']), { color: '#FF0000' });
    expect(styled[1].textStyle).toMatchObject({ fontSize: 42, color: '#FF0000' });
    expect(styled[0]).toBe(clips[0]);
  });

  it('keeps the usual caption line as the bottom spot', () => {
    expect(frameSize('9:16')).toEqual({ width: 1080, height: 1920 });
    expect(positionSpots('16:9')[7]).toEqual({ label: 'Bottom centre', x: 0, y: 432 });
  });

  it('reads see-through box colours', () => {
    expect(boxColor({ backgroundColor: '#18181CD9' })).toEqual({ hex: '#18181C', opacity: 0xd9 / 255 });
    expect(boxColor({ backgroundColor: '#FF0000', backgroundOpacity: 0.5 })).toEqual({ hex: '#FF0000', opacity: 0.5 });
    expect(boxColor(undefined)).toEqual({ hex: '#222228', opacity: 1 });
  });

  it('exports the chosen box, outline, highlight and weight', () => {
    const boxed = buildAssSubtitles({ tracks: [], clips: [clip('a', { textStyle: { backgroundPill: true, backgroundColor: '#FF0000', backgroundOpacity: 0.5, bold: true } })] });
    expect(boxed).toContain('\\3c&H000000FF&\\3a&H80&');
    expect(boxed).toContain('\\b1');
    const outlined = buildAssSubtitles({
      tracks: [],
      clips: [clip('a', { textStyle: { stroke: 4, strokeColor: '#00FF00', karaokeHighlight: true, highlightColor: '#FFD84D' }, captionWords: [{ word: 'សួស្តី', start: 0, end: 1 }] })],
    });
    expect(outlined).toContain('\\3c&H0000FF00&');
    expect(outlined).toContain('\\c&H004DD8FF&');
  });
});
