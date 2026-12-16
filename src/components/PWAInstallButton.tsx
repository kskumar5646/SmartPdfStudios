import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { SupportedLanguage } from '../types';
import { usePWAInstall } from '../utilities/usePWAInstall';

interface PWAInstallButtonProps {
  currentLang: SupportedLanguage;
  label: string;
  variant?: 'header' | 'drawer';
  onAfterAction?: () => void;
}

const IOS_INSTALL_COPY: Record<
  SupportedLanguage,
  { title: string; step1: string; step2: string; close: string }
> = {
  en: {
    title: 'Install Smart PDF Studio',
    step1: 'Tap the Share button in Safari’s toolbar.',
    step2: 'Scroll down and tap "Add to Home Screen".',
    close: 'Close',
  },
  hi: {
    title: 'Smart PDF Studio इंस्टॉल करें',
    step1: 'Safari टूलबार में Share बटन पर टैप करें।',
    step2: 'नीचे स्क्रॉल करके "Add to Home Screen" चुनें।',
    close: 'बंद करें',
  },
  id: {
    title: 'Pasang Smart PDF Studio',
    step1: 'Ketuk tombol Bagikan (Share) di bilah alat Safari.',
    step2: 'Gulir ke bawah lalu ketuk "Add to Home Screen".',
    close: 'Tutup',
  },
  es: {
    title: 'Instalar Smart PDF Studio',
    step1: 'Toca el botón Compartir en la barra de Safari.',
    step2: 'Desliza hacia abajo y toca "Añadir a pantalla de inicio".',
    close: 'Cerrar',
  },
  pt: {
    title: 'Instalar Smart PDF Studio',
    step1: 'Toque no botão Compartilhar na barra do Safari.',
    step2: 'Role para baixo e toque em "Adicionar à Tela de Início".',
    close: 'Fechar',
  },
  de: {
    title: 'Smart PDF Studio installieren',
    step1: 'Tippen Sie in Safari auf das Teilen-Symbol.',
    step2: 'Scrollen Sie nach unten und wählen Sie "Zum Home-Bildschirm".',
    close: 'Schließen',
  },
  fr: {
    title: 'Installer Smart PDF Studio',
    step1: 'Appuyez sur le bouton Partager dans la barre Safari.',
    step2: 'Faites défiler et touchez "Sur l’écran d’accueil".',
    close: 'Fermer',
  },
  ru: {
    title: 'Установить Smart PDF Studio',
    step1: 'Нажмите кнопку «Поделиться» на панели Safari.',
    step2: 'Прокрутите вниз и выберите «На экран “Домой”».',
    close: 'Закрыть',
  },
  ar: {
    title: 'تثبيت Smart PDF Studio',
    step1: 'اضغط على زر المشاركة في شريط Safari.',
    step2: 'مرر للأسفل واضغط على "إضافة إلى الشاشة الرئيسية".',
    close: 'إغلاق',
  },
  zh: {
    title: '安装 Smart PDF Studio',
    step1: '点击 Safari 工具栏中的“分享”按钮。',
    step2: '向下滚动并点击“添加到主屏幕”。',
    close: '关闭',
  },
  ja: {
    title: 'Smart PDF Studio をインストール',
    step1: 'Safari のツールバーにある「共有」ボタンをタップします。',
    step2: '下にスクロールして「ホーム画面に追加」をタップします。',
    close: '閉じる',
  },
};

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = React.memo(({
  currentLang,
  label,
  variant = 'header',
  onAfterAction,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;
  if (!isInstallable && !isIOS) return null;

  const iosCopy = IOS_INSTALL_COPY[currentLang] || IOS_INSTALL_COPY.en;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      onAfterAction?.();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      {variant === 'drawer' ? (
        <button
          type="button"
          onClick={handleClick}
          className="w-full min-h-[44px] text-left px-3.5 py-2.5 rounded-xl text-sm font-semibold text-cyan-200 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/30 flex items-center gap-2.5 cursor-pointer transition"
        >
          <Download className="w-4 h-4 text-cyan-300 shrink-0" />
          <span>{label}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          aria-label={label}
          title={label}
          className="hidden sm:inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-xs font-semibold text-cyan-100 shadow-xs transition cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
          <span className="hidden xl:inline">{label}</span>
        </button>
      )}

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            dir={currentLang === 'ar' ? 'rtl' : 'ltr'}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-800/60 p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-cyan-500/15 text-[#0b5ed7] dark:text-cyan-300 flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-[#172b4d] dark:text-white">
                  {iosCopy.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                aria-label={iosCopy.close}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="space-y-2.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-blue-50 dark:bg-cyan-500/15 text-[#0b5ed7] dark:text-cyan-300 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                  <span>{iosCopy.step1}</span>
                  <Share className="w-3.5 h-3.5 text-[#0b5ed7] dark:text-cyan-300 inline shrink-0" />
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-blue-50 dark:bg-cyan-500/15 text-[#0b5ed7] dark:text-cyan-300 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <span>{iosCopy.step2}</span>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => {
                setShowIOSGuide(false);
                onAfterAction?.();
              }}
              className="w-full py-2.5 rounded-xl bg-[#072a66] hover:bg-[#0a3885] dark:bg-[#0c3b8c] dark:hover:bg-[#1049ad] text-white text-xs sm:text-sm font-semibold transition cursor-pointer"
            >
              {iosCopy.close}
            </button>
          </div>
        </div>
      )}
    </>
  );
});
