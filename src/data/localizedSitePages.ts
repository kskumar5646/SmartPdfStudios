import { SitePageDocument, SitePageFaq, SitePageId, SitePageSection, SupportedLanguage } from '../types';
import { getLocalizedSitePageMeta } from './sitePageMeta';

export interface LocalizedSitePageOverride {
  badge: string;
  edition: string;
  highlights: string[];
  sections?: SitePageSection[];
  faqs?: SitePageFaq[];
}

const HI_PAGES: Record<SitePageId, LocalizedSitePageOverride> = {
  about: {
    badge: 'आधिकारिक प्लेटफ़ॉर्म जानकारी',
    edition: 'संस्करण 2026 • स्मार्ट PDF स्टूडियो ग्रुप (भारत)',
    highlights: [
      'सभी 80 PDF, Office और इमेज टूल्स 100% ब्राउज़र में चलते हैं',
      'कोई फ़ाइल अपलोड नहीं — दस्तावेज़ हमेशा आपके डिवाइस पर रहते हैं',
      '11 भाषाओं (हिंदी, अंग्रेज़ी, Bahasa Indonesia सहित) में पूर्ण सपोर्ट',
      'बिना रजिस्ट्रेशन या वॉटरमार्क के पूरी तरह मुफ़्त',
    ],
    sections: [
      {
        id: 'about-overview',
        title: '1. Smart PDF Studio क्या है?',
        paragraphs: [
          'Smart PDF Studio भारत स्थित Smart PDF Studio Group द्वारा निर्मित एक आधुनिक ब्राउज़र-आधारित दस्तावेज़ प्लेटफ़ॉर्म है। यहाँ आप PDF मर्ज, कंप्रेस, स्प्लिट, कन्वर्ट, OCR, ई-साइन, एडिट, रिपेयर और इमेज प्रोसेसिंग जैसे 80 टूल्स बिना किसी सर्वर अपलोड के चला सकते हैं।',
          'हमारा लक्ष्य छात्रों, प्रोफ़ेशनल्स, छोटे व्यवसायों और सरकारी/बैंकिंग फॉर्म भरने वाले उपयोगकर्ताओं को तेज़, सुरक्षित और बिल्कुल मुफ़्त टूल देना है।',
        ],
      },
      {
        id: 'about-architecture',
        title: '2. ज़ीरो-अपलोड ब्राउज़र तकनीक कैसे काम करती है?',
        paragraphs: [
          'पारंपरिक PDF वेबसाइटों के विपरीत, Smart PDF Studio आपकी PDF, Word, Excel, PowerPoint या फ़ोटो को किसी बाहरी सर्वर पर नहीं भेजता। सभी गणनाएँ WebAssembly, Web Workers, Canvas API और बड़े दस्तावेज़ों के लिए आधुनिक ब्राउज़र डिस्क-स्ट्रीमिंग (OPFS) की मदद से सीधे आपके फोन या कंप्यूटर के अंदर होती हैं।',
        ],
        callout: {
          title: 'प्राइवेसी गारंटी',
          tone: 'emerald',
          lines: [
            'दस्तावेज़ प्रोसेसिंग के समय कभी आपके ब्राउज़र से बाहर नहीं जाते।',
            'कोई उपयोगकर्ता खाता, पासवर्ड लॉगिन या सर्वर स्टोरेज नहीं रखा जाता।',
            'आधिकारिक संपर्क डेस्क: smartpdfstudio2026@gmail.com',
          ],
        },
      },
      {
        id: 'about-languages',
        title: '3. 11 वैश्विक भाषाएँ (हिंदी और इंडोनेशियाई सहित)',
        paragraphs: [
          'हमारा इंटरफ़ेस और टूल गाइड अंग्रेज़ी, हिंदी, इंडोनेशियाई (Bahasa Indonesia), स्पेनिश, पुर्तगाली, रूसी, जर्मन, फ़्रेंच, अरबी, चीनी और जापानी सहित 11 भाषाओं में उपलब्ध हैं। इंडोनेशियाई उपयोगकर्ताओं के लिए भी समर्पित अनुवाद और गोपनीयता अनुपालन जोड़ा गया है।',
        ],
      },
    ],
    faqs: [
      {
        question: 'क्या Smart PDF Studio मेरी फ़ाइलें सर्वर पर अपलोड करता है?',
        answer:
          'नहीं। सभी 80 टूल्स पूरी तरह आपके अपने ब्राउज़र की मेमोरी और स्थानीय डिस्क-स्ट्रीम में चलते हैं। आपकी फ़ाइलें कभी किसी सर्वर पर नहीं भेजी जातीं।',
      },
      {
        question: 'क्या सभी टूल्स मुफ़्त हैं और कोई दैनिक सीमा है?',
        answer:
          'हाँ, सभी 80 टूल्स पूरी तरह मुफ़्त हैं। इनमें कोई साइन-अप, वॉटरमार्क या रोज़ाना फ़ाइल गिनती की सीमा नहीं है।',
      },
    ],
  },
  contact: {
    badge: 'आधिकारिक सहायता एवं संपर्क डेस्क',
    edition: 'अंतिम अपडेट: 2026 • स्मार्ट PDF स्टूडियो ग्रुप (भारत)',
    highlights: [
      'ईमेल: smartpdfstudio2026@gmail.com',
      'तकनीकी बग रिपोर्ट व नए फ़ीचर सुझाव',
      'भारत DPDP, इंडोनेशिया UU PDP, GDPR व CCPA अनुरोध',
      'कॉपीराइट / DMCA व विज्ञापन गुणवत्ता समीक्षा',
    ],
    sections: [
      {
        id: 'contact-desk',
        title: '1. संपर्क करने का सीधा तरीका',
        paragraphs: [
          'आप नीचे दिए गए ईमेल ड्राफ्ट फ़ॉर्म का उपयोग कर सकते हैं या सीधे smartpdfstudio2026@gmail.com पर ईमेल भेज सकते हैं। कृपया बग रिपोर्ट लिखते समय टूल का नाम और अपने ब्राउज़र (जैसे Chrome, Safari, Firefox) का विवरण ज़रूर लिखें।',
          'गोपनीयता सुरक्षा के लिए कृपया कभी भी अपने निजी PDF दस्तावेज़, पासवर्ड या बैंकिंग कागज़ात ईमेल में संलग्न न करें।',
        ],
      },
      {
        id: 'contact-sla',
        title: '2. श्रेणी के अनुसार प्रतिक्रिया समय',
        table: {
          headers: ['पूछताछ श्रेणी', 'सुझाया गया विषय टैग', 'अनुमानित समय'],
          rows: [
            ['तकनीकी सहायता व बग रिपोर्ट', '[Bug Report] / [Support]', '24–48 घंटे'],
            ['गोपनीयता अनुरोध (DPDP / UU PDP / GDPR / CCPA)', '[Privacy Request]', '72 घंटे के भीतर'],
            ['कानूनी / कॉपीराइट / DMCA सूचना', '[Legal / DMCA]', '2–3 कार्य दिवस'],
            ['सुरक्षा बग या विज्ञापन गुणवत्ता रिपोर्ट', '[Security / Ad Quality]', '24–48 घंटे'],
          ],
        },
      },
    ],
    faqs: [
      {
        question: 'क्या ईमेल करने के लिए मुझे अपने दस्तावेज़ भेजने होंगे?',
        answer:
          'नहीं। कृपया निजी दस्तावेज़ कभी न भेजें; केवल टूल का नाम और त्रुटि संदेश बताएं ताकि हम समस्या को समझ सकें।',
      },
    ],
  },
  'privacy-policy': {
    badge: 'गोपनीयता एवं डेटा सुरक्षा अनुपालन',
    edition: 'प्रभावी: 2026 • भारत DPDP • इंडोनेशिया UU PDP • GDPR • CCPA',
    highlights: [
      'फ़ाइल प्रोसेसिंग 100% डिवाइस के अंदर (ज़ीरो सर्वर अपलोड)',
      'कोई अकाउंट या व्यक्तिगत प्रोफ़ाइल डेटाबेस नहीं',
      'Google AdSense कुकी पारदर्शिता व ऑप्ट-आउट विकल्प',
      'भारत DPDP, इंडोनेशिया UU PDP (No. 27/2022), GDPR व CCPA अनुपालन',
    ],
    sections: [
      {
        id: 'privacy-local',
        title: '1. स्थानीय ब्राउज़र प्रोसेसिंग (Zero-Upload Policy)',
        paragraphs: [
          'Smart PDF Studio किसी भी PDF, Word, Excel, PowerPoint या इमेज फ़ाइल को अपने सर्वर पर अपलोड या संग्रहीत नहीं करता। आपके द्वारा चुनी गई फ़ाइलें केवल आपके ब्राउज़र की अस्थायी मेमोरी या सुरक्षित लोकल OPFS में प्रोसेस होती हैं और टैब बंद करते ही समाप्त हो जाती हैं।',
        ],
      },
      {
        id: 'privacy-adsense',
        title: '2. Google AdSense, विज्ञापन और कुकीज़',
        paragraphs: [
          'साइट को मुफ़्त बनाए रखने के लिए Google AdSense विज्ञापन दिखाए जा सकते हैं। Google और उसके पार्टनर ब्राउज़र कुकीज़ (जैसे DART कुकी) का उपयोग प्रासंगिक विज्ञापन दिखाने के लिए कर सकते हैं। आप Google Ads Settings या ब्राउज़र सेटिंग्स से व्यक्तिगत विज्ञापन (Personalized Ads) बंद कर सकते हैं।',
        ],
      },
      {
        id: 'privacy-laws',
        title: '3. क्षेत्रीय गोपनीयता अधिकार (DPDP, इंडोनेशिया UU PDP, GDPR, CCPA)',
        bullets: [
          'भारत (DPDP Act 2023): किसी भी स्वैच्छिक सहायता ईमेल को हटाने या सुधारने के लिए smartpdfstudio2026@gmail.com पर लिखें।',
          'इंडोनेशिया (UU PDP Law No. 27 of 2022): हम बिना किसी दस्तावेज़ संग्रहण के डेटा न्यूनतमकरण और स्थानीय प्रसंस्करण का पालन करते हैं; स्वैच्छिक ईमेल डेटा पर पहुंच/सुधार/विलोपन का अधिकार उपलब्ध है।',
          'EEA/UK (GDPR) एवं कैलिफ़ोर्निया (CCPA/CPRA): हम आपका व्यक्तिगत डेटा कभी नहीं बेचते; कुकी सहमति और एक्सेस अधिकार लागू होते हैं।',
        ],
      },
    ],
    faqs: [
      {
        question: 'क्या Smart PDF Studio मेरी गोपनीय फ़ाइलों की कोई कॉपी रखता है?',
        answer:
          'बिल्कुल नहीं। चूँकि फ़ाइलें हमारे सर्वर पर जाती ही नहीं हैं, इसलिए हमारे पास आपके दस्तावेज़ों की कोई प्रति कभी नहीं होती।',
      },
    ],
  },
  'terms-and-conditions': {
    badge: 'सेवा की शर्तें एवं उपयोग नीति',
    edition: 'संस्करण 2026 • स्मार्ट PDF स्टूडियो ग्रुप (भारत)',
    highlights: [
      'व्यक्तिगत, शैक्षिक और व्यावसायिक उपयोग के लिए मुफ़्त',
      'आपके दस्तावेज़ों पर 100% स्वामित्व केवल आपका रहता है',
      'गैर-कानूनी या मैलवेयर सामग्री के दुरुपयोग पर रोक',
      'लोकल प्रोसेसिंग से पहले मूल फ़ाइल का बैकअप रखना उचित है',
    ],
    sections: [
      {
        id: 'terms-use',
        title: '1. स्वीकार्य उपयोग और स्वामित्व',
        paragraphs: [
          'Smart PDF Studio का उपयोग केवल वैध दस्तावेज़ संपादन, रूपांतरण और निर्माण के लिए किया जाना चाहिए। आप जिन फ़ाइलों को प्रोसेस करते हैं, उन पर पूरा कॉपीराइट और स्वामित्व केवल आपका ही रहता है।',
          'बौद्धिक संपदा या पासवर्ड सुरक्षा हटाने वाले टूल्स (जैसे Unlock PDF) का उपयोग केवल उन फ़ाइलों पर करें जिनके आप वैध स्वामी हैं या आपके पास अनुमति है।',
        ],
      },
      {
        id: 'terms-liability',
        title: '2. सेवा की उपलब्धता और दायित्व सीमा',
        paragraphs: [
          'यह सेवा "जैसी है" (AS IS) के आधार पर मुफ़्त प्रदान की जाती है। महत्वपूर्ण कानूनी, वित्तीय या आधिकारिक दस्तावेज़ों पर किसी भी बदलाव या संपीड़न से पहले अपनी मूल फ़ाइल की सुरक्षित कॉपी बनाए रखने की सलाह दी जाती है।',
        ],
      },
      {
        id: 'terms-opensource',
        title: '3. ओपन-सोर्स लाइसेंस क्रेडिट व तृतीय-पक्ष ट्रेडमार्क',
        paragraphs: [
          'हमारी वेबसाइट केवल परmissive ओपन-सोर्स (MIT, Apache-2.0 व ISC) लाइब्रेरियों और AI/OCR मॉडलों का उपयोग करती है: PDF.js, Tesseract.js, U²-Netp व IS-Net DIS (X. Qin et al.), DOMPurify, SheetJS xlsx, @jsquash/jpeg (Apache-2.0); pdf-lib, jsPDF, ONNX Runtime Web, JSZip, PptxGenJS, qpdf-run, QRCode, JsBarcode, pako, rgbcolor, React व Tailwind CSS (MIT); और Lucide Icons (ISC)।',
          'Adobe PDF, Microsoft Word/Excel/PowerPoint, Google Chrome, Apple Safari व WhatsApp जैसे सभी तृतीय-पक्ष ट्रेडमार्क उनके संबंधित स्वामियों के हैं और केवल फ़ाइल-फ़ॉर्मेट या शेयरिंग संगतता दर्शाने के लिए उल्लिखित हैं।',
        ],
      },
    ],
    faqs: [
      {
        question: 'क्या मैं ऑफिस या व्यावसायिक काम के लिए ये टूल्स मुफ़्त इस्तेमाल कर सकता हूँ?',
        answer: 'हाँ, आप व्यक्तिगत, छात्र और व्यावसायिक कार्यों के लिए बिना किसी शुल्क के इन टूल्स का उपयोग कर सकते हैं।',
      },
    ],
  },
  disclaimer: {
    badge: 'तकनीकी व कानूनी स्पष्टीकरण',
    edition: 'संस्करण 2026 • स्मार्ट PDF स्टूडियो ग्रुप',
    highlights: [
      'कन्वर्ज़न व OCR सटीकता स्रोत फ़ाइल की गुणवत्ता पर निर्भर करती है',
      'कोई भी आउटपुट कानूनी, कर (Tax) या चिकित्सा सलाह नहीं है',
      'अत्यधिक बड़ी फ़ाइलों की गति डिवाइस की RAM पर निर्भर करती है',
      'तृतीय-पक्ष विज्ञापनों की सामग्री विज्ञापन नेटवर्क द्वारा नियंत्रित होती है',
    ],
    sections: [
      {
        id: 'disclaimer-accuracy',
        title: '1. दस्तावेज़ कन्वर्ज़न और OCR की सीमाएँ',
        paragraphs: [
          'यद्यपि हमारे इंजन उच्च गुणवत्ता के लिए डिज़ाइन किए गए हैं, स्कैन किए गए धुंधले पन्नों, जटिल फ़ॉन्ट या पासवर्ड-संरक्षित PDF में OCR या Word/Excel रूपांतरण की सटीकता भिन्न हो सकती है। आधिकारिक जमा से पहले आउटपुट की जाँच अवश्य करें।',
        ],
      },
      {
        id: 'disclaimer-advice',
        title: '2. कोई पेशेवर सलाह नहीं',
        paragraphs: [
          'इनवॉइस, रिज्यूमे, प्रमाणपत्र या लेटरहेड जैसे टेम्पलेट केवल सुविधा के लिए हैं और इन्हें कानूनी, वित्तीय या प्रमाणित पेशेवर सलाह नहीं माना जाना चाहिए।',
        ],
      },
    ],
    faqs: [
      {
        question: 'क्या कन्वर्ज़न के बाद मुझे आउटपुट फ़ाइल जाँचनी चाहिए?',
        answer: 'हाँ, विशेष रूप से आधिकारिक, शैक्षणिक या कानूनी दस्तावेज़ जमा करने से पहले फ़ॉर्मेटिंग व टेक्स्ट की समीक्षा अवश्य करें।',
      },
    ],
  },
  'cookie-policy': {
    badge: 'ब्राउज़र स्टोरेज और कुकी पारदर्शिता',
    edition: 'संस्करण 2026 • स्मार्ट PDF स्टूडियो',
    highlights: [
      'कोई ट्रैकिंग या व्यक्तिगत पहचान कुकी हम स्वयं सेट नहीं करते',
      'थीम (Dark/Light), भाषा और हाल के टूल्स केवल आपके डिवाइस में सहेजे जाते हैं',
      'Google AdSense विज्ञापन दिखाने के लिए अपनी कुकीज़ उपयोग कर सकता है',
      'आप ब्राउज़र सेटिंग्स से किसी भी समय स्टोरेज व कुकीज़ साफ़ कर सकते हैं',
    ],
    sections: [
      {
        id: 'cookie-local',
        title: '1. आवश्यक लोकल स्टोरेज (Essential Storage)',
        paragraphs: [
          'हम आपकी चुनी हुई भाषा (जैसे हिंदी, इंडोनेशियाई या अंग्रेज़ी), डार्क/लाइट थीम, और हाल ही में उपयोग किए गए टूल्स की सूची को केवल आपके ब्राउज़र के localStorage में सहेजते हैं ताकि हर बार सेटिंग दोबारा न करनी पड़े। यह डेटा हमारे सर्वर पर नहीं जाता।',
        ],
      },
      {
        id: 'cookie-ads',
        title: '2. तृतीय-पक्ष विज्ञापन कुकीज़ (Google AdSense)',
        paragraphs: [
          'Google और अधिकृत विज्ञापन पार्टनर विज्ञापन प्रदर्शित करने और प्रासंगिकता मापने के लिए कुकीज़ का उपयोग कर सकते हैं। आप Google Ads Settings या अपने ब्राउज़र की Privacy सेटिंग्स से इन्हें नियंत्रित या बंद कर सकते हैं।',
        ],
      },
    ],
    faqs: [
      {
        question: 'क्या बिना विज्ञापन कुकीज़ के भी PDF टूल्स काम करेंगे?',
        answer: 'हाँ, आप अपने ब्राउज़र से तृतीय-पक्ष कुकीज़ ब्लॉक कर सकते हैं; सभी 80 टूल्स बिना किसी रुकावट के काम करते रहेंगे।',
      },
    ],
  },
};

