import { SupportedLanguage, ToolDefinition } from '../types';

export interface LocalizedToolText {
  name: string;
  shortDescription: string;
  description: string;
}

export interface LocalizedVisualCategoryText {
  title: string;
  count: string;
  description: string;
}

type ToolMap = Record<string, LocalizedToolText>;

// Helper tuple builder: [name, shortDescription, description]
const m = (
  entries: Record<string, [string, string, string]>
): ToolMap => {
  const out: ToolMap = {};
  for (const [id, [name, shortDescription, description]] of Object.entries(entries)) {
    out[id] = { name, shortDescription, description };
  }
  return out;
};

export const CATEGORY_TRANSLATIONS: Record<SupportedLanguage, Record<string, string>> = {
  en: {
    All: 'All',
    PDF: 'PDF',
    Convert: 'Convert',
    Edit: 'Edit',
    Organize: 'Organize',
    Security: 'Security',
    Create: 'Create',
    Image: 'Image',
    Utilities: 'Utilities',
  },
  hi: {
    All: 'सभी',
    PDF: 'PDF',
    Convert: 'कन्वर्ट',
    Edit: 'संपादन',
    Organize: 'व्यवस्थित करें',
    Security: 'सुरक्षा',
    Create: 'बनाएँ',
    Image: 'इमेज',
    Utilities: 'यूटिलिटीज',
  },
  es: {
    All: 'Todas',
    PDF: 'PDF',
    Convert: 'Convertir',
    Edit: 'Editar',
    Organize: 'Organizar',
    Security: 'Seguridad',
    Create: 'Crear',
    Image: 'Imagen',
    Utilities: 'Utilidades',
  },
  de: {
    All: 'Alle',
    PDF: 'PDF',
    Convert: 'Konvertieren',
    Edit: 'Bearbeiten',
    Organize: 'Organisieren',
    Security: 'Sicherheit',
    Create: 'Erstellen',
    Image: 'Bild',
    Utilities: 'Dienstprogramme',
  },
  fr: {
    All: 'Tous',
    PDF: 'PDF',
    Convert: 'Convertir',
    Edit: 'Éditer',
    Organize: 'Organiser',
    Security: 'Sécurité',
    Create: 'Créer',
    Image: 'Image',
    Utilities: 'Utilitaires',
  },
  pt: {
    All: 'Todos',
    PDF: 'PDF',
    Convert: 'Converter',
    Edit: 'Editar',
    Organize: 'Organizar',
    Security: 'Segurança',
    Create: 'Criar',
    Image: 'Imagem',
    Utilities: 'Utilitários',
  },
  ru: {
    All: 'Все',
    PDF: 'PDF',
    Convert: 'Конвертер',
    Edit: 'Правка',
    Organize: 'Страницы',
    Security: 'Защита',
    Create: 'Создать',
    Image: 'Изображения',
    Utilities: 'Утилиты',
  },
  ar: {
    All: 'الكل',
    PDF: 'PDF',
    Convert: 'تحويل',
    Edit: 'تعديل',
    Organize: 'تنظيم',
    Security: 'الأمان',
    Create: 'إنشاء',
    Image: 'الصور',
    Utilities: 'الأدوات',
  },
  zh: {
    All: '全部',
    PDF: 'PDF',
    Convert: '转换',
    Edit: '编辑',
    Organize: '整理',
    Security: '安全',
    Create: '创建',
    Image: '图像',
    Utilities: '实用工具',
  },
  ja: {
    All: 'すべて',
    PDF: 'PDF',
    Convert: '変換',
    Edit: '編集',
    Organize: '整理',
    Security: 'セキュリティ',
    Create: '作成',
    Image: '画像',
    Utilities: 'ユーティリティ',
  },
  id: {
    All: 'Semua',
    PDF: 'PDF',
    Convert: 'Konversi',
    Edit: 'Edit',
    Organize: 'Atur',
    Security: 'Keamanan',
    Create: 'Buat',
    Image: 'Gambar',
    Utilities: 'Utilitas',
  },
};

