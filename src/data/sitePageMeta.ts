import { SitePageId, SupportedLanguage } from '../types';
import { parseLocalizedPath } from '../utilities/localeRouting';

export interface SitePageMeta {
  id: SitePageId;
  slug: string;
  navLabel: string;
  title: string;
  subtitle: string;
  metaTitle: string;
  metaDescription: string;
}

export const SITE_PAGE_ORDER: SitePageId[] = [
  'about',
  'contact',
  'privacy-policy',
  'terms-and-conditions',
  'disclaimer',
  'cookie-policy',
];

export const SITE_PAGE_META: Record<SitePageId, SitePageMeta> = {
  about: {
    id: 'about',
    slug: '/about',
    navLabel: 'About',
    title: 'About Smart PDF Studio',
    subtitle:
      'Smart PDF Studio is an independent browser-based document utility built by Smart PDF Studio Group in India. Every PDF, Office, OCR, and image workflow runs 100% locally inside your web browser across 11 languages including English, Hindi, and Bahasa Indonesia.',
    metaTitle: 'About Us | Smart PDF Studio – Free Browser PDF & Image Tools',
    metaDescription:
      'Learn about Smart PDF Studio, our browser-local zero-upload architecture across 80 free PDF, Office & image tools, 11-language support including Bahasa Indonesia, and Smart PDF Studio Group.',
  },
  contact: {
    id: 'contact',
    slug: '/contact',
    navLabel: 'Contact Us',
    title: 'Contact Smart PDF Studio',
    subtitle:
      'Have a bug report, feature suggestion, privacy inquiry, or DMCA / copyright notice? Reach Smart PDF Studio Group directly via our official support mailbox.',
    metaTitle: 'Contact Us | Smart PDF Studio – Support, Privacy & Legal Inquiries',
    metaDescription:
      'Contact Smart PDF Studio Group in India via smartpdfstudio2026@gmail.com for technical help, bug reports, feature requests, privacy rights, or DMCA inquiries.',
  },
  'privacy-policy': {
    id: 'privacy-policy',
    slug: '/privacy-policy',
    navLabel: 'Privacy Policy',
    title: 'Privacy Policy',
    subtitle:
      'Smart PDF Studio processes every document locally inside your browser without uploading files to any server. This Privacy Policy explains browser-only processing, Google AdSense cookies, and your rights under India DPDP, Indonesia UU PDP, GDPR, and CCPA.',
    metaTitle: 'Privacy Policy | Smart PDF Studio',
    metaDescription:
      'Read Smart PDF Studio Privacy Policy covering 100% local browser processing, zero file uploads, Google AdSense cookies, India DPDP Act, Indonesia UU PDP, GDPR, and CCPA/CPRA rights.',
  },
  'terms-and-conditions': {
    id: 'terms-and-conditions',
    slug: '/terms-and-conditions',
    navLabel: 'Terms & Conditions',
    title: 'Terms and Conditions',
    subtitle:
      'Please read these Terms and Conditions carefully before using Smart PDF Studio. Accessing or running any tool in our browser suite constitutes your agreement to these terms.',
    metaTitle: 'Terms and Conditions | Smart PDF Studio',
    metaDescription:
      'Review Smart PDF Studio Terms and Conditions covering acceptable use, browser-side processing responsibility, intellectual property, third-party ads, and limitation of liability.',
  },
  disclaimer: {
    id: 'disclaimer',
    slug: '/disclaimer',
    navLabel: 'Disclaimer',
    title: 'Disclaimer',
    subtitle:
      'Important clarifications regarding document conversion accuracy, OCR recognition limits, local browser memory, and third-party advertisements on Smart PDF Studio.',
    metaTitle: 'Disclaimer | Smart PDF Studio',
    metaDescription:
      'Read the official Smart PDF Studio Disclaimer regarding free browser-side PDF conversion accuracy, OCR results, local data safety, no professional legal/financial advice, and advertising.',
  },
  'cookie-policy': {
    id: 'cookie-policy',
    slug: '/cookie-policy',
    navLabel: 'Cookie Policy',
    title: 'Cookie Policy',
    subtitle:
      'Transparency on local browser preferences (theme, language, recent tools) and third-party cookies such as Google AdSense & DART cookies.',
    metaTitle: 'Cookie Policy | Smart PDF Studio',
    metaDescription:
      'Understand how Smart PDF Studio uses essential browser localStorage for theme & language preferences and how Google AdSense uses advertising cookies.',
  },
};