const ID_PAGES: Record<SitePageId, LocalizedSitePageOverride> = {
  about: {
    badge: 'Informasi Resmi Platform',
    edition: 'Edisi 2026 • Smart PDF Studio Group (India)',
    highlights: [
      'Seluruh 80 alat PDF, Office & gambar berjalan 100% di browser',
      'Tanpa unggah file — dokumen selalu aman di perangkat Anda',
      'Dukungan penuh 11 bahasa termasuk Bahasa Indonesia & Inggris',
      'Gratis selamanya tanpa pendaftaran atau tanda air (watermark)',
    ],
    sections: [
      {
        id: 'about-overview',
        title: '1. Apa itu Smart PDF Studio?',
        paragraphs: [
          'Smart PDF Studio adalah platform utilitas dokumen berbasis browser yang dikembangkan oleh Smart PDF Studio Group di India. Kami menyediakan 80 alat lengkap untuk menggabungkan, mengompres, memisahkan, mengonversi, menandatangani, mengedit, OCR, serta memperbaiki PDF dan gambar langsung di browser Anda.',
          'Visi kami adalah menghadirkan alat dokumen yang cepat, modern, dan menjaga privasi secara penuh bagi pelajar, profesional, UMKM, maupun pengguna di Indonesia dan seluruh dunia.',
        ],
      },
      {
        id: 'about-architecture',
        title: '2. Bagaimana Teknologi Zero-Upload Bekerja?',
        paragraphs: [
          'Berbeda dari situs PDF konvensional, Smart PDF Studio tidak pernah mengunggah dokumen Anda ke server eksternal. Semua proses dilakukan secara lokal di perangkat Anda menggunakan WebAssembly, Web Workers, Canvas API, dan streaming penyimpanan browser modern (OPFS) untuk file besar.',
        ],
        callout: {
          title: 'Jaminan Privasi Lokal',
          tone: 'emerald',
          lines: [
            'Dokumen Anda tidak pernah meninggalkan perangkat saat diproses.',
            'Tidak perlu membuat akun, login, atau menyimpan data di cloud.',
            'Meja Dukungan Resmi: smartpdfstudio2026@gmail.com',
          ],
        },
      },
      {
        id: 'about-indonesia',
        title: '3. Dukungan Bahasa Indonesia & Kepatuhan Privasi',
        paragraphs: [
          'Smart PDF Studio mendukung 11 bahasa global termasuk Bahasa Indonesia secara menyeluruh pada halaman utama, daftar alat, panduan langkah demi langkah, antarmuka ruang kerja alat, serta halaman informasi resmi kami — lengkap dengan kepatuhan terhadap prinsip perlindungan data pribadi Indonesia (UU PDP No. 27 Tahun 2022).',
        ],
      },
    ],
    faqs: [
      {
        question: 'Apakah Smart PDF Studio mengunggah file saya ke server?',
        answer:
          'Tidak pernah. Seluruh 80 alat bekerja 100% secara lokal di memori dan penyimpanan sementara browser Anda.',
      },
      {
        question: 'Apakah seluruh fitur gratis digunakan tanpa batas harian?',
        answer:
          'Ya, semua 80 alat gratis 100% tanpa akun, tanpa watermark, dan tanpa batas jumlah file harian.',
      },
    ],
  },
  contact: {
    badge: 'Meja Dukungan & Kontak Resmi',
    edition: 'Diperbarui 2026 • Smart PDF Studio Group (India)',
    highlights: [
      'Email Resmi: smartpdfstudio2026@gmail.com',
      'Laporan bug teknis & permintaan fitur baru',
      'Permintaan hak privasi (UU PDP Indonesia, DPDP India, GDPR, CCPA)',
      'Pemberitahuan hak cipta / DMCA & kualitas iklan',
    ],
    sections: [
      {
        id: 'contact-desk',
        title: '1. Cara Menghubungi Kami',
        paragraphs: [
          'Gunakan formulir penyusun draf email di halaman ini atau kirim pesan langsung ke smartpdfstudio2026@gmail.com. Saat melaporkan kendala teknis, sertakan nama alat dan jenis browser Anda agar tim kami dapat meninjaunya lebih cepat.',
          'Demi keamanan Anda, jangan pernah melampirkan dokumen PDF pribadi, kartu identitas, atau data keuangan rahasia ke dalam email.',
        ],
      },
      {
        id: 'contact-sla',
        title: '2. Estimasi Waktu Tanggapan',
        table: {
          headers: ['Kategori Pertanyaan', 'Awalan Subjek yang Disarankan', 'Estimasi Respons'],
          rows: [
            ['Dukungan Teknis & Laporan Bug', '[Bug Report] / [Support]', '24–48 jam'],
            ['Privasi (UU PDP Indonesia, DPDP, GDPR, CCPA)', '[Privacy Request]', 'Maksimal 72 jam'],
            ['Hukum, Hak Cipta & DMCA', '[Legal / DMCA]', '2–3 hari kerja'],
            ['Laporan Keamanan & Kualitas Iklan', '[Security / Ad Quality]', '24–48 jam'],
          ],
        },
      },
    ],
    faqs: [
      {
        question: 'Apakah saya harus mengirim file PDF bermasalah melalui email?',
        answer:
          'Tidak perlu dan tidak disarankan untuk dokumen pribadi. Cukup jelaskan nama alat, ukuran perkiraan file, dan pesan kesalahan yang muncul.',
      },
    ],
  },
  'privacy-policy': {
    badge: 'Kebijakan Privasi & Kepatuhan UU PDP',
    edition: 'Berlaku 2026 • UU PDP Indonesia • DPDP India • GDPR • CCPA',
    highlights: [
      'Pemrosesan file 100% lokal di browser tanpa unggah server',
      'Tidak ada database akun atau pengumpulan dokumen pengguna',
      'Transparansi cookie periklanan Google AdSense',
      'Kepatuhan UU PDP Indonesia (UU No. 27 Tahun 2022), DPDP, GDPR & CCPA',
    ],
    sections: [
      {
        id: 'privacy-local',
        title: '1. Pemrosesan Lokal Tanpa Unggah (Zero-Upload)',
        paragraphs: [
          'Smart PDF Studio memproses seluruh dokumen PDF, Word, Excel, PowerPoint, dan gambar sepenuhnya di dalam browser perangkat Anda. Kami tidak mengunggah, membaca, menyalin, atau menyimpan isi dokumen Anda di server mana pun.',
        ],
      },
      {
        id: 'privacy-indonesia-pdp',
        title: '2. Kepatuhan Perlindungan Data Pribadi Indonesia (UU PDP No. 27 Tahun 2022)',
        paragraphs: [
          'Bagi pengguna di Indonesia, arsitektur lokal kami dirancang sejalan dengan prinsip minimisasi data dalam Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi (UU PDP). Dokumen pribadi seperti KTP, ijazah, slip gaji, atau kontrak tetap berada sepenuhnya di perangkat Anda.',
        ],
        bullets: [
          'Akses, Perbaikan & Penghapusan: Untuk setiap korespondensi email sukarela yang pernah Anda kirim ke smartpdfstudio2026@gmail.com, Anda berhak meminta akses, pembaruan, atau penghapusan kapan saja.',
          'Tanpa Penjualan Data: Smart PDF Studio Group tidak pernah menjual atau memperdagangkan data pribadi pengguna.',
        ],
      },
      {
        id: 'privacy-adsense',
        title: '3. Cookie Google AdSense & Hak Privasi Global',
        paragraphs: [
          'Untuk menjaga agar seluruh alat tetap gratis, situs ini dapat menampilkan iklan melalui Google AdSense. Google dan mitra periklanannya dapat menggunakan cookie (termasuk cookie DART) untuk menyajikan iklan yang relevan. Pengguna di EEA, Inggris, California, India, dan Indonesia dapat mengelola atau menonaktifkan personalisasi iklan melalui Pengaturan Iklan Google atau pengaturan browser.',
        ],
      },
    ],
    faqs: [
      {
        question: 'Apakah data dokumen saya dilindungi sesuai prinsip UU PDP Indonesia?',
        answer:
          'Ya. Karena kami tidak mengunggah file ke server dan tidak mewajibkan pendaftaran akun, dokumen pribadi Anda tetap berada sepenuhnya di bawah kendali perangkat Anda.',
      },
    ],
  },
  'terms-and-conditions': {
    badge: 'Ketentuan Penggunaan Layanan',
    edition: 'Edisi 2026 • Smart PDF Studio Group (India)',
    highlights: [
      'Gratis untuk keperluan pribadi, pendidikan, dan bisnis',
      'Hak cipta & kepemilikan dokumen tetap 100% milik Anda',
      'Dilarang digunakan untuk aktivitas ilegal atau pelanggaran hak cipta',
      'Selalu simpan salinan cadangan file penting sebelum mengedit',
    ],
    sections: [
      {
        id: 'terms-use',
        title: '1. Penggunaan yang Diizinkan & Kepemilikan Konten',
        paragraphs: [
          'Anda bertanggung jawab penuh atas file yang Anda proses menggunakan Smart PDF Studio dan wajib memastikan bahwa Anda memiliki hak sah atas dokumen tersebut (termasuk saat menggunakan alat buka kunci PDF atau penghapusan tanda air).',
          'Smart PDF Studio tidak mengklaim hak milik apa pun atas dokumen input maupun hasil unduhan Anda.',
        ],
      },
      {
        id: 'terms-liability',
        title: '2. Layanan "Sebagaimana Adanya" & Batasan Tanggung Jawab',
        paragraphs: [
          'Seluruh alat disediakan secara gratis "sebagaimana adanya" (AS IS). Meskipun kami mengoptimalkan kualitas dan stabilitas di berbagai perangkat, harap selalu periksa hasil dokumen sebelum digunakan untuk keperluan hukum, pajak, atau pengajuan resmi.',
        ],
      },
      {
        id: 'terms-opensource',
        title: '3. Kredit Sumber Terbuka & Merek Dagang Pihak Ketiga',
        paragraphs: [
          'Aplikasi ini menggunakan pustaka dan model AI/OCR berlisensi sumber terbuka permisif (MIT, Apache-2.0, ISC): PDF.js, Tesseract.js, U²-Netp & IS-Net DIS (X. Qin et al.), DOMPurify, SheetJS xlsx, @jsquash/jpeg (Apache-2.0); pdf-lib, jsPDF, ONNX Runtime Web, JSZip, PptxGenJS, qpdf-run, QRCode, JsBarcode, pako, rgbcolor, React & Tailwind CSS (MIT); serta Lucide Icons (ISC).',
          'Seluruh merek dagang pihak ketiga (seperti Adobe PDF, Microsoft Word/Excel/PowerPoint, Google Chrome, Apple Safari, WhatsApp) adalah milik masing-masing pemegang haknya dan disebutkan semata-mata untuk kejelasan kompatibilitas format file dan berbagi di browser.',
        ],
      },
    ],
    faqs: [
      {
        question: 'Bolehkah alat ini dipakai untuk kebutuhan kantor atau komersial?',
        answer:
          'Ya, Smart PDF Studio dapat digunakan secara gratis untuk keperluan pribadi, akademis, maupun pekerjaan kantor.',
      },
    ],
  },
  disclaimer: {
    badge: 'Klarifikasi Teknis & Hukum',
    edition: 'Edisi 2026 • Smart PDF Studio Group',
    highlights: [
      'Akurasi konversi & OCR bergantung pada kejelasan file sumber',
      'Bukan merupakan nasihat hukum, pajak, keuangan, atau medis',
      'Kecepatan file berukuran besar bergantung pada RAM & browser perangkat',
      'Iklan pihak ketiga dikelola langsung oleh jaringan periklanan resmi',
    ],
    sections: [
      {
        id: 'disclaimer-accuracy',
        title: '1. Akurasi Konversi Dokumen & OCR',
        paragraphs: [
          'Hasil konversi PDF ke Word/Excel/PPT maupun pengenalan teks OCR bergantung pada struktur font internal dan ketajaman gambar pindaian. Selalu tinjau dokumen hasil ekspor sebelum diserahkan ke instansi resmi.',
        ],
      },
      {
        id: 'disclaimer-advice',
        title: '2. Tidak Ada Nasihat Profesional',
        paragraphs: [
          'Templat faktur, surat resmi, sertifikat, atau CV disediakan hanya sebagai alat bantu produktivitas dan bukan merupakan nasihat hukum, akuntansi, atau profesional bersertifikat.',
        ],
      },
    ],
    faqs: [
      {
        question: 'Mengapa hasil OCR bisa kurang tepat pada foto buram?',
        answer:
          'Foto beresolusi rendah, miring, atau bayangan gelap memengaruhi pengenalan karakter optik. Gunakan filter penajaman pindaian atau unggah gambar dengan pencahayaan merata.',
      },
    ],
  },
  'cookie-policy': {
    badge: 'Transparansi Penyimpanan Lokal & Cookie',
    edition: 'Edisi 2026 • Smart PDF Studio',
    highlights: [
      'Kami tidak menetapkan cookie pelacakan pribadi milik sendiri',
      'Preferensi tema, bahasa & alat terbaru hanya disimpan di browser Anda',
      'Google AdSense dapat memakai cookie untuk menayangkan iklan relevan',
      'Anda dapat menghapus data browser & cookie kapan saja melalui pengaturan',
    ],
    sections: [
      {
        id: 'cookie-local',
        title: '1. Penyimpanan Lokal Esensial (localStorage)',
        paragraphs: [
          'Smart PDF Studio menyimpan preferensi antarmuka Anda — seperti pilihan Bahasa Indonesia, mode gelap/terang, dan daftar alat yang baru dibuka — secara lokal di browser Anda agar pengalaman tetap nyaman tanpa perlu akun.',
        ],
      },
      {
        id: 'cookie-ads',
        title: '2. Cookie Iklan Pihak Ketiga (Google AdSense)',
        paragraphs: [
          'Google AdSense dapat menggunakan cookie pihak ketiga untuk menayangkan iklan dan mencegah iklan yang berulang secara berlebihan. Anda dapat menonaktifkan personalisasi iklan melalui Pengaturan Iklan Google atau memblokir cookie pihak ketiga di browser tanpa memengaruhi kinerja alat PDF kami.',
        ],
      },
    ],
    faqs: [
      {
        question: 'Apakah semua alat PDF tetap bekerja jika saya memblokir cookie pihak ketiga?',
        answer:
          'Ya, seluruh 80 alat pemrosesan file berjalan 100% lokal dan tetap berfungsi normal meskipun cookie pihak ketiga dinonaktifkan.',
      },
    ],
  },
};

