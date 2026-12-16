import React from 'react';
import { AlertTriangle, RotateCcw, Home } from 'lucide-react';
import { SupportedLanguage } from '../types';

interface ToolErrorBoundaryProps {
  toolId: string;
  currentLang: SupportedLanguage;
  onBackHome: () => void;
  children: React.ReactNode;
}

interface ToolErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
}

const ERROR_UI_TEXT: Record<SupportedLanguage, { title: string; desc: string; retry: string; home: string }> = {
  en: {
    title: 'Something went wrong while loading this tool',
    desc: 'Your files remain private on your device. Try retrying or returning to the homepage.',
    retry: 'Retry Tool',
    home: 'Back to Home',
  },
  hi: {
    title: 'इस टूल को लोड करते समय कोई त्रुटि हुई',
    desc: 'आपकी फाइलें पूरी तरह सुरक्षित हैं। कृपया दोबारा कोशिश करें या होम पेज पर वापस जाएँ।',
    retry: 'दोबारा कोशिश करें',
    home: 'होम पेज पर जाएँ',
  },
  es: {
    title: 'Algo salió mal al cargar esta herramienta',
    desc: 'Tus archivos permanecen seguros en tu dispositivo. Intenta de nuevo o vuelve al inicio.',
    retry: 'Reintentar',
    home: 'Volver al inicio',
  },
  de: {
    title: 'Beim Laden dieses Tools ist ein Fehler aufgetreten',
    desc: 'Ihre Dateien bleiben sicher auf Ihrem Gerät. Versuchen Sie es erneut oder kehren Sie zur Startseite zurück.',
    retry: 'Erneut versuchen',
    home: 'Zur Startseite',
  },
  fr: {
    title: 'Une erreur est survenue lors du chargement de cet outil',
    desc: 'Vos fichiers restent en sécurité sur votre appareil. Réessayez ou retournez à l’accueil.',
    retry: 'Réessayer',
    home: 'Accueil',
  },
  pt: {
    title: 'Ocorreu um erro ao carregar esta ferramenta',
    desc: 'Seus arquivos permanecem seguros no seu dispositivo. Tente novamente ou volte ao início.',
    retry: 'Tentar novamente',
    home: 'Voltar ao início',
  },
  id: {
    title: 'Terjadi kesalahan saat memuat alat ini',
    desc: 'File Anda tetap aman di perangkat Anda. Coba muat ulang atau kembali ke beranda.',
    retry: 'Coba Lagi',
    home: 'Kembali ke Beranda',
  },
  ru: {
    title: 'Произошла ошибка при загрузке инструмента',
    desc: 'Ваши файлы в безопасности на вашем устройстве. Попробуйте снова или вернитесь на главную.',
    retry: 'Повторить',
    home: 'На главную',
  },
  ar: {
    title: 'حدث خطأ أثناء تحميل هذه الأداة',
    desc: 'تبقى ملفاتك آمنة على جهازك. يرجى المحاولة مرة أخرى أو العودة للصفحة الرئيسية.',
    retry: 'إعادة المحاولة',
    home: 'العودة للرئيسية',
  },
  zh: {
    title: '加载此工具时出现错误',
    desc: '您的文件安全保存在本地设备上。请重试或返回首页。',
    retry: '重试工具',
    home: '返回首页',
  },
  ja: {
    title: 'ツールの読み込み中にエラーが発生しました',
    desc: 'ファイルはお使いの端末上で安全に保護されています。再試行するかホームへお戻りください。',
    retry: '再試行',
    home: 'ホームへ戻る',
  },
};

export class ToolErrorBoundary extends React.Component<
  ToolErrorBoundaryProps,
  ToolErrorBoundaryState
> {
  constructor(props: ToolErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, isChunkError: false };
  }

  static getDerivedStateFromError(error: unknown): ToolErrorBoundaryState {
    const msg = error instanceof Error ? error.message : String(error || '');
    const isChunkError =
      /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Loading chunk/i.test(
        msg
      );
    return { hasError: true, isChunkError };
  }

  componentDidUpdate(prevProps: ToolErrorBoundaryProps) {
    if (prevProps.toolId !== this.props.toolId && this.state.hasError) {
      this.setState({ hasError: false, isChunkError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      const txt = ERROR_UI_TEXT[this.props.currentLang] || ERROR_UI_TEXT.en;
      return (
        <div className="max-w-lg mx-auto my-14 px-4">
          <div className="rounded-2xl bg-white dark:bg-[#091830] border border-rose-200 dark:border-rose-500/30 p-7 text-center shadow-lg space-y-4">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-extrabold text-[#172b4d] dark:text-white">
              {txt.title}
            </h2>
            <p className="text-sm text-[#64748b] dark:text-slate-400">{txt.desc}</p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  if (this.state.isChunkError) {
                    window.location.reload();
                    return;
                  }
                  this.setState({ hasError: false, isChunkError: false });
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#072a66] hover:bg-[#0a3885] dark:bg-[#0c3b8c] dark:hover:bg-[#1049ad] text-white text-sm font-bold transition cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>{txt.retry}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false });
                  this.props.onBackHome();
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#172b4d] dark:text-slate-100 text-sm font-semibold transition cursor-pointer"
              >
                <Home className="w-4 h-4" />
                <span>{txt.home}</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
