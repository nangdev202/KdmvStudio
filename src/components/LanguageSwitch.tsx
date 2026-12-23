import { useLanguage } from '../i18n';

export function LanguageSwitch() {
  const { language, setLanguage } = useLanguage();
  return (
    <div className="lang-switch" role="group" aria-label="Interface language">
      {([['en', 'EN'], ['km', 'ខ្មែរ']] as const).map(([id, label]) => (
        <button key={id} type="button" className={language === id ? 'active' : ''} aria-pressed={language === id} onClick={() => setLanguage(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}
