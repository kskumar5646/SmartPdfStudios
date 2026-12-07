import { SupportedLanguage, ToolDefinition } from '../types';

export interface ToolFaqItem {
  question: string;
  answer: string;
}

export interface ToolEditorialContent {
  summary?: string;
  faqs: ToolFaqItem[];
}

interface BilingualToolFaqEntry {
  en: ToolEditorialContent;
  hi: ToolEditorialContent;
}

/**
 * High-intent, accurate, tool-specific overviews and FAQs for the most popular tools.
 * Every statement reflects actual local browser processing behavior with zero exaggerated claims.
 */
const POPULAR_TOOL_FAQS: Record<string, BilingualToolFaqEntry> = {
  'merge-pdf': {
    en: {
      summary:
        'Combine multiple PDF documents, scanned marksheets, bills, or reports into one organized PDF file directly inside your browser without uploading private files.',
      faqs: [
        {
          question: 'Can I rearrange the order of PDF files before merging?',
          answer:
            'Yes. After adding your PDF files, use the reorder controls in the file list to move documents up or down so chapters, cover pages, and certificates appear in the exact sequence you want.',
        },
        {
          question: 'Does Merge PDF support large files or many PDFs at once?',
          answer:
            'Yes. You can merge multiple PDF files in a single batch, and large PDF merges use streaming local disk processing to keep browser memory stable on both laptops and mobile devices.',
        },
        {
          question: 'Will merging PDFs reduce text sharpness or add a watermark?',
          answer:
            'No. Pages are copied structurally without re-compressing vector text, and Smart PDF Studio never adds watermarks or branding to your merged file.',
        },
        {
          question: 'Are my merged PDF files uploaded to any external server?',
          answer:
            'No. All merging happens 100% locally inside your web browser. Your documents remain strictly on your device.',
        },
      ],
    },
    hi: {
      summary:
        'कई PDF डॉक्यूमेंट्स, मार्कशीट, बिल या रिपोर्ट्स को बिना किसी सर्वर पर अपलोड किए सीधे अपने ब्राउज़र में एक व्यवस्थित PDF फ़ाइल में जोड़ें।',
      faqs: [
        {
          question: 'क्या PDF मर्ज करने से पहले फ़ाइलों का क्रम बदला जा सकता है?',
          answer:
            'हाँ। फ़ाइलें चुनने के बाद आप फ़ाइल लिस्ट में ऊपर-नीचे के बटन से उनका क्रम सेट कर सकते हैं ताकि कवर पेज और सभी दस्तावेज़ सही क्रम में रहें।',
        },
        {
          question: 'क्या इसमें बड़ी PDF फ़ाइलें या कई फ़ाइलें एक साथ जुड़ सकती हैं?',
          answer:
            'हाँ। आप एक साथ कई PDF फ़ाइलें जोड़ सकते हैं और बड़ी फ़ाइलों के लिए लोकल स्ट्रीमिंग प्रोसेसिंग इस्तेमाल होती है जिससे मोबाइल और लैपटॉप दोनों पर काम सुचारु चलता है।',
        },
        {
          question: 'क्या PDF जोड़ने पर क्वालिटी कम होती है या वॉटरमार्क लगता है?',
          answer:
            'नहीं। पेज अपनी मूल टेक्स्ट स्पष्टता के साथ जुड़ते हैं और Smart PDF Studio आपकी आउटपुट PDF पर कोई वॉटरमार्क नहीं लगाता।',
        },
        {
          question: 'क्या मेरी PDF फ़ाइलें किसी सर्वर पर अपलोड होती हैं?',
          answer:
            'नहीं। पूरी प्रोसेसिंग 100% आपके ब्राउज़र में लोकल स्तर पर होती है—आपकी फ़ाइलें कभी आपके डिवाइस से बाहर नहीं जातीं।',
        },
      ],
    },
  },
  'compress-pdf': {
    en: {
      summary:
        'Shrink PDF file size for government portals, job applications, email attachments, or WhatsApp sharing using Smart Auto, Vector Lossless, or exact Target KB/MB mode.',
      faqs: [
        {
          question: 'How do I compress a PDF to an exact size like 100 KB, 200 KB, or 1 MB?',
          answer:
            'Select the "Target File Size (KB/MB)" mode, enter your required limit, and click Compress PDF. The engine automatically tunes quality to bring the document under your target limit.',
        },
        {
          question: 'Which compression mode keeps text sharp without blurring?',
          answer:
            'Choose Vector Lossless or Smart Auto when your PDF contains crisp digital text, forms, or tables. Use Image Shrink or Target Size when your PDF consists mainly of scanned photos.',
        },
        {
          question: 'Can I compress multiple PDF files together?',
          answer:
            'Yes. Upload multiple PDFs at once and Smart PDF Studio processes them in sequence and packages the compressed results into a convenient ZIP download.',
        },
        {
          question: 'Is my PDF safe when compressing Aadhaar, PAN, or bank statements?',
          answer:
            'Yes. Compression runs entirely inside your browser without uploading files to any server, making it safe for sensitive personal and financial documents.',
        },
      ],
    },
    hi: {
      summary:
        'सरकारी पोर्टल, नौकरी के फ़ॉर्म, ईमेल या व्हाट्सऐप के लिए अपनी PDF फ़ाइल का साइज स्मार्ट ऑटो, लॉसलेस या तय KB/MB टारगेट मोड से आसानी से कम करें।',
      faqs: [
        {
          question: 'PDF को ठीक 100 KB, 200 KB या 1 MB के अंदर कैसे लाएं?',
          answer:
            'Compression Mode में "Target File Size (KB/MB)" चुनें, अपना मनचाहा साइज डालें और Compress PDF पर क्लिक करें। टूल अपने-आप क्वालिटी एडजस्ट करके फ़ाइल को तय सीमा के अंदर फिट कर देगा।',
        },
        {
          question: 'टेक्स्ट बिना धुंधला किए PDF साइज कैसे कम करें?',
          answer:
            'अगर आपकी PDF में डिजिटल टेक्स्ट या टेबल हैं, तो Vector Lossless या Smart Auto मोड चुनें। स्कैन की हुई फ़ोटो वाली PDF के लिए Target Size या Image Shrink मोड बेहतर रहता है।',
        },
        {
          question: 'क्या एक साथ कई PDF फ़ाइलें कंप्रेस की जा सकती हैं?',
          answer:
            'हाँ। एक से अधिक PDF चुनने पर टूल उन्हें क्रम से कंप्रेस करके एक ZIP फ़ाइल में डाउनलोड के लिए तैयार कर देता है।',
        },
        {
          question: 'क्या आधार, पैन या बैंक स्टेटमेंट जैसी निजी PDF कंप्रेस करना सुरक्षित है?',
          answer:
            'जी हाँ। पूरी प्रोसेसिंग आपके ब्राउज़र के अंदर लोकल रूप से होती है और कोई भी फ़ाइल किसी बाहरी सर्वर पर अपलोड नहीं होती।',
        },
      ],
    },
  },
  'split-pdf': {
    en: {
      summary:
        'Extract specific page ranges, split every page into individual PDFs, or separate chapters from a large PDF document with instant browser download.',
      faqs: [
        {
          question: 'How do I extract only specific pages like pages 1–3 and 7?',
          answer:
            'Upload your PDF, pick the Custom Page Range mode, enter ranges such as "1-3, 7", and click Split PDF to download only the pages you need.',
        },
        {
          question: 'Can I split every page of a PDF into separate single-page PDFs?',
          answer:
            'Yes. Choose the split-every-page option and Smart PDF Studio will package each extracted page as its own PDF inside a single ZIP archive.',
        },
        {
          question: 'Does splitting a PDF change the original page quality or orientation?',
          answer:
            'No. Split PDF extracts original PDF pages directly without rasterizing text or altering page layout.',
        },
        {
          question: 'Does Split PDF work on mobile phones without installing an app?',
          answer:
            'Yes. It runs smoothly on Chrome, Safari, Firefox, and Edge across Android, iOS, Windows, and macOS.',
        },
      ],
    },
    hi: {
      summary:
        'बड़ी PDF फ़ाइल से चुने हुए पेज निकालें, हर पेज को अलग PDF बनाएं या अध्यायों को अलग-अलग हिस्सों में तुरंत बाँटें।',
      faqs: [
        {
          question: 'PDF से केवल कुछ चुने हुए पेज (जैसे 1–3 और 7) कैसे निकालें?',
          answer:
            'PDF अपलोड करने के बाद Custom Page Range चुनें, उसमें "1-3, 7" जैसी रेंज लिखें और Split PDF दबाएं—सिर्फ़ चुने हुए पेज की नई PDF मिल जाएगी।',
        },
        {
          question: 'क्या हर पेज को अलग-अलग PDF फ़ाइल में बदला जा सकता है?',
          answer:
            'हाँ। हर पेज को अलग करने का विकल्प चुनने पर सभी पेज अलग PDF बनकर एक ZIP फ़ाइल में डाउनलोड हो जाते हैं।',
        },
        {
          question: 'क्या पेज अलग करने से PDF की क्वालिटी पर असर पड़ता है?',
          answer:
            'नहीं। पेज सीधे मूल फ़ाइल से कॉपी होते हैं, इसलिए टेक्स्ट और फ़ॉर्मेटिंग बिल्कुल पहले जैसी साफ रहती है।',
        },
        {
          question: 'क्या यह टूल मोबाइल फोन पर बिना किसी ऐप के चलता है?',
          answer:
            'हाँ। यह Android, iOS, लैपटॉप और डेस्कटॉप के सभी आधुनिक ब्राउज़र में सीधे काम करता है।',
        },
      ],
    },
  },
  'image-compressor': {
    en: {
      summary:
        'Compress JPG, PNG, and WEBP photos to exact portal sizes like 20 KB, 50 KB, or 100 KB while preserving sharp edges on faces, signatures, and documents.',
      faqs: [
        {
          question: 'How do I reduce a passport photo or signature to 20 KB or 50 KB?',
          answer:
            'Switch to "By Target Size (KB)", select a quick preset such as 20 KB or 50 KB (or type a custom KB), keep Sharp Photo enabled, and click Compress Image.',
        },
        {
          question: 'Which output format gives the clearest image at very small KB sizes?',
          answer:
            'JPG and WEBP produce the sharpest results under 50 KB for photographs, while PNG works best for transparent logos and flat graphics.',
        },
        {
          question: 'Can I compress multiple photos in one go?',
          answer:
            'Yes. Select or drop multiple images together—the tool compresses the entire batch and lets you download files individually or together in a ZIP.',
        },
        {
          question: 'Are my photos uploaded to any cloud server?',
          answer:
            'No. Image compression happens locally on your device using browser canvas processing, with zero external uploads.',
        },
      ],
    },
    hi: {
      summary:
        'सरकारी या ऑनलाइन फ़ॉर्म के लिए JPG, PNG और WEBP फ़ोटो व सिग्नेचर का साइज 20 KB, 50 KB या 100 KB तक कम करें—चेहरे और टेक्स्ट को साफ रखते हुए।',
      faqs: [
        {
          question: 'पासपोर्ट फ़ोटो या सिग्नेचर को 20 KB या 50 KB में कैसे बनाएं?',
          answer:
            '"By Target Size (KB)" मोड चुनें, 20 KB या 50 KB प्रीसेट (या कस्टम KB) डालें, Sharp Photo ऑन रखें और Compress Image पर क्लिक करें।',
        },
        {
          question: 'कम KB साइज में सबसे साफ फ़ोटो किस फ़ॉर्मेट में मिलती है?',
          answer:
            'फ़ोटो और डॉक्यूमेंट के लिए JPG या WEBP सबसे कम साइज में साफ क्वालिटी देते हैं, जबकि ट्रांसपेरेंट लोगो के लिए PNG बेहतर रहता है।',
        },
        {
          question: 'क्या एक साथ कई फ़ोटो कंप्रेस की जा सकती हैं?',
          answer:
            'हाँ। आप एक साथ कई इमेज चुन सकते हैं और उन्हें अलग-अलग या एक ZIP फ़ाइल में डाउनलोड कर सकते हैं।',
        },
        {
          question: 'क्या मेरी निजी फ़ोटो किसी सर्वर पर सेव होती हैं?',
          answer:
            'नहीं। इमेज प्रोसेसिंग पूरी तरह आपके डिवाइस के ब्राउज़र में होती है और कहीं अपलोड नहीं होती।',
        },
      ],
    },
  },
  'pdf-to-word': {
    en: {
      summary:
        'Convert PDF files into editable Microsoft Word (.docx) documents directly in your browser so you can update paragraphs, headings, and tables effortlessly.',
      faqs: [
        {
          question: 'Can I edit the converted .docx file in Microsoft Word and Google Docs?',
          answer:
            'Yes. The generated file uses the standard OpenXML .docx format and opens cleanly in Microsoft Word, Google Docs, and LibreOffice Writer.',
        },
        {
          question: 'What if my PDF is a scanned photo instead of selectable text?',
          answer:
            'If the PDF only contains scanned page images, run the OCR PDF tool first to recognize the text, or convert using image-preserving mode.',
        },
        {
          question: 'Does PDF to Word work with large PDFs?',
          answer:
            'Yes. The converter processes pages incrementally in your browser so multi-page reports and large files convert reliably without uploading data.',
        },
        {
          question: 'Is there any daily limit or watermark on converted Word documents?',
          answer:
            'No. PDF to Word is completely free with no account registration, no watermarks, and no daily file limit.',
        },
      ],
    },
    hi: {
      summary:
        'अपनी PDF फ़ाइल को सीधे ब्राउज़र में एडिटेबल Microsoft Word (.docx) डॉक्यूमेंट में बदलें ताकि टेक्स्ट, हेडिंग और पैराग्राफ़ आसानी से एडिट हो सकें।',
      faqs: [
        {
          question: 'क्या बदली गई .docx फ़ाइल Microsoft Word और Google Docs में खुलेगी?',
          answer:
            'हाँ। आउटपुट स्टैंडर्ड .docx फ़ॉर्मेट में बनता है जो Microsoft Word, Google Docs और LibreOffice में आराम से खुलता और एडिट होता है।',
        },
        {
          question: 'अगर मेरी PDF स्कैन की हुई इमेज है तो क्या करें?',
          answer:
            'स्कैन की हुई PDF में टेक्स्ट चुनने योग्य नहीं होता—ऐसी फ़ाइलों से एडिटेबल टेक्स्ट निकालने के लिए पहले OCR PDF टूल का उपयोग करें।',
        },
        {
          question: 'क्या इसमें बड़ी और कई पेजों वाली PDF भी कन्वर्ट होती हैं?',
          answer:
            'हाँ। यह टूल पेजों को चरणबद्ध तरीके से आपके ब्राउज़र में प्रोसेस करता है ताकि बड़ी रिपोर्ट्स भी बिना सर्वर अपलोड के सुरक्षित रूप से बदल सकें।',
        },
        {
          question: 'क्या इस टूल में कोई डेली लिमिट या वॉटरमार्क है?',
          answer:
            'नहीं। यह पूरी तरह निःशुल्क है, इसमें किसी लॉगिन की ज़रूरत नहीं और कोई वॉटरमार्क नहीं जुड़ता।',
        },
      ],
    },
  },
  'word-to-pdf': {
    en: {
      summary:
        'Turn Word (.docx) files into clean, print-ready PDF documents directly in your browser so formatting stays consistent across every phone and computer.',
      faqs: [
        {
          question: 'Which Word file formats are supported?',
          answer:
            'Word to PDF supports modern .docx files (and compatible Word documents) exported from Microsoft Word, Google Docs, WPS Office, and LibreOffice.',
        },
        {
          question: 'Why convert a Word document to PDF before sharing or printing?',
          answer:
            'PDF locks page layout, margins, and typography so resumes, letters, and invoices look identical on every device without shifting lines.',
        },
        {
          question: 'Can I convert large Word documents with images?',
          answer:
            'Yes. Word to PDF uses streaming local processing to convert multi-page documents and embedded images reliably inside your browser.',
        },
        {
          question: 'Are my Word files kept private?',
          answer:
            'Yes. Conversion happens 100% locally in your browser—your resumes, agreements, and office documents are never uploaded.',
        },
      ],
    },
    hi: {
      summary:
        'अपनी Word (.docx) फ़ाइल को सीधे ब्राउज़र में साफ और प्रिंट-रेडी PDF में बदलें ताकि हर मोबाइल और कंप्यूटर पर लेआउट एक जैसा दिखे।',
      faqs: [
        {
          question: 'कौन से Word फ़ॉर्मेट इस टूल में सपोर्ट होते हैं?',
          answer:
            'यह टूल Microsoft Word, Google Docs, WPS और LibreOffice से बनी स्टैंडर्ड .docx फ़ाइलों को आसानी से PDF में बदलता है।',
        },
        {
          question: 'शेयर या प्रिंट करने से पहले Word को PDF में क्यों बदलना चाहिए?',
          answer:
            'PDF में पेज का लेआउट, मार्जिन और लाइनें लॉक हो जाती हैं, जिससे रेज़्यूमे, लेटर या इनवॉइस दूसरे डिवाइस पर बिगड़ते नहीं।',
        },
        {
          question: 'क्या बड़ी या इमेज वाली Word फ़ाइलें भी PDF बन सकती हैं?',
          answer:
            'हाँ। लोकल स्ट्रीमिंग इंजन की मदद से कई पेजों और इमेज वाली बड़ी Word फ़ाइलें भी स्थिर गति से PDF में बदल जाती हैं।',
        },
        {
          question: 'क्या मेरी Word फ़ाइलें सुरक्षित रहती हैं?',
          answer:
            'जी हाँ, कन्वर्ज़न 100% आपके ब्राउज़र में होता है—कोई भी दस्तावेज़ किसी सर्वर पर नहीं भेजा जाता।',
        },
      ],
    },
  },
  'pdf-to-excel': {
    en: {
      summary:
        'Extract tables, rows, and financial figures from PDF documents into editable Excel (.xlsx) or CSV spreadsheets right inside your browser.',
      faqs: [
        {
          question: 'What spreadsheet formats can I export from PDF to Excel?',
          answer:
            'You can export structured spreadsheets as .xlsx for Microsoft Excel and Google Sheets, or choose CSV/TSV for quick data import.',
        },
        {
          question: 'Can PDF to Excel process large statements or multi-hundred-page PDFs?',
          answer:
            'Yes. PDF to Excel uses disk-sliced local processing to handle large PDF documents smoothly up to 1 GB without crashing browser memory.',
        },
        {
          question: 'How does the tool detect table columns and rows?',
          answer:
            'It analyzes text coordinates on each PDF page to align rows and columns cleanly into spreadsheet cells.',
        },
        {
          question: 'Is it safe to convert bank statements or GST invoices here?',
          answer:
            'Yes. Because extraction runs 100% offline inside your browser tab, sensitive financial tables never leave your computer or phone.',
        },
      ],
    },
    hi: {
      summary:
        'PDF फ़ाइलों में मौजूद टेबल, रो और वित्तीय डेटा को सीधे अपने ब्राउज़र में एडिटेबल Excel (.xlsx) या CSV स्प्रेडशीट में निकालें।',
      faqs: [
        {
          question: 'PDF to Excel से किस फ़ॉर्मेट में फ़ाइल डाउनलोड होती है?',
          answer:
            'आप Microsoft Excel और Google Sheets के लिए .xlsx फ़ॉर्मेट या डेटा इम्पोर्ट के लिए CSV/TSV फ़ॉर्मेट में आउटपुट डाउनलोड कर सकते हैं।',
        },
        {
          question: 'क्या यह टूल बड़ी PDF फ़ाइलों या लंबे स्टेटमेंट्स को संभाल सकता है?',
          answer:
            'हाँ। यह डिस्क-स्लाइस्ड लोकल प्रोसेसिंग का उपयोग करता है जिससे 1 GB तक की बड़ी PDF फ़ाइलें भी ब्राउज़र क्रैश हुए बिना प्रोसेस हो जाती हैं।',
        },
        {
          question: 'क्या बैंक स्टेटमेंट या GST बिल कन्वर्ट करना सुरक्षित है?',
          answer:
            'जी हाँ। पूरी प्रक्रिया आपके डिवाइस के अंदर लोकल स्तर पर चलती है—आपका वित्तीय डेटा किसी सर्वर पर अपलोड नहीं होता।',
        },
      ],
    },
  },
  'excel-to-pdf': {
    en: {
      summary:
        'Convert Excel (.xlsx, .xls) and CSV spreadsheets into neatly paginated PDF reports with customizable page orientation and fit-to-page scaling.',
      faqs: [
        {
          question: 'Can I fit wide Excel sheets onto a single landscape PDF page?',
          answer:
            'Yes. Select Landscape orientation and fit-to-width scaling so wide columns stay together instead of splitting awkwardly across pages.',
        },
        {
          question: 'Are multiple worksheets inside an Excel workbook included?',
          answer:
            'Yes. You can convert the entire workbook or selected sheets into clean PDF pages with clear headings and gridlines.',
        },
        {
          question: 'Does Excel to PDF work with CSV spreadsheets too?',
          answer:
            'Yes. Both Excel workbooks (.xlsx / .xls) and comma-separated (.csv) files convert smoothly to PDF.',
        },
      ],
    },
    hi: {
      summary:
        'Excel (.xlsx, .xls) और CSV स्प्रेडशीट को सही पेज ओरिएंटेशन और फिट-टू-पेज स्केलिंग के साथ साफ PDF रिपोर्ट में बदलें।',
      faqs: [
        {
          question: 'क्या ज़्यादा कॉलम वाली Excel शीट को एक ही पेज की चौड़ाई में फिट किया जा सकता है?',
          answer:
            'हाँ। Landscape ओरिएंटेशन और Fit-to-Page विकल्प चुनने से चौड़े कॉलम एक ही पेज पर साफ-सुथरे दिखाई देते हैं।',
        },
        {
          question: 'क्या एक Excel फ़ाइल की सभी शीट्स PDF में शामिल होती हैं?',
          answer:
            'हाँ। आप पूरी वर्कबुक या चुनी हुई शीट्स को स्पष्ट ग्रिडलाइन के साथ PDF में बदल सकते हैं।',
        },
        {
          question: 'क्या यह टूल CSV फ़ाइलों को भी PDF में बदलता है?',
          answer:
            'हाँ, आप Excel (.xlsx / .xls) के साथ-साथ CSV फ़ाइलों को भी PDF में कन्वर्ट कर सकते हैं।',
        },
      ],
    },
  },
  'pdf-to-powerpoint': {
    en: {
      summary:
        'Convert PDF decks and lecture notes into PowerPoint (.pptx) presentations ready to edit and present in Microsoft PowerPoint or Google Slides.',
      faqs: [
        {
          question: 'Does each PDF page become its own PowerPoint slide?',
          answer:
            'Yes. Each selected PDF page is converted into a properly proportioned slide inside a standard .pptx presentation file.',
        },
        {
          question: 'Can PDF to PowerPoint handle large slide decks?',
          answer:
            'Yes. Large PDFs up to 1 GB are processed in disk-sliced chunks locally so slides export cleanly without running out of browser RAM.',
        },
        {
          question: 'Will the exported .pptx open in Google Slides and Keynote?',
          answer:
            'Yes. The standard .pptx output opens directly in Microsoft PowerPoint, Google Slides, LibreOffice Impress, and Apple Keynote.',
        },
      ],
    },
    hi: {
      summary:
        'PDF प्रेजेंटेशन और लेक्चर नोट्स को PowerPoint (.pptx) स्लाइड्स में बदलें ताकि आप उन्हें PowerPoint या Google Slides में आसानी से चला और एडिट कर सकें।',
      faqs: [
        {
          question: 'क्या PDF का हर पेज एक अलग PowerPoint स्लाइड बनता है?',
          answer:
            'हाँ। PDF का प्रत्येक चुना हुआ पेज सही अनुपात के साथ .pptx फ़ाइल में एक अलग स्लाइड के रूप में तैयार होता है।',
        },
        {
          question: 'क्या बड़ी PDF प्रेजेंटेशन भी इसमें कन्वर्ट हो जाती हैं?',
          answer:
            'हाँ। 1 GB तक की बड़ी PDF फ़ाइलें लोकल डिस्क-स्लाइस्ड प्रोसेसिंग से बिना ब्राउज़र हैंग हुए सुरक्षित रूप से .pptx में बदलती हैं।',
        },
        {
          question: 'क्या यह .pptx फ़ाइल Google Slides और PowerPoint दोनों में खुलेगी?',
          answer:
            'जी हाँ, स्टैंडर्ड .pptx फ़ॉर्मेट Microsoft PowerPoint, Google Slides और LibreOffice Impress सभी में सीधे खुलता है।',
        },
      ],
    },
  },
  'powerpoint-to-pdf': {
    en: {
      summary:
        'Convert PowerPoint (.pptx) presentations into universally readable, print-ready PDF documents with preserved slide layout and zero server uploads.',
      faqs: [
        {
          question: 'Why convert PowerPoint slides to PDF?',
          answer:
            'Converting .pptx to PDF preserves slide spacing, images, and charts so anyone can view or print your presentation without needing PowerPoint installed.',
        },
        {
          question: 'Can PowerPoint to PDF handle large media-heavy presentations?',
          answer:
            'Yes. It uses streaming local disk-sliced processing capable of handling large .pptx files up to 1 GB right inside your browser.',
        },
        {
          question: 'Does conversion add any watermark or branding to my slides?',
          answer:
            'No. Your exported PDF contains only your presentation slides with zero watermarks.',
        },
      ],
    },
    hi: {
      summary:
        'PowerPoint (.pptx) प्रेजेंटेशन को प्रिंट और शेयरिंग के लिए तैयार PDF में बदलें ताकि हर डिवाइस पर स्लाइड्स बिना लेआउट बिगड़े खुलें।',
      faqs: [
        {
          question: 'PowerPoint स्लाइड्स को PDF में बदलने का क्या फायदा है?',
          answer:
            'PDF में बदलने से स्लाइड का टेक्स्ट, चार्ट और इमेज पोज़िशन लॉक हो जाती हैं और बिना PowerPoint ऐप के भी कोई भी उन्हें मोबाइल या कंप्यूटर पर देख सकता है।',
        },
        {
          question: 'क्या बड़ी या ज़्यादा इमेज वाली .pptx फ़ाइलें भी PDF बन सकती हैं?',
          answer:
            'हाँ। लोकल डिस्क-स्लाइस्ड इंजन की मदद से 1 GB तक की बड़ी प्रेजेंटेशन फ़ाइलें भी स्थिर गति से PDF में कन्वर्ट होती हैं।',
        },
        {
          question: 'क्या आउटपुट PDF में कोई वॉटरमार्क लगता है?',
          answer:
            'नहीं। आपकी स्लाइड्स पूरी तरह साफ और बिना किसी वॉटरमार्क के डाउनलोड होती हैं।',
        },
      ],
    },
  },
  'jpg-to-pdf': {
    en: {
      summary:
        'Combine JPG, PNG, WEBP, GIF, or mobile camera photos into a single A4, Letter, or auto-sized PDF document with margin and page-order controls.',
      faqs: [
        {
          question: 'Can I combine multiple photos into one PDF in a specific order?',
          answer:
            'Yes. Add as many images as you need, reorder them before converting, and generate one clean multi-page PDF file.',
        },
        {
          question: 'Which image formats are accepted besides JPG?',
          answer:
            'You can convert JPG, JPEG, PNG, WEBP, BMP, GIF, and SVG images into PDF seamlessly.',
        },
        {
          question: 'Can I choose A4 page size and margins for printing?',
          answer:
            'Yes. Pick A4, US Letter, or Fit-to-Image size along with portrait/landscape orientation and custom margins before creating the PDF.',
        },
      ],
    },
    hi: {
      summary:
        'JPG, PNG, WEBP या मोबाइल से खींची गई डॉक्यूमेंट फ़ोटो को मनचाहे क्रम, मार्जिन और A4 या ऑरिजिनल साइज में एक ही PDF में जोड़ें।',
      faqs: [
        {
          question: 'क्या कई फ़ोटो को सही क्रम में लगाकर एक PDF बनाया जा सकता है?',
          answer:
            'हाँ। आप जितनी चाहें उतनी इमेज चुनकर उनका क्रम ऊपर-नीचे सेट कर सकते हैं और एक सिंगल मल्टी-पेज PDF डाउनलोड कर सकते हैं।',
        },
        {
          question: 'JPG के अलावा और कौन से इमेज फ़ॉर्मेट इसमें चलते हैं?',
          answer:
            'JPG/JPEG के अलावा PNG, WEBP, BMP, GIF और SVG इमेज भी आसानी से PDF में बदल जाती हैं।',
        },
        {
          question: 'क्या प्रिंट के लिए A4 पेज साइज और मार्जिन सेट कर सकते हैं?',
          answer:
            'हाँ। PDF बनाने से पहले आप A4, Letter या Fit-to-Image साइज तथा Portrait/Landscape ओरिएंटेशन चुन सकते हैं।',
        },
      ],
    },
  },
  'pdf-to-jpg': {
    en: {
      summary:
        'Render PDF pages as crisp, high-resolution JPG images with adjustable DPI quality, selective page ranges, individual gallery previews, and one-click ZIP download.',
      faqs: [
        {
          question: 'What DPI should I choose for crisp text and printable images?',
          answer:
            'Choose 150 DPI for fast web or WhatsApp sharing, and 200–300 DPI when you need crisp text for printing or form uploads.',
        },
        {
          question: 'Can I download just one page instead of the whole PDF?',
          answer:
            'Yes. Either enter a custom page range before converting or click Download on any single page inside the preview gallery.',
        },
        {
          question: 'How do I save all converted pages at once?',
          answer:
            'Click the Download All (ZIP) button to save every converted JPG page neatly inside a single ZIP archive.',
        },
      ],
    },
    hi: {
      summary:
        'PDF के सभी या चुने हुए पेजों को साफ हाई-रिज़ॉल्यूशन JPG इमेज में बदलें—प्रीव्यू गैलरी से एक-एक पेज या एक क्लिक में पूरी ZIP डाउनलोड करें।',
      faqs: [
        {
          question: 'साफ टेक्स्ट और प्रिंट के लिए कितना DPI चुनना चाहिए?',
          answer:
            'व्हाट्सऐप या ऑनलाइन शेयरिंग के लिए 150 DPI बढ़िया है, जबकि प्रिंट या बारीक टेक्स्ट के लिए 200 से 300 DPI सबसे साफ रिजल्ट देता है।',
        },
        {
          question: 'क्या पूरे PDF के बजाय केवल एक-दो पेज ही JPG में निकाले जा सकते हैं?',
          answer:
            'हाँ। आप पहले से पेज रेंज डाल सकते हैं या प्रीव्यू गैलरी में जिस पेज को चाहें उसे अलग से डाउनलोड कर सकते हैं।',
        },
        {
          question: 'सभी पेजों को एक साथ कैसे डाउनलोड करें?',
          answer:
            'कन्वर्ज़न पूरा होने के बाद "Download All (ZIP)" बटन पर क्लिक करें—सभी JPG इमेज एक ही ZIP फ़ाइल में सेव हो जाएंगी।',
        },
      ],
    },
  },
  'sign-pdf': {
    en: {
      summary:
        'Draw, type, or upload a transparent handwritten signature and place it accurately on any page of your PDF contract, form, or approval letter.',
      faqs: [
        {
          question: 'How can I create my signature inside Sign PDF?',
          answer:
            'You can draw smoothly with a mouse or touchscreen finger, type your name in signature styles, or upload an image of your handwritten signature.',
        },
        {
          question: 'Can I place signatures on multiple pages or add date stamps?',
          answer:
            'Yes. Navigate to any page of your PDF, drag and resize the signature freely, and add text or date fields wherever needed.',
        },
        {
          question: 'Is my signed PDF stored anywhere online?',
          answer:
            'Never. Your signature and signed PDF are generated strictly inside your browser and downloaded directly to your device.',
        },
      ],
    },
    hi: {
      summary:
        'माउस, टचस्क्रीन या इमेज अपलोड करके अपना सिग्नेचर बनाएं और किसी भी PDF फ़ॉर्म, एग्रीमेंट या आवेदन पत्र के सही पेज पर लगाकर तुरंत डाउनलोड करें।',
      faqs: [
        {
          question: 'Sign PDF में अपना सिग्नेचर कैसे बनाया जा सकता है?',
          answer:
            'आप स्क्रीन पर उंगली या माउस से साइन ड्रॉ कर सकते हैं, नाम टाइप करके सिग्नेचर स्टाइल चुन सकते हैं या अपने हस्ताक्षर की फ़ोटो अपलोड कर सकते हैं।',
        },
        {
          question: 'क्या एक से अधिक पेजों पर साइन या तारीख जोड़ी जा सकती है?',
          answer:
            'हाँ। आप PDF के किसी भी पेज पर जाकर सिग्नेचर को ड्रैग व रीसाइज़ कर सकते हैं और ज़रूरत के अनुसार तारीख या टेक्स्ट जोड़ सकते हैं।',
        },
        {
          question: 'क्या मेरा सिग्नेचर या साइन की हुई PDF कहीं ऑनलाइन सेव होती है?',
          answer:
            'बिल्कुल नहीं। सिग्नेचर और फ़ाइनल PDF पूरी तरह आपके ब्राउज़र में बनती है और सीधे आपके डिवाइस पर डाउनलोड होती है।',
        },
      ],
    },
  },
  'ocr-pdf': {
    en: {
      summary:
        'Recognize printed text from scanned PDF documents inside your browser to create searchable PDFs or extract clean copyable text.',
      faqs: [
        {
          question: 'Which languages can OCR PDF recognize?',
          answer:
            'OCR PDF supports English, Hindi, and multiple international languages so you can extract text accurately from scanned documents.',
        },
        {
          question: 'How do I get the highest OCR accuracy on scanned pages?',
          answer:
            'Use clear, upright scans with good contrast and select the matching document language before starting recognition.',
        },
        {
          question: 'Does OCR PDF send my scanned documents to an external server?',
          answer:
            'No. Optical Character Recognition runs locally inside your browser using client-side OCR engines.',
        },
      ],
    },
    hi: {
      summary:
        'स्कैन की हुई PDF फ़ाइलों से टेक्स्ट पहचानकर उन्हें सर्चेबल PDF बनाएं या आसानी से कॉपी होने वाला टेक्स्ट निकालें—सीधे अपने ब्राउज़र में।',
      faqs: [
        {
          question: 'OCR PDF किन भाषाओं का टेक्स्ट पहचान सकता है?',
          answer:
            'यह टूल अंग्रेज़ी, हिंदी सहित कई प्रमुख भाषाओं के स्कैन किए गए दस्तावेज़ों से टेक्स्ट पहचानने में सक्षम है।',
        },
        {
          question: 'बेहतर OCR एक्यूरेसी के लिए क्या ध्यान रखें?',
          answer:
            'सीधे और साफ कॉन्ट्रास्ट वाले स्कैन का उपयोग करें और प्रोसेस शुरू करने से पहले दस्तावेज़ की सही भाषा चुनें।',
        },
        {
          question: 'क्या स्कैन किए गए डॉक्यूमेंट किसी सर्वर पर भेजे जाते हैं?',
          answer:
            'नहीं। टेक्स्ट पहचानने की पूरी प्रक्रिया आपके ब्राउज़र में लोकल इंजन से होती है।',
        },
      ],
    },
  },
  'protect-pdf': {
    en: {
      summary:
        'Lock sensitive PDF documents with a password and permission controls directly in your browser before sharing over email or messaging apps.',
      faqs: [
        {
          question: 'Can anyone open my protected PDF without the password?',
          answer:
            'No. Once encrypted with a user password, PDF viewers prompt for that exact password before displaying document contents.',
        },
        {
          question: 'Should I save my password separately?',
          answer:
            'Yes. Because Smart PDF Studio never uploads your file or stores your password anywhere, keep a safe copy of your password so you do not lose access.',
        },
        {
          question: 'Can I restrict printing or copying on the protected PDF?',
          answer:
            'Yes. You can configure owner permissions alongside your open password before downloading the locked PDF.',
        },
      ],
    },
    hi: {
      summary:
        'ईमेल या व्हाट्सऐप पर भेजने से पहले अपनी संवेदनशील PDF फ़ाइलों पर पासवर्ड सुरक्षा लगाएं—सीधे ब्राउज़र में बिना फ़ाइल अपलोड किए।',
      faqs: [
        {
          question: 'क्या बिना पासवर्ड के कोई मेरी लॉक PDF खोल पाएगा?',
          answer:
            'नहीं। पासवर्ड सेट करने के बाद कोई भी PDF व्यूअर फ़ाइल खोलने से पहले वही पासवर्ड मांगेगा।',
        },
        {
          question: 'क्या मुझे अपना पासवर्ड अलग से याद रखना होगा?',
          answer:
            'हाँ। Smart PDF Studio न तो आपकी फ़ाइल अपलोड करता है और न ही पासवर्ड सेव करता है, इसलिए अपना पासवर्ड सुरक्षित जगह नोट कर लें।',
        },
        {
          question: 'क्या पासवर्ड के साथ प्रिंट या कॉपी पर भी रोक लगाई जा सकती है?',
          answer:
            'हाँ, आप पासवर्ड सेट करते समय डॉक्यूमेंट परमिशन विकल्प भी चुन सकते हैं।',
        },
      ],
    },
  },
  'unlock-pdf': {
    en: {
      summary:
        'Remove the password lock from your own authorized PDF files (such as bank e-statements or Aadhaar PDFs) so you can open, merge, or print them freely.',
      faqs: [
        {
          question: 'Do I need the current password to unlock an encrypted PDF?',
          answer:
            'Yes. For legally password-encrypted PDFs (like bank statements), enter the valid open password once and the tool saves an unlocked copy for your convenience.',
        },
        {
          question: 'Will unlocking a PDF keep all pages, fonts, and layout intact?',
          answer:
            'Yes. Unlock PDF decrypts your document locally and outputs a clean unlocked PDF ready for viewing, printing, or merging.',
        },
        {
          question: 'Is it safe to enter my bank statement password here?',
          answer:
            'Yes. Both the file and password stay strictly inside your browser tab memory and are never transmitted over the internet.',
        },
      ],
    },
    hi: {
      summary:
        'अपनी अधिकृत पासवर्ड-लॉक PDF फ़ाइलों (जैसे बैंक ई-स्टेटमेंट या ई-आधार) का पासवर्ड हटाएं ताकि आप उन्हें आसानी से खोल, प्रिंट या मर्ज कर सकें।',
      faqs: [
        {
          question: 'क्या PDF अनलॉक करने के लिए मौजूदा पासवर्ड डालना ज़रूरी है?',
          answer:
            'हाँ। पासवर्ड से एन्क्रिप्टेड फ़ाइलों के लिए आपको एक बार सही पासवर्ड डालना होता है, जिसके बाद टूल बिना पासवर्ड वाली साफ PDF कॉपी बना देता है।',
        },
        {
          question: 'क्या अनलॉक करने से PDF का टेक्स्ट या लेआउट बदलता है?',
          answer:
            'नहीं। सभी पेज, फ़ॉन्ट और फ़ॉर्मेटिंग बिल्कुल सुरक्षित रहते हैं और फ़ाइल तुरंत प्रिंट या मर्ज करने के लिए तैयार हो जाती है।',
        },
        {
          question: 'क्या बैंक स्टेटमेंट का पासवर्ड यहाँ डालना सुरक्षित है?',
          answer:
            'जी हाँ। आपकी फ़ाइल और पासवर्ड केवल आपके ब्राउज़र में रहते हैं और इंटरनेट पर कहीं नहीं भेजे जाते।',
        },
      ],
    },
  },
  'certificate-maker': {
    en: {
      summary:
        'Design professional completion, appreciation, and training certificates with customizable templates, logos, signatures, QR verification codes, and print-ready PDF export.',
      faqs: [
        {
          question: 'Can I customize the organization logo, title, and signature on the certificate?',
          answer:
            'Yes. Upload your organization logo and signature image, edit all text fields, choose colors and border styles, and preview live before exporting.',
        },
        {
          question: 'Can I download the certificate as a high-resolution PDF for printing?',
          answer:
            'Yes. Export crisp print-ready PDF certificates (or images) with zero third-party watermarks.',
        },
        {
          question: 'Does Certificate Maker work without signing up?',
          answer:
            'Yes. Everything runs directly in your browser for free with no registration required.',
        },
      ],
    },
    hi: {
      summary:
        'कोर्स, वर्कशॉप, स्कूल या सम्मान समारोह के लिए प्रोफेशनल सर्टिफिकेट बनाएं—अपना लोगो, सिग्नेचर और रंग चुनें तथा प्रिंट-रेडी PDF डाउनलोड करें।',
      faqs: [
        {
          question: 'क्या मैं सर्टिफिकेट में अपनी संस्था का लोगो और सिग्नेचर जोड़ सकता हूँ?',
          answer:
            'हाँ। आप अपना लोगो, हस्ताक्षर इमेज, टाइटल, नाम, तारीख और बॉर्डर स्टाइल लाइव प्रीव्यू के साथ कस्टमाइज़ कर सकते हैं।',
        },
        {
          question: 'क्या सर्टिफिकेट प्रिंट करने लायक हाई-क्वालिटी PDF में डाउनलोड होता है?',
          answer:
            'हाँ। आप बिना किसी वॉटरमार्क के साफ और प्रिंट-रेडी PDF सर्टिफिकेट डाउनलोड कर सकते हैं।',
        },
        {
          question: 'क्या सर्टिफिकेट बनाने के लिए अकाउंट बनाना पड़ता है?',
          answer:
            'नहीं। यह टूल बिना किसी लॉगिन या शुल्क के सीधे ब्राउज़र में काम करता है।',
        },
      ],
    },
  },
  'exam-form-prepper': {
    en: {
      summary:
        'Prepare complete exam, college, or government job application packets (photo, ID proof, marksheets, certificates) in the right sequence and strictly under portal KB limits.',
      faqs: [
        {
          question: 'What types of documents can I add to Exam Form Smart Prepper?',
          answer:
            'You can mix PDFs and photos (JPG, PNG, WEBP, HEIC) such as passport photo, Aadhaar/PAN, 10th/12th marksheets, degree certificates, and signatures in one workspace.',
        },
        {
          question: 'Can it fit my combined PDF or individual files strictly under a target KB limit?',
          answer:
            'Yes. Set your exact portal limit (such as 100 KB, 200 KB, or 500 KB) and export either one combined PDF or separate properly sized PDF/JPG files inside a ZIP.',
        },
        {
          question: 'How does Smart Auto-Order help with application forms?',
          answer:
            'One click automatically arranges your files in standard application order (Photo → ID Proof → Marksheets → Certificates → Signature), and you can still fine-tune the sequence manually.',
        },
        {
          question: 'Are my Aadhaar, marksheets, and certificates uploaded anywhere?',
          answer:
            'Never. All cropping, enhancement, and KB compression runs 100% locally inside your browser.',
        },
      ],
    },
    hi: {
      summary:
        'सरकारी नौकरी, कॉलेज एडमिशन या परीक्षा फ़ॉर्म के सभी दस्तावेज़ (फ़ोटो, आधार, मार्कशीट, सर्टिफिकेट, सिग्नेचर) सही क्रम में लगाएं और पोर्टल की तय KB सीमा के अंदर तैयार करें।',
      faqs: [
        {
          question: 'Exam Form Smart Prepper में कौन से डॉक्यूमेंट्स डाले जा सकते हैं?',
          answer:
            'आप PDF और फ़ोटो (JPG, PNG, WEBP, HEIC) दोनों एक साथ डाल सकते हैं—जैसे पासपोर्ट फ़ोटो, आधार/पैन, 10वीं/12वीं मार्कशीट, डिग्री और सिग्नेचर।',
        },
        {
          question: 'क्या यह सभी डॉक्यूमेंट्स को ठीक पोर्टल की KB सीमा (जैसे 100 KB या 200 KB) के अंदर फिट करता है?',
          answer:
            'हाँ। आप अपना टारगेट KB डालकर एक कंबाइंड PDF या अलग-अलग साइज़्ड PDF/JPG फ़ाइलों की ZIP बना सकते हैं।',
        },
        {
          question: 'Smart Auto-Order फ़ीचर क्या करता है?',
          answer:
            'यह एक क्लिक में आपके दस्तावेज़ों को मानक फ़ॉर्म क्रम (फ़ोटो → आईडी प्रूफ़ → मार्कशीट → सर्टिफिकेट → सिग्नेचर) में व्यवस्थित कर देता है।',
        },
        {
          question: 'क्या मेरे आधार और मार्कशीट किसी सर्वर पर अपलोड होते हैं?',
          answer:
            'बिल्कुल नहीं। क्रॉप, एनहांसमेंट और KB कंप्रेशन 100% आपके ब्राउज़र में लोकल स्तर पर होता है।',
        },
      ],
    },
  },
};

