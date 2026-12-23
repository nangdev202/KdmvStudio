import { describe, expect, it } from 'vitest';
import { buildExportArgs, frameSize, unsupported } from './ffmpegExport.cjs';

const clip = (id, type, startTime, extra = {}) => ({ id, type, trackId: `${type}-1`, src: `/m/${id}.mp4`, name: id, startTime, duration: 2, inPoint: 0, transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, ...extra });
const build = (clips, tracks = []) => buildExportArgs({ project: { clips, tracks }, output: 'out.mp4', hasAudio: () => true });
const graph = result => result.args[result.args.indexOf('-filter_complex') + 1];

describe('export arguments', () => {
  it('includes every clip and lasts to the end of the timeline', () => {
    const result = build([clip('a', 'video', 0), clip('b', 'video', 5), clip('c', 'audio', 1)]);
    expect(result.args.filter(a => a === '-i')).toHaveLength(3);
    expect(result.duration).toBe(7);
    expect(graph(result)).toContain('amix=inputs=3');
    expect(graph(result)).toContain("between(t,5,7)");
  });
  it('drops hidden video and muted audio', () => {
    const result = build([clip('a', 'video', 0), clip('c', 'audio', 0)], [{ id: 'audio-1', muted: true }]);
    expect(result.args.filter(a => a === '-i')).toHaveLength(1);
    expect(() => build([clip('a', 'video', 0)], [{ id: 'video-1', hidden: true }])).toThrow('empty');
  });
  it('sizes the frame from resolution and aspect ratio', () => {
    expect(frameSize('1080p', '9:16')).toEqual({ width: 1080, height: 1920 });
    expect(frameSize('720p', '16:9')).toEqual({ width: 1280, height: 720 });
  });
  it('draws a dissolve by holding the first clip under the second', () => {
    const transitions = [{ type: 'Dissolve', durationSec: 1, clipAId: 'a', clipBId: 'b' }];
    const text = graph(build([clip('a', 'video', 0, { transitions }), clip('b', 'video', 2, { transitions })]));
    expect(text).toContain('tpad=stop_mode=clone:stop_duration=1');
    expect(text).toContain('fade=t=in:st=2:d=1:alpha=1');
    expect(text).toContain('between(t,0,3)');
  });
  it('animates keyframes and applies picture and sound effects', () => {
    const transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, keyframes: [{ property: 'x', time: 0, value: 0 }, { property: 'x', time: 1, value: 100 }] };
    const text = graph(build([clip('a', 'video', 2, { transform, blur: 50, mirror: true, pitch: 12, denoise: true })]));
    expect(text).toContain('if(lt((t-2),1),0+(100)*((t-2)-0)/1,100)');
    for (const filter of ['hflip', 'gblur=sigma=10', 'afftdn', 'asetrate=96000', 'atempo=0.5']) expect(text).toContain(filter);
  });
  it('holds one silent frame for a freeze', () => {
    const text = graph(build([clip('a', 'video', 0, { freeze: true })]));
    expect(text).toContain('trim=end_frame=1');
    expect(text).not.toContain('atrim=start');
  });
  it('exports speed curves with matching segmented video and pitch-preserving audio timing',()=>{
    const curve={mode:'curve',speed:1,reversed:false,preset:'Reset',points:[{x:0,y:.5},{x:.5,y:2},{x:1,y:.5}]};
    const text=graph(build([clip('curve','video',0,{speedConfig:curve})]));
    expect(text).toContain('concat=n=24:v=1:a=0[vcurve0]');
    expect(text).toContain('concat=n=24:v=0:a=1[acurve0]');
    expect(text).toContain('split=24');expect(text).toContain('asplit=24');
    expect(text).toContain('atempo=');
    expect(unsupported({clips:[clip('curve','video',0,{speedConfig:curve})]})).toEqual([]);
  });
  it('names effects it cannot render', () => {
    expect(unsupported({ clips: [clip('a', 'video', 0, { mask: { shape: 'circle' } })] })).toEqual([]); // masks are drawn now
  });
});
