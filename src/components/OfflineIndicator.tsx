import React from 'react';
import { WifiOff } from 'lucide-react';
import { SupportedLanguage } from '../types';
import { FEATURE_TRANSLATIONS } from '../translations/featureTranslations';
import { useOnlineStatus } from '../utilities/usePWAInstall';

interface OfflineIndicatorProps {
  currentLang: SupportedLanguage;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = React.memo(({ currentLang }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  const ft = FEATURE_TRANSLATIONS[currentLang] || FEATURE_TRANSLATIONS.en;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 max-w-[calc(100vw-2rem)] flex items-center gap-2 rounded-xl bg-amber-600/95 dark:bg-amber-500/95 backdrop-blur-xs px-3.5 py-2 text-xs font-semibold text-white shadow-lg border border-amber-300/30"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span className="leading-snug">{ft.offlineBannerText}</span>
    </div>
  );
});