export interface LocalizedPageMetaEntry {
  navLabel: string;
  title: string;
  subtitle: string;
  metaTitle: string;
  metaDescription: string;
}

export const LOCALIZED_SITE_PAGE_META: Partial<
  Record<SupportedLanguage, Record<SitePageId, LocalizedPageMetaEntry>>
> = {
  hi: {
    about: {
      navLabel: 'हमारे बारे में',
      title: 'Smart PDF Studio के बारे में',
      subtitle:
        'Smart PDF Studio भारत स्थित Smart PDF Studio Group द्वारा निर्मित एक मुफ़्त ब्राउज़र-आधारित दस्तावेज़ टूल प्लेटफ़ॉर्म है। सभी 80 PDF, Office, OCR और इमेज टूल्स 100% आपके डिवाइस पर चलते हैं — बिना किसी सर्वर अपलोड के।',
      metaTitle: 'हमारे बारे में | Smart PDF Studio – मुफ़्त ब्राउज़र PDF और इमेज टूल्स',
      metaDescription:
        'Smart PDF Studio के बारे में जानें: 80 मुफ़्त ब्राउज़र PDF, Office व इमेज टूल्स, ज़ीरो-अपलोड प्राइवेसी, और 11 भाषाओं का सपोर्ट।',
    },
    contact: {
      navLabel: 'संपर्क करें',
      title: 'Smart PDF Studio से संपर्क करें',
      subtitle:
        'बग रिपोर्ट, नए फ़ीचर का सुझाव, गोपनीयता अनुरोध या कानूनी/DMCA सूचना के लिए Smart PDF Studio Group से सीधे हमारे आधिकारिक ईमेल पर संपर्क करें।',
      metaTitle: 'संपर्क करें | Smart PDF Studio – सहायता, गोपनीयता और कानूनी पूछताछ',
      metaDescription:
        'तकनीकी सहायता, बग रिपोर्ट, गोपनीयता अधिकार या DMCA पूछताछ के लिए Smart PDF Studio Group (भारत) से संपर्क करें।',
    },
    'privacy-policy': {
      navLabel: 'गोपनीयता नीति',
      title: 'गोपनीयता नीति (Privacy Policy)',
      subtitle:
        'Smart PDF Studio आपकी फ़ाइलों को किसी सर्वर पर अपलोड किए बिना सीधे ब्राउज़र में प्रोसेस करता है। यह नीति ज़ीरो-अपलोड तकनीक, Google AdSense कुकीज़ और भारत DPDP, इंडोनेशिया UU PDP, GDPR व CCPA अधिकारों को स्पष्ट करती है।',
      metaTitle: 'गोपनीयता नीति | Smart PDF Studio',
      metaDescription:
        'Smart PDF Studio की गोपनीयता नीति: 100% लोकल ब्राउज़र प्रोसेसिंग, ज़ीरो फ़ाइल अपलोड, Google AdSense कुकीज़ और DPDP/UU PDP/GDPR अधिकार।',
    },
    'terms-and-conditions': {
      navLabel: 'नियम व शर्तें',
      title: 'नियम और शर्तें (Terms & Conditions)',
      subtitle:
        'Smart PDF Studio के किसी भी टूल का उपयोग करने से पहले कृपया इन नियमों और शर्तों को ध्यान से पढ़ें। वेबसाइट का उपयोग इन शर्तों की स्वीकृति माना जाता है।',
      metaTitle: 'नियम और शर्तें | Smart PDF Studio',
      metaDescription:
        'Smart PDF Studio के उपयोग की शर्तें, स्वीकार्य उपयोग नीति, लोकल प्रोसेसिंग जिम्मेदारी और दायित्व सीमा पढ़ें।',
    },
    disclaimer: {
      navLabel: 'अस्वीकरण',
      title: 'अस्वीकरण (Disclaimer)',
      subtitle:
        'दस्तावेज़ कन्वर्ज़न सटीकता, OCR सीमाएँ, लोकल ब्राउज़र मेमोरी और तृतीय-पक्ष विज्ञापनों से संबंधित महत्वपूर्ण स्पष्टीकरण।',
      metaTitle: 'अस्वीकरण | Smart PDF Studio',
      metaDescription:
        'Smart PDF Studio अस्वीकरण: PDF कन्वर्ज़न सटीकता, OCR सीमाएँ, डेटा सुरक्षा और विज्ञापन प्रकटीकरण।',
    },
    'cookie-policy': {
      navLabel: 'कुकी नीति',
      title: 'कुकी नीति (Cookie Policy)',
      subtitle:
        'थीम, भाषा और हाल के टूल्स के लिए लोकल ब्राउज़र स्टोरेज तथा Google AdSense विज्ञापन कुकीज़ के उपयोग की पारदर्शी जानकारी।',
      metaTitle: 'कुकी नीति | Smart PDF Studio',
      metaDescription:
        'जानें कि Smart PDF Studio आवश्यक ब्राउज़र प्राथमिकताएँ कैसे सहेजता है और Google AdSense कुकीज़ कैसे काम करती हैं।',
    },
  },
  id: {
    about: {
      navLabel: 'Tentang Kami',
      title: 'Tentang Smart PDF Studio',
      subtitle:
        'Smart PDF Studio adalah platform utilitas dokumen berbasis browser yang dibangun oleh Smart PDF Studio Group di India. Seluruh 80 alat PDF, Office, OCR, dan gambar berjalan 100% lokal di perangkat Anda dalam 11 bahasa termasuk Bahasa Indonesia.',
      metaTitle: 'Tentang Kami | Smart PDF Studio – Alat PDF & Gambar Gratis di Browser',
      metaDescription:
        'Pelajari tentang Smart PDF Studio, arsitektur pemrosesan lokal tanpa unggah server di 80 alat PDF, Office & gambar gratis dalam 11 bahasa termasuk Bahasa Indonesia.',
    },
    contact: {
      navLabel: 'Hubungi Kami',
      title: 'Hubungi Smart PDF Studio',
      subtitle:
        'Punya laporan bug, saran fitur baru, pertanyaan privasi (UU PDP / DPDP / GDPR), atau pemberitahuan hak cipta? Hubungi tim Smart PDF Studio Group secara langsung.',
      metaTitle: 'Hubungi Kami | Smart PDF Studio – Dukungan, Privasi & Hukum',
      metaDescription:
        'Hubungi Smart PDF Studio Group di India untuk bantuan teknis, laporan bug, permintaan fitur, hak privasi UU PDP, atau pertanyaan DMCA.',
    },
    'privacy-policy': {
      navLabel: 'Kebijakan Privasi',
      title: 'Kebijakan Privasi',
      subtitle:
        'Smart PDF Studio memproses setiap dokumen langsung di browser Anda tanpa mengunggah file ke server mana pun. Kebijakan ini menjelaskan pemrosesan lokal, cookie Google AdSense, serta hak Anda di bawah UU PDP Indonesia, India DPDP, GDPR, dan CCPA.',
      metaTitle: 'Kebijakan Privasi | Smart PDF Studio',
      metaDescription:
        'Baca Kebijakan Privasi Smart PDF Studio tentang pemrosesan lokal 100%, tanpa unggah file, cookie Google AdSense, UU PDP Indonesia, India DPDP, GDPR & CCPA.',
    },
    'terms-and-conditions': {
      navLabel: 'Syarat & Ketentuan',
      title: 'Syarat dan Ketentuan',
      subtitle:
        'Harap baca Syarat dan Ketentuan ini dengan saksama sebelum menggunakan Smart PDF Studio. Mengakses atau menjalankan alat kami berarti Anda menyetujui ketentuan ini.',
      metaTitle: 'Syarat dan Ketentuan | Smart PDF Studio',
      metaDescription:
        'Tinjau Syarat dan Ketentuan Smart PDF Studio mengenai penggunaan yang wajar, tanggung jawab pemrosesan lokal, hak kekayaan intelektual, dan batasan tanggung jawab.',
    },
    disclaimer: {
      navLabel: 'Penafian',
      title: 'Penafian (Disclaimer)',
      subtitle:
        'Klarifikasi penting mengenai akurasi konversi dokumen, batas pengenalan OCR, memori browser lokal, dan iklan pihak ketiga di Smart PDF Studio.',
      metaTitle: 'Penafian | Smart PDF Studio',
      metaDescription:
        'Baca Penafian resmi Smart PDF Studio mengenai akurasi konversi PDF gratis, hasil OCR, keamanan data lokal, dan iklan Google AdSense.',
    },
    'cookie-policy': {
      navLabel: 'Kebijakan Cookie',
      title: 'Kebijakan Cookie',
      subtitle:
        'Transparansi mengenai preferensi browser lokal (tema, bahasa, alat terbaru) dan cookie pihak ketiga seperti cookie iklan Google AdSense & DART.',
      metaTitle: 'Kebijakan Cookie | Smart PDF Studio',
      metaDescription:
        'Pahami bagaimana Smart PDF Studio menyimpan preferensi lokal di browser dan bagaimana Google AdSense menggunakan cookie periklanan.',
    },
  },
  es: {
    about: {
      navLabel: 'Acerca de',
      title: 'Acerca de Smart PDF Studio',
      subtitle: 'Plataforma gratuita de 80 herramientas PDF, Office e imagen que se ejecutan 100% en tu navegador sin subir archivos.',
      metaTitle: 'Acerca de | Smart PDF Studio',
      metaDescription: 'Conoce Smart PDF Studio y nuestra arquitectura privada 100% local en el navegador con 80 herramientas gratuitas.',
    },
    contact: {
      navLabel: 'Contacto',
      title: 'Contactar con Smart PDF Studio',
      subtitle: 'Envía reportes de errores, sugerencias o consultas de privacidad directamente a Smart PDF Studio Group.',
      metaTitle: 'Contacto | Smart PDF Studio',
      metaDescription: 'Contacta con Smart PDF Studio Group para soporte técnico, privacidad o avisos legales.',
    },
    'privacy-policy': {
      navLabel: 'Privacidad',
      title: 'Política de Privacidad',
      subtitle: 'Procesamiento 100% local sin subida de archivos, transparencia sobre Google AdSense y derechos GDPR, CCPA, DPDP y UU PDP.',
      metaTitle: 'Política de Privacidad | Smart PDF Studio',
      metaDescription: 'Lee la Política de Privacidad de Smart PDF Studio: cero subidas al servidor y protección total de archivos.',
    },
    'terms-and-conditions': {
      navLabel: 'Términos',
      title: 'Términos y Condiciones',
      subtitle: 'Condiciones de uso del servicio gratuito de herramientas PDF locales en Smart PDF Studio.',
      metaTitle: 'Términos y Condiciones | Smart PDF Studio',
      metaDescription: 'Consulta los Términos y Condiciones de Smart PDF Studio.',
    },
    disclaimer: {
      navLabel: 'Aviso Legal',
      title: 'Aviso Legal y Exención de Responsabilidad',
      subtitle: 'Información sobre precisión de conversión PDF, OCR, uso local y anuncios.',
      metaTitle: 'Aviso Legal | Smart PDF Studio',
      metaDescription: 'Lee el Aviso Legal de Smart PDF Studio sobre precisión OCR, archivos locales y publicidad.',
    },
    'cookie-policy': {
      navLabel: 'Cookies',
      title: 'Política de Cookies',
      subtitle: 'Detalles sobre almacenamiento local de tema/idioma y cookies de Google AdSense.',
      metaTitle: 'Política de Cookies | Smart PDF Studio',
      metaDescription: 'Información transparente sobre preferencias locales y cookies publicitarias en Smart PDF Studio.',
    },
  },
  pt: {
    about: {
      navLabel: 'Sobre Nós',
      title: 'Sobre o Smart PDF Studio',
      subtitle: 'Suite gratuita com 80 ferramentas de PDF, Office e imagem executadas 100% localmente no navegador.',
      metaTitle: 'Sobre Nós | Smart PDF Studio',
      metaDescription: 'Conheça o Smart PDF Studio e nossa arquitetura sem uploads em 80 ferramentas locais.',
    },
    contact: {
      navLabel: 'Contato',
      title: 'Contato Smart PDF Studio',
      subtitle: 'Envie relatos de bugs, sugestões ou solicitações de privacidade diretamente ao Smart PDF Studio Group.',
      metaTitle: 'Contato | Smart PDF Studio',
      metaDescription: 'Entre em contato com o Smart PDF Studio Group para suporte técnico e privacidade.',
    },
    'privacy-policy': {
      navLabel: 'Privacidade',
      title: 'Política de Privacidade',
      subtitle: 'Processamento 100% local sem envio de arquivos, cookies do Google AdSense e direitos de privacidade.',
      metaTitle: 'Política de Privacidade | Smart PDF Studio',
      metaDescription: 'Leia a Política de Privacidade do Smart PDF Studio.',
    },
    'terms-and-conditions': {
      navLabel: 'Termos',
      title: 'Termos e Condições',
      subtitle: 'Termos de uso das ferramentas gratuitas de PDF no navegador.',
      metaTitle: 'Termos e Condições | Smart PDF Studio',
      metaDescription: 'Confira os Termos e Condições do Smart PDF Studio.',
    },
    disclaimer: {
      navLabel: 'Isenção',
      title: 'Aviso de Isenção de Responsabilidade',
      subtitle: 'Esclarecimentos sobre precisão de conversão, OCR, memória local e anúncios.',
      metaTitle: 'Isenção de Responsabilidade | Smart PDF Studio',
      metaDescription: 'Leia o aviso de isenção do Smart PDF Studio.',
    },
    'cookie-policy': {
      navLabel: 'Cookies',
      title: 'Política de Cookies',
      subtitle: 'Como usamos armazenamento local para tema/idioma e cookies do Google AdSense.',
      metaTitle: 'Política de Cookies | Smart PDF Studio',
      metaDescription: 'Entenda a Política de Cookies do Smart PDF Studio.',
    },
  },
  de: {
    about: {
      navLabel: 'Über uns',
      title: 'Über Smart PDF Studio',
      subtitle: '80 kostenlose Browser-Tools für PDF, Office und Bilder — 100 % lokal ohne Datei-Uploads.',
      metaTitle: 'Über uns | Smart PDF Studio',
      metaDescription: 'Erfahren Sie mehr über Smart PDF Studio und unsere lokale Zero-Upload-Architektur.',
    },
    contact: {
      navLabel: 'Kontakt',
      title: 'Kontakt zu Smart PDF Studio',
      subtitle: 'Senden Sie Fehlerberichte, Funktionswünsche oder Datenschutzanfragen direkt an die Smart PDF Studio Group.',
      metaTitle: 'Kontakt | Smart PDF Studio',
      metaDescription: 'Kontaktieren Sie die Smart PDF Studio Group für Support und Datenschutz.',
    },
    'privacy-policy': {
      navLabel: 'Datenschutz',
      title: 'Datenschutzerklärung',
      subtitle: '100 % lokale Verarbeitung im Browser ohne Server-Uploads sowie DSGVO-, DPDP- und AdSense-Hinweise.',
      metaTitle: 'Datenschutzerklärung | Smart PDF Studio',
      metaDescription: 'Lesen Sie die Datenschutzerklärung von Smart PDF Studio.',
    },
    'terms-and-conditions': {
      navLabel: 'AGB',
      title: 'Nutzungsbedingungen',
      subtitle: 'Bedingungen für die Nutzung der kostenlosen Browser-Tools von Smart PDF Studio.',
      metaTitle: 'Nutzungsbedingungen | Smart PDF Studio',
      metaDescription: 'Lesen Sie die Nutzungsbedingungen von Smart PDF Studio.',
    },
    disclaimer: {
      navLabel: 'Haftungsausschluss',
      title: 'Haftungsausschluss',
      subtitle: 'Hinweise zu Konvertierungsgenauigkeit, OCR-Grenzen und Werbung.',
      metaTitle: 'Haftungsausschluss | Smart PDF Studio',
      metaDescription: 'Lesen Sie den Haftungsausschluss von Smart PDF Studio.',
    },
    'cookie-policy': {
      navLabel: 'Cookies',
      title: 'Cookie-Richtlinie',
      subtitle: 'Informationen zu lokalem Speicher für Design/Sprache und Google-AdSense-Cookies.',
      metaTitle: 'Cookie-Richtlinie | Smart PDF Studio',
      metaDescription: 'Erfahren Sie mehr über die Cookie-Richtlinie von Smart PDF Studio.',
    },
  },
  fr: {
    about: {
      navLabel: 'À propos',
      title: 'À propos de Smart PDF Studio',
      subtitle: '80 outils PDF, Office et image gratuits exécutés 100 % localement dans votre navigateur sans envoi de fichiers.',
      metaTitle: 'À propos | Smart PDF Studio',
      metaDescription: 'Découvrez Smart PDF Studio et notre architecture locale sans téléversement.',
    },
    contact: {
      navLabel: 'Contact',
      title: 'Contacter Smart PDF Studio',
      subtitle: 'Envoyez vos signalements de bugs, suggestions ou demandes RGPD directement à Smart PDF Studio Group.',
      metaTitle: 'Contact | Smart PDF Studio',
      metaDescription: 'Contactez Smart PDF Studio Group pour assistance, confidentialité ou demandes légales.',
    },
    'privacy-policy': {
      navLabel: 'Confidentialité',
      title: 'Politique de Confidentialité',
      subtitle: 'Traitement 100 % local sans envoi de fichiers, transparence Google AdSense et droits RGPD / DPDP / UU PDP.',
      metaTitle: 'Politique de Confidentialité | Smart PDF Studio',
      metaDescription: 'Consultez la Politique de Confidentialité de Smart PDF Studio.',
    },
    'terms-and-conditions': {
      navLabel: 'Conditions',
      title: 'Conditions Générales d’Utilisation',
      subtitle: 'Conditions d’utilisation de la suite d’outils PDF gratuits dans le navigateur.',
      metaTitle: 'Conditions d’Utilisation | Smart PDF Studio',
      metaDescription: 'Consultez les Conditions d’Utilisation de Smart PDF Studio.',
    },
    disclaimer: {
      navLabel: 'Avertissement',
      title: 'Clause de Non-Responsabilité',
      subtitle: 'Précisions sur la fidélité de conversion, l’OCR et la publicité.',
      metaTitle: 'Clause de Non-Responsabilité | Smart PDF Studio',
      metaDescription: 'Lisez la clause de non-responsabilité de Smart PDF Studio.',
    },
    'cookie-policy': {
      navLabel: 'Cookies',
      title: 'Politique relative aux Cookies',
      subtitle: 'Détails sur les préférences locales du navigateur et les cookies Google AdSense.',
      metaTitle: 'Politique relative aux Cookies | Smart PDF Studio',
      metaDescription: 'Découvrez la politique de cookies de Smart PDF Studio.',
    },
  },
  ru: {
    about: {
      navLabel: 'О проекте',
      title: 'О Smart PDF Studio',
      subtitle: '80 бесплатных инструментов для PDF, Office и изображений, работающих 100% локально в браузере без загрузки на сервер.',
      metaTitle: 'О проекте | Smart PDF Studio',
      metaDescription: 'Узнайте о Smart PDF Studio и локальной обработке 80 инструментов без загрузки файлов.',
    },
    contact: {
      navLabel: 'Контакты',
      title: 'Связаться со Smart PDF Studio',
      subtitle: 'Сообщения об ошибках, предложения и запросы по конфиденциальности для Smart PDF Studio Group.',
      metaTitle: 'Контакты | Smart PDF Studio',
      metaDescription: 'Свяжитесь со Smart PDF Studio Group по вопросам поддержки и конфиденциальности.',
    },
    'privacy-policy': {
      navLabel: 'Конфиденциальность',
      title: 'Политика конфиденциальности',
      subtitle: '100% локальная обработка без отправки файлов, файлы cookie Google AdSense и права пользователей.',
      metaTitle: 'Политика конфиденциальности | Smart PDF Studio',
      metaDescription: 'Прочитайте Политику конфиденциальности Smart PDF Studio.',
    },
    'terms-and-conditions': {
      navLabel: 'Условия',
      title: 'Условия использования',
      subtitle: 'Правила использования бесплатных браузерных PDF-инструментов Smart PDF Studio.',
      metaTitle: 'Условия использования | Smart PDF Studio',
      metaDescription: 'Ознакомьтесь с Условиями использования Smart PDF Studio.',
    },
    disclaimer: {
      navLabel: 'Отказ от ответственности',
      title: 'Отказ от ответственности',
      subtitle: 'Важные пояснения по точности конвертации, OCR, памяти браузера и рекламе.',
      metaTitle: 'Отказ от ответственности | Smart PDF Studio',
      metaDescription: 'Официальный отказ от ответственности Smart PDF Studio.',
    },
    'cookie-policy': {
      navLabel: 'Cookie',
      title: 'Политика в отношении файлов cookie',
      subtitle: 'Информация о локальных настройках браузера и рекламных cookie Google AdSense.',
      metaTitle: 'Политика cookie | Smart PDF Studio',
      metaDescription: 'Узнайте, как Smart PDF Studio использует локальное хранилище и cookie Google AdSense.',
    },
  },
  ar: {
    about: {
      navLabel: 'حول الموقع',
      title: 'حول Smart PDF Studio',
      subtitle: 'منصة مجانية تضم 80 أداة لملفات PDF وOffice والصور تعمل 100% محلياً داخل المتصفح دون رفع أي ملفات.',
      metaTitle: 'حول الموقع | Smart PDF Studio',
      metaDescription: 'تعرف على Smart PDF Studio ومعالجة الملفات المحلية بنسبة 100% بدون رفع للخوادم.',
    },
    contact: {
      navLabel: 'اتصل بنا',
      title: 'تواصل مع Smart PDF Studio',
      subtitle: 'أرسل تقارير الأخطاء أو المقترحات أو استفسارات الخصوصية مباشرة إلى فريق Smart PDF Studio Group.',
      metaTitle: 'اتصل بنا | Smart PDF Studio',
      metaDescription: 'تواصل مع فريق Smart PDF Studio Group للدعم الفني والخصوصية.',
    },
    'privacy-policy': {
      navLabel: 'سياسة الخصوصية',
      title: 'سياسة الخصوصية',
      subtitle: 'معالجة محلية بالكامل دون رفع ملفات إلى الخوادم، وشفافية ملفات تعريف الارتباط في Google AdSense.',
      metaTitle: 'سياسة الخصوصية | Smart PDF Studio',
      metaDescription: 'اقرأ سياسة الخصوصية لـ Smart PDF Studio.',
    },
    'terms-and-conditions': {
      navLabel: 'الشروط والأحكام',
      title: 'الشروط والأحكام',
      subtitle: 'شروط استخدام أدوات PDF المجانية داخل المتصفح في Smart PDF Studio.',
      metaTitle: 'الشروط والأحكام | Smart PDF Studio',
      metaDescription: 'اطلع على الشروط والأحكام الخاصة بـ Smart PDF Studio.',
    },
    disclaimer: {
      navLabel: 'إخلاء المسؤولية',
      title: 'إخلاء المسؤولية',
      subtitle: 'توضيحات حول دقة التحويل وحدود التعرف الضوئي OCR والإعلانات.',
      metaTitle: 'إخلاء المسؤولية | Smart PDF Studio',
      metaDescription: 'اقرأ إخلاء المسؤولية الرسمي لـ Smart PDF Studio.',
    },
    'cookie-policy': {
      navLabel: 'ملفات الارتباط',
      title: 'سياسة ملفات تعريف الارتباط',
      subtitle: 'معلومات شفافة حول تفضيلات المتصفح المحلية وملفات تعريف الارتباط لإعلانات Google AdSense.',
      metaTitle: 'سياسة ملفات الارتباط | Smart PDF Studio',
      metaDescription: 'تعرف على استخدام التفضيلات المحلية وملفات الارتباط في Smart PDF Studio.',
    },
  },
  zh: {
    about: {
      navLabel: '关于我们',
      title: '关于 Smart PDF Studio',
      subtitle: '由 Smart PDF Studio Group 打造的免费浏览器文档工具平台，80 款 PDF、Office 与图像工具 100% 本地运行、无需上传。',
      metaTitle: '关于我们 | Smart PDF Studio',
      metaDescription: '了解 Smart PDF Studio：80 款免费本地浏览器 PDF 与图像工具，零服务器上传。',
    },
    contact: {
      navLabel: '联系我们',
      title: '联系 Smart PDF Studio',
      subtitle: '如有故障反馈、功能建议、隐私咨询或版权通知，请直接联系 Smart PDF Studio Group。',
      metaTitle: '联系我们 | Smart PDF Studio',
      metaDescription: '联系 Smart PDF Studio Group 获取技术支持、隐私或法律事务协助。',
    },
    'privacy-policy': {
      navLabel: '隐私政策',
      title: '隐私政策',
      subtitle: '100% 浏览器本地处理且不上传文件，并说明 Google AdSense Cookie 及各国隐私权利。',
      metaTitle: '隐私政策 | Smart PDF Studio',
      metaDescription: '阅读 Smart PDF Studio 隐私政策与零上传承诺。',
    },
    'terms-and-conditions': {
      navLabel: '使用条款',
      title: '条款与条件',
      subtitle: '使用 Smart PDF Studio 浏览器文档工具前，请仔细阅读本使用条款。',
      metaTitle: '条款与条件 | Smart PDF Studio',
      metaDescription: '查看 Smart PDF Studio 的服务条款与责任限制。',
    },
    disclaimer: {
      navLabel: '免责声明',
      title: '免责声明',
      subtitle: '关于文档转换精度、OCR 识别限制、本地内存与第三方广告的重要说明。',
      metaTitle: '免责声明 | Smart PDF Studio',
      metaDescription: '阅读 Smart PDF Studio 官方免责声明。',
    },
    'cookie-policy': {
      navLabel: 'Cookie 政策',
      title: 'Cookie 政策',
      subtitle: '关于本地主题/语言偏好存储及 Google AdSense 广告 Cookie 的透明说明。',
      metaTitle: 'Cookie 政策 | Smart PDF Studio',
      metaDescription: '了解 Smart PDF Studio 如何使用本地存储及 Google AdSense Cookie。',
    },
  },
  ja: {
    about: {
      navLabel: '運営者情報',
      title: 'Smart PDF Studio について',
      subtitle: '80 種類の PDF・Office・画像ツールをサーバー送信なしで 100% ブラウザ上でローカル処理する無料ドキュメントプラットフォームです。',
      metaTitle: '運営者情報 | Smart PDF Studio',
      metaDescription: 'Smart PDF Studio の 80 種類の無料ローカル PDF・画像ツールとプライバシー設計について。',
    },
    contact: {
      navLabel: 'お問い合わせ',
      title: 'Smart PDF Studio へのお問い合わせ',
      subtitle: '不具合の報告、機能リクエスト、プライバシー・著作権に関するご連絡はこちらからお送りください。',
      metaTitle: 'お問い合わせ | Smart PDF Studio',
      metaDescription: '技術サポート・プライバシー・法務に関するお問い合わせ先。',
    },
    'privacy-policy': {
      navLabel: 'プライバシーポリシー',
      title: 'プライバシーポリシー',
      subtitle: 'サーバーへのファイル送信を行わない 100% ローカル処理と Google AdSense Cookie について説明します。',
      metaTitle: 'プライバシーポリシー | Smart PDF Studio',
      metaDescription: 'Smart PDF Studio のプライバシーポリシーとゼロアップロード方針をご確認ください。',
    },
    'terms-and-conditions': {
      navLabel: '利用規約',
      title: '利用規約',
      subtitle: 'Smart PDF Studio の無料ブラウザツールをご利用いただく際の規約です。',
      metaTitle: '利用規約 | Smart PDF Studio',
      metaDescription: 'Smart PDF Studio の利用規約をご確認ください。',
    },
    disclaimer: {
      navLabel: '免責事項',
      title: '免責事項',
      subtitle: '変換精度、OCR 認識の制限、ブラウザメモリおよび第三者広告に関する重要なご案内です。',
      metaTitle: '免責事項 | Smart PDF Studio',
      metaDescription: 'Smart PDF Studio の公式免責事項をご確認ください。',
    },
    'cookie-policy': {
      navLabel: 'Cookie ポリシー',
      title: 'Cookie ポリシー',
      subtitle: 'テーマ・言語設定のローカル保存および Google AdSense の広告 Cookie について説明します。',
      metaTitle: 'Cookie ポリシー | Smart PDF Studio',
      metaDescription: 'Smart PDF Studio におけるローカルストレージと Cookie の取り扱いについて。',
    },
  },
};

