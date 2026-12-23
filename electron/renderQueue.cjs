/** Exports waiting their turn. It lives in the main process, so it carries on when the Export window is closed. */
const fs = require('fs');
const path = require('path');

/**
 * `start(job, onProgress)` begins one job and returns { promise, cancel, pause?, resume? }.
 * Jobs run one at a time, in the order added. `store` ({ load, save }) keeps them between runs of the app.
 */
function createRenderQueue({ start, onChange = () => {}, store }) {
  const jobs = [];
  let current = null; // { job, handle }
  let paused = false;
  let nextId = 1;
  let stopping = false;

  // Unfinished jobs from the last run start over, and wait until the user resumes.
  for (const saved of store?.load()?.jobs ?? []) {
    const pending = ['queued', 'running', 'paused'].includes(saved.status);
    if (pending && !saved.spec) continue;
    jobs.push(pending ? { ...saved, status: 'queued', progress: 0 } : saved);
    paused ||= pending;
    nextId = Math.max(nextId, saved.id + 1);
  }
  /** Progress ticks are not worth a disk write; everything else is. */
  const persist = () => store?.save({ jobs });

  const view = () => ({
    paused,
    jobs: jobs.map(({ id, preset, label, output, status, progress, error }) => ({ id, preset, label, output, status, progress, error })),
  });
  const changed = (save = true) => {
    if (save) persist();
    onChange(view());
  };

  async function pump() {
    if (current || paused || stopping) return;
    const job = jobs.find((j) => j.status === 'queued');
    if (!job) return;
    job.status = 'running';
    current = { job, handle: null };
    changed();
    try {
      current.handle = start(job.spec, (percent) => {
        job.progress = percent;
        changed(false);
      });
      await current.handle.promise;
      if (stopping) return;
      if (job.status !== 'canceled') Object.assign(job, { status: 'done', progress: 100 });
    } catch (error) {
      // the app is closing: what was saved must still say this job is unfinished
      if (stopping) return;
      if (job.status !== 'canceled') Object.assign(job, { status: 'failed', error: error.message });
    }
    // the project snapshot can be large; a failed job keeps it so it can be retried
    if (job.status !== 'failed') job.spec = null;
    current = null;
    changed();
    void pump();
  }

  return {
    view,
    add(list) {
      for (const { preset, label, output, spec } of list) jobs.push({ id: nextId++, preset, label, output, spec, status: 'queued', progress: 0 });
      changed();
      void pump();
    },
    cancel(id) {
      const job = jobs.find((j) => j.id === id);
      if (!job || !['queued', 'running', 'paused'].includes(job.status)) return;
      job.status = 'canceled';
      if (current?.job === job) current.handle?.cancel();
      else job.spec = null;
      changed();
    },
    async pause() {
      paused = true;
      if (current?.job.status === 'running' && current.handle?.pause) {
        const { job, handle } = current;
        try {
          await handle.pause();
          if (job.status === 'running') job.status = 'paused';
        } catch (error) {
          job.error = error.message;
        }
      }
      changed();
    },
    async resume() {
      paused = false;
      if (current?.job.status === 'paused') {
        const { job, handle } = current;
        try {
          await handle.resume();
          job.status = 'running';
          delete job.error;
        } catch (error) {
          job.error = error.message;
        }
      }
      changed();
      void pump();
    },
    clear() {
      for (let i = jobs.length - 1; i >= 0; i--) {
        if (['done', 'failed', 'canceled'].includes(jobs[i].status)) jobs.splice(i, 1);
      }
      changed();
    },
    retry(id) {
      const job = jobs.find((j) => j.id === id);
      if (job?.status !== 'failed' || !job.spec) return;
      Object.assign(job, { status: 'queued', progress: 0 });
      delete job.error;
      changed();
      void pump();
    },
    control({ action, id } = {}) {
      if (action === 'cancel') return this.cancel(id);
      if (action === 'retry') return this.retry(id);
      if (action === 'pause') return this.pause();
      if (action === 'resume') return this.resume();
      if (action === 'clear') return this.clear();
    },
    /** Stops the running export without marking it cancelled, so it is offered again next time. */
    shutdown() {
      stopping = true;
      persist();
      current?.handle?.cancel();
    },
  };
}

