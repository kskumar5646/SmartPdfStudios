import React, { useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Cookie,
  Copy,
  HelpCircle,
  Home,
  Info,
  Mail,
  MessageSquare,
  Scale,
  Send,
  Shield,
  ShieldAlert,
} from 'lucide-react';
import { SitePageDocument, SitePageId, SupportedLanguage } from '../types';
import { SITE_PAGES } from '../data/sitePages';
import { SITE_PAGE_ORDER, getLocalizedSitePageMeta } from '../data/sitePageMeta';
import { resolveLocalizedSitePage } from '../data/localizedSitePages';
import { buildLocalizedPath } from '../utilities/localeRouting';

interface SitePageViewProps {
  pageId: SitePageId;
  currentLang: SupportedLanguage;
  onSwitchPage: (pageId: SitePageId) => void;
  onBackHome: () => void;
}

const CHROME_LABELS: Record<
  SupportedLanguage,
  {
    backToTools: string;
    homeLabel: string;
    tocTitle: string;
    faqHeading: string;
    relatedPages: string;
    exploreToolsCta: string;
    formTitle: string;
    formSubtitle: string;
    nameLabel: string;
    emailLabel: string;
    topicLabel: string;
    toolLabel: string;
    messageLabel: string;
    sendButton: string;
    sentTitle: string;
    sentDesc: string;
    openGmailBtn: string;
    copyMessageBtn: string;
    copiedBtn: string;
    editMessageBtn: string;
    directEmailLabel: string;
    bottomCtaNote: string;
  }