export function getLocalizedSitePageMeta(
  pageId: SitePageId,
  lang: SupportedLanguage = 'en'
): SitePageMeta {
  const base = SITE_PAGE_META[pageId];
  const loc = lang !== 'en' ? LOCALIZED_SITE_PAGE_META[lang]?.[pageId] : undefined;
  if (!loc) return base;
  return {
    ...base,
    navLabel: loc.navLabel,
    title: loc.title,
    subtitle: loc.subtitle,
    metaTitle: loc.metaTitle,
    metaDescription: loc.metaDescription,
  };
}

export function resolveSitePageFromLocation(
  pathname: string = window.location.pathname,
  search: string = window.location.search
): SitePageId | null {
  const { routePath } = parseLocalizedPath(pathname);
  const cleanPath = routePath.replace(/\/+$/, '').toLowerCase();
  const normalizedSlug = cleanPath.startsWith('/') ? cleanPath.slice(1) : cleanPath;

  if (normalizedSlug && (SITE_PAGE_ORDER as string[]).includes(normalizedSlug)) {
    return normalizedSlug as SitePageId;
  }

  try {
    const params = new URLSearchParams(search);
    const queryPage = params.get('page')?.toLowerCase().trim();
    if (queryPage && (SITE_PAGE_ORDER as string[]).includes(queryPage)) {
      return queryPage as SitePageId;
    }
  } catch {
    // Ignore malformed query strings
  }

  return null;
}
