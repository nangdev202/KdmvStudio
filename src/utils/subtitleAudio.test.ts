import { describe, expect, it } from 'vitest';
import { planSubtitleAudioTrack } from './subtitleAudio';
import { segmentKhmerWords } from './khmerCaptions';
import type { TimelineClipState } from '../types/editor';

const makeSub = (id: string, name: string, startTime: number, duration: number): TimelineClipState => ({
  id,
  trackId: 'text-1',
  type: 'text',
  src: '',
  name,
  startTime,
  duration,
  inPoint: 0,
  outPoint: duration,
  transform: { x: 0, y: 380, scale: 1, rotation: 0, opacity: 1 },
  color: '#B85D19',
  captionLanguage: 'km',
});

describe('subtitleAudio planner', () => {
  it('matches subtitle timestamps and fits speed when voice overflows into next subtitle', () => {
    const subs = [
      makeSub('s1', 'សួស្តីអ្នកទាំងអស់គ្នា', 1.0, 2.0),
      makeSub('s2', 'ស្វាគមន៍មកកាន់ឆានែល', 3.0, 2.5),
    ];
    const results = [
      {
        clipId: 's1',
        ok: true,
        filePath: '/tmp/s1.mp3',
        durationSec: 2.4, // longer than 1.92s slot before s2
        words: [{ word: 'សួស្តី', start: 0, end: 1.0 }],
      },
      {
        clipId: 's2',
        ok: true,
        filePath: '/tmp/s2.mp3',
        durationSec: 2.0,
      },
    ];

    let seq = 0;
    const planned = planSubtitleAudioTrack(subs, results, {
      trackId: 'vo-1',
      syncMode: 'match-timestamps',
      fitToSlot: true,
      newId: () => `id-${++seq}`,
    });

    expect(planned.audioClips).toHaveLength(2);
    expect(planned.audioClips[0].startTime).toBe(1.0);
    expect(planned.audioClips[0].speed).toBeGreaterThan(1);
    expect(planned.audioClips[0].startTime + planned.audioClips[0].duration).toBeLessThanOrEqual(3.0);
    expect(planned.audioClips[0].groupId).toBe(planned.subtitleUpdates.get('s1')?.groupId);
    expect(planned.subtitleUpdates.get('s1')?.captionWords?.[0].start).toBe(1.0);
  });

  it('retimes subtitles sequentially to match real voiceover durations', () => {
    const subs = [makeSub('s1', 'Line one', 0, 1.5), makeSub('s2', 'Line two', 1.6, 1.5)];
    const results = [
      { clipId: 's1', ok: true, filePath: '/tmp/1.mp3', durationSec: 2.5 },
      { clipId: 's2', ok: true, filePath: '/tmp/2.mp3', durationSec: 1.8 },
    ];
    const planned = planSubtitleAudioTrack(subs, results, {
      trackId: 'vo-1',
      syncMode: 'retime-subtitles',
      minGapSec: 0.1,
    });

    expect(planned.audioClips[0].startTime).toBe(0);
    expect(planned.audioClips[0].duration).toBe(2.5);
    expect(planned.audioClips[1].startTime).toBeCloseTo(2.6, 2);
    expect(planned.subtitleUpdates.get('s2')?.startTime).toBeCloseTo(2.6, 2);
    expect(planned.subtitleUpdates.get('s2')?.duration).toBe(1.8);
  });

  it('segments Khmer text into multiple karaoke word tokens', () => {
    const words = segmentKhmerWords('សួស្តីអ្នកទាំងអស់គ្នាស្វាគមន៍', 2, 5);
    expect(words.length).toBeGreaterThan(1);
    expect(words[0].start).toBe(2);
    expect(words.at(-1)?.end).toBeCloseTo(5, 2);
  });
});