const COMPACT_EXEC_NOTES: Partial<
  Record<
    SupportedLanguage,
    {
      badgePrefix: string;
      editionLabel: string;
      englishNotice: string;
      highlights: Record<SitePageId, string[]>;
    }
  >
> = {
  es: {
    badgePrefix: 'Centro Oficial de Confianza y Legal',
    editionLabel: 'Edición 2026 • Smart PDF Studio Group',
    englishNotice: 'Resumen en español arriba; el texto legal completo detallado está disponible abajo en inglés como referencia oficial.',
    highlights: {
      about: ['80 herramientas PDF e imagen 100% locales', 'Cero subidas a servidores', 'Gratis y sin registro', '11 idiomas disponibles'],
      contact: ['Correo oficial: smartpdfstudio2026@gmail.com', 'Soporte técnico en 24–48 h', 'Privacidad GDPR / CCPA / DPDP', 'Avisos legales y DMCA'],
      'privacy-policy': ['Procesamiento 100% local en el navegador', 'Sin cuentas ni almacenamiento en servidor', 'Transparencia Google AdSense', 'Cumplimiento GDPR, CCPA, DPDP y UU PDP'],
      'terms-and-conditions': ['Uso gratuito personal y profesional', 'Conservas el 100% de tus derechos', 'Uso responsable y legal', 'Servicio proporcionado tal cual'],
      disclaimer: ['La precisión OCR depende de la calidad del archivo', 'No constituye asesoría legal o fiscal', 'Rendimiento según memoria del dispositivo', 'Anuncios gestionados por Google AdSense'],
      'cookie-policy': ['Solo almacenamiento local esencial', 'Sin rastreo propio en servidor', 'Cookies publicitarias de Google AdSense', 'Control total desde tu navegador'],
    },
  },
  pt: {
    badgePrefix: 'Central Oficial de Confiança e Termos',
    editionLabel: 'Edição 2026 • Smart PDF Studio Group',
    englishNotice: 'Resumo em português acima; o texto legal completo oficial segue abaixo em inglês.',
    highlights: {
      about: ['80 ferramentas de PDF e imagem 100% locais', 'Zero uploads para servidores', 'Grátis e sem cadastro', '11 idiomas disponíveis'],
      contact: ['Email oficial: smartpdfstudio2026@gmail.com', 'Suporte técnico em 24–48 h', 'Privacidade LGPD/GDPR/DPDP', 'Avisos legais e DMCA'],
      'privacy-policy': ['Processamento 100% local no navegador', 'Sem contas nem armazenamento em servidor', 'Transparência Google AdSense', 'Conformidade GDPR, CCPA, DPDP e UU PDP'],
      'terms-and-conditions': ['Uso gratuito pessoal e comercial', 'Você mantém 100% dos direitos dos arquivos', 'Uso ético e legal', 'Serviço oferecido como está'],
      disclaimer: ['Precisão OCR depende da nitidez do arquivo', 'Não substitui orientação jurídica', 'Velocidade conforme memória do dispositivo', 'Anúncios exibidos pelo Google AdSense'],
      'cookie-policy': ['Apenas armazenamento local essencial', 'Sem cookies próprios de rastreamento', 'Cookies de anúncios Google AdSense', 'Controle total nas configurações do navegador'],
    },
  },
  de: {
    badgePrefix: 'Offizielles Vertrauens- & Rechtszentrum',
    editionLabel: 'Ausgabe 2026 • Smart PDF Studio Group',
    englishNotice: 'Deutsche Übersicht oben; der vollständige rechtliche Wortlaut folgt unten auf Englisch als maßgebliche Fassung.',
    highlights: {
      about: ['80 lokale PDF- & Bild-Tools im Browser', 'Keine Server-Uploads', 'Kostenlos & ohne Registrierung', '11 Sprachen unterstützt'],
      contact: ['Offizielle E-Mail: smartpdfstudio2026@gmail.com', 'Technischer Support in 24–48 Std.', 'DSGVO-, DPDP- & UU-PDP-Anfragen', 'DMCA- & Rechtshinweise'],
      'privacy-policy': ['100 % lokale Verarbeitung im Browser', 'Keine Konten, keine Dateispeicherung', 'Google-AdSense-Transparenz', 'DSGVO-, CCPA-, DPDP- & UU-PDP-konform'],
      'terms-and-conditions': ['Kostenlose private & geschäftliche Nutzung', 'Volle Eigentumsrechte verbleiben bei Ihnen', 'Zulässige Nutzung erforderlich', 'Bereitstellung ohne Gewähr'],
      disclaimer: ['OCR-Genauigkeit hängt von der Vorlage ab', 'Keine Rechts- oder Steuerberatung', 'Leistung abhängig vom Gerätespeicher', 'Anzeigen über Google AdSense'],
      'cookie-policy': ['Nur essenzieller lokaler Browserspeicher', 'Keine eigenen Tracking-Cookies', 'Google-AdSense-Werbecookies', 'Jederzeit im Browser löschbar'],
    },
  },
  fr: {
    badgePrefix: 'Centre Officiel de Confiance et Mentions Légales',
    editionLabel: 'Édition 2026 • Smart PDF Studio Group',
    englishNotice: 'Résumé en français ci-dessus ; le texte juridique intégral officiel figure ci-dessous en anglais.',
    highlights: {
      about: ['80 outils PDF et image 100 % locaux', 'Aucun envoi vers des serveurs', 'Gratuit et sans inscription', '11 langues prises en charge'],
      contact: ['Email officiel : smartpdfstudio2026@gmail.com', 'Support technique sous 24–48 h', 'Demandes RGPD / DPDP / UU PDP', 'Notifications légales et DMCA'],
      'privacy-policy': ['Traitement 100 % local dans le navigateur', 'Aucun compte ni stockage serveur', 'Transparence Google AdSense', 'Conformité RGPD, CCPA, DPDP & UU PDP'],
      'terms-and-conditions': ['Gratuit pour usage personnel et pro', 'Vous conservez 100 % des droits', 'Utilisation conforme aux lois', 'Service fourni tel quel'],
      disclaimer: ['La précision OCR dépend de la qualité source', 'Aucun conseil juridique ou fiscal', 'Performance liée à la mémoire locale', 'Publicités gérées par Google AdSense'],
      'cookie-policy': ['Stockage local essentiel uniquement', 'Aucun cookie de suivi interne', 'Cookies publicitaires Google AdSense', 'Contrôle complet via votre navigateur'],
    },
  },
  ru: {
    badgePrefix: 'Официальный правовой центр и доверие',
    editionLabel: 'Издание 2026 • Smart PDF Studio Group',
    englishNotice: 'Краткое описание на русском выше; полный официальный текст документа приведён ниже на английском языке.',
    highlights: {
      about: ['80 локальных инструментов PDF и фото', 'Без загрузки файлов на сервер', 'Бесплатно и без регистрации', 'Поддержка 11 языков'],
      contact: ['Почта: smartpdfstudio2026@gmail.com', 'Техподдержка за 24–48 часов', 'Запросы по конфиденциальности', 'Юридические уведомления и DMCA'],
      'privacy-policy': ['100% локальная обработка в браузере', 'Без аккаунтов и хранения файлов', 'Прозрачность Google AdSense', 'Соответствие GDPR, CCPA, DPDP и UU PDP'],
      'terms-and-conditions': ['Бесплатно для личных и рабочих задач', 'Все права на файлы остаются у вас', 'Только законное использование', 'Сервис предоставляется «как есть»'],
      disclaimer: ['Точность OCR зависит от качества исходника', 'Не является юридической консультацией', 'Скорость зависит от памяти устройства', 'Реклама предоставляется Google AdSense'],
      'cookie-policy': ['Только локальные настройки темы и языка', 'Собственных трекинг-cookie нет', 'Рекламные cookie Google AdSense', 'Полное управление в настройках браузера'],
    },
  },
  ar: {
    badgePrefix: 'مركز الثقة والسياسات القانونية الرسمي',
    editionLabel: 'إصدار 2026 • Smart PDF Studio Group',
    englishNotice: 'الملخص بالعربية أعلاه؛ النص القانوني التفصيلي الرسمي متاح أدناه باللغة الإنجليزية.',
    highlights: {
      about: ['80 أداة PDF وصور محلية 100%', 'بدون رفع أي ملفات للخوادم', 'مجاني بالكامل بدون تسجيل', 'دعم 11 لغة عالمية'],
      contact: ['البريد الرسمي: smartpdfstudio2026@gmail.com', 'رد الدعم الفني خلال 24–48 ساعة', 'طلبات الخصوصية وحذف البيانات', 'إشعارات حقوق النشر وDMCA'],
      'privacy-policy': ['معالجة محلية 100% داخل المتصفح', 'بدون حسابات أو تخزين خوادم', 'شفافية إعلانات Google AdSense', 'التزام بمعايير الخصوصية الدولية'],
      'terms-and-conditions': ['مجاني للاستخدام الشخصي والتجاري', 'تحتفظ بملكية ملفاتك بالكامل', 'الاستخدام القانوني المسؤول', 'الخدمة متاحة كما هي'],
      disclaimer: ['دقة OCR تعتمد على وضوح الملف الأصلي', 'لا يُعد استشارة قانونية أو مالية', 'الأداء يعتمد على ذاكرة جهازك', 'الإعلانات تُدار عبر Google AdSense'],
      'cookie-policy': ['تخزين محلي أساسي للتفضيلات فقط', 'لا نضع ملفات تتبع خاصة بنا', 'ملفات ارتباط إعلانات Google AdSense', 'تحكم كامل عبر إعدادات المتصفح'],
    },
  },
  zh: {
    badgePrefix: '官方信任与法律中心',
    editionLabel: '2026 版 • Smart PDF Studio Group',
    englishNotice: '上方为中文摘要；完整正式法律条款正文见下方英文原文。',
    highlights: {
      about: ['80 款工具 100% 浏览器本地运行', '零服务器文件上传', '免费且无需注册登录', '支持 11 种全球语言'],
      contact: ['官方邮箱：smartpdfstudio2026@gmail.com', '24–48 小时内技术支持响应', '隐私权与数据删除请求', '版权与 DMCA 通知'],
      'privacy-policy': ['100% 本地处理、绝不上传文件', '无用户账号或云端档案存储', 'Google AdSense 广告 Cookie 透明披露', '符合 GDPR、CCPA、DPDP 与 UU PDP 原则'],
      'terms-and-conditions': ['个人与商业用途均可免费使用', '文档版权完全归用户所有', '请遵守合法合规使用规范', '服务按“现状”免费提供'],
      disclaimer: ['OCR 准确率取决于原图清晰度', '不构成法律、税务或专业建议', '超大文件速度取决于设备内存', '广告由 Google AdSense 提供'],
      'cookie-policy': ['仅在本地保存主题与语言偏好', '本站不设置自有追踪 Cookie', 'Google AdSense 可能使用广告 Cookie', '可随时在浏览器设置中清除'],
    },
  },
  ja: {
    badgePrefix: '公式トラスト＆法務センター',
    editionLabel: '2026年版 • Smart PDF Studio Group',
    englishNotice: '上部は日本語の要約です。詳細な公式法務条項は下記の英語原文をご確認ください。',
    highlights: {
      about: ['80個のPDF・画像ツールが100%ローカル動作', 'サーバーへのファイル送信ゼロ', '登録不要で完全無料', '日本語を含む11言語に対応'],
      contact: ['公式メール: smartpdfstudio2026@gmail.com', '技術サポート 24〜48時間以内に対応', 'プライバシー権利リクエスト対応', '著作権・DMCA 窓口'],
      'privacy-policy': ['ブラウザ内100%ローカル処理', 'アカウント登録・サーバー保存なし', 'Google AdSense Cookie の透明性', '各国プライバシー法令に準拠'],
      'terms-and-conditions': ['個人・商用ともに無料利用可能', 'ファイルの権利は100%ユーザーに帰属', '適法な範囲でのご利用をお願いします', '現状有姿で無料提供されます'],
      disclaimer: ['OCR精度は元画像の鮮明さに依存します', '法的・税務上の助言ではありません', '処理速度は端末メモリに依存します', '広告は Google AdSense により配信されます'],
      'cookie-policy': ['テーマ・言語設定のローカル保存のみ', '独自の追跡 Cookie は使用しません', 'Google AdSense の広告 Cookie を利用する場合があります', 'ブラウザ設定からいつでも削除可能'],
    },
  },
};

