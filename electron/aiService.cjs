// Main-process side of the AI providers: keys, per-provider settings and connection tests.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createKeyStore } = require('./keyStore.cjs');
const { fetchWithRetry, retryingFetch } = require('./aiHttp.cjs');
const { redact } = require('./redact.cjs');

const KEYED = ['gemini', 'openai', 'anthropic', 'openrouter', 'voxcpm2_remote'];
const TUNED = ['gemini', 'voxcpm2_remote'];
const PYTHON_MODULES = { faster_whisper: 'faster_whisper', edge_tts: 'edge_tts' };
const DEFAULTS = {
  providers: {
    gemini: { timeoutSec: 60, retries: 2 },
    voxcpm2_remote: { timeoutSec: 120, retries: 2, url: '' },
  },
  translate: 'auto',
  voiceover: 'voxcpm2_local',
  allowCloudFallback: false,
  translation: { tone: 'natural', instructions: '' },
  voxcpm: { remoteType: 'custom', cfgValue: 2, steps: 10, normalize: false, denoise: false, retryBadcase: true, device: 'auto', style: '', cloneBackend: 'auto', localCloneEngine: 'voxcpm2', gptSovitsUrl: '', rvcModelsDir: '' },
  voxcpmModelPath: 'openbmb/VoxCPM2',
  voiceFallbackOrder: ['voxcpm2_local','voxcpm2_remote','edge_tts'],
  routes: {
    translate:{primaryProvider:'gemini',fallbackOrder:['google'],timeoutMs:60000,retries:2},
    transcribe:{primaryProvider:'faster_whisper',fallbackOrder:['builtin_whisper'],timeoutMs:120000,retries:1},
    tts:{primaryProvider:'edge_tts',fallbackOrder:['voxcpm2_local','voxcpm2_remote'],timeoutMs:120000,retries:2},
    chat:{primaryProvider:'gemini',fallbackOrder:['openai','openrouter'],timeoutMs:60000,retries:2},
  },
  providerOverrides:{},
};

const between = (value, low, high, fallback) => (Number.isFinite(Number(value)) ? Math.max(low, Math.min(high, Number(value))) : fallback);

