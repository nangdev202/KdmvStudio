import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type {
  AudioGenRequest,
  AudioGenResult,
  SubtitleTtsBatchRequest,
  SubtitleTtsBatchResult,
  SubtitleTtsProgress,
  TtsErrorCode,
  TtsSynthesizeRequest,
  TtsSynthesizeResult,
  TtsProviderId,
} from '../src/types/audioGen';
import type { SpeakerVoiceProfile } from '../src/types/audioGen';
import { synthesizeRemoteVoice, type RemoteVoiceOptions } from './voxcpmRemote.ts';
import { routeClone } from './voiceCloneRouter.ts';
import type { CloneBackend, LocalCloneEngine } from '../src/types/audioGen';
import { runCapabilityRoute } from '../src/utils/aiRouterService.ts';

/** Selects the configured TTS worker path, falling back to the bundled canonical worker. */
export function resolveTtsWorkerPath(configuredPath?: string, bundledPath = ''): string {
  return configuredPath?.trim() || bundledPath;
}

type TtsProvider = { id: TtsProviderId; generate(text: string, out: string, profile?: SpeakerVoiceProfile, signal?: AbortSignal, request?: Partial<TtsSynthesizeRequest>): Promise<{durationSec?:number;sampleRate?:number;device?:string;filePath?:string;providerUsed?:import('../src/types/audioGen').CloneProvider;modelId?:string;fallbackReason?:string}>; health?(signal?:AbortSignal): Promise<{ok:boolean; device?:string; error?:string; errorCode?:TtsErrorCode; loaded?:boolean}> };
let localWorker: ReturnType<typeof spawn> | undefined;
let workerBuffer = '';
/** Which script the running worker is: only one holds the graphics card at a time. */
let workerScript = '';
/** The first line also loads the model, and a small GPU is slow. Cutting it off early only reloads it again. */
const LOCAL_VOX_TIMEOUT_MS = 900_000;
const workerPending=new Map<string,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>;signal?:AbortSignal;abort?:()=>void}>();
const activeProviderControllers=new Set<AbortController>();
const errorCode=(value:unknown):TtsErrorCode=>['MODEL_MISSING','VRAM_INSUFFICIENT','WORKER_CRASHED','TIMEOUT','CANCELLED','REMOTE_UNAVAILABLE'].includes(String(value))?value as TtsErrorCode:'UNKNOWN';
export function mapTtsErrorCode(code?:string,message=''):TtsErrorCode {
  if(code)return errorCode(code);
  const lower=message.toLowerCase();
  if(lower.includes('timeout')||lower.includes('timed out'))return 'TIMEOUT';
  if(lower.includes('out of memory')||lower.includes('vram'))return 'VRAM_INSUFFICIENT';
  if(lower.includes('model')&&(/missing|not found|not installed/.test(lower)))return 'MODEL_MISSING';
  if(lower.includes('worker')||lower.includes('python was not found'))return 'WORKER_CRASHED';
  return 'UNKNOWN';
}
/** Unloads the local voice model when nothing is waiting on it. */
export function releaseLocalTts() {
  if (workerPending.size) return;
  localWorker?.kill(); localWorker=undefined; workerBuffer='';
}
export function cancelLocalTts() {
  localWorker?.kill(); localWorker=undefined; workerBuffer='';
  for(const controller of activeProviderControllers)controller.abort();activeProviderControllers.clear();
  for(const [id,p] of workerPending){clearTimeout(p.timer);p.signal?.removeEventListener('abort',p.abort!);p.reject(Object.assign(new Error('TTS request cancelled.'),{errorCode:'CANCELLED'}));workerPending.delete(id);}
}
function linkedController(parent?:AbortSignal){const controller=new AbortController();const abort=()=>controller.abort();parent?.addEventListener('abort',abort,{once:true});activeProviderControllers.add(controller);return {controller,dispose:()=>{parent?.removeEventListener('abort',abort);activeProviderControllers.delete(controller);}};}
let onLocalVoice: (() => void) | undefined;
export const setLocalVoiceHook = (hook: () => void) => { onLocalVoice = hook; };
function localCall(python: string, script: string, request: object, timeoutMs=600000, signal?:AbortSignal): Promise<any> {
  onLocalVoice?.();
  if (localWorker && workerScript !== script) {
    if (workerPending.size) return Promise.reject(Object.assign(new Error('The local voice is still busy.'), { errorCode: 'WORKER_CRASHED' }));
    releaseLocalTts();
  }
  if (!localWorker || localWorker.killed) {
    workerScript = script;
    localWorker = spawn(python, [script, '--backend', 'voxcpm2', '--server'], { stdio: ['pipe','pipe','pipe'], windowsHide:true });
    try { if (localWorker.pid) os.setPriority(localWorker.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    localWorker.stdout?.on('data', chunk => { workerBuffer += chunk.toString(); let i; while ((i=workerBuffer.indexOf('\n'))>=0) { const line=workerBuffer.slice(0,i); workerBuffer=workerBuffer.slice(i+1);try{const result=JSON.parse(line);const pending=workerPending.get(String(result.id));if(pending){clearTimeout(pending.timer);pending.signal?.removeEventListener('abort',pending.abort!);workerPending.delete(String(result.id));pending.resolve(result);}}catch{} } });
    localWorker.on('error', e=>{for(const [id,p] of workerPending){clearTimeout(p.timer);p.reject(Object.assign(new Error(e.message),{errorCode:'WORKER_CRASHED'}));workerPending.delete(id);}localWorker=undefined;});
    const started = localWorker;
    started.on('exit', code => { if (localWorker && localWorker !== started) return; localWorker=undefined;workerBuffer='';for(const [id,p] of workerPending){clearTimeout(p.timer);p.reject(Object.assign(new Error(`VoxCPM2 worker exited (${code}).`),{errorCode:'WORKER_CRASHED'}));workerPending.delete(id);} });
  }
  const id=`tts-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
  return new Promise((resolve,reject)=>{if(signal?.aborted)return reject(Object.assign(new Error('TTS request cancelled.'),{errorCode:'CANCELLED'}));const timer=setTimeout(()=>{workerPending.delete(id);cancelLocalTts();reject(Object.assign(new Error('VoxCPM2 timed out.'),{errorCode:'TIMEOUT'}));},timeoutMs);const abort=()=>{cancelLocalTts();};workerPending.set(id,{resolve,reject,timer,signal,abort});signal?.addEventListener('abort',abort,{once:true});try{localWorker!.stdin!.write(JSON.stringify({...request,id})+'\n');}catch(error){workerPending.delete(id);clearTimeout(timer);reject(Object.assign(new Error(String(error)),{errorCode:'WORKER_CRASHED'}));}});
}

export function createTtsProviders(options: {pythonBinary:string; /** Python that has VoxCPM2 and a GPU build of PyTorch. */ voxPythonBinary?:string; workerPath:string; modelPath?:string; remoteUrl?:string; remoteKey?:string; remoteType?:RemoteVoiceOptions['type']; generation?:RemoteVoiceOptions['generation']; /** The voice_clone_worker.py script, for local engines other than VoxCPM2. */ cloneWorkerPath?:string; cloneBackend?:CloneBackend; localCloneEngine?:LocalCloneEngine; gptSovitsUrl?:string; rvcModelsDir?:string; timeoutMs?:number; fetchImpl?:(url:string,init:RequestInit)=>Promise<Response>}): Record<string,TtsProvider> {
  const timeout=options.timeoutMs ?? 120000;
  const voxPython=options.voxPythonBinary||options.pythonBinary;
  const providers: Record<string,TtsProvider> = {
    edge_tts: { id:'edge_tts', async generate(text,out,_profile,signal,request) { const edgeOut=out.replace(/\.wav$/i,'.mp3');return new Promise((resolve,reject)=>{if(signal?.aborted)return reject(Object.assign(new Error('TTS request cancelled.'),{errorCode:'CANCELLED'}));const proc=spawn(options.pythonBinary,[options.workerPath,'--backend','edge_tts',`--text=${text}`,`--voice=${request?.voiceId||'km-KH-PisethNeural'}`,`--lang=${request?.language||'km'}`,`--speed=${Number(request?.speed)||1}`,`--pitch=${Number(request?.pitchSemitones)||0}`,`--out=${edgeOut}`],{windowsHide:true});let log='';const timer=setTimeout(()=>proc.kill(),request?.timeoutMs||timeout);const abort=()=>proc.kill();signal?.addEventListener('abort',abort,{once:true});proc.stderr?.on('data',d=>log=(log+d.toString()).slice(-500));proc.on('error',error=>reject(Object.assign(error,{errorCode:'WORKER_CRASHED'})));proc.on('close',code=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);if(signal?.aborted)return reject(Object.assign(new Error('TTS request cancelled.'),{errorCode:'CANCELLED'}));if(code!==0)return reject(Object.assign(new Error(log.trim()||`Edge TTS worker failed (${code}).`),{errorCode:'REMOTE_UNAVAILABLE'}));resolve({filePath:edgeOut});});});} },
    voxcpm2_local: { id:'voxcpm2_local', health:async(signal)=>localCall(voxPython,options.workerPath,{op:'health',modelPath:options.modelPath},timeout,signal), async generate(text,out,voiceProfile,signal,request) { const linked=linkedController(signal);try{const r=await localCall(voxPython,options.workerPath,{text,out,voiceProfile,modelPath:options.modelPath,generation:options.generation,targetDurationMs:request?.targetDurationMs,fitMode:request?.fitMode},Math.max(request?.timeoutMs??timeout,LOCAL_VOX_TIMEOUT_MS),linked.controller.signal); if(!r.ok) throw Object.assign(new Error(r.error || 'VoxCPM2 local generation failed.'),{errorCode:r.errorCode});return r;}finally{linked.dispose();} } },
    voxcpm2_remote: { id:'voxcpm2_remote', async generate(text,out,voiceProfile,signal,request) { if(!options.remoteUrl) throw Object.assign(new Error('Set the remote VoxCPM2 URL in Settings (Voice).'),{errorCode:'REMOTE_UNAVAILABLE'});const linked=linkedController(signal);const controller=linked.controller; const timer=setTimeout(()=>controller.abort(),request?.timeoutMs??timeout); try { fs.writeFileSync(out,await synthesizeRemoteVoice({url:options.remoteUrl,key:options.remoteKey,type:options.remoteType,generation:options.generation,fetchImpl:options.fetchImpl},{text,profile:voiceProfile,targetDurationMs:request?.targetDurationMs,fitMode:request?.fitMode,signal:controller.signal}));return {sampleRate:48000}; } catch(error){if(signal?.aborted)throw Object.assign(new Error('TTS request cancelled.'),{errorCode:'CANCELLED'});if(controller.signal.aborted)throw Object.assign(new Error('Remote TTS timed out.'),{errorCode:'TIMEOUT'});throw error;}finally {clearTimeout(timer);linked.dispose();} } },
  };

  // a character's copied voice goes through the router, whichever VoxCPM2 engine asked for it
  const plainLocal = providers.voxcpm2_local.generate;
  const plainRemote = providers.voxcpm2_remote.generate;
  const characterVoice: TtsProvider['generate'] = (text, out, profile, signal, request) => {
    const character = profile!.character!;
    const engine = options.localCloneEngine ?? 'voxcpm2';
    const registered = character.remote && character.remote.url === options.remoteUrl ? character.remote.voiceId : undefined;
    const unavailableReason = !options.remoteUrl ? 'no online server is set' : options.remoteType === 'openai' ? 'the online server cannot copy a voice' : undefined;
    return routeClone({
      choice: profile!.cloneBackend ?? options.cloneBackend ?? 'auto',
      cancelled: () => Boolean(signal?.aborted),
      remote: {
        unavailable: unavailableReason,
        run: async () => {
          const result = await plainRemote(text, out, { ...profile!, voiceId: registered ?? profile!.voiceId }, signal, { ...request, timeoutMs: Math.min(request?.timeoutMs ?? timeout, timeout) });
          return { ...result, modelId: registered ?? `voxcpm2:${options.remoteType ?? 'custom'}` };
        },
      },
      local: {
        run: async () => {
          if (engine === 'voxcpm2') {
            const result = await plainLocal(text, out, profile, signal, request);
            return { ...result, modelId: options.modelPath || 'openbmb/VoxCPM2' };
          }
          if (!options.cloneWorkerPath) throw Object.assign(new Error('The local voice worker is missing.'), { errorCode: 'MODEL_MISSING' });
          const linked = linkedController(signal);
          try {
            const reply = await localCall(voxPython, options.cloneWorkerPath, {
              engine, characterId: character.characterId, gender: profile!.gender, text, out, language: request?.language ?? 'km',
              referenceClips: character.references.length ? character.references : [profile!.referenceAudioPath],
              transcript: profile!.referenceTranscript, modelPath: options.modelPath, generation: options.generation,
              gptSovitsUrl: options.gptSovitsUrl, rvcModelsDir: options.rvcModelsDir,
            }, LOCAL_VOX_TIMEOUT_MS, linked.controller.signal);
            if (!reply.ok) throw Object.assign(new Error(reply.error || 'Local voice cloning failed.'), { errorCode: reply.errorCode });
            return { filePath: reply.out as string, durationSec: reply.durationSec as number | undefined, modelId: String(reply.modelId) };
          } finally {
            linked.dispose();
          }
        },
      },
    });
  };
  providers.voxcpm2_local.generate = (text, out, profile, signal, request) => (profile?.character ? characterVoice : plainLocal)(text, out, profile, signal, request);
  providers.voxcpm2_remote.generate = (text, out, profile, signal, request) => (profile?.character ? characterVoice : plainRemote)(text, out, profile, signal, request);
  return providers;
}

/** A character voice may fall back to the slow local model, so the outer limit must allow for that. */
function roomForLocal(route: import('../src/types/aiRouter').CapabilityRoute, profile?: SpeakerVoiceProfile) {
  return profile?.character
    ? { ...route, fallbackOrder: [], retries: 0, timeoutMs: LOCAL_VOX_TIMEOUT_MS }
    : route;
}

/** What the workers and Settings can report without speaking a line. */
export async function localCloneHealth(python: string, script: string, request: { gptSovitsUrl?: string; rvcModelsDir?: string }) {
  return localCall(python, script, { op: 'health', ...request }, 120_000);
}

export async function synthesizeTts(req:TtsSynthesizeRequest,cfg:AudioGenWorkerConfig,signal?:AbortSignal):Promise<TtsSynthesizeResult>{
  const outputDir=cfg.outputDir;fs.mkdirSync(outputDir,{recursive:true});const out=path.join(outputDir,`tts_${Date.now()}_${Math.random().toString(36).slice(2,7)}.wav`);
  try{const route=req.route||{primaryProvider:req.provider,fallbackOrder:[],timeoutMs:req.timeoutMs||120000,retries:0};if(route.primaryProvider==='voxcpm2_local')route.timeoutMs=Math.max(route.timeoutMs,LOCAL_VOX_TIMEOUT_MS);const routed=await runCapabilityRoute('tts',roomForLocal(route,req.voiceProfile),Object.fromEntries(Object.entries(cfg.providers||{}).map(([id,provider])=>[id,async(routeSignal)=>provider.generate(req.text,out,req.voiceProfile,routeSignal,req)])),{signal});const {providerUsed,modelId,fallbackReason}=routed.value??{};return {ok:true,providerUsed,modelId,fallbackReason,filePath:routed.value?.filePath||out,provider:routed.provider as TtsProviderId,durationSec:routed.value?.durationSec,sampleRate:routed.value?.sampleRate,device:routed.value?.device};}
  catch(error){return {ok:false,provider:req.provider,error:error instanceof Error?error.message:String(error),errorCode:errorCode((error as any)?.errorCode)};}
}

export interface AudioGenWorkerConfig {
  outputDir: string;
  pythonBinary: string;
  ttsScriptPath: string;
  /** Shown when the Python packages are missing */
  setupHint?: string;
  /** Optional REST endpoint returning audio/mpeg or audio/wav */
  musicApiUrl?: string;
  musicApiKey?: string;
  onSubtitleProgress?: (progress: SubtitleTtsProgress) => void;
  providers?: Record<string,TtsProvider>;
  defaultProvider?: string;
  ttsRoute?: import('../src/types/aiRouter').CapabilityRoute;
}

/** A quiet faded tone as a mono 16-bit wav. It marks where music or an effect will go; it is not generated audio. */
export function placeholderWav(seconds: number, frequency: number, rate = 48000): Buffer {
  const count = Math.round(seconds * rate);
  const out = Buffer.alloc(44 + count * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + count * 2, 4); out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    const fade = Math.min(1, t / 0.4, (seconds - t) / 0.5);
    out.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * t) * 1600 * Math.max(0, fade)), 44 + i * 2);
  }
  return out;
}

export async function generateAudioAsset(req: AudioGenRequest, cfg: AudioGenWorkerConfig): Promise<AudioGenResult> {
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const role = req.mode === 'tts' ? 'dialogue' : req.mode;
  const suggestedName = req.mode === 'tts' ? `VO_${req.language.toUpperCase()}_${stamp}` : `${req.mode === 'music' ? 'BGM' : 'SFX'}_${stamp}`;
  const fail = (error: string): AudioGenResult => ({ ok: false, role, suggestedName, error });
  fs.mkdirSync(cfg.outputDir, { recursive: true });

  if (req.mode === 'tts') {
    if (!req.text.trim()) return fail('Type the words to speak.');
    const outPath = path.join(cfg.outputDir, `tts_${stamp}.mp3`);
    const timingsPath = path.join(cfg.outputDir, `tts_${stamp}.timings.json`);
    const providerId = req.provider ?? cfg.defaultProvider;
    const provider = providerId && cfg.providers?.[providerId];
    if (provider) {
      // VoxCPM2 writes wav
      const voicePath = outPath.replace(/mp3$/, 'wav');
      try { const route=cfg.ttsRoute?{...cfg.ttsRoute,primaryProvider:providerId}: {primaryProvider:providerId,fallbackOrder:[],timeoutMs:120000,retries:0};if(route.primaryProvider==='voxcpm2_local')route.timeoutMs=Math.max(route.timeoutMs,LOCAL_VOX_TIMEOUT_MS);const routed=await runCapabilityRoute('tts',roomForLocal(route,req.voiceProfile),Object.fromEntries(Object.entries(cfg.providers||{}).map(([id,implementation])=>[id,async(signal)=>implementation.generate(req.text,voicePath,req.voiceProfile,signal,req)])));const result=routed.value;return {ok:true,filePath:result.filePath||voicePath,durationSec:result?.durationSec,role,suggestedName}; }
      catch (err) { return fail(err instanceof Error ? err.message : String(err)); }
    }
    const error = await new Promise<string>((resolve) => {
      // `=` keeps text that starts with a dash from being read as an option
      const proc = spawn(cfg.pythonBinary, [
        cfg.ttsScriptPath,
        `--text=${req.text}`,
        `--voice=${req.voiceId}`,
        `--lang=${req.language}`,
        `--speed=${Number(req.speed)}`,
        `--pitch=${Number(req.pitchSemitones)}`,
        `--out=${outPath}`,
        `--timings-out=${timingsPath}`,
      ]);
      let log = '';
      proc.stderr.on('data', (d) => (log = (log + d.toString()).slice(-600)));
      proc.on('error', () => resolve(`Python was not found. ${cfg.setupHint ?? ''}`));
      proc.on('close', (code) => resolve(code === 0 ? '' : code === 3 ? `The voice package is not installed. ${cfg.setupHint ?? ''}` : log.trim() || `Voice generation failed (${code}).`));
    });
    if (error) {
      fs.rmSync(timingsPath, { force: true });
      return fail(error);
    }
    let durationSec: number | undefined;
    let words: AudioGenResult['words'];
    if (fs.existsSync(timingsPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(timingsPath, 'utf8')) as { durationSec?: number; words?: AudioGenResult['words'] };
        durationSec = typeof parsed.durationSec === 'number' ? parsed.durationSec : undefined;
        words = Array.isArray(parsed.words) && parsed.words.length ? parsed.words : undefined;
      } catch {
        // Ignore corrupt timing metadata
      } finally {
        fs.rmSync(timingsPath, { force: true });
      }
    }
    return { ok: true, filePath: outPath, durationSec, words, role, suggestedName };
  }

  const outPath = path.join(cfg.outputDir, `${req.mode}_${stamp}.wav`);
  if (cfg.musicApiUrl) {
    const res = await fetch(cfg.musicApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cfg.musicApiKey ? { Authorization: `Bearer ${cfg.musicApiKey}` } : {}) },
      body: JSON.stringify({ mode: req.mode, prompt: req.prompt, durationSec: req.durationSec, mood: req.mood }),
    }).catch(() => undefined);
    if (!res?.ok) return fail(res ? `The audio service returned HTTP ${res.status}.` : 'The audio service could not be reached.');
    fs.writeFileSync(outPath, Buffer.from(await res.arrayBuffer()));
  } else {
    fs.writeFileSync(outPath, placeholderWav(Math.max(1, Math.min(60, req.durationSec)), req.mode === 'sfx' ? 520 : 110));
  }
  return { ok: true, filePath: outPath, role, suggestedName };
}

/** Batch-generates neural TTS audio files for a list of timeline subtitle clips in one worker invocation. */
export async function generateSubtitlesAudioBatch(
  req: SubtitleTtsBatchRequest,
  cfg: AudioGenWorkerConfig,
  signal?:AbortSignal
): Promise<SubtitleTtsBatchResult> {
  if (!req.items.length) return { ok: false, items: [], error: 'No subtitles selected.' };
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const batchDir = path.join(cfg.outputDir, `sub_tts_${stamp}`);
  fs.mkdirSync(batchDir, { recursive: true });

  if (req.items.some(item => (item.provider ?? cfg.defaultProvider)?.startsWith('voxcpm2'))) {
    const items: SubtitleTtsBatchResult['items'] = [];
    for (let index=0; index<req.items.length; index++) {
      if(signal?.aborted)return {ok:items.some(i=>i.ok),items,error:'Cancelled.'};
      const item=req.items[index]; const id=item.provider ?? cfg.defaultProvider ?? '';
      const provider=cfg.providers?.[id]; const out=path.join(batchDir,`sub_${String(index+1).padStart(4,'0')}.wav`);
      try { const route=req.route?{...req.route,primaryProvider:id}: {primaryProvider:id,fallbackOrder:[],timeoutMs:120000,retries:0};if(route.primaryProvider==='voxcpm2_local')route.timeoutMs=Math.max(route.timeoutMs,LOCAL_VOX_TIMEOUT_MS);const routed=await runCapabilityRoute('tts',roomForLocal(route,item.voiceProfile),Object.fromEntries(Object.entries(cfg.providers||{}).map(([providerId,implementation])=>[providerId,async(routeSignal)=>implementation.generate(item.text,out,item.voiceProfile,routeSignal,item)])),{signal});const result=routed.value;items.push({clipId:item.clipId,ok:true,filePath:result.filePath||out,durationSec:result?.durationSec}); }
      catch(error) { items.push({clipId:item.clipId,ok:false,error:error instanceof Error?error.message:String(error)}); }
      cfg.onSubtitleProgress?.({completed:index+1,total:req.items.length,clipId:item.clipId});
    }
    return {ok:items.some(i=>i.ok),items,error:items.some(i=>i.ok)?undefined:items[0]?.error};
  }

  const manifestPath = path.join(batchDir, 'manifest.json');
  const resultPath = path.join(batchDir, 'result.json');
  const manifest = {
    items: req.items.map((item, idx) => ({
      id: item.clipId,
      text: item.text,
      voice: item.voiceId,
      lang: item.language,
      speed: Number(item.speed) || 1,
      pitch: Number(item.pitchSemitones) || 0,
      provider: item.provider ?? cfg.defaultProvider,
      voiceProfile: item.voiceProfile,
      out: path.join(batchDir, `sub_${String(idx + 1).padStart(4, '0')}.mp3`),
    })),
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  const runResult = await new Promise<{ code: number | null; log: string }>((resolve) => {
    const proc = spawn(cfg.pythonBinary, [
      cfg.ttsScriptPath,
      `--batch=${manifestPath}`,
      `--result-out=${resultPath}`,
    ]);
    let log = '';
    const cancel=()=>proc.kill('SIGTERM');if(signal?.aborted){cancel();resolve({code:null,log:'Cancelled.'});return;}signal?.addEventListener('abort',cancel,{once:true});
    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      for (const match of text.matchAll(/PROGRESS (\d+) (\d+) (\S+)/g)) {
        cfg.onSubtitleProgress?.({
          completed: Number(match[1]),
          total: Number(match[2]),
          clipId: match[3],
        });
      }
      log = (log + text.replace(/PROGRESS \d+ \d+ \S+\s*/g, '')).slice(-800);
    });
    proc.on('error', () => {signal?.removeEventListener('abort',cancel);resolve({ code: null, log: `Python was not found. ${cfg.setupHint ?? ''}` });});
    proc.on('close', (code) => {signal?.removeEventListener('abort',cancel);resolve({ code, log });});
  });

  fs.rmSync(manifestPath, { force: true });

  if (runResult.code === null) {
    return { ok: false, items: [], error: runResult.log };
  }
  if (runResult.code === 3) {
    return { ok: false, items: [], error: `The voice package is not installed. ${cfg.setupHint ?? ''}` };
  }
  if (!fs.existsSync(resultPath)) {
    return { ok: false, items: [], error: runResult.log.trim() || `Batch voice generation failed (${runResult.code}).` };
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(resultPath, 'utf8')) as {
      results?: Array<{
        id: string;
        ok: boolean;
        out?: string;
        durationSec?: number;
        words?: AudioGenResult['words'];
        error?: string;
      }>;
    };
    const items = (parsed.results ?? []).map((r) => ({
      clipId: r.id,
      ok: Boolean(r.ok && r.out),
      filePath: r.out,
      durationSec: typeof r.durationSec === 'number' ? r.durationSec : undefined,
      words: Array.isArray(r.words) && r.words.length ? r.words : undefined,
      error: r.error,
    }));
    const anyOk = items.some((i) => i.ok);
    return {
      ok: anyOk,
      items,
      error: anyOk ? undefined : items[0]?.error || 'No subtitle audio could be generated.',
    };
  } finally {
    fs.rmSync(resultPath, { force: true });
  }
}