> = {
  en: {
    backToTools: 'Back to All Tools',
    homeLabel: 'Home',
    tocTitle: 'On This Page',
    faqHeading: 'Frequently Asked Questions',
    relatedPages: 'Trust, Safety & Legal Center',
    exploreToolsCta: 'Explore 80 Free Browser PDF Tools',
    formTitle: 'Send a Direct Message',
    formSubtitle: 'For bug reports, please mention your browser and tool name. Do not paste confidential personal documents.',
    nameLabel: 'Your Name',
    emailLabel: 'Email Address',
    topicLabel: 'Inquiry Category',
    toolLabel: 'Tool Name (Optional)',
    messageLabel: 'Message / Details',
    sendButton: 'Open in Email App',
    sentTitle: 'Email Draft Ready',
    sentDesc: 'Your email app should open with your message pre-filled. If you use webmail, click the button below or copy the message to send to smartpdfstudio2026@gmail.com.',
    openGmailBtn: 'Open in Gmail (Web)',
    copyMessageBtn: 'Copy Message',
    copiedBtn: 'Copied',
    editMessageBtn: 'Edit Message',
    directEmailLabel: 'Direct email:',
    bottomCtaNote: 'Ready to process your documents privately inside your browser?',
  },
  hi: {
    backToTools: 'सभी टूल्स पर वापस जाएं',
    homeLabel: 'होम',
    tocTitle: 'इस पेज के अनुभाग',
    faqHeading: 'अक्सर पूछे जाने वाले प्रश्न (FAQ)',
    relatedPages: 'विश्वास, सुरक्षा और कानूनी पेज',
    exploreToolsCta: '80 मुफ्त ब्राउज़र PDF टूल्स देखें',
    formTitle: 'संदेश भेजें',
    formSubtitle: 'बग रिपोर्ट के लिए ब्राउज़र और टूल का नाम लिखें। कृपया गोपनीय दस्तावेज़ न भेजें।',
    nameLabel: 'आपका नाम',
    emailLabel: 'ईमेल पता',
    topicLabel: 'विषय श्रेणी',
    toolLabel: 'टूल का नाम (वैकल्पिक)',
    messageLabel: 'संदेश / विवरण',
    sendButton: 'ईमेल ऐप में खोलें',
    sentTitle: 'ईमेल ड्राफ्ट तैयार है',
    sentDesc: 'आपका ईमेल ऐप भरे हुए संदेश के साथ खुल जाना चाहिए। यदि आप वेबमेल उपयोग करते हैं, तो नीचे दिए बटन से खोलें या संदेश कॉपी करके smartpdfstudio2026@gmail.com पर भेजें।',
    openGmailBtn: 'Gmail (वेब) में खोलें',
    copyMessageBtn: 'संदेश कॉपी करें',
    copiedBtn: 'कॉपी हो गया',
    editMessageBtn: 'संदेश संपादित करें',
    directEmailLabel: 'सीधा ईमेल:',
    bottomCtaNote: 'क्या आप अपने दस्तावेज़ों को ब्राउज़र में निजी रूप से प्रोसेस करने के लिए तैयार हैं?',
  },
  de: {
    backToTools: 'Zurück zu allen Tools',
    homeLabel: 'Startseite',
    tocTitle: 'Inhaltsverzeichnis',
    faqHeading: 'Häufig gestellte Fragen',
    relatedPages: 'Vertrauens- & Rechtszentrum',
    exploreToolsCta: '80 kostenlose PDF-Tools entdecken',
    formTitle: 'Direktnachricht senden',
    formSubtitle: 'Bitte nennen Sie Browser und Tool-Name. Senden Sie keine vertraulichen Dokumente.',
    nameLabel: 'Ihr Name',
    emailLabel: 'E-Mail-Adresse',
    topicLabel: 'Kategorie',
    toolLabel: 'Tool-Name (Optional)',
    messageLabel: 'Nachricht',
    sendButton: 'In E-Mail-App öffnen',
    sentTitle: 'E-Mail-Entwurf bereit',
    sentDesc: 'Ihre E-Mail-App sollte sich mit Ihrer Nachricht öffnen. Alternativ können Sie den Text kopieren und an smartpdfstudio2026@gmail.com senden.',
    openGmailBtn: 'In Gmail (Web) öffnen',
    copyMessageBtn: 'Nachricht kopieren',
    copiedBtn: 'Kopiert',
    editMessageBtn: 'Bearbeiten',
    directEmailLabel: 'Direkte E-Mail:',
    bottomCtaNote: 'Bereit, Ihre Dokumente lokal und privat im Browser zu verarbeiten?',
  },
  es: {
    backToTools: 'Volver a todas las herramientas',
    homeLabel: 'Inicio',
    tocTitle: 'En esta página',
    faqHeading: 'Preguntas frecuentes',
    relatedPages: 'Centro legal y de confianza',
    exploreToolsCta: 'Explorar 80 herramientas PDF gratuitas',
    formTitle: 'Enviar mensaje directo',
    formSubtitle: 'Indica tu navegador y herramienta. No compartas documentos confidenciales.',
    nameLabel: 'Tu nombre',
    emailLabel: 'Correo electrónico',
    topicLabel: 'Categoría',
    toolLabel: 'Herramienta (Opcional)',
    messageLabel: 'Mensaje',
    sendButton: 'Abrir en app de correo',
    sentTitle: 'Borrador de correo listo',
    sentDesc: 'Tu aplicación de correo debería abrirse con el mensaje listo, o puedes copiarlo y enviarlo a smartpdfstudio2026@gmail.com.',
    openGmailBtn: 'Abrir en Gmail (Web)',
    copyMessageBtn: 'Copiar mensaje',
    copiedBtn: 'Copiado',
    editMessageBtn: 'Editar mensaje',
    directEmailLabel: 'Correo directo:',
    bottomCtaNote: '¿Listo para procesar tus documentos de forma privada en tu navegador?',
  },
  fr: {
    backToTools: 'Retour aux outils',
    homeLabel: 'Accueil',
    tocTitle: 'Sur cette page',
    faqHeading: 'Questions fréquentes',
    relatedPages: 'Centre juridique et de confiance',
    exploreToolsCta: 'Découvrir les 80 outils PDF gratuits',
    formTitle: 'Envoyer un message',
    formSubtitle: 'Indiquez votre navigateur et l’outil concerné. N’envoyez pas de fichiers confidentiels.',
    nameLabel: 'Votre nom',
    emailLabel: 'Adresse e-mail',
    topicLabel: 'Catégorie',
    toolLabel: 'Nom de l’outil (Optionnel)',
    messageLabel: 'Message',
    sendButton: 'Ouvrir dans la messagerie',
    sentTitle: 'Brouillon d’e-mail prêt',
    sentDesc: 'Votre messagerie devrait s’ouvrir avec le message prérempli, ou copiez-le pour l’envoyer à smartpdfstudio2026@gmail.com.',
    openGmailBtn: 'Ouvrir dans Gmail (Web)',
    copyMessageBtn: 'Copier le message',
    copiedBtn: 'Copié',
    editMessageBtn: 'Modifier',
    directEmailLabel: 'E-mail direct :',
    bottomCtaNote: 'Prêt à traiter vos documents localement et en toute confidentialité ?',
  },
  pt: {
    backToTools: 'Voltar às ferramentas',
    homeLabel: 'Início',
    tocTitle: 'Nesta página',
    faqHeading: 'Perguntas frequentes',
    relatedPages: 'Centro jurídico e de confiança',
    exploreToolsCta: 'Explorar 80 ferramentas PDF gratuitas',
    formTitle: 'Enviar mensagem',
    formSubtitle: 'Informe navegador e ferramenta. Não envie documentos confidenciais.',
    nameLabel: 'Seu nome',
    emailLabel: 'E-mail',
    topicLabel: 'Categoria',
    toolLabel: 'Ferramenta (Opcional)',
    messageLabel: 'Mensagem',
    sendButton: 'Abrir no app de e-mail',
    sentTitle: 'Rascunho de e-mail pronto',
    sentDesc: 'Seu aplicativo de e-mail deve abrir com a mensagem preenchida, ou copie o texto para enviar a smartpdfstudio2026@gmail.com.',
    openGmailBtn: 'Abrir no Gmail (Web)',
    copyMessageBtn: 'Copiar mensagem',
    copiedBtn: 'Copiado',
    editMessageBtn: 'Editar mensagem',
    directEmailLabel: 'E-mail direto:',
    bottomCtaNote: 'Pronto para processar seus documentos com privacidade no navegador?',
  },
  ru: {
    backToTools: 'Назад ко всем инструментам',
    homeLabel: 'Главная',
    tocTitle: 'Содержание страницы',
    faqHeading: 'Часто задаваемые вопросы',
    relatedPages: 'Правовой центр и доверие',
    exploreToolsCta: 'Перейти к 80 PDF-инструментам',
    formTitle: 'Отправить сообщение',
    formSubtitle: 'Укажите браузер и инструмент. Не прикрепляйте конфиденциальные файлы.',
    nameLabel: 'Ваше имя',
    emailLabel: 'Электронная почта',
    topicLabel: 'Категория',
    toolLabel: 'Инструмент (необязательно)',
    messageLabel: 'Сообщение',
    sendButton: 'Открыть в почтовом клиенте',
    sentTitle: 'Черновик письма готов',
    sentDesc: 'Ваш почтовый клиент откроется с готовым письмом, либо скопируйте текст и отправьте на smartpdfstudio2026@gmail.com.',
    openGmailBtn: 'Открыть в Gmail (Web)',
    copyMessageBtn: 'Копировать текст',
    copiedBtn: 'Скопировано',
    editMessageBtn: 'Редактировать',
    directEmailLabel: 'Прямой email:',
    bottomCtaNote: 'Готовы обрабатывать документы приватно прямо в браузере?',
  },
  ar: {
    backToTools: 'العودة إلى جميع الأدوات',
    homeLabel: 'الرئيسية',
    tocTitle: 'في هذه الصفحة',
    faqHeading: 'الأسئلة الشائعة',
    relatedPages: 'مركز الثقة والسياسات القانونية',
    exploreToolsCta: 'استكشف 80 أداة PDF مجانية',
    formTitle: 'إرسال رسالة مباشرة',
    formSubtitle: 'يرجى ذكر اسم المتصفح والأداة ولا ترسل أي مستندات سرية.',
    nameLabel: 'الاسم الكامل',
    emailLabel: 'البريد الإلكتروني',
    topicLabel: 'فئة الاستفسار',
    toolLabel: 'اسم الأداة (اختياري)',
    messageLabel: 'الرسالة والتفاصيل',
    sendButton: 'فتح في تطبيق البريد',
    sentTitle: 'مسودة البريد جاهزة',
    sentDesc: 'سيُفتح تطبيق البريد برسالتك الجاهزة، أو يمكنك نسخ النص وإرساله إلى smartpdfstudio2026@gmail.com.',
    openGmailBtn: 'فتح في Gmail (ويب)',
    copyMessageBtn: 'نسخ الرسالة',
    copiedBtn: 'تم النسخ',
    editMessageBtn: 'تعديل الرسالة',
    directEmailLabel: 'البريد المباشر:',
    bottomCtaNote: 'هل أنت مستعد لمعالجة مستنداتك بخصوصية تامة داخل متصفحك؟',
  },
  zh: {
    backToTools: '返回全部工具',
    homeLabel: '首页',
    tocTitle: '本页目录',
    faqHeading: '常见问题解答',
    relatedPages: '信任与法律合规中心',
    exploreToolsCta: '探索 80 免费浏览器 PDF 工具',
    formTitle: '发送直接消息',
    formSubtitle: '报告错误时请注明浏览器和工具名称，切勿发送机密个人文件。',
    nameLabel: '您的姓名',
    emailLabel: '电子邮箱',
    topicLabel: '咨询类别',
    toolLabel: '工具名称（可选）',
    messageLabel: '详细说明',
    sendButton: '在邮件应用中打开',
    sentTitle: '邮件草稿已准备好',
    sentDesc: '您的邮件应用将自动填充内容，或复制下方内容发送至 smartpdfstudio2026@gmail.com。',
    openGmailBtn: '在 Gmail 网页版打开',
    copyMessageBtn: '复制内容',
    copiedBtn: '已复制',
    editMessageBtn: '修改内容',
    directEmailLabel: '官方邮箱：',
    bottomCtaNote: '准备好在浏览器中本地私密处理您的文档了吗？',
  },
  ja: {
    backToTools: 'すべてのツールに戻る',
    homeLabel: 'ホーム',
    tocTitle: 'このページの内容',
    faqHeading: 'よくある質問',
    relatedPages: '信頼・法務コンプライアンス',
    exploreToolsCta: '80 の無料 PDF ツールを使う',
    formTitle: 'お問い合わせフォーム',
    formSubtitle: '不具合報告の際はブラウザ名とツール名をご記入ください。機密文書は送信しないでください。',
    nameLabel: 'お名前',
    emailLabel: 'メールアドレス',
    topicLabel: 'お問い合わせ種別',
    toolLabel: 'ツール名（任意）',
    messageLabel: 'メッセージ内容',
    sendButton: 'メールアプリで開く',
    sentTitle: 'メール下書きの準備完了',
    sentDesc: 'メールアプリに内容が入力された状態で開きます。Webメールの場合はコピーして smartpdfstudio2026@gmail.com へ送信してください。',
    openGmailBtn: 'Gmail (Web) で開く',
    copyMessageBtn: 'メッセージをコピー',
    copiedBtn: 'コピーしました',
    editMessageBtn: 'メッセージを編集',
    directEmailLabel: '直通メール:',
    bottomCtaNote: 'ブラウザ内で安全かつプライベートにドキュメントを処理しませんか？',
  },
  id: {
    backToTools: 'Kembali ke Semua Alat',
    homeLabel: 'Beranda',
    tocTitle: 'Di Halaman Ini',
    faqHeading: 'Pertanyaan yang Sering Diajukan (FAQ)',
    relatedPages: 'Pusat Kepercayaan, Keamanan & Hukum',
    exploreToolsCta: 'Jelajahi 80 Alat PDF Browser Gratis',
    formTitle: 'Kirim Pesan Langsung',
    formSubtitle: 'Untuk laporan bug, sebutkan browser dan nama alat Anda. Jangan kirim dokumen rahasia.',
    nameLabel: 'Nama Anda',
    emailLabel: 'Alamat Email',
    topicLabel: 'Kategori Pertanyaan',
    toolLabel: 'Nama Alat (Opsional)',
    messageLabel: 'Pesan / Detail',
    sendButton: 'Buka di Aplikasi Email',
    sentTitle: 'Draf Email Siap',
    sentDesc: 'Aplikasi email Anda akan terbuka dengan pesan terisi otomatis. Jika menggunakan webmail, salin pesan dan kirim ke smartpdfstudio2026@gmail.com.',
    openGmailBtn: 'Buka di Gmail (Web)',
    copyMessageBtn: 'Salin Pesan',
    copiedBtn: 'Disalin',
    editMessageBtn: 'Edit Pesan',
    directEmailLabel: 'Email langsung:',
    bottomCtaNote: 'Siap memproses dokumen Anda secara privat langsung di browser?',
  },
};

