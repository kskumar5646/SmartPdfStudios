import React, { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { SupportedLanguage } from '../types';
import { FEATURE_TRANSLATIONS } from '../translations/featureTranslations';

interface BackToTopButtonProps {
  currentLang: SupportedLanguage;
}

export const BackToTopButton: React.FC<BackToTopButtonProps> = ({ currentLang }) => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(() => {
          setVisible(window.scrollY > 420);
          ticking = false;
        });
      }
    };

    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  if (!visible) return null;

  const ft = FEATURE_TRANSLATIONS[currentLang] || FEATURE_TRANSLATIONS.en;

  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      aria-label={ft.backToTop}
      title={ft.backToTop}
      className="fixed bottom-5 end-5 z-40 w-11 h-11 rounded-full bg-[#072a66] dark:bg-[#1665d8] hover:bg-[#1665d8] dark:hover:bg-cyan-400 text-white dark:hover:text-slate-950 shadow-lg border border-blue-400/35 flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
    >
      <ArrowUp className="w-5 h-5" />
    </button>
  );
};
