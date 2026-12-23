/**
 * Interface language. English text is the key, so anything without a Khmer entry simply stays in English.
 */
import { create } from 'zustand';
import { DIALOG_KHMER, MESSAGES } from './i18n.dialogs';
import { TRANSLATOR_KHMER, TRANSLATOR_MESSAGES } from './i18n.translator';

export type Language = 'en' | 'km';
const STORAGE_KEY = 'kdmv.language';

export const KHMER: Record<string, string> = {
  ...TRANSLATOR_KHMER,
  ...DIALOG_KHMER,
  // navigation and pages
  Home: 'ទំព័រដើម',
  Tools: 'ឧបករណ៍',
  Templates: 'គំរូ',
  Editor: 'កម្មវិធីកាត់ត',
  Settings: 'ការកំណត់',
  Help: 'ជំនួយ',
  'Studio Home': 'ទំព័រដើមស្ទូឌីយោ',
  'Help & Shortcuts': 'ជំនួយ និងគ្រាប់ចុចកាត់',
  // home
  'All-in-One Video Editor & AI Khmer Dubbing': 'កាត់តវីដេអូ និងបញ្ចូលសំឡេងខ្មែរដោយ AI ក្នុងកម្មវិធីតែមួយ',
  'Create, translate, and dub videos in one workspace.': 'បង្កើត បកប្រែ និងបញ្ចូលសំឡេងវីដេអូ ក្នុងកន្លែងតែមួយ។',
  'New Project': 'គម្រោងថ្មី',
  'Start editing on a fresh multi-track timeline': 'ចាប់ផ្តើមកាត់តលើបន្ទាត់ពេលវេលាថ្មី',
  'AI Khmer Translator': 'អ្នកបកប្រែខ្មែរ AI',
  'Open Project': 'បើកគម្រោង',
  'Resume a saved .capproj studio project': 'បន្តគម្រោង .capproj ដែលបានរក្សាទុក',
  'Ready-made titles and social aspect ratios': 'ចំណងជើង និងទំហំវីដេអូស្រាប់ៗ',
  'Continue Editing': 'បន្តកាត់ត',
  'All Tools': 'ឧបករណ៍ទាំងអស់',
  'Every feature in one place': 'មុខងារទាំងអស់នៅកន្លែងតែមួយ',
  'Recent Projects': 'គម្រោងថ្មីៗ',
  'Projects you save or open will appear here for one-click access.': 'គម្រោងដែលអ្នករក្សាទុក ឬបើក នឹងបង្ហាញនៅទីនេះ។',
  // tools page
  'Captions & dubbing': 'អក្សររត់ និងបញ្ចូលសំឡេង',
  Audio: 'សំឡេង',
  'Edit & export': 'កាត់ត និងនាំចេញ',
  'Help & setup': 'ជំនួយ និងការរៀបចំ',
  'One-click Khmer dub': 'បញ្ចូលសំឡេងខ្មែរដោយចុចម្តង',
  'Transcribe, translate and voice the whole timeline': 'បំប្លែងសំឡេងជាអក្សរ បកប្រែ និងអានជាសំឡេងទាំងអស់',
  'Auto captions': 'អក្សររត់ស្វ័យប្រវត្តិ',
  'Turn speech into timed subtitles': 'បំប្លែងសំឡេងនិយាយជាអក្សររត់',
  'Translate & glossary': 'បកប្រែ និងវចនានុក្រម',
  'Translate captions to Khmer with your own terms': 'បកប្រែអក្សររត់ជាខ្មែរ ដោយប្រើពាក្យរបស់អ្នក',
  'Voiceover studio': 'ស្ទូឌីយោអានសំឡេង',
  'Voices per speaker, redo only changed lines': 'សំឡេងតាមអ្នកនិយាយ ធ្វើឡើងវិញតែបន្ទាត់ដែលបានកែ',
  'Caption timing': 'ពេលវេលាអក្សររត់',
  'Shift and fix subtitle timing': 'រំកិល និងកែពេលវេលាអក្សររត់',
  'Caption styles': 'រចនាបថអក្សររត់',
  'Khmer fonts, highlight and outline': 'ពុម្ពអក្សរខ្មែរ ការរំលេច និងគែមអក្សរ',
  'Text to speech': 'អក្សរទៅជាសំឡេង',
  'Read any script aloud in Khmer': 'អានអត្ថបទជាសំឡេងខ្មែរ',
  'Music & sound effects': 'តន្ត្រី និងសំឡេងបែបផែន',
  'Add background music and effects': 'បន្ថែមតន្ត្រីផ្ទៃក្រោយ និងបែបផែន',
  Translator: 'អ្នកបកប្រែ',
  'Translate and dub a single video': 'បកប្រែ និងបញ្ចូលសំឡេងវីដេអូមួយ',
  'Export & render queue': 'នាំចេញ និងជួររង់ចាំ',
  'Save MP4, social sizes and more': 'រក្សាទុកជា MP4 និងទំហំសម្រាប់បណ្តាញសង្គម',
  'Effects & stickers': 'បែបផែន និងស្ទីគ័រ',
  'Looks, overlays and Khmer stickers': 'រូបរាង ស្រទាប់លើ និងស្ទីគ័រខ្មែរ',
  'Keyboard shortcuts': 'គ្រាប់ចុចកាត់',
  'Edit faster from the keyboard': 'កាត់តលឿនជាងមុនដោយក្តារចុច',
  'API keys, voices, export and hardware': 'សោ API សំឡេង ការនាំចេញ និងឧបករណ៍',
  'Guides and diagnostics': 'មគ្គុទ្ទេសក៍ និងការវិនិច្ឆ័យបញ្ហា',
  // editor
  Media: 'មេឌៀ',
  Text: 'អក្សរ',
  Captions: 'អក្សររត់',
  Translate: 'បកប្រែ',
  Stickers: 'ស្ទីគ័រ',
  Effects: 'បែបផែន',
  Transitions: 'ការប្តូរឈុត',
  Export: 'នាំចេញ',
  Split: 'កាត់',
  Duplicate: 'ចម្លង',
  Freeze: 'បង្កក',
  'Ripple Del': 'លុប និងបិទចន្លោះ',
  'Close Gaps': 'បិទចន្លោះ',
  Delete: 'លុប',
  Link: 'ភ្ជាប់',
  Sync: 'ស៊ីង',
  Snap: 'ទាញជាប់',
  Marker: 'សញ្ញា',
  Collapse: 'បង្រួម',
  Beat: 'ចង្វាក់',
  'Detect Beats': 'រកចង្វាក់',
  'Analyzing…': 'កំពុងវិភាគ…',
  'Mark Beats': 'ដាក់សញ្ញាចង្វាក់',
  'Cut to Beats': 'កាត់តាមចង្វាក់',
  Fit: 'ពេញ',
  Tracks: 'ខ្សែ',
  // settings
  'Interface language': 'ភាសារបស់កម្មវិធី',
  'General & Editor Workspace': 'ការកំណត់ទូទៅ និងកន្លែងកាត់ត',
  'Default canvas framing, timeline intelligence, and automatic project backups.': 'ទំហំផ្ទាំងលំនាំដើម ការកំណត់បន្ទាត់ពេល និងការបម្រុងទុកគម្រោង។',
  'Stream transcribed & translated Khmer subtitles live onto the Timeline track.': 'បញ្ចូលអក្សររត់ខ្មែរដែលបានបកប្រែ ទៅបន្ទាត់ពេលភ្លាមៗ។',
  'Snap clips, trims, and captions cleanly to playhead, edges, and beat markers.': 'ឈុត និងអក្សររត់ ទាញជាប់ក្បាលចាក់ គែម និងសញ្ញាចង្វាក់។',
  'Automatically lower music tracks whenever dialogue or Khmer voiceover speaks.': 'បន្ថយសំឡេងតន្ត្រី ពេលមានការនិយាយ ឬសំឡេងអានខ្មែរ។',
  'Keep your saved project file updated automatically as you edit.': 'ធ្វើបច្ចុប្បន្នភាពឯកសារគម្រោងដោយស្វ័យប្រវត្តិ ពេលអ្នកកាត់ត។',
  'General & Editor': 'ទូទៅ និងការកាត់ត',
  'Canvas, timeline & autosave': 'ផ្ទាំង បន្ទាត់ពេល និងរក្សាទុក',
  'Whisper & Captions': 'Whisper និងអក្សររត់',
  'Speech-to-text & styling': 'សំឡេងទៅអក្សរ និងរចនាបថ',
  'Gemini Translation': 'ការបកប្រែ Gemini',
  'API key, model & prompt': 'សោ API ម៉ូដែល និងការណែនាំ',
  'Khmer Voice & VoxCPM2': 'សំឡេងខ្មែរ និង VoxCPM2',
  'Edge TTS, local AI & mix': 'Edge TTS, AI ក្នុងម៉ាស៊ីន និងការលាយ',
  'Export Defaults': 'លំនាំដើមការនាំចេញ',
  'Resolution, FPS & quality': 'គុណភាពរូប FPS និងទំហំ',
  'System & Hardware': 'ប្រព័ន្ធ និងឧបករណ៍',
  'GPU encoder, FFmpeg & cache': 'GPU, FFmpeg និងឃ្លាំងសម្ងាត់',
  'Default Canvas Aspect Ratio': 'សមាមាត្រផ្ទាំងលំនាំដើម',
  'Auto-Add Subtitles to Timeline': 'បន្ថែមអក្សររត់ទៅបន្ទាត់ពេលដោយស្វ័យប្រវត្តិ',
  'Magnetic Timeline Snapping': 'ទាញឈុតឱ្យជាប់គ្នា',
  'Ripple All Tracks': 'រំកិលគ្រប់ខ្សែជាមួយគ្នា',
  'Cutting video also cuts and moves captions, voiceover and music.': 'ពេលកាត់វីដេអូ អក្សររត់ សំឡេង និងតន្ត្រី ក៏ត្រូវកាត់ និងរំកិលតាម។',
  'Auto-Duck Background Music': 'បន្ថយតន្ត្រីដោយស្វ័យប្រវត្តិ',
  'Autosave Project File (.capproj)': 'រក្សាទុកគម្រោងដោយស្វ័យប្រវត្តិ (.capproj)',
};