export function formatLocalizedToolCount(
  count: number,
  lang: SupportedLanguage
): string {
  switch (lang) {
    case 'hi':
      return `${count} टूल्स`;
    case 'es':
      return `${count} Herramientas`;
    case 'de':
      return `${count} Tools`;
    case 'fr':
      return `${count} Outils`;
    case 'pt':
      return `${count} Ferramentas`;
    case 'id':
      return `${count} Alat`;
    case 'ru': {
      const mod100 = count % 100;
      const mod10 = count % 10;
      if (mod100 >= 11 && mod100 <= 14) return `${count} инструментов`;
      if (mod10 === 1) return `${count} инструмент`;
      if (mod10 >= 2 && mod10 <= 4) return `${count} инструмента`;
      return `${count} инструментов`;
    }
    case 'ar':
      return count >= 3 && count <= 10 ? `${count} أدوات` : `${count} أداة`;
    case 'zh':
      return `${count} 款工具`;
    case 'ja':
      return `${count} ツール`;
    case 'en':
    default:
      return `${count} Tools`;
  }
}

export const VISUAL_CATEGORY_TRANSLATIONS: Record<
  SupportedLanguage,
  Record<string, LocalizedVisualCategoryText>
> = {
  en: {
    'convert-to-pdf': {
      title: 'Convert to PDF',
      count: '13 Tools',
      description: 'Convert images, Word, Excel, ODT, EPUB, ZIP & slides into PDF.',
    },
    'convert-from-pdf': {
      title: 'Convert from PDF',
      count: '7 Tools',
      description: 'Export PDF documents to Word, Excel, PPT, OCR, images & text.',
    },
    'organize-pdf': {
      title: 'Organize PDF',
      count: '5 Tools',
      description: 'Merge, split, delete, duplicate, and sort pages.',
    },
    'edit-pdf': {
      title: 'Edit PDF',
      count: '9 Tools',
      description: 'Edit text, fill forms, rotate, crop, flatten & number pages.',
    },
    security: {
      title: 'Security',
      count: '6 Tools',
      description: 'Protect, unlock, sign, watermark, request signatures & redact PDFs.',
    },
    'image-tools': {
      title: 'Image Tools',
      count: '14 Tools',
      description: 'Compress, upscale, remove BG, edit, blur & convert photos.',
    },
    utilities: {
      title: 'PDF & Utilities',
      count: '11 Tools',
      description: 'Compress, Repair, Reader, PDF/A, QR, barcodes & comparisons.',
    },
    'more-tools': {
      title: 'More Tools',
      count: '9 Tools',
      description: 'Invoices, resumes, certificates, text/HTML/scan to PDF.',
    },
  },
  hi: {
    'convert-to-pdf': {
      title: 'PDF में बदलें',
      count: '13 टूल्स',
      description: 'इमेज, Word, Excel, ODT, EPUB, ZIP और स्लाइड को PDF में बदलें।',
    },
    'convert-from-pdf': {
      title: 'PDF से बदलें',
      count: '7 टूल्स',
      description: 'PDF दस्तावेज़ों को Word, Excel, OCR, इमेज और टेक्स्ट में एक्सपोर्ट करें।',
    },
    'organize-pdf': {
      title: 'PDF व्यवस्थित करें',
      count: '5 टूल्स',
      description: 'पेज मर्ज, स्प्लिट, डिलीट, डुप्लिकेट और रीऑर्डर करें।',
    },
    'edit-pdf': {
      title: 'PDF संपादित करें',
      count: '9 टूल्स',
      description: 'टेक्स्ट जोड़ें, फ़ॉर्म भरें, रोटेट, क्रॉप, फ़्लैटन और नंबर जोड़ें।',
    },
    security: {
      title: 'सुरक्षा',
      count: '6 टूल्स',
      description: 'PDF प्रोटेक्ट, अनलॉक, साइन, वॉटरमार्क, ई-साइन अनुरोध और रिडैक्ट करें।',
    },
    'image-tools': {
      title: 'इमेज टूल्स',
      count: '14 टूल्स',
      description: 'फ़ोटो कंप्रेस, अपस्केल, बैकग्राउंड हटाएँ, एडिट, ब्लर और कन्वर्ट करें।',
    },
    utilities: {
      title: 'PDF और यूटिलिटीज',
      count: '11 टूल्स',
      description: 'कंप्रेस, रिपेयर, रीडर, PDF/A, QR, बारकोड और तुलना टूल्स।',
    },
    'more-tools': {
      title: 'अन्य टूल्स',
      count: '9 टूल्स',
      description: 'इनवॉइस, रिज्यूमे, सर्टिफिकेट, टेक्स्ट/HTML/स्कैन से PDF बनाएँ।',
    },
  },
  es: {
    'convert-to-pdf': {
      title: 'Convertir a PDF',
      count: '13 Herramientas',
      description: 'Convierte imágenes, Word, Excel, ODT, EPUB, ZIP y más a PDF.',
    },
    'convert-from-pdf': {
      title: 'Convertir desde PDF',
      count: '7 Herramientas',
      description: 'Exporta PDF a Word, Excel, OCR, imágenes y texto.',
    },
    'organize-pdf': {
      title: 'Organizar PDF',
      count: '5 Herramientas',
      description: 'Combina, divide, elimina, duplica y ordena páginas.',
    },
    'edit-pdf': {
      title: 'Editar PDF',
      count: '9 Herramientas',
      description: 'Edita texto, rellena formularios, rota, recorta y numera.',
    },
    security: {
      title: 'Seguridad',
      count: '6 Herramientas',
      description: 'Protege, desbloquea, firma, marca de agua y censura PDF.',
    },
    'image-tools': {
      title: 'Herramientas de Imagen',
      count: '14 Herramientas',
      description: 'Comprime, mejora HD, quita fondo, edita, difumina y convierte.',
    },
    utilities: {
      title: 'PDF y Utilidades',
      count: '11 Herramientas',
      description: 'Comprime, repara, lector, PDF/A, QR, códigos y comparador.',
    },
    'more-tools': {
      title: 'Más Herramientas',
      count: '9 Herramientas',
      description: 'Facturas, currículums, certificados y texto/HTML/escaneo a PDF.',
    },
  },
  de: {
    'convert-to-pdf': {
      title: 'In PDF konvertieren',
      count: '13 Tools',
      description: 'Bilder, Word, Excel, ODT, EPUB, ZIP & Folien in PDF umwandeln.',
    },
    'convert-from-pdf': {
      title: 'Aus PDF konvertieren',
      count: '7 Tools',
      description: 'PDF-Dokumente in Word, Excel, OCR, Bilder & Text exportieren.',
    },
    'organize-pdf': {
      title: 'PDF organisieren',
      count: '5 Tools',
      description: 'Seiten zusammenfügen, teilen, löschen, duplizieren und sortieren.',
    },
    'edit-pdf': {
      title: 'PDF bearbeiten',
      count: '9 Tools',
      description: 'Text einfügen, Formulare ausfüllen, drehen, zuschneiden.',
    },
    security: {
      title: 'Sicherheit',
      count: '6 Tools',
      description: 'PDFs schützen, entsperren, signieren, Wasserzeichen & schwärzen.',
    },
    'image-tools': {
      title: 'Bild-Tools',
      count: '14 Tools',
      description: 'Komprimieren, vergrößern, Hintergrund entfernen, editieren.',
    },
    utilities: {
      title: 'PDF & Dienstprogramme',
      count: '11 Tools',
      description: 'Komprimieren, reparieren, Reader, PDF/A, QR-Codes & Vergleiche.',
    },
    'more-tools': {
      title: 'Weitere Tools',
      count: '9 Tools',
      description: 'Rechnungen, Lebensläufe, Zertifikate und Text/Scan zu PDF.',
    },
  },
  fr: {
    'convert-to-pdf': {
      title: 'Convertir en PDF',
      count: '13 Outils',
      description: 'Convertissez images, Word, Excel, ODT, EPUB et ZIP en PDF.',
    },
    'convert-from-pdf': {
      title: 'Convertir depuis PDF',
      count: '7 Outils',
      description: 'Exportez vos PDF vers Word, Excel, OCR, images et texte.',
    },
    'organize-pdf': {
      title: 'Organiser les PDF',
      count: '5 Outils',
      description: 'Fusionnez, divisez, supprimez, dupliquez et triez des pages.',
    },
    'edit-pdf': {
      title: 'Éditer les PDF',
      count: '9 Outils',
      description: 'Éditez, remplissez formulaires, pivotez, rognez et numérotez.',
    },
    security: {
      title: 'Sécurité',
      count: '6 Outils',
      description: 'Protégez, déverrouillez, signez, filigranez et biffez vos PDF.',
    },
    'image-tools': {
      title: 'Outils Image',
      count: '14 Outils',
      description: 'Compressez, agrandissez, détourage fond, éditez et convertissez.',
    },
    utilities: {
      title: 'PDF & Utilitaires',
      count: '11 Outils',
      description: 'Compresser, réparer, lecteur, PDF/A, QR codes et comparaison.',
    },
    'more-tools': {
      title: 'Plus d’outils',
      count: '9 Outils',
      description: 'Factures, CV, certificats et texte/HTML/scan vers PDF.',
    },
  },
  pt: {
    'convert-to-pdf': {
      title: 'Converter para PDF',
      count: '13 Ferramentas',
      description: 'Converta imagens, Word, Excel, ODT, EPUB e ZIP em PDF.',
    },
    'convert-from-pdf': {
      title: 'Converter de PDF',
      count: '7 Ferramentas',
      description: 'Exporte PDFs para Word, Excel, OCR, imagens e texto.',
    },
    'organize-pdf': {
      title: 'Organizar PDF',
      count: '5 Ferramentas',
      description: 'Junte, divida, exclua, duplique e reordene páginas.',
    },
    'edit-pdf': {
      title: 'Editar PDF',
      count: '9 Ferramentas',
      description: 'Edite texto, preencha formulários, gire, corte e numere.',
    },
    security: {
      title: 'Segurança',
      count: '6 Ferramentas',
      description: 'Proteja, desbloqueie, assine, marca d’água e oculte dados.',
    },
    'image-tools': {
      title: 'Ferramentas de Imagem',
      count: '14 Ferramentas',
      description: 'Comprima, amplie HD, remova fundo, edite, desfoque e converta.',
    },
    utilities: {
      title: 'PDF e Utilitários',
      count: '11 Ferramentas',
      description: 'Comprimir, reparar, leitor, PDF/A, QR, códigos e comparação.',
    },
    'more-tools': {
      title: 'Mais Ferramentas',
      count: '9 Ferramentas',
      description: 'Faturas, currículos, certificados e texto/HTML/scan para PDF.',
    },
  },
  ru: {
    'convert-to-pdf': {
      title: 'Конвертер в PDF',
      count: '13 инструментов',
      description: 'Фото, Word, Excel, ODT, EPUB, ZIP и слайды в PDF.',
    },
    'convert-from-pdf': {
      title: 'Конвертер из PDF',
      count: '7 инструментов',
      description: 'Экспорт PDF в Word, Excel, OCR, изображения и текст.',
    },
    'organize-pdf': {
      title: 'Страницы PDF',
      count: '5 инструментов',
      description: 'Объединение, разделение, удаление, дубликат и сортировка.',
    },
    'edit-pdf': {
      title: 'Редактор PDF',
      count: '9 инструментов',
      description: 'Текст, формы, поворот, обрезка, штампы и номера страниц.',
    },
    security: {
      title: 'Безопасность',
      count: '6 инструментов',
      description: 'Защита паролем, разблокировка, подпись, водяной знак и скрытие.',
    },
    'image-tools': {
      title: 'Инструменты фото',
      count: '14 инструментов',
      description: 'Сжатие, улучшение HD, удаление фона, редактор и размытие.',
    },
    utilities: {
      title: 'PDF и Утилиты',
      count: '11 инструментов',
      description: 'Сжатие, ремонт, ридер, PDF/A, QR-коды и сравнение.',
    },
    'more-tools': {
      title: 'Другие инструменты',
      count: '9 инструментов',
      description: 'Счета, резюме, сертификаты, текст/HTML/скан в PDF.',
    },
  },
  ar: {
    'convert-to-pdf': {
      title: 'التحويل إلى PDF',
      count: '13 أداة',
      description: 'تحويل الصور وWord وExcel وODT وEPUB وZIP إلى PDF.',
    },
    'convert-from-pdf': {
      title: 'التحويل من PDF',
      count: '7 أدوات',
      description: 'تصدير ملفات PDF إلى Word وExcel وOCR وصور ونصوص.',
    },
    'organize-pdf': {
      title: 'تنظيم PDF',
      count: '5 أدوات',
      description: 'دمج وتقسيم وحذف وتكرار وإعادة ترتيب الصفحات.',
    },
    'edit-pdf': {
      title: 'تعديل PDF',
      count: '9 أدوات',
      description: 'تحرير النص وملء النماذج والتدوير والقص والترقيم.',
    },
    security: {
      title: 'الأمان',
      count: '6 أدوات',
      description: 'حماية وفتح وتوقيع وعلامة مائية وطلب التوقيع وطمس PDF.',
    },
    'image-tools': {
      title: 'أدوات الصور',
      count: '14 أداة',
      description: 'ضغط وتكبير وإزالة الخلفية وتعديل وطمس الصور.',
    },
    utilities: {
      title: 'PDF وأدوات مساعدة',
      count: '11 أداة',
      description: 'ضغط وإصلاح وقارئ وPDF/A وصانع QR والباركود والمقارنة.',
    },
    'more-tools': {
      title: 'المزيد من الأدوات',
      count: '9 أدوات',
      description: 'الفواتير والسيرة الذاتية والشهادات والنص والمسح إلى PDF.',
    },
  },
  zh: {
    'convert-to-pdf': {
      title: '转换为 PDF',
      count: '13 款工具',
      description: '将图片、Word、Excel、ODT、EPUB 与 ZIP 转为 PDF。',
    },
    'convert-from-pdf': {
      title: '从 PDF 转换',
      count: '7 款工具',
      description: '将 PDF 导出为 Word、Excel、OCR 识别、图片和纯文本。',
    },
    'organize-pdf': {
      title: '整理 PDF',
      count: '5 款工具',
      description: '合并、拆分、删除、复制和排序页面。',
    },
    'edit-pdf': {
      title: '编辑 PDF',
      count: '9 款工具',
      description: '编辑文字、填写表单、旋转、裁剪、合并图章和页码。',
    },
    security: {
      title: '安全保护',
      count: '6 款工具',
      description: '加密、解锁、水印、签名、请求签署与密文涂黑。',
    },
    'image-tools': {
      title: '图像工具',
      count: '14 款工具',
      description: '压缩、放大高清、去背景、修图、打码模糊与转换。',
    },
    utilities: {
      title: 'PDF 与实用工具',
      count: '11 款工具',
      description: '压缩、修复、阅读器、PDF/A、二维码、条形码与对比。',
    },
    'more-tools': {
      title: '更多创作工具',
      count: '9 款工具',
      description: '发票、简历、荣誉证书、文本/HTML/扫描生成 PDF。',
    },
  },
  ja: {
    'convert-to-pdf': {
      title: 'PDF に変換',
      count: '13 ツール',
      description: '画像・Word・Excel・ODT・EPUB・ZIP を PDF へ変換。',
    },
    'convert-from-pdf': {
      title: 'PDF から変換',
      count: '7 ツール',
      description: 'PDF を Word・Excel・OCR・画像・テキストへ書き出し。',
    },
    'organize-pdf': {
      title: 'PDF を整理',
      count: '5 ツール',
      description: '結合、分割、削除、複製、並べ替えを実行。',
    },
    'edit-pdf': {
      title: 'PDF を編集',
      count: '9 ツール',
      description: '文字編集、フォーム入力、回転、トリミング、ページ番号。',
    },
    security: {
      title: 'セキュリティ',
      count: '6 ツール',
      description: '保護、解除、透かし、署名、署名リクエスト、墨消し。',
    },
    'image-tools': {
      title: '画像ツール',
      count: '14 ツール',
      description: '圧縮、高画質拡大、背景透過、写真加工、モザイク。',
    },
    utilities: {
      title: 'PDF・ユーティリティ',
      count: '11 ツール',
      description: '圧縮、修復、リーダー、PDF/A、QR コード、比較ツール。',
    },
    'more-tools': {
      title: 'その他のツール',
      count: '9 ツール',
      description: '請求書、履歴書、表彰状、テキスト/HTML/スキャン PDF。',
    },
  },
  id: {
    'convert-to-pdf': {
      title: 'Konversi ke PDF',
      count: '13 Alat',
      description: 'Ubah gambar, Word, Excel, ODT, EPUB, ZIP & slide menjadi PDF.',
    },
    'convert-from-pdf': {
      title: 'Konversi dari PDF',
      count: '7 Alat',
      description: 'Ekspor dokumen PDF ke Word, Excel, PPT, OCR, gambar & teks.',
    },
    'organize-pdf': {
      title: 'Atur PDF',
      count: '5 Alat',
      description: 'Gabung, pisah, hapus, duplikat, dan urutkan halaman PDF.',
    },
    'edit-pdf': {
      title: 'Edit PDF',
      count: '9 Alat',
      description: 'Edit teks, isi formulir, putar, potong, nomor halaman & catatan.',
    },
    security: {
      title: 'Keamanan',
      count: '6 Alat',
      description: 'Kunci, buka kunci, watermark, tanda tangan, & sensor teks rahasia.',
    },
    'image-tools': {
      title: 'Alat Gambar',
      count: '14 Alat',
      description: 'Kompres, tingkatkan HD, hapus latar, editor foto & blur wajah.',
    },
    utilities: {
      title: 'PDF & Utilitas',
      count: '11 Alat',
      description: 'Kompres PDF, perbaiki, pembaca, PDF/A, kode QR & bandingkan PDF.',
    },
    'more-tools': {
      title: 'Alat Lainnya',
      count: '9 Alat',
      description: 'Faktur, CV/Resume, sertifikat, scan kamera & teks/HTML ke PDF.',
    },
  },
};


