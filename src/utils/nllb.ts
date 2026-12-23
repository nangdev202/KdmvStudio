import type { TtsLanguage } from '../types/audioGen';

/** The names NLLB-200 gives to languages. */
const CODES: Record<TtsLanguage, string> = { km: 'khm_Khmr', en: 'eng_Latn', th: 'tha_Thai', vi: 'vie_Latn', zh: 'zho_Hans', ja: 'jpn_Jpan', ko: 'kor_Hang', fr: 'fra_Latn' };

// common characters that are written differently in Traditional Chinese
const TRADITIONAL = /[們這個來說國時會對過還沒麼樣學開關點話歡愛聽見讓嗎後裡]/;

/** The writing system tells most of these apart; other Latin text counts as English. */
export function guessLanguage(text: string): TtsLanguage {
  if (/[\u1780-\u17ff]/.test(text)) return 'km';
  if (/[\u0e00-\u0e7f]/.test(text)) return 'th';
  if (/[\u3040-\u30ff]/.test(text)) return 'ja';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko';
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh';
  if (/[ăđơưạảấầẩậắằẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỷỹ]/i.test(text)) return 'vi';
  return 'en';
}

/** `from` may be 'auto', which is decided from all the lines together. */
export function nllbCodes(texts: string[], from: 'auto' | TtsLanguage, to: TtsLanguage) {
  const all = texts.join(' ');
  const source = from === 'auto' ? guessLanguage(all) : from;
  return { from: source === 'zh' && TRADITIONAL.test(all) ? 'zho_Hant' : CODES[source], to: CODES[to] };
}
