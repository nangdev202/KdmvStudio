import { describe, expect, it } from 'vitest';
import { cutRanges, findPauses, removeFillers, replaceText, shiftClips, splitCaption, textLength, wrapText } from './captionEdit';
import { decodeSrt, generateSrtSubtitles, parseSrt } from './srtSubtitles';
import { buildAssSubtitles } from './assSubtitles';
import { useTimelineStore } from '../store/useTimelineStore';

const caption = (id: string, startTime: number, duration: number, name: string, extra: any = {}): any => ({
  id, trackId: 'text-1', type: 'text', src: '', name, startTime, duration, inPoint: 0, outPoint: duration, captionLanguage: 'en',
  transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, color: '#B85D19', ...extra,
});

describe('caption layout', () => {
  it('wraps English and unspaced Khmer within the limit without losing text', () => {
    expect(wrapText('one two three four', 9)).toEqual(['one two', 'three', 'four']);
    const khmer = 'សួស្តីបងប្អូនទាំងអស់គ្នាថ្ងៃនេះយើងរៀនភាសាអង់គ្លេស';
    const lines = wrapText(khmer, 12);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe(khmer);
    expect(Math.max(...lines.map(textLength))).toBeLessThanOrEqual(12);
  });
  it('cuts a long caption into several that cover the same time', () => {
    const parts = splitCaption(caption('a', 2, 6, 'one two three four five six', { secondaryText: 'មួយ ពីរ' }), { maxCharsPerLine: 9, maxLines: 1 });
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]).toMatchObject({ id: 'a', startTime: 2 });
    expect(parts.at(-1)!.startTime + parts.at(-1)!.duration).toBeCloseTo(8);
    expect(parts.map(p => p.name).join(' ')).toBe('one two three four five six');
    expect(parts.map(p => p.secondaryText ?? '').join(' ').trim()).toBe('មួយ ពីរ');
  });
});

describe('caption editing', () => {
  it('shifts together, stopping at zero, and moves word timings', () => {
    const clips = [caption('a', 1, 1, 'x', { captionWords: [{ word: 'x', start: 1, end: 2 }] }), caption('b', 3, 1, 'y')];
    const out = shiftClips(clips, new Set(['a', 'b']), -5);
    expect(out.map(c => c.startTime)).toEqual([0, 2]);
    expect(out[0].captionWords![0]).toMatchObject({ start: 0, end: 1 });
  });
  it('replaces in both languages and treats the text literally', () => {
    const { clips, count } = replaceText([caption('a', 0, 1, 'Cat (1) cat', { secondaryText: 'cat' })], new Set(['a']), 'cat', '$&');
    expect(count).toBe(3);
    expect(clips[0]).toMatchObject({ name: '$& (1) $&', secondaryText: '$&' });
  });
  it('removes filler words and empty captions only', () => {
    const out = removeFillers([caption('a', 0, 1, 'Um, the umbrella'), caption('b', 1, 1, 'uh')], new Set(['a', 'b']));
    expect(out.map(c => c.name)).toEqual(['the umbrella']);
  });
  it('finds pauses over 0.8s and cuts them from every track', () => {
    const video = { ...caption('v', 0, 10, 'video'), type: 'video', trackId: 'video-1', captionLanguage: undefined, inPoint: 1, outPoint: 11 };
    const clips = [video, caption('a', 0, 2, 'a'), caption('b', 2.5, 1, 'b'), caption('c', 6, 1, 'c')];
    const pauses = findPauses(clips);
    expect(pauses).toEqual([{ start: 3.5, end: 6 }]);
    const out = cutRanges(clips, pauses, () => 'new');
    expect(out.filter(c => c.type === 'video').map(c => [c.startTime, c.duration, c.inPoint])).toEqual([[0, 3.5, 1], [3.5, 4, 7]]);
    expect(out.find(c => c.id === 'c')!.startTime).toBeCloseTo(3.5);
  });
});

describe('time offset history', () => {
  it('adds one undo step for a whole drag', () => {
    useTimelineStore.setState({ clips: [caption('a', 1, 1, 'x')], past: [], future: [] });
    const { tracks, clips, previewShift, commitPreview } = useTimelineStore.getState();
    for (const offset of [0.1, 0.5, 2]) previewShift({ tracks, clips }, new Set(['a']), offset);
    expect(useTimelineStore.getState().past).toHaveLength(0);
    commitPreview({ tracks, clips });
    expect(useTimelineStore.getState().past).toHaveLength(1);
    useTimelineStore.getState().undo();
    expect(useTimelineStore.getState().clips[0].startTime).toBe(1);
  });
});

describe('srt', () => {
  const srt = '\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>សួស្តី</i>\r\nHello\r\n\r\n2\r\n00:00:03.000 --> 00:00:04.000\r\n2024\r\n';
  it('reads Khmer, bilingual cues and numeric text, and round-trips', () => {
    const cues = parseSrt(decodeSrt(new TextEncoder().encode(srt).buffer as ArrayBuffer));
    expect(cues).toEqual([{ start: 1, end: 2.5, text: 'សួស្តី', secondaryText: 'Hello' }, { start: 3, end: 4, text: '2024' }]);
    const written = generateSrtSubtitles(cues.map(c => ({ startTime: c.start, duration: c.end - c.start, name: c.text, secondaryText: c.secondaryText })));
    expect(parseSrt(written)).toEqual(cues);
  });
  it('rejects text that is not UTF-8', () => {
    expect(() => decodeSrt(new Uint8Array([0xc0, 0xc1]).buffer)).toThrow();
  });
  it('stacks the second language in its own font and color', () => {
    const ass = buildAssSubtitles({ tracks: [], clips: [caption('a', 0, 1, 'សួស្តី', { secondaryText: 'Hello', textStyle: { fontFamily: 'Kantumruy Pro', secondaryColor: '#00C4CC', stroke: 2, backgroundPill: true } })] });
    expect(ass).toMatch(/,Pill,,.*\\fnKantumruy Pro.*សួស្តី\\N\{\\k0\\fnInter.*\\1c&H00CCC400&.*\}Hello/);
  });
});