export const TOOL_TRANSLATIONS: Partial<Record<SupportedLanguage, ToolMap>> = {};
const TOOL_LOCALE_PROMISES: Partial<Record<SupportedLanguage, Promise<boolean>>> = {};

export async function ensureToolLocaleLoaded(lang: SupportedLanguage): Promise<boolean> {
  if (lang === 'en' || TOOL_TRANSLATIONS[lang]) return false;
  if (TOOL_LOCALE_PROMISES[lang]) return TOOL_LOCALE_PROMISES[lang]!;

  const loader = (async () => {
    try {
      let dict: ToolMap | undefined;
      switch (lang) {
        case 'hi': dict = (await import('./toolLocales/hi')).TOOL_LOCALE_HI; break;
        case 'es': dict = (await import('./toolLocales/es')).TOOL_LOCALE_ES; break;
        case 'de': dict = (await import('./toolLocales/de')).TOOL_LOCALE_DE; break;
        case 'fr': dict = (await import('./toolLocales/fr')).TOOL_LOCALE_FR; break;
        case 'pt': dict = (await import('./toolLocales/pt')).TOOL_LOCALE_PT; break;
        case 'id': dict = (await import('./toolLocales/id')).TOOL_LOCALE_ID; break;
        case 'ru': dict = (await import('./toolLocales/ru')).TOOL_LOCALE_RU; break;
        case 'ar': dict = (await import('./toolLocales/ar')).TOOL_LOCALE_AR; break;
        case 'zh': dict = (await import('./toolLocales/zh')).TOOL_LOCALE_ZH; break;
        case 'ja': dict = (await import('./toolLocales/ja')).TOOL_LOCALE_JA; break;
      }
      if (dict) {
        TOOL_TRANSLATIONS[lang] = dict;
        return true;
      }
    } catch {
      // Fall back to English cleanly
    }
    return false;
  })();

  TOOL_LOCALE_PROMISES[lang] = loader;
  return loader;
}

export function getLocalizedTool(tool: ToolDefinition, lang: SupportedLanguage): ToolDefinition {
  if (lang === 'en') return tool;
  const localized = TOOL_TRANSLATIONS[lang]?.[tool.id];
  if (!localized) return tool;
  return {
    ...tool,
    name: localized.name,
    shortDescription: localized.shortDescription,
    description: localized.description,
  };
}

export function getLocalizedCategoryName(category: string, lang: SupportedLanguage): string {
  return CATEGORY_TRANSLATIONS[lang]?.[category] || category;
}