export function resolveLocalizedSitePage(
  baseDoc: SitePageDocument,
  lang: SupportedLanguage
): SitePageDocument {
  const localizedMeta = getLocalizedSitePageMeta(baseDoc.id, lang);
  if (lang === 'en') return baseDoc;

  if (lang === 'hi') {
    const hiOverride = HI_PAGES[baseDoc.id];
    return {
      ...baseDoc,
      navLabel: localizedMeta.navLabel,
      title: localizedMeta.title,
      subtitle: localizedMeta.subtitle,
      metaTitle: localizedMeta.metaTitle,
      metaDescription: localizedMeta.metaDescription,
      badge: hiOverride.badge,
      edition: hiOverride.edition,
      highlights: hiOverride.highlights,
      sections: hiOverride.sections || baseDoc.sections,
      faqs: hiOverride.faqs || baseDoc.faqs,
    };
  }

  if (lang === 'id') {
    const idOverride = ID_PAGES[baseDoc.id];
    return {
      ...baseDoc,
      navLabel: localizedMeta.navLabel,
      title: localizedMeta.title,
      subtitle: localizedMeta.subtitle,
      metaTitle: localizedMeta.metaTitle,
      metaDescription: localizedMeta.metaDescription,
      badge: idOverride.badge,
      edition: idOverride.edition,
      highlights: idOverride.highlights,
      sections: idOverride.sections || baseDoc.sections,
      faqs: idOverride.faqs || baseDoc.faqs,
    };
  }

  const compact = COMPACT_EXEC_NOTES[lang];
  if (!compact) return baseDoc;

  return {
    ...baseDoc,
    navLabel: localizedMeta.navLabel,
    title: localizedMeta.title,
    subtitle: localizedMeta.subtitle,
    metaTitle: localizedMeta.metaTitle,
    metaDescription: localizedMeta.metaDescription,
    badge: compact.badgePrefix,
    edition: compact.editionLabel,
    highlights: compact.highlights[baseDoc.id] || baseDoc.highlights,
    sections: [
      {
        id: `${baseDoc.id}-summary`,
        title: localizedMeta.title,
        paragraphs: [localizedMeta.subtitle, compact.englishNotice],
      },
      ...baseDoc.sections,
    ],
  };
}
