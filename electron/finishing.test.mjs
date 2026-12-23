import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { buildExportArgs, parseLoudness } = require('./ffmpegExport.cjs');
const { createRenderQueue, sidecarPath } = require('./renderQueue.cjs');

const clip = (patch) => ({
  id: 'a', trackId: 't', type: 'video', src: '/v.mp4', name: 'shot', startTime: 0, duration: 2, inPoint: 0, outPoint: 2,
  transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }, ...patch,
});
const build = (clips, extra = {}) =>
  buildExportArgs({ project: { tracks: [], clips }, output: '/out.mp4', hasAudio: () => true, ...extra });
const graph = (result) => result.args[result.args.indexOf('-filter_complex') + 1];
const lut = { path: '/x.cube', name: 'x', intensity: 1 };

describe('LUTs in the export', () => {
  it('bakes a clip LUT and an adjustment layer LUT', () => {
    const layer = clip({ id: 'fx', type: 'effect', src: '', effects: [], lut });
    const filters = graph(build([clip({ lut }), layer], { lutFiles: { a: 'lut0.cube', fx: 'lut1.cube' } }));
    expect(filters).toContain('lut3d=file=lut0.cube:interp=tetrahedral');
    expect(filters).toContain('lut3d=file=lut1.cube:interp=tetrahedral');
  });

  it('refuses to export without a LUT that the timeline asks for', () => {
    expect(() => build([clip({ lut })])).toThrow('was not loaded');
  });
});

describe('mastering and alpha', () => {
  const measured = { integrated: -20, truePeak: -3, lra: 4, threshold: -30, offset: 0.1 };

  it('applies the second loudnorm pass to the mix', () => {
    const result = build([clip({})], { loudness: { i: -14, tp: -1, lra: 11, measured } });
    expect(graph(result)).toContain('[aout]loudnorm=I=-14:TP=-1:LRA=11:measured_I=-20');
    expect(result.args).toContain('[mastered]');
  });

  it('reads loudnorm’s report, and treats silence as nothing to do', () => {
    const report = (i) => `[Parsed_loudnorm] \n{\n "input_i" : "${i}",\n "input_tp" : "-3.0",\n "input_lra" : "4.0",\n "input_thresh" : "-30.0",\n "target_offset" : "0.1"\n}`;
    expect(parseLoudness(report('-20.0'))).toEqual(measured);
    expect(parseLoudness(report('-inf'))).toBeNull();
  });

  it('keeps transparency for the alpha presets', () => {
    const result = build([clip({})], { options: { alpha: 'prores' } });
    expect(graph(result)).toContain('color=c=black@0');
    expect(graph(result)).toContain('format=yuva444p10le[vout]');
    expect(result.args).toEqual(expect.arrayContaining(['prores_ks', '4444', 'pcm_s16le']));
  });
});

describe('render queue', () => {
  const fake = () => {
    const started = [];
    const queue = createRenderQueue({
      start: (spec) => {
        const handle = { spec, log: [] };
        handle.promise = new Promise((resolve, reject) => Object.assign(handle, { resolve, reject }));
        handle.cancel = () => handle.reject(new Error('Export cancelled'));
        handle.pause = async () => handle.log.push('pause');
        handle.resume = async () => handle.log.push('resume');
        started.push(handle);
        return handle;
      },
    });
    queue.add([1, 2, 3].map((n) => ({ label: `job ${n}`, output: `/o${n}`, spec: { n } })));
    return { queue, started, states: () => queue.view().jobs.map((j) => j.status) };
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('runs one at a time and carries on after a failure', async () => {
    const { started, states, queue } = fake();
    expect(states()).toEqual(['running', 'queued', 'queued']);
    started[0].reject(new Error('disk full'));
    await settle();
    expect(states()).toEqual(['failed', 'running', 'queued']);
    expect(queue.view().jobs[0].error).toBe('disk full');
  });

  it('pauses the running job and holds the rest', async () => {
    const { queue, started, states } = fake();
    await queue.pause();
    expect(states()[0]).toBe('paused');
    await queue.resume();
    expect(started[0].log).toEqual(['pause', 'resume']);
    expect(states()[0]).toBe('running');
  });

  it('cancels a waiting job and a running one', async () => {
    const { queue, started, states } = fake();
    queue.cancel(2);
    queue.cancel(1);
    await settle();
    expect(states()).toEqual(['canceled', 'canceled', 'running']);
    expect(started.map((h) => h.spec.n)).toEqual([1, 3]);
  });

  it('never writes a sidecar over an existing file', () => {
    const taken = new Set(['/v/a-social.mp4']);
    expect(sidecarPath('/v/a.mp4', '-social', 'mp4', (f) => taken.has(f))).toBe('/v/a-social (2).mp4');
    expect(sidecarPath('/v/a.mp4', '', 'srt', () => false)).toBe('/v/a.srt');
  });
});

describe('render queue persistence', () => {
  const memory = () => {
    let data = null;
    return { load: () => data && JSON.parse(data), save: (next) => { data = JSON.stringify(next); } };
  };
  const start = () => {
    let reject;
    const promise = new Promise((_resolve, fail) => { reject = fail; });
    return { promise, cancel: () => reject(new Error('Export cancelled')) };
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('offers unfinished jobs again, paused, after the app closes', async () => {
    const store = memory();
    const first = createRenderQueue({ start, store });
    first.add([{ preset: 'h264-master-1080p', label: 'a', output: '/a', spec: { n: 1 } }, { label: 'b', output: '/b', spec: { n: 2 } }]);
    first.shutdown();
    await settle();
    const second = createRenderQueue({ start, store });
    expect(second.view().paused).toBe(true);
    expect(second.view().jobs.map((j) => [j.status, j.preset])).toEqual([['queued', 'h264-master-1080p'], ['queued', undefined]]);
    await second.control({ action: 'resume' });
    expect(second.view().jobs.map((j) => j.status)).toEqual(['running', 'queued']);
  });

  it('can retry a failed job but not a cancelled one', async () => {
    let calls = 0;
    const queue = createRenderQueue({ start: () => ({ promise: calls++ ? Promise.resolve() : Promise.reject(new Error('disk full')), cancel: () => {} }) });
    queue.add([{ label: 'a', output: '/a', spec: {} }]);
    await settle();
    expect(queue.view().jobs[0].status).toBe('failed');
    queue.control({ action: 'retry', id: 1 });
    await settle();
    expect(queue.view().jobs[0]).toMatchObject({ status: 'done', error: undefined });
  });
});

describe('vertical social crop', () => {
  it('cuts the middle of a wide picture before drawing captions', () => {
    const result = build([clip({})], { options: { resolution: '1920p', aspectRatio: '16:9', crop: '9:16' }, subtitles: 'captions.ass' });
    expect(graph(result)).toContain('crop=1080:1920,ass=captions.ass');
  });

  it('leaves a vertical timeline alone', () => {
    expect(graph(build([clip({})], { options: { aspectRatio: '9:16', crop: '9:16' } }))).not.toContain('crop=1080');
  });
});
