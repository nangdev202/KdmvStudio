import { tr, trMessage } from '../../i18n';
import { useEffect, useState } from 'react';
import { ArrowLeftRight, Languages, Loader2, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { useTimelineStore } from '../../store/useTimelineStore';
import { TTS_LANGUAGE_LABELS, type TtsLanguage } from '../../types/audioGen';
import type { TimelineClipState } from '../../types/editor';
import { useTranslatorStore } from '../../store/useTranslatorStore';
import { translateCaptions } from '../../utils/translate';
import { PROVIDERS, providerChain, savedAiKeys } from '../../utils/aiRouter';
import { useAiStore } from '../../store/useAiStore';
import { estimateTranslation, formatEstimate } from '../../utils/aiCost';
import { useProjectStore } from '../../store/useProjectStore';

interface Props {
  captions: TimelineClipState[];
  targets: ReadonlySet<string>;
  scope: string;
  onStatus: (text: string) => void;
  /** Called once translated text is on the timeline. */
  onTranslated?: () => void;
}

const LANGUAGES = Object.keys(TTS_LANGUAGE_LABELS) as TtsLanguage[];

export function TranslateTab({ captions, targets, scope, onStatus, onTranslated }: Props) {
  const [sourceLang, setSourceLang] = useState<'auto' | TtsLanguage>('auto');
  const [targetLang, setTargetLang] = useState<TtsLanguage>('km');
  const [mode, setMode] = useState<'bilingual' | 'replace'>('bilingual');
  const [busy, setBusy] = useState(false);
  const [usedLast, setUsedLast] = useState('');
  const ai = useAiStore();
  const refreshAi = ai.refresh;
  useEffect(() => { void refreshAi(); }, [refreshAi]);
  const first = providerChain('translate', { preferred: ai.settings.translate, allowCloudFallback: ai.settings.allowCloudFallback, hasGeminiKey: ai.keys.gemini.saved, aiKeys: savedAiKeys(ai.keys) })[0];

  const editClips = useTimelineStore((s) => s.editClips);
  const gemini = useTranslatorStore((s) => s.settings);
  const glossary = useProjectStore(s=>s.glossary); const setGlossary=useProjectStore(s=>s.setGlossary);
  // Typed text is kept here: the project only takes complete "source = translation" lines.
  const [glossaryDraft, setGlossaryDraft] = useState(() => glossary.map(t=>`${t.source} = ${t.translation}`).join('\n'));
  const selected = captions.filter((c) => targets.has(c.id));

  const translate = async () => {
    if (!window.kdmv) return onStatus('Subtitle translation works only in the desktop app.');
    if (!selected.length) return onStatus('No captions to translate.');
    setBusy(true);
    onStatus(`Translating ${selected.length} caption${selected.length === 1 ? '' : 's'} to ${TTS_LANGUAGE_LABELS[targetLang]}…`);
    try {
      const { done: map, errors, used } = await translateCaptions(
        { items: selected.map((c) => ({ id: c.id, text: c.name })), sourceLang, targetLang, geminiModel: gemini.geminiModel, glossary },
        onStatus
      );
      setUsedLast(used.map((id) => PROVIDERS[id].label).join(', '));
      if (!map.size) throw new Error(`Could not translate. ${errors.values().next().value ?? ''}`);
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
      if (errors.size) onStatus(`${errors.size} caption(s) could not be translated; ${map.size} done with ${used.map((id) => PROVIDERS[id].label).join(' and ')}.`);
      onTranslated?.();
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
        <h3>{tr("No subtitles to translate")}</h3>
        <p className="muted">{tr("Transcribe or import subtitles first to translate them into Khmer, English, or bilingual captions.")}</p>
      </div>
    );
  }

  return (
    <div className="studio-stack">
      <div className="studio-card">
        <div className="studio-card-head">
          <span>{tr("Bilingual & Auto-Translate")}</span>
          <span className="studio-pill">{trMessage(scope)}</span>
        </div>
        <div className="studio-grid-2">
          <label className="studio-field">
            <span>{tr("From language")}</span>
            <select className="design-select" value={sourceLang} onChange={(e) => setSourceLang(e.target.value as 'auto' | TtsLanguage)}>
              <option value="auto">{tr("Auto-detect")}</option>
              {LANGUAGES.map((code) => (
                <option key={code} value={code}>
                  {TTS_LANGUAGE_LABELS[code]}
                </option>
              ))}
            </select>
          </label>
          <label className="studio-field">
            <span>{tr("To language")}</span>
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
          <span>{tr("Output mode")}</span>
          <select className="design-select" value={mode} onChange={(e) => setMode(e.target.value as 'bilingual' | 'replace')}>
            <option value="bilingual">{tr("Add as second language line (bilingual)")}</option>
            <option value="replace">{tr("Replace primary subtitle text")}</option>
          </select>
        </label>
        <label className="studio-field" style={{marginTop:10}}><span>{tr("Project glossary / term locks (one source = translation per line)")}</span><textarea className="studio-textarea" rows={4} value={glossaryDraft} placeholder={'Kdmv Studio = Kdmv Studio\nvoiceover = សំឡេងនិយាយ'} onChange={e=>{setGlossaryDraft(e.target.value);setGlossary(e.target.value.split(/\r?\n/).map(line=>{const i=line.indexOf('=');return i<0?{source:'',translation:''}:{source:line.slice(0,i).trim(),translation:line.slice(i+1).trim()};}));}}/></label>
      </div>

      <p className="studio-subnote">
        {first === 'gemini' ? <>{tr("With Gemini:")}{' '}{formatEstimate(estimateTranslation(selected.map((c) => c.name), gemini.geminiModel))}</>
          : first === 'google' ? tr("Google Translate will be used. To translate with AI, save an AI key in Settings.")
          : <>{tr("Translates with")}{' '}{PROVIDERS[first].label}</>}
        {usedLast && <><br />{tr("Last translation used:")}{' '}{usedLast}</>}
      </p>

      <div className="studio-primary-bar">
        <Button variant="primary" className="studio-cta" disabled={busy} onClick={() => void translate()}>
          {busy ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
          {busy ? tr("Translating…") : tr("Translate Subtitles")}
        </Button>
        <Button disabled={busy || !selected.some((c) => c.secondaryText)} onClick={swapLines}>
          <ArrowLeftRight size={13} />{' '}{tr("Swap Lines")}
        </Button>
        <Button disabled={busy || !selected.some((c) => c.secondaryText)} onClick={clearSecondary}>
          <Trash2 size={13} />{' '}{tr("Clear 2nd Line")}
        </Button>
      </div>
    </div>
  );
}