const HF_DEMO = 'https://openbmb-voxcpm-demo.hf.space';
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);
const shortText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Only known fields with sensible values are kept, so no key can end up in the settings file. */
function cleanSettings(raw = {}) {
  const provider = (id) => {
    const base = DEFAULTS.providers[id];
    const given = raw.providers?.[id] ?? {};
    return {
      timeoutSec: between(given.timeoutSec, 5, 600, base.timeoutSec),
      retries: between(given.retries, 0, 5, base.retries),
      ...('url' in base ? { url: /^https?:\/\//i.test(given.url ?? '') ? String(given.url).trim() : '' } : {}),
    };
  };
  const providers = ['gemini','google','nllb','faster_whisper','builtin_whisper','edge_tts','voxcpm2_local','voxcpm2_remote','openai','anthropic','openrouter'];
  const validProvider=x=>providers.includes(x);
  const routes={};
  for(const capability of ['translate','transcribe','tts','chat']){
    const base=DEFAULTS.routes[capability];const given=raw.routes?.[capability]??{};
    routes[capability]={primaryProvider:validProvider(given.primaryProvider)?given.primaryProvider:(capability==='translate'&&validProvider(raw.translate)?raw.translate:capability==='tts'&&validProvider(raw.voiceover)?raw.voiceover:base.primaryProvider),fallbackOrder:Array.isArray(given.fallbackOrder)?[...new Set(given.fallbackOrder.filter(validProvider))]:[...base.fallbackOrder],timeoutMs:between(given.timeoutMs,1000,600000,base.timeoutMs),retries:between(given.retries,0,5,base.retries)};
  }
  const providerOverrides={};
  if(raw.providerOverrides&&typeof raw.providerOverrides==='object')for(const [id,v]of Object.entries(raw.providerOverrides)){if(validProvider(id)&&v&&typeof v==='object')providerOverrides[id]={endpoint:typeof v.endpoint==='string'&&/^https?:\/\//i.test(v.endpoint)?v.endpoint.trim():'',model:typeof v.model==='string'?v.model.trim():''};}
  return {
    providers: { gemini: provider('gemini'), voxcpm2_remote: provider('voxcpm2_remote') },
    translate: ['auto', 'gemini', 'openai', 'anthropic', 'openrouter', 'google', 'nllb'].includes(raw.translate) ? raw.translate : DEFAULTS.translate,
    voiceover: ['edge_tts', 'voxcpm2_local', 'voxcpm2_remote'].includes(raw.voiceover) ? raw.voiceover : DEFAULTS.voiceover,
    allowCloudFallback: raw.allowCloudFallback === true,
    translation: {
      tone: oneOf(raw.translation?.tone, ['natural', 'formal', 'casual'], 'natural'),
      instructions: shortText(raw.translation?.instructions, 500),
    },
    voxcpm: {
      remoteType: oneOf(raw.voxcpm?.remoteType, ['custom', 'hf_space', 'openai'], 'custom'),
      cfgValue: between(raw.voxcpm?.cfgValue, 1, 3, 2),
      steps: Math.round(between(raw.voxcpm?.steps, 4, 30, 10)),
      normalize: raw.voxcpm?.normalize === true,
      denoise: raw.voxcpm?.denoise === true,
      retryBadcase: raw.voxcpm?.retryBadcase !== false,
      device: oneOf(raw.voxcpm?.device, ['auto', 'cuda', 'mps', 'cpu'], 'auto'),
      style: shortText(raw.voxcpm?.style, 200),
      cloneBackend: oneOf(raw.voxcpm?.cloneBackend, ['auto', 'voxcpm-remote', 'local-python'], 'auto'),
      localCloneEngine: oneOf(raw.voxcpm?.localCloneEngine, ['voxcpm2', 'gpt-sovits', 'xtts', 'rvc'], 'voxcpm2'),
      gptSovitsUrl: /^https?:\/\//i.test(raw.voxcpm?.gptSovitsUrl ?? '') ? shortText(raw.voxcpm.gptSovitsUrl, 300) : '',
      rvcModelsDir: shortText(raw.voxcpm?.rvcModelsDir, 400),
    },
    voxcpmModelPath: typeof raw.voxcpmModelPath==='string'&&raw.voxcpmModelPath.trim()?raw.voxcpmModelPath.trim():'openbmb/VoxCPM2',
    voiceFallbackOrder: Array.isArray(raw.voiceFallbackOrder)?[...new Set(raw.voiceFallbackOrder.filter(x=>['voxcpm2_local','voxcpm2_remote','edge_tts'].includes(x)))]:DEFAULTS.voiceFallbackOrder,
    routes,
    providerOverrides,
  };
}

function createAiService({ userDataDir, safeStorage, tools, env = process.env, fetchImpl = fetch }) {
  const keys = createKeyStore({ file: path.join(userDataDir, 'ai-keys.json'), safeStorage });
  const settingsFile = path.join(userDataDir, 'ai-settings.json');
  const legacyFile = path.join(userDataDir, 'translator-studio-config.json');

  /** Moves a key that an older version saved as plain text into encrypted storage. */
  let migrating=false;
  function scrubObject(value){if(!value||typeof value!=='object')return false;let changed=false;for(const key of Object.keys(value)){if(/(?:api.?key|secret|token)$/i.test(key)){delete value[key];changed=true;}else if(value[key]&&typeof value[key]==='object')changed=scrubObject(value[key])||changed;}return changed;}
  function migrateLegacyKeys() {
    if(migrating)return [];migrating=true;const migrated=[];
    const providerAlias={gemini:'gemini',openai:'openai',anthropic:'anthropic',openrouter:'openrouter',voxcpm2_remote:'voxcpm2_remote','voxcpm2-remote':'voxcpm2_remote'};
    for(const file of [legacyFile,settingsFile]){
      let data;try{data=JSON.parse(fs.readFileSync(file,'utf8'));}catch{continue;}
      const entries=[];
      const walk=(value,parents=[])=>{if(!value||typeof value!=='object')return;for(const [field,v]of Object.entries(value)){
        const id=parents.map(p=>providerAlias[String(p).toLowerCase()]).filter(Boolean).at(-1)??(String(field).toLowerCase().includes('gemini')?'gemini':undefined);
        const providerMap=parents.some(p=>['providerkeys','apikeys','keys'].includes(String(p).toLowerCase()));
        if(typeof v==='string'&&(/api.?key|secret|token/i.test(field)||providerMap&&providerAlias[String(field).toLowerCase()])){const provider=id??providerAlias[String(field).toLowerCase()];if(provider)entries.push([provider,v]);}
        else if(v&&typeof v==='object')walk(v,[...parents,field]);
      }};
      walk(data);
      for(const [id,value]of entries)if(KEYED.includes(id)&&value){if(!keys.get(id)){keys.set(id,String(value));migrated.push(id);}}
      if(scrubObject(data)){try{fs.writeFileSync(file,JSON.stringify(data,null,2),{encoding:'utf8',mode:0o600});}catch(error){console.warn('[ai] Could not scrub legacy credentials:',redact(error.message));}}
    }
    migrating=false;return migrated;
  }

  function getKey(provider) {
    migrateLegacyKeys();
    const envName={gemini:'GEMINI_API_KEY',openai:'OPENAI_API_KEY',anthropic:'ANTHROPIC_API_KEY',openrouter:'OPENROUTER_API_KEY',voxcpm2_remote:'VOXCPM2_API_KEY'}[provider];
    return keys.get(provider) || (envName ? env[envName] ?? '' : '');
  }

  function getSettings() {
    try {
      return cleanSettings(JSON.parse(fs.readFileSync(settingsFile, 'utf8')));
    } catch {
      return cleanSettings();
    }
  }

  function saveSettings(patch = {}) {
    const previous = getSettings();
    const providers = {};
    for (const id of TUNED) providers[id] = { ...previous.providers[id], ...patch.providers?.[id] };
    const next = cleanSettings({ ...previous, ...patch, providers });
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  const httpOptions = (provider) => {
    const s = getSettings().providers[provider];
    return { fetchImpl, timeoutMs: s.timeoutSec * 1000, retries: s.retries };
  };

  const remoteUrl = () => {
    const s = getSettings();
    const url = s.providers.voxcpm2_remote.url || env.VOXCPM2_API_URL || '';
    // an address left over from your own server is not the demo
    if (s.voxcpm.remoteType === 'hf_space') return /\.hf\.space/i.test(url) ? url : HF_DEMO;
    return url;
  };
  /** A key saved for your own server must never reach Hugging Face. */
  const remoteKey = () => {
    const key = getKey('voxcpm2_remote');
    return getSettings().voxcpm.remoteType === 'hf_space' && !key.startsWith('hf_') ? '' : key;
  };

  /**
   * Online speech-to-text engines for the transcription workers, as environment variables so no key is
   * written to disk or shown in a command line. Empty unless online fallback is allowed.
   */
  function sttEnv() {
    const settings = getSettings();
    if (!settings.allowCloudFallback) return {};
    const route = [settings.routes.transcribe.primaryProvider, ...settings.routes.transcribe.fallbackOrder];
    const engines = [...new Set([...route, 'gemini', 'openai'])]
      .filter((id) => (id === 'gemini' || id === 'openai') && getKey(id))
      .map((id) => ({
        provider: id,
        key: getKey(id),
        // the OpenAI override is a chat model, which cannot transcribe
        model: id === 'gemini' ? settings.providerOverrides.gemini?.model || 'gemini-3.5-flash-lite' : 'gpt-4o-transcribe',
      }));
    return engines.length ? { KDMV_STT_CLOUD: JSON.stringify(engines) } : {};
  }

  function state() {
    migrateLegacyKeys();
    return {
      settings: getSettings(),
      keys: Object.fromEntries(KEYED.map((id) => [id, keys.describe(id)])),
      secureStorage: keys.canEncrypt(),
      remoteUrlFromEnv: Boolean(env.VOXCPM2_API_URL),
    };
  }

  function setKey(provider, key) {
    if (!KEYED.includes(provider)) throw new Error('Unknown provider.');
    return keys.set(provider, key);
  }

  const pythonHas = (module) =>
    new Promise((resolve) => {
      const proc = spawn(tools.pythonBinary(), ['-c', `import ${module}`], { windowsHide: true, timeout: 60_000 });
      proc.on('error', () => resolve(false));
      proc.on('close', (code) => resolve(code === 0));
    });

  async function test(provider, model) {
    const done = (ok, message) => ({ ok, message: redact(message) });
    try {
      if (provider === 'gemini') {
        const key = getKey('gemini');
        if (!key) return done(false, 'No API key saved.');
        const res = await fetchWithRetry(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || 'gemini-3.5-flash-lite')}`,
          { headers: { 'x-goog-api-key': key } },
          httpOptions('gemini')
        );
        if (res.ok) return done(true, 'Connected. The key and model work.');
        return done(false, res.status === 404 ? 'The key was accepted but the model was not found.' : `Refused with HTTP ${res.status}.`);
      }
      if (provider === 'voxcpm2_remote') {
        const url = remoteUrl();
        if (!url) return done(false, 'Set the service URL first.');
        const key = remoteKey();
        if (getSettings().voxcpm.remoteType === 'hf_space') {
          const info = await fetchWithRetry(`${url.replace(/\/+$/, '')}/gradio_api/info`, { headers: key ? { Authorization: `Bearer ${key}` } : {} }, httpOptions(provider));
          return done(info.ok, info.ok ? 'The demo is reachable. No audio was generated.' : `The demo answered HTTP ${info.status}.`);
        }
        const res = await fetchWithRetry(url, { headers: key ? { Authorization: `Bearer ${key}` } : {} }, httpOptions(provider));
        if (res.status === 401 || res.status === 403) return done(false, `The key was refused (HTTP ${res.status}).`);
        // a speech endpoint usually rejects GET, which still shows that it is there
        return done(res.status < 500 && res.status !== 404, `Server answered HTTP ${res.status}. No audio was generated.`);
      }
      if(['openai','anthropic','openrouter'].includes(provider)){
        const key=getKey(provider);if(!key)return done(false,'No API key saved.');
        const override=getSettings().providerOverrides[provider]??{};
        const url=override.endpoint||({openai:'https://api.openai.com/v1/models',anthropic:'https://api.anthropic.com/v1/models',openrouter:'https://openrouter.ai/api/v1/models'}[provider]);
        const headers=provider==='anthropic'?{'x-api-key':key,'anthropic-version':'2023-06-01'}:{Authorization:`Bearer ${key}`};
        const res=await fetchWithRetry(url,{headers}, { ...httpOptions('gemini'), timeoutMs:getSettings().routes.chat.timeoutMs });
        return done(res.ok,res.ok?'Connected. The key and endpoint work.':`Provider refused with HTTP ${res.status}.`);
      }
      if (provider === 'google') {
        const res = await fetchWithRetry('https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=km&dt=t&q=hello', {}, { fetchImpl, timeoutMs: 15_000, retries: 1 });
        return done(res.ok, res.ok ? 'Reachable. No key needed.' : `HTTP ${res.status}.`);
      }
      if (PYTHON_MODULES[provider]) {
        const ok = await pythonHas(PYTHON_MODULES[provider]);
        return done(ok, ok ? 'The Python package is installed.' : `The Python package is missing. ${tools.SETUP ?? ''}`);
      }
      return done(false, 'This provider has no connection test.');
    } catch (error) {
      return done(false, error?.message ?? String(error));
    }
  }

  return {
    state,
    getKey,
    sttEnv,
    setKey,
    deleteKey: (provider) => keys.remove(provider),
    getSettings,
    saveSettings,
    test,
    /** Request, key and fetch for translating captions. A key sent by the interface is ignored. */
    translateArgs: (req) => [{ ...req, geminiApiKey: getKey('gemini'), route:getSettings().routes.translate, providerCredentials:Object.fromEntries(KEYED.map(id=>[id,getKey(id)]).filter(([,key])=>key)), providerOverrides:getSettings().providerOverrides, translation:getSettings().translation }, retryingFetch(httpOptions('gemini'))],
    ttsOptions: () => ({
      remoteUrl: remoteUrl(),
      remoteKey: remoteKey(),
      remoteType: getSettings().voxcpm.remoteType,
      generation: getSettings().voxcpm,
      cloneBackend: getSettings().voxcpm.cloneBackend,
      localCloneEngine: getSettings().voxcpm.localCloneEngine,
      gptSovitsUrl: getSettings().voxcpm.gptSovitsUrl,
      rvcModelsDir: getSettings().voxcpm.rvcModelsDir,
      modelPath: getSettings().voxcpmModelPath,
      fallbackOrder: getSettings().voiceFallbackOrder,
      timeoutMs: getSettings().providers.voxcpm2_remote.timeoutSec * 1000,
      fetchImpl: retryingFetch(httpOptions('voxcpm2_remote')),
    }),
    migrateLegacyKeys,
    register(ipcMain) {
      ipcMain.handle('ai:get-state', () => state());
      ipcMain.handle('ai:save-settings', (_e, patch) => saveSettings(patch));
      ipcMain.handle('ai:set-key', (_e, { provider, key }) => setKey(provider, key));
      ipcMain.handle('ai:delete-key', (_e, provider) => keys.remove(provider));
      ipcMain.handle('ai:test', (_e, { provider, model }) => test(provider, model));
    },
  };
}

module.exports = { createAiService, cleanSettings };