function getPageIcon(pageId: SitePageId, className = 'w-5 h-5') {
  switch (pageId) {
    case 'about':
      return <Info className={className} />;
    case 'contact':
      return <Mail className={className} />;
    case 'privacy-policy':
      return <Shield className={className} />;
    case 'terms-and-conditions':
      return <Scale className={className} />;
    case 'disclaimer':
      return <ShieldAlert className={className} />;
    case 'cookie-policy':
      return <Cookie className={className} />;
  }
}

function renderTextWithLinks(text: string): React.ReactNode {
  const urlRegex = /(https:\/\/[^\s),]+)/g;
  const parts = text.split(urlRegex);
  if (parts.length === 1) return text;
  return parts.map((part, idx) => {
    if (part.startsWith('https://')) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#0b5ed7] dark:text-cyan-400 underline underline-offset-2 hover:text-[#0849aa] dark:hover:text-cyan-300 break-all"
        >
          {part}
        </a>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const SitePageView: React.FC<SitePageViewProps> = ({
  pageId,
  currentLang,
  onSwitchPage,
  onBackHome,
}) => {
  const [preferEnglishOriginal, setPreferEnglishOriginal] = useState(false);
  const effectiveLang: SupportedLanguage =
    currentLang !== 'en' && !preferEnglishOriginal ? currentLang : 'en';
  const doc: SitePageDocument = resolveLocalizedSitePage(SITE_PAGES[pageId], effectiveLang);
  const labels = CHROME_LABELS[currentLang] || CHROME_LABELS.en;

  // Direct Email Composer state (active when viewing Contact Us page)
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [topic, setTopic] = useState('Technical Support / Bug Report');
  const [toolRef, setToolRef] = useState('');
  const [message, setMessage] = useState('');
  const [draftReady, setDraftReady] = useState(false);
  const [copiedDraft, setCopiedDraft] = useState(false);

  const buildPlainDraft = () => {
    const subjectLine = `[Smart PDF Studio - ${topic}]${toolRef ? ` (${toolRef})` : ''}`;
    return `To: smartpdfstudio2026@gmail.com\nSubject: ${subjectLine}\n\nName: ${name}\nReply-To: ${email}\nTool: ${toolRef || 'General'}\n\nMessage:\n${message}`;
  };

  const buildMailtoHref = () => {
    const subject = encodeURIComponent(
      `[Smart PDF Studio - ${topic}]${toolRef ? ` (${toolRef})` : ''}`
    );
    const body = encodeURIComponent(
      `Name: ${name}\nEmail: ${email}\nTool: ${toolRef || 'General'}\n\nMessage:\n${message}`
    );
    return `mailto:smartpdfstudio2026@gmail.com?subject=${subject}&body=${body}`;
  };

  const buildGmailWebHref = () => {
    const subject = encodeURIComponent(
      `[Smart PDF Studio - ${topic}]${toolRef ? ` (${toolRef})` : ''}`
    );
    const body = encodeURIComponent(
      `Name: ${name}\nEmail: ${email}\nTool: ${toolRef || 'General'}\n\nMessage:\n${message}`
    );
    return `https://mail.google.com/mail/?view=cm&fs=1&to=smartpdfstudio2026@gmail.com&su=${subject}&body=${body}`;
  };

  const handleSubmitContact = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !message.trim()) return;
    setDraftReady(true);
    window.location.href = buildMailtoHref();
  };

  const handleCopyDraft = async () => {
    try {
      await navigator.clipboard.writeText(buildPlainDraft());
      setCopiedDraft(true);
      window.setTimeout(() => setCopiedDraft(false), 2500);
    } catch {
      // Ignore clipboard permission denial
    }
  };

  return (
    <section
      dir={currentLang === 'ar' ? 'rtl' : 'ltr'}
      className="py-8 sm:py-10 bg-[#f6f8fc] dark:bg-[#040d1a] min-h-[75vh]"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Top Breadcrumb + Back Button Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400"
          >
            <a
              href={buildLocalizedPath('/', currentLang)}
              onClick={(e) => {
                e.preventDefault();
                onBackHome();
              }}
              className="inline-flex items-center gap-1.5 hover:text-[#0b5ed7] dark:hover:text-cyan-300 transition"
            >
              <Home className="w-3.5 h-3.5" />
              <span>{labels.homeLabel}</span>
            </a>
            <ChevronRight className="w-3.5 h-3.5 opacity-60" />
            <span className="text-[#172b4d] dark:text-slate-100 font-semibold">{doc.navLabel}</span>
          </nav>

          <div className="flex items-center gap-2">
            {currentLang !== 'en' && (
              <button
                type="button"
                onClick={() => setPreferEnglishOriginal((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-800/60 text-xs font-semibold text-[#0b5ed7] dark:text-cyan-300 hover:border-[#0b5ed7] dark:hover:border-cyan-400 shadow-xs transition cursor-pointer"
              >
                <span>
                  {preferEnglishOriginal
                    ? currentLang === 'hi'
                      ? 'हिंदी सारांश/अनुवाद देखें'
                      : currentLang === 'id'
                        ? 'Lihat Versi Bahasa Indonesia'
                        : 'Localized Summary'
                    : currentLang === 'hi'
                      ? 'मूल अंग्रेज़ी पाठ (English)'
                      : currentLang === 'id'
                        ? 'Teks Asli (English)'
                        : 'Original English'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-800/60 text-xs font-semibold text-[#172b4d] dark:text-slate-100 hover:border-[#0b5ed7] dark:hover:border-cyan-400 shadow-xs transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{labels.backToTools}</span>
            </button>
          </div>
        </div>

        {/* All 6 Trust & Legal Pages Navigation Switcher */}
        <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-900/50 rounded-xl p-2 shadow-xs">
          {SITE_PAGE_ORDER.map((id) => {
            const item = getLocalizedSitePageMeta(id, effectiveLang);
            const active = id === pageId;
            return (
              <a
                key={id}
                href={buildLocalizedPath(item.slug, currentLang)}
                onClick={(e) => {
                  e.preventDefault();
                  onSwitchPage(id);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  active
                    ? 'bg-[#072a66] dark:bg-[#0c3b8c] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                }`}
              >
                {getPageIcon(id, 'w-3.5 h-3.5')}
                <span>{item.navLabel}</span>
              </a>
            );
          })}
        </div>

        {/* Hero Banner Card for Active Trust / Legal Page */}
        <header className="rounded-2xl bg-gradient-to-br from-[#04183a] via-[#082c66] to-[#0b3e8c] text-white p-6 sm:p-9 shadow-lg border border-blue-700/40">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-cyan-400/15 border border-cyan-300/30 text-cyan-200 text-xs font-semibold">
              {getPageIcon(pageId, 'w-3.5 h-3.5')}
              <span>{doc.badge}</span>
            </span>
            <div className="flex flex-wrap items-center gap-4 text-xs text-blue-100/85">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-cyan-300" />
                <strong className="text-white">{doc.edition}</strong>
              </span>
            </div>
          </div>

          <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white mb-3">
            {doc.title}
          </h1>
          <p className="text-sm sm:text-base text-blue-100/90 max-w-4xl leading-relaxed mb-6">
            {doc.subtitle}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {doc.highlights.map((item, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2 rounded-xl bg-white/10 border border-white/15 px-3.5 py-2.5 text-xs font-medium text-white"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                <span>{item}</span>
              </div>
            ))}
          </div>
        </header>

        {/* Main Content Grid: Sticky TOC Sidebar + Rich Editorial Document */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Sticky Sidebar TOC */}
          <aside className="lg:col-span-3 lg:sticky lg:top-22 space-y-4">
            <div className="bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-900/50 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-cyan-300 mb-3 pb-2 border-b border-slate-100 dark:border-slate-800">
                <BookOpen className="w-3.5 h-3.5" />
                <span>{labels.tocTitle}</span>
              </div>
              <ul className="space-y-1.5 text-xs">
                {doc.sections.map((sec) => (
                  <li key={sec.id}>
                    <a
                      href={`#${sec.id}`}
                      className="block px-2.5 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-[#0b5ed7] dark:hover:text-cyan-300 hover:bg-blue-50/70 dark:hover:bg-slate-800/70 transition font-medium"
                    >
                      {sec.title}
                    </a>
                  </li>
                ))}
                <li>
                  <a
                    href="#page-faqs"
                    className="block px-2.5 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-[#0b5ed7] dark:hover:text-cyan-300 hover:bg-blue-50/70 dark:hover:bg-slate-800/70 transition font-medium"
                  >
                    {labels.faqHeading}
                  </a>
                </li>
              </ul>
            </div>

            <div className="bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-900/50 rounded-2xl p-4 shadow-xs space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-cyan-300">
                {labels.relatedPages}
              </div>
              <div className="flex flex-col gap-1.5 text-xs">
                {SITE_PAGE_ORDER.map((id) => {
                  const linkDoc = getLocalizedSitePageMeta(id, effectiveLang);
                  const isCurrent = id === pageId;
                  return (
                    <a
                      key={id}
                      href={buildLocalizedPath(linkDoc.slug, currentLang)}
                      onClick={(e) => {
                        e.preventDefault();
                        onSwitchPage(id);
                      }}
                      className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg transition ${
                        isCurrent
                          ? 'bg-blue-50 dark:bg-cyan-500/15 text-[#0b5ed7] dark:text-cyan-300 font-bold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{linkDoc.navLabel}</span>
                      <ChevronRight className="w-3.5 h-3.5 opacity-60" />
                    </a>
                  );
                })}
              </div>
            </div>
          </aside>

          {/* Editorial Document Column */}
          <article className="lg:col-span-9 space-y-6">
            {/* Embedded Interactive Contact Form when on /contact */}
            {pageId === 'contact' && (
              <div className="bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-900/50 rounded-2xl p-6 sm:p-8 shadow-xs">
                <div className="flex items-start gap-3 mb-5">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-cyan-500/15 text-[#0b5ed7] dark:text-cyan-300 flex items-center justify-center shrink-0">
                    <MessageSquare className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold text-[#172b4d] dark:text-white">
                      {labels.formTitle}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1">
                      {labels.formSubtitle}
                    </p>
                  </div>
                </div>

                {draftReady ? (
                  <div className="rounded-xl bg-blue-50/80 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 p-5 space-y-3">
                    <div className="flex items-center gap-2 text-[#0b5ed7] dark:text-cyan-300 font-bold text-base">
                      <Mail className="w-5 h-5" />
                      <span>{labels.sentTitle}</span>
                    </div>
                    <p className="text-sm text-slate-700 dark:text-slate-200">
                      {labels.sentDesc}
                    </p>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <a
                        href={buildMailtoHref()}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#072a66] hover:bg-[#0a3885] dark:bg-[#0c3b8c] dark:hover:bg-[#1049ad] text-white text-xs font-semibold transition"
                      >
                        <Mail className="w-4 h-4" />
                        <span>{labels.sendButton}</span>
                      </a>
                      <a
                        href={buildGmailWebHref()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{labels.openGmailBtn}</span>
                      </a>
                      <button
                        type="button"
                        onClick={handleCopyDraft}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#091830] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                      >
                        {copiedDraft ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                            <span>{labels.copiedBtn}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>{labels.copyMessageBtn}</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDraftReady(false);
                          setCopiedDraft(false);
                        }}
                        className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                      >
                        {labels.editMessageBtn}
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitContact} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                          {labels.nameLabel} *
                        </label>
                        <input
                          type="text"
                          required
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="e.g. Aarav Sharma"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#040d1a] text-sm text-[#172b4d] dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[#0b5ed7]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                          {labels.emailLabel} *
                        </label>
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@example.com"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#040d1a] text-sm text-[#172b4d] dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[#0b5ed7]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                          {labels.topicLabel}
                        </label>
                        <select
                          value={topic}
                          onChange={(e) => setTopic(e.target.value)}
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#040d1a] text-sm text-[#172b4d] dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[#0b5ed7]"
                        >
                          <option value="Technical Support / Bug Report">Technical Support / Bug Report</option>
                          <option value="Feature / New Tool Request">Feature / New Tool Request</option>
                          <option value="Privacy / GDPR / CCPA Request">Privacy / GDPR / CCPA Request</option>
                          <option value="DMCA / Copyright / Legal Notice">DMCA / Copyright / Legal Notice</option>
                          <option value="Ad Quality / Partnership Inquiry">Ad Quality / Partnership Inquiry</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                          {labels.toolLabel}
                        </label>
                        <input
                          type="text"
                          value={toolRef}
                          onChange={(e) => setToolRef(e.target.value)}
                          placeholder="e.g. Compress PDF, PDF to Word"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#040d1a] text-sm text-[#172b4d] dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[#0b5ed7]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        {labels.messageLabel} *
                      </label>
                      <textarea
                        rows={4}
                        required
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        placeholder="Describe your browser, operating system, and question without sharing private documents..."
                        className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#040d1a] text-sm text-[#172b4d] dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[#0b5ed7]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <a
                        href="mailto:smartpdfstudio2026@gmail.com"
                        className="text-xs text-[#0b5ed7] dark:text-cyan-400 hover:underline font-medium"
                      >
                        {labels.directEmailLabel} smartpdfstudio2026@gmail.com
                      </a>
                      <button
                        type="submit"
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#072a66] hover:bg-[#0a3885] dark:bg-[#0c3b8c] dark:hover:bg-[#1049ad] text-white text-sm font-semibold shadow-sm transition cursor-pointer"
                      >
                        <Send className="w-4 h-4" />
                        <span>{labels.sendButton}</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {/* Structured Sections */}
            <div className="bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-900/50 rounded-2xl p-6 sm:p-8 shadow-xs space-y-9">
              {doc.sections.map((section) => (
                <section
                  key={section.id}
                  id={section.id}
                  className="scroll-mt-24 space-y-4 pb-8 border-b border-slate-100 dark:border-slate-800/80 last:border-b-0 last:pb-0"
                >
                  <h2 className="text-lg sm:text-xl font-bold text-[#172b4d] dark:text-white">
                    {section.title}
                  </h2>

                  {section.paragraphs?.map((para, pIdx) => (
                    <p
                      key={pIdx}
                      className="text-sm sm:text-[15px] leading-relaxed text-slate-600 dark:text-slate-300"
                    >
                      {renderTextWithLinks(para)}
                    </p>
                  ))}

                  {section.callout && (
                    <div
                      className={`rounded-xl border p-4 sm:p-5 space-y-2 ${
                        section.callout.tone === 'emerald'
                          ? 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30'
                          : section.callout.tone === 'amber'
                          ? 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30'
                          : 'bg-blue-50/70 dark:bg-cyan-500/10 border-blue-200 dark:border-cyan-500/30'
                      }`}
                    >
                      <h3
                        className={`text-sm font-bold ${
                          section.callout.tone === 'emerald'
                            ? 'text-emerald-800 dark:text-emerald-300'
                            : section.callout.tone === 'amber'
                            ? 'text-amber-800 dark:text-amber-300'
                            : 'text-[#0b5ed7] dark:text-cyan-300'
                        }`}
                      >
                        {section.callout.title}
                      </h3>
                      <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-200">
                        {section.callout.lines.map((line, lIdx) => (
                          <li key={lIdx} className="flex items-start gap-2">
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-current opacity-80" />
                            <span>{renderTextWithLinks(line)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {section.table && (
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left border-collapse text-xs sm:text-sm">
                        {section.table.caption && (
                          <caption className="px-4 py-2.5 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-[#040d1a] border-b border-slate-200 dark:border-slate-800">
                            {section.table.caption}
                          </caption>
                        )}
                        <thead className="bg-slate-50 dark:bg-[#040d1a] text-[#172b4d] dark:text-slate-100">
                          <tr>
                            {section.table.headers.map((header, hIdx) => (
                              <th
                                key={hIdx}
                                className="px-4 py-3 font-bold border-b border-slate-200 dark:border-slate-800 whitespace-nowrap"
                              >
                                {header}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-slate-600 dark:text-slate-300">
                          {section.table.rows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition"
                            >
                              {row.map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className={`px-4 py-2.5 align-top ${
                                    cIdx === 0 ? 'font-semibold text-[#172b4d] dark:text-slate-100' : ''
                                  }`}
                                >
                                  {renderTextWithLinks(cell)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {section.numbered && (
                    <ol className="list-decimal pl-5 space-y-2 text-sm text-slate-600 dark:text-slate-300">
                      {section.numbered.map((item, nIdx) => (
                        <li key={nIdx} className="leading-relaxed pl-1">
                          {renderTextWithLinks(item)}
                        </li>
                      ))}
                    </ol>
                  )}

                  {section.bullets && (
                    <ul className="list-disc pl-5 space-y-2 text-sm text-slate-600 dark:text-slate-300">
                      {section.bullets.map((bullet, bIdx) => (
                        <li key={bIdx} className="leading-relaxed pl-1">
                          {renderTextWithLinks(bullet)}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>

            {/* FAQ Section */}
            <section
              id="page-faqs"
              className="scroll-mt-24 bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-900/50 rounded-2xl p-6 sm:p-8 shadow-xs space-y-5"
            >
              <div className="flex items-center gap-2.5">
                <HelpCircle className="w-5 h-5 text-[#0b5ed7] dark:text-cyan-400" />
                <h2 className="text-lg sm:text-xl font-bold text-[#172b4d] dark:text-white">
                  {labels.faqHeading}
                </h2>
              </div>

              <div className="space-y-4">
                {doc.faqs.map((faq, fIdx) => (
                  <div
                    key={fIdx}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#040d1a]/70 p-4 space-y-1.5"
                  >
                    <h3 className="text-sm sm:text-[15px] font-bold text-[#172b4d] dark:text-white">
                      {faq.question}
                    </h3>
                    <p className="text-xs sm:text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                      {renderTextWithLinks(faq.answer)}
                    </p>
                  </div>
                ))}
              </div>

              {/* Bottom Return to Tools CTA */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {labels.bottomCtaNote}
                </p>
                <button
                  type="button"
                  onClick={onBackHome}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#072a66] hover:bg-[#0a3885] dark:bg-[#0c3b8c] dark:hover:bg-[#1049ad] text-white text-xs sm:text-sm font-semibold shadow-sm transition cursor-pointer"
                >
                  <span>{labels.exploreToolsCta}</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </section>
          </article>
        </div>
      </div>
    </section>
  );
};