const stored = (): Language => (typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) === 'km' ? 'km' : 'en');
const mark = (language: Language) => {
  if (typeof document !== 'undefined') document.documentElement.lang = language;
};
mark(stored());

export const useLanguage = create<{ language: Language; setLanguage: (language: Language) => void }>((set) => ({
  language: stored(),
  setLanguage: (language) => {
    localStorage.setItem(STORAGE_KEY, language);
    mark(language);
    set({ language });
  },
}));

export const translate = (language: Language, text: string) => (language === 'km' ? KHMER[text] ?? text : text);

/** For dialogs, where the language cannot change while they are open: reads it when called. */
export const tr = (text: string) => translate(useLanguage.getState().language, text);
/** English plural ending; Khmer has none. */
export const plural = (count: number) => (count === 1 || useLanguage.getState().language === 'km' ? '' : 's');

/**
 * Status messages are written in English, where code reads them to tell errors from success, and translated only
 * here, where they are shown. Numbers and names in a message are carried over.
 */
export function translateMessage(language: Language, text: string): string {
  if (language !== 'km' || !text) return text;
  if (KHMER[text]) return KHMER[text];
  for (const [pattern, khmer] of [...MESSAGES, ...TRANSLATOR_MESSAGES]) {
    const found = pattern.exec(text);
    // what was carried over may itself be translatable, such as "all 3 captions"
    if (found) return khmer.replace(/\$(\d)/g, (_, i) => translateMessage(language, found[Number(i)] ?? ''));
  }
  return text;
}
export const trMessage = (text: string) => translateMessage(useLanguage.getState().language, text);

/** `const tr = useT()` re-renders the component when the language changes. */
export function useT() {
  const language = useLanguage((s) => s.language);
  return (text: string) => translate(language, text);
}