export function getToolEditorialContent(
  tool: ToolDefinition,
  lang: SupportedLanguage = 'en'
): ToolEditorialContent {
  const entry = POPULAR_TOOL_FAQS[tool.id];
  if (entry) {
    return lang === 'hi' ? entry.hi : entry.en;
  }

  const supportsBatch =
    tool.inputType === 'multiple-pdf' || tool.inputType === 'multiple-images';

  if (lang === 'hi') {
    return {
      faqs: [
        {
          question: `क्या ${tool.name} का उपयोग करने पर मेरी फ़ाइलें किसी सर्वर पर अपलोड होती हैं?`,
          answer: `नहीं। ${tool.name} 100% आपके ब्राउज़र में लोकल रूप से काम करता है—आपकी फ़ाइलें कभी आपके डिवाइस से बाहर नहीं जातीं।`,
        },
        {
          question: `क्या ${tool.name} में एक से अधिक फ़ाइलें और ZIP डाउनलोड सपोर्ट है?`,
          answer: supportsBatch
            ? 'हाँ। आप एक साथ कई फ़ाइलें चुनकर क्रम से प्रोसेस कर सकते हैं और सिंगल फ़ाइल या ZIP पैक डाउनलोड कर सकते हैं।'
            : 'यह टूल तेज़ सिंगल-फ़ाइल सटीकता के लिए बना है, जिसमें एक क्लिक में डाउनलोड और अगले टूल में फ़ाइल आगे भेजने की सुविधा मिलती है।',
        },
        {
          question: `क्या ${tool.name} मोबाइल, टैबलेट और लैपटॉप सभी पर काम करता है?`,
          answer:
            'हाँ। यह Chrome, Safari, Firefox और Edge के आधुनिक वर्ज़न पर Android, iOS, Windows और macOS सभी में सुचारु चलता है।',
        },
      ],
    };
  }

  return {
    faqs: [
      {
        question: `Are my files uploaded to a server when using ${tool.name}?`,
        answer: `No. ${tool.name} runs 100% locally in your web browser memory with no account signup and zero file uploads to external servers.`,
      },
      {
        question: `Does ${tool.name} support batch files and ZIP export?`,
        answer: supportsBatch
          ? 'Yes. Drop multiple files for sequential queue processing with instant single-file or bundled ZIP download.'
          : 'This tool focuses on fast single-document precision with instant one-click download and cross-tool chaining.',
      },
      {
        question: `Does ${tool.name} work on mobile and desktop browsers?`,
        answer:
          'Yes. Smart PDF Studio works across modern Chrome, Safari, Firefox, and Edge browsers on Android, iOS, Windows, and macOS.',
      },
    ],
  };
}