/** The queue's file. Written to a temporary file first, so a crash cannot leave half of it. */
function fileStore(file) {
  return {
    load() {
      try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        return null;
      }
    },
    save(data) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
        fs.renameSync(`${file}.tmp`, file);
      } catch (error) {
        console.warn('Could not save the render queue:', error.message);
      }
    },
  };
}

/** `name.mp4` + '-proxy', '.mp4' gives `name-proxy.mp4`, numbered if that is taken. */
function sidecarPath(main, suffix, ext, exists = fs.existsSync) {
  const stem = main.slice(0, main.length - path.extname(main).length);
  let out = `${stem}${suffix}.${ext}`;
  for (let n = 2; exists(out) && out !== main; n++) out = `${stem}${suffix} (${n}).${ext}`;
  return out;
}

/** The export features that need the main process: LUT files, loudness and the queue. */
function registerExportTools({ app, ipcMain, dialog, BrowserWindow, exportTimeline, measureLoudness }) {
  const readLut = (file) => {
    try {
      if (path.extname(file).toLowerCase() !== '.cube') throw new Error('Choose a .cube file.');
      if (fs.statSync(file).size > 20 * 1024 * 1024) throw new Error('This LUT file is too large.');
      return { ok: true, text: fs.readFileSync(file, 'utf8') };
    } catch (error) {
      return { ok: false, text: '', error: error.message };
    }
  };
  ipcMain.handle('lut:read', (_e, file) => readLut(String(file)));
  ipcMain.handle('lut:pick', async (event) => {
    const picked = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
      properties: ['openFile'],
      filters: [{ name: '3D LUT', extensions: ['cube'] }],
    });
    if (picked.canceled) return null;
    const file = picked.filePaths[0];
    return { path: file, name: path.basename(file), ...readLut(file) };
  });
  ipcMain.handle('audio:measure-loudness', async (_e, payload) => {
    try {
      return { ok: true, measured: await measureLoudness(payload) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  let sender = null;
  const queue = createRenderQueue({
    store: fileStore(path.join(app.getPath('userData'), 'render-queue.json')),
    start: (spec, onProgress) => {
      if (spec.content === undefined) return exportTimeline(spec, onProgress);
      return { promise: fs.promises.writeFile(spec.output, spec.content, 'utf8'), cancel: () => {} };
    },
    onChange: (state) => {
      if (sender && !sender.isDestroyed()) sender.send('renderQueue:onProgress', state);
    },
  });

  ipcMain.handle('renderQueue:list', (event) => {
    sender = event.sender;
    return queue.view();
  });
  ipcMain.handle('renderQueue:enqueue', async (event, { jobs, project, luts, loudness, name }) => {
    sender = event.sender;
    const picked = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
      title: 'Name the render (other files are saved next to it)',
      defaultPath: path.join(app.getPath('videos'), `${String(name || 'kdmv-export').replace(/[<>:"/\\|?*]/g, '_')}.mp4`),
      filters: [{ name: 'Video', extensions: ['mp4'] }],
    });
    if (picked.canceled) return { ok: false };
    const main = picked.filePath;
    const taken = new Set(queue.view().jobs.map((j) => j.output));
    const sources = new Set(project.clips.filter((c) => c.src).map((c) => path.resolve(c.src)));
    queue.add(
      jobs.map((job, i) => {
        // the first video keeps the chosen name; the rest get a suffix
        const exists = (file) => fs.existsSync(file) || taken.has(file) || sources.has(file);
        const output = i === 0 && job.ext === 'mp4' && !job.suffix && !taken.has(main) && !sources.has(main) ? main : sidecarPath(main, job.suffix, job.ext, exists);
        taken.add(output);
        const spec = job.content === undefined
          ? { project, luts, loudness, options: job.options, subtitles: job.subtitles, output }
          : { content: job.content, output };
        return { preset: job.preset, label: job.label, output, spec };
      })
    );
    return { ok: true };
  });
  ipcMain.handle('renderQueue:control', (_e, command) => queue.control(command));
  app.on('before-quit', () => queue.shutdown());
}

module.exports = { createRenderQueue, fileStore, sidecarPath, registerExportTools };
