import { useState } from 'react';
import { ArrowLeftRight, Languages, Loader2, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { useTimelineStore } from '../../store/useTimelineStore';
import { TTS_LANGUAGE_LABELS, type TtsLanguage } from '../../types/audioGen';
import type { TimelineClipState } from '../../types/editor';
import { useTranslatorStore } from '../../store/useTranslatorStore';

interface Props {
  captions: TimelineClipState[];
  targets: ReadonlySet<string>;
  scope: string;
  onStatus: (text: string) => void;
}

const LANGUAGES = Object.keys(TTS_LANGUAGE_LABELS) as TtsLanguage[];

export function TranslateTab({ captions, targets, scope, onStatus }: Props) {
  const [sourceLang, setSourceLang] = useState<'auto' | TtsLanguage>('auto');
  const [targetLang, setTargetLang] = useState<TtsLanguage>('km');
  const [mode, setMode] = useState<'bilingual' | 'replace'>('bilingual');
  const [busy, setBusy] = useState(false);

  const editClips = useTimelineStore((s) => s.editClips);
  const gemini = useTranslatorStore((s) => s.settings);
  const selected = captions.filter((c) => targets.has(c.id));

  const translate = async () => {
    if (!window.kdmv) return onStatus('Subtitle translation works only in the desktop app.');
    if (!selected.length) return onStatus('No captions to translate.');
    setBusy(true);
    onStatus(`Translating ${selected.length} caption${selected.length === 1 ? '' : 's'} to ${TTS_LANGUAGE_LABELS[targetLang]}…`);
    try {
      const res = await window.kdmv.translateSubtitles({
        items: selected.map((c) => ({ id: c.id, text: c.name })),
        sourceLang,
        targetLang,
        geminiApiKey: gemini.geminiApiKey,
        geminiModel: gemini.geminiModel,
      });
      if (!res.ok) throw new Error(res.error ?? 'Translation failed.');
      if (!Array.isArray(res.items)) throw new Error(res.error ?? 'Translation returned no subtitle results.');
      const map = new Map(res.items.filter((i) => i && i.id && typeof i.translated === 'string').map((i) => [i.id, i.translated]));
      if (!map.size) throw new Error('No subtitles were translated. Check your internet connection and try again.');
      editClips((list) =>
        list.map((c) => {
          const translated = map.get(c.id);
          if (!translated) return c;
          if (mode === 'bilingual') {
            return { ...c, secondaryText: translated };
          }
          return {
            ...c,
            name: translated,
            captionLanguage: targetLang === 'km' || targetLang === 'en' ? targetLang : 'auto',
            captionWords: undefined,
          };
        })
      );
      onStatus(
        mode === 'bilingual'
          ? `Added ${TTS_LANGUAGE_LABELS[targetLang]} translations as bilingual subtitles for ${scope}.`
          : `Replaced ${scope} with ${TTS_LANGUAGE_LABELS[targetLang]} translations.`
      );
    } catch (err) {
      onStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const swapLines = () => {
    editClips((list) =>
      list.map((c) => {
        if (!targets.has(c.id) || !c.secondaryText?.trim()) return c;
        return { ...c, name: c.secondaryText.trim(), secondaryText: c.name, captionWords: undefined };
      })
    );
    onStatus(`Swapped primary and secondary lines for ${scope}.`);
  };

  const clearSecondary = () => {
    editClips((list) => list.map((c) => (targets.has(c.id) ? { ...c, secondaryText: undefined } : c)));
    onStatus(`Cleared secondary bilingual text for ${scope}.`);
  };

  if (!captions.length) {
    return (
      <div className="empty-state-card">
        <div className="empty-state-icon">
          <Languages size={22} />
        </div>
        <h3>No subtitles to translate</h3>
        <p className="muted">Transcribe or import subtitles first to translate them into Khmer, English, or bilingual captions.</p>
      </div>
    );
  }

  return (
    <div className="studio-stack">
      <div className="studio-card">
        <div className="studio-card-head">
          <span>Bilingual & Auto-Translate</span>
          <span className="studio-pill">{scope}</span>
        </div>
        <div className="studio-grid-2">
          <label className="studio-field">
            <span>From language</span>
            <select className="design-select" value={sourceLang} onChange={(e) => setSourceLang(e.target.value as 'auto' | TtsLanguage)}>
              <option value="auto">Auto-detect</option>
              {LANGUAGES.map((code) => (
                <option key={code} value={code}>
                  {TTS_LANGUAGE_LABELS[code]}
                </option>
              ))}
            </select>
          </label>
          <label className="studio-field">
            <span>To language</span>
            <select className="design-select" value={targetLang} onChange={(e) => setTargetLang(e.target.value as TtsLanguage)}>
              {LANGUAGES.map((code) => (
                <option key={code} value={code}>
                  {TTS_LANGUAGE_LABELS[code]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="studio-field" style={{ marginTop: 10 }}>
          <span>Output mode</span>
          <select className="design-select" value={mode} onChange={(e) => setMode(e.target.value as 'bilingual' | 'replace')}>
            <option value="bilingual">Add as second language line (bilingual)</option>
            <option value="replace">Replace primary subtitle text</option>
          </select>
        </label>
      </div>

      <div className="studio-primary-bar">
        <Button variant="primary" className="studio-cta" disabled={busy} onClick={() => void translate()}>
          {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
          {busy ? 'Translating…' : 'Translate Subtitles'}
        </Button>
        <Button disabled={busy || !selected.some((c) => c.secondaryText)} onClick={swapLines}>
          <ArrowLeftRight size={13} /> Swap Lines
        </Button>
        <Button disabled={busy || !selected.some((c) => c.secondaryText)} onClick={clearSecondary}>
          <Trash2 size={13} /> Clear 2nd Line
        </Button>
      </div>
    </div>
  );
}
