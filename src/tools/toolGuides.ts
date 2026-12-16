import { SupportedLanguage, ToolDefinition } from '../types';

export interface ToolHowToGuide {
  steps: string[];
  tip: string;
}

interface BilingualToolGuide {
  en: ToolHowToGuide;
  hi: ToolHowToGuide;
}

const TOOL_GUIDES: Record<string, BilingualToolGuide> = {
  'image-compressor': {
    en: {
      steps: [
        'Upload your photo (JPG, PNG, or WEBP) using the upload area or camera.',
        'Choose Quality Mode or By Target Size (KB) — pick 15 KB, 20 KB, 50 KB, or enter any custom KB.',
        'Select Sharp Photo (No Blur) clarity mode and keep Edge Crispness enabled for clear faces and text.',
        'Click Compress Image, preview the output file size, and click Download.',
      ],
      tip: 'For 20 KB form uploads, select JPG or WEBP with Sharp Photo mode so details remain crisp without blur.',
    },
    hi: {
      steps: [
        'ऊपर दिए गए बॉक्स से अपनी फोटो (JPG, PNG या WEBP) अपलोड करें।',
        'Compression Mode में "By Target Size (KB)" चुनें और 20 KB, 50 KB या अपना कस्टम साइज डालें।',
        'फोटो साफ रखने के लिए "Sharp Photo (No Blur)" और "Edge Crispness" को ऑन रखें।',
        'प्रोसेस बटन पर क्लिक करें और आउटपुट साइज देखकर Download बटन दबाएं।',
      ],
      tip: '20 KB जैसी कम साइज के लिए JPG या WEBP फॉर्मेट और Sharp Photo मोड सबसे साफ रिजल्ट देता है।',
    },
  },
  'merge-pdf': {
    en: {
      steps: [
        'Upload two or more PDF files in the order you want them combined.',
        'Use the up/down reorder buttons or page options to arrange files and optionally normalize page sizes.',
        'Enter an optional custom output filename and select bookmark/metadata preferences.',
        'Click Merge PDFs and download your combined single PDF document.',
      ],
      tip: 'Drag or reorder files before merging so chapters and cover pages appear in exact order.',
    },
    hi: {
      steps: [
        'दो या उससे अधिक PDF फाइलें अपलोड करें जिन्हें आप जोड़ना चाहते हैं।',
        'फाइल लिस्ट में ऊपर-नीचे के बटनों से PDF का सही क्रम सेट करें।',
        'जरूरत हो तो कस्टम आउटपुट नाम और पेज साइज नॉर्मलाइजेशन विकल्प चुनें।',
        'Merge PDFs बटन पर क्लिक करें और नई जुड़ी हुई PDF डाउनलोड करें।',
      ],
      tip: 'फाइल मर्ज करने से पहले लिस्ट में क्रम जांच लें ताकि सभी पेज सही नंबर पर रहें।',
    },
  },
  'compress-pdf': {
    en: {
      steps: [
        'Upload one PDF or multiple PDFs (multiple PDFs automatically bundle into a ZIP).',
        'Pick a compression mode: Smart Auto, Vector Lossless, Deep Image Shrink, or Target File Size (KB/MB).',
        'Adjust DPI, image quality, grayscale, metadata removal, or specific page ranges if needed.',
        'Click Compress PDF, check the before/after size comparison, and click Download.',
      ],
      tip: 'Use Vector Lossless when text sharpness is top priority, or Target File Size for strict portal KB limits.',
    },
    hi: {
      steps: [
        'एक या एक से ज्यादा PDF फाइलें अपलोड करें (एक से अधिक फाइलें ZIP में मिलेंगी)।',
        'Smart Auto, Lossless, Image Shrink या Target File Size (KB/MB) में से सही मोड चुनें।',
        'जरूरत के अनुसार DPI, क्वालिटी, ग्रेस्केल या मेटाडेटा हटाने का विकल्प सेट करें।',
        'Compress PDF बटन दबाएं, साइज में कमी देखें और फाइल डाउनलोड करें।',
      ],
      tip: 'टेक्स्ट बिल्कुल साफ रखने के लिए Lossless मोड और फिक्स साइज के लिए Target File Size का उपयोग करें।',
    },
  },
  'pdf-to-word': {
    en: {
      steps: [
        'Upload the PDF document you want to convert into an editable Word (.docx) file.',
        'Choose layout mode and whether to preserve headings, tables, or include page breaks.',
        'Click Convert to Word to extract structured text and formatting.',
        'Download the generated .docx file and edit it freely in Microsoft Word or Google Docs.',
      ],
      tip: 'For scanned image PDFs, run OCR PDF first if text is embedded as images.',
    },
    hi: {
      steps: [
        'जिस PDF को Word (.docx) में बदलना है उसे अपलोड करें।',
        'लेआउट और फॉर्मेटिंग के विकल्प सेट करें।',
        'प्रोसेस बटन पर क्लिक करके कन्वर्ज़न पूरा होने दें।',
        'तैयार Word (.docx) फाइल डाउनलोड करें और आराम से एडिट करें।',
      ],
      tip: 'यदि PDF स्कैन की हुई फोटो है, तो पहले OCR PDF टूल से टेक्स्ट निकालें।',
    },
  },
  'pdf-to-jpg': {
    en: {
      steps: [
        'Upload your PDF file to extract pages as high-resolution JPG images.',
        'Select DPI resolution, JPG quality, and specific page range (all pages or custom range).',
        'Click Convert PDF to JPG to render each page cleanly.',
        'Download individual page images from the gallery or save all pages as a single ZIP file.',
      ],
      tip: 'Pick 200+ DPI for crisp printable document images.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें जिसके पेज JPG इमेज में बदलने हैं।',
        'क्वालिटी/DPI और पेज रेंज (सभी पेज या चुने हुए पेज) चुनें।',
        'प्रोसेस बटन पर क्लिक करें।',
        'नीचे गैलरी से हर पेज अलग डाउनलोड करें या सभी को एक ZIP में सेव करें।',
      ],
      tip: 'प्रिंट और साफ टेक्स्ट के लिए उच्च DPI क्वालिटी चुनें।',
    },
  },
  'pdf-to-png': {
    en: {
      steps: [
        'Upload your PDF document to convert pages into lossless PNG images.',
        'Set rendering scale/DPI and choose whether to export all pages or selected page numbers.',
        'Click Convert PDF to PNG to process the pages.',
        'Download single pages directly from the preview gallery or get the full ZIP archive.',
      ],
      tip: 'PNG keeps sharp vector edges and diagrams cleaner than compressed JPG.',
    },
    hi: {
      steps: [
        'PDF फाइल अपलोड करें जिसे PNG इमेज में बदलना है।',
        'रेजोल्यूशन स्केल और पेज रेंज सेट करें।',
        'Convert बटन पर क्लिक करें।',
        'प्रीव्यू गैलरी से अलग-अलग PNG डाउनलोड करें या सभी का ZIP डाउनलोड करें।',
      ],
      tip: 'चार्ट, डायग्राम और टेक्स्ट वाले पेज PNG फॉर्मेट में ज्यादा साफ दिखते हैं।',
    },
  },
  'split-pdf': {
    en: {
      steps: [
        'Upload your multi-page PDF document.',
        'Choose your split method: Extract Page Range, Split Every Page, Fixed Chunks, or Custom Multi-Ranges.',
        'Enter page numbers (for example: 1-3, 5, 7-9) or pages per chunk.',
        'Click Split PDF and download the extracted PDF or ZIP archive.',
      ],
      tip: 'Use page thumbnails or ranges like "1-3, 6-10" to pull out multiple chapters at once.',
    },
    hi: {
      steps: [
        'अपनी मल्टी-पेज PDF फाइल अपलोड करें।',
        'स्प्लिट मोड चुनें: पेज रेंज निकालें, हर पेज अलग करें, या बराबर हिस्सों में बांटें।',
        'पेज नंबर (जैसे 1-3, 5) या चंक साइज दर्ज करें।',
        'Split PDF बटन दबाएं और अलग की गई फाइलें (PDF या ZIP) डाउनलोड करें।',
      ],
      tip: 'एक साथ कई हिस्से बनाने के लिए मल्टी-रेंज विकल्प इस्तेमाल करें।',
    },
  },
  'pdf-to-excel': {
    en: {
      steps: [
        'Upload a PDF containing tables, statements, or structured rows.',
        'Choose table detection sensitivity and spreadsheet sheet-grouping options.',
        'Click Convert to Excel to parse coordinates into real columns and rows.',
        'Download the .xlsx workbook and open it in Excel or Google Sheets.',
      ],
      tip: 'Multi-page tables can either merge into one master sheet or stay split per PDF page.',
    },
    hi: {
      steps: [
        'टेबल या डेटा वाली PDF फाइल अपलोड करें।',
        'शीट मोड और टेबल पहचान के विकल्प चुनें।',
        'प्रोसेस बटन पर क्लिक करें।',
        'तैयार Excel (.xlsx) फाइल डाउनलोड करके Excel में खोलें।',
      ],
      tip: 'सभी पेजों का डेटा एक शीट में या हर पेज को अलग शीट में निकालने का विकल्प चुन सकते हैं।',
    },
  },
  'jpg-to-pdf': {
    en: {
      steps: [
        'Upload one or more photos (JPG, PNG, WEBP) in your desired order.',
        'Select page size (A4, Letter, Fit Image), orientation, margins, and layout grid.',
        'Reorder or add/remove images as needed before converting.',
        'Click Convert to PDF, preview Page 1, and download your combined PDF.',
      ],
      tip: 'Choose "Fit to Image" if you want zero white borders around scanned documents or certificates.',
    },
    hi: {
      steps: [
        'एक या कई फोटो (JPG, PNG, WEBP) सही क्रम में अपलोड करें।',
        'पेज साइज (A4, Letter), ओरिएंटेशन और मार्जिन सेट करें।',
        'इमेज का क्रम जांचें और जरूरत हो तो बदलें।',
        'प्रोसेस बटन दबाएं और तैयार PDF डाउनलोड करें।',
      ],
      tip: 'बिना सफेद बॉर्डर के फुल-पेज डॉक्यूमेंट के लिए Fit Image विकल्प चुनें।',
    },
  },
  'rotate-pdf': {
    en: {
      steps: [
        'Upload the PDF whose pages are sideways or upside down.',
        'Select rotation angle (90°, 180°, 270°), clockwise/counter-clockwise, and page scope (All, Odd, Even, or Custom).',
        'You can also rotate individual pages separately using per-page controls.',
        'Click Rotate PDF and download your corrected document.',
      ],
      tip: 'Use "Landscape Only" or custom page ranges to fix only sideways pages.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें जिसके पेज घुमाने हैं।',
        'कोण (90°, 180°, 270°) और दिशा चुनें, तथा पेज स्कोप (सभी या चुनिंदा पेज) सेट करें।',
        'जरूरत हो तो हर पेज का अलग रोटेशन एंगल सेट करें।',
        'Rotate PDF बटन दबाएं और सीधी की हुई PDF डाउनलोड करें।',
      ],
      tip: 'केवल टेढ़े पेजों को सुधारने के लिए कस्टम पेज नंबर या Landscape विकल्प का उपयोग करें।',
    },
  },
  'watermark-pdf': {
    en: {
      steps: [
        'Upload your PDF document.',
        'Choose Text Watermark (supports Hindi/Unicode) or Image Logo/Stamp.',
        'Customize opacity, rotation angle, position (Center, Diagonal, Tile, Corners), color, and page scope.',
        'Click Apply Watermark and download your stamped PDF.',
      ],
      tip: 'Use Tile mode with 25%–35% opacity to protect documents across the entire page.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'Text Watermark (हिंदी व अंग्रेजी दोनों सपोर्ट) या Image Logo चुनें।',
        'ओपेसिटी, रोटेशन, रंग, बॉर्डर और पोजीशन (Center, Tile आदि) सेट करें।',
        'Apply Watermark दबाएं और वॉटरमार्क वाली PDF डाउनलोड करें।',
      ],
      tip: 'पूरे पेज पर सुरक्षा के लिए Tile पोजीशन और 30% ओपेसिटी रखें।',
    },
  },
  'page-numbers': {
    en: {
      steps: [
        'Upload your PDF file.',
        'Pick numbering position (Footer/Header Left, Center, Right), format (1, Page 1 of N), and starting number.',
        'Choose font size, color, margins, and whether to skip the cover page.',
        'Click Add Page Numbers and download the numbered PDF.',
      ],
      tip: 'Enable "Skip First Page" when your PDF starts with a title or cover page.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'पेज नंबर की जगह (ऊपर/नीचे, बाएं/बीच/दाएं), फॉर्मेट और शुरुआती नंबर चुनें।',
        'फॉन्ट साइज, रंग और पहला पेज छोड़ने (Skip First Page) का विकल्प सेट करें।',
        'प्रोसेस बटन पर क्लिक करके नंबर वाली PDF डाउनलोड करें।',
      ],
      tip: 'यदि पहले पेज पर कवर या टाइटल है तो Skip First Page ऑन रखें।',
    },
  },
  'crop-pdf': {
    en: {
      steps: [
        'Upload your PDF document.',
        'Use the Crop Box or Margin Sliders to trim Top, Bottom, Left, and Right edges.',
        'Choose whether to apply cropping to all pages or selected page numbers.',
        'Click Crop PDF and download your cleanly trimmed document.',
      ],
      tip: 'Great for removing printer scanner borders and excess white margins from eBooks.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'ऊपर, नीचे, बाएं और दाएं मार्जिन स्लाइडर से क्रॉप एरिया सेट करें।',
        'तय करें कि सभी पेजों को क्रॉप करना है या चुनिंदा पेजों को।',
        'Crop PDF बटन दबाएं और क्रॉप की हुई PDF डाउनलोड करें।',
      ],
      tip: 'स्कैन किए गए पेजों के काले या सफेद बॉर्डर हटाने के लिए यह टूल बहुत उपयोगी है।',
    },
  },
  'resize-pdf': {
    en: {
      steps: [
        'Upload your PDF document.',
        'Select target paper size (A4, A3, A5, Letter, Legal, or Custom dimensions) and scaling behavior.',
        'Choose orientation and margin fit options.',
        'Click Resize PDF and download your standardized document.',
      ],
      tip: 'Select "A4" before printing documents originally formatted in US Letter.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'पेपर साइज (A4, Letter, Legal या कस्टम साइज) और स्केल मोड चुनें।',
        'ओरिएंटेशन (Portrait / Landscape) और फिट सेटिंग्स चुनें।',
        'Resize PDF दबाएं और नया साइज किया हुआ PDF डाउनलोड करें।',
      ],
      tip: 'प्रिंटिंग से पहले अलग-अलग साइज के पेजों को एक बराबर A4 साइज में करने के लिए उपयोग करें।',
    },
  },
  'remove-pages': {
    en: {
      steps: [
        'Upload the PDF file containing unwanted pages.',
        'Click page thumbnails to mark pages for deletion or type page numbers (e.g. 2, 4-6).',
        'Verify the remaining page count shown before proceeding.',
        'Click Remove Pages and download the cleaned PDF.',
      ],
      tip: 'Visual thumbnails make it easy to spot blank or duplicate pages before removing them.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'जिन पेजों को हटाना है, उनके थंबनेल पर क्लिक करें या पेज नंबर (जैसे 2, 5-7) लिखें।',
        'बाकी बचे पेजों की संख्या जांच लें।',
        'Remove Pages बटन पर क्लिक करें और साफ की गई PDF डाउनलोड करें।',
      ],
      tip: 'प्रीव्यू थंबनेल देखकर खाली या गलत पेजों को आसानी से हटाया जा सकता है।',
    },
  },
  'duplicate-pages': {
    en: {
      steps: [
        'Upload your PDF document.',
        'Select the pages you want to copy and set how many duplicate copies to create.',
        'Choose whether duplicates appear immediately after each page or at the end.',
        'Click Duplicate Pages and download the updated PDF.',
      ],
      tip: 'Useful when you need multiple printable copies of forms, tickets, or certificates.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'जिन पेजों की कॉपी बनानी है उन्हें चुनें और कॉपियों की संख्या डालें।',
        'कॉपी की पोजीशन (तुरंत बाद में या अंत में) चुनें।',
        'प्रोसेस बटन दबाएं और डुप्लीकेट पेजों वाली PDF डाउनलोड करें।',
      ],
      tip: 'एक ही फॉर्म या सर्टिफिकेट के कई प्रिंटआउट निकालने के लिए यह बेहद काम आता है।',
    },
  },
  'organize-pdf': {
    en: {
      steps: [
        'Upload your PDF to view visual thumbnails of all pages.',
        'Reorder pages up/down, rotate individual pages, duplicate important pages, or delete extras.',
        'Review the live arranged sequence.',
        'Click Save Organized PDF and download your restructured file.',
      ],
      tip: 'You can combine rotating, reordering, and deleting pages in one single pass.',
    },
    hi: {
      steps: [
        'सभी पेजों का थंबनेल देखने के लिए PDF अपलोड करें।',
        'पेजों को आगे-पीछे करें, अलग से घुमाएं (Rotate), कॉपी करें या अनचाहे पेज हटाएं।',
        'अपना नया पेज क्रम जांचें।',
        'प्रोसेस बटन पर क्लिक करें और व्यवस्थित PDF डाउनलोड करें।',
      ],
      tip: 'एक ही बार में पेज हटाने, घुमाने और क्रम बदलने का काम कर सकते हैं।',
    },
  },
  'ocr-pdf': {
    en: {
      steps: [
        'Upload a scanned or image-based PDF file.',
        'Select document language (English, Hindi, or English + Hindi) and page range.',
        'Click Run OCR to recognize text directly from scanned pages.',
        'Copy the extracted text, review confidence stats, or download as TXT/searchable output.',
      ],
      tip: 'For bilingual documents, select "English + Hindi" for accurate mixed-script recognition.',
    },
    hi: {
      steps: [
        'स्कैन की गई या इमेज वाली PDF फाइल अपलोड करें।',
        'भाषा (English, Hindi या दोनों) और पेज रेंज चुनें।',
        'Run OCR बटन दबाएं और टेक्स्ट पहचान पूरी होने दें।',
        'निकाले गए टेक्स्ट को कॉपी करें या TXT/डॉक्यूमेंट के रूप में डाउनलोड करें।',
      ],
      tip: 'अंग्रेजी और हिंदी दोनों भाषा वाले पेजों के लिए "English + Hindi" चुनें।',
    },
  },
  'image-ocr': {
    en: {
      steps: [
        'Upload a photo or screenshot containing text (JPG, PNG, WEBP).',
        'Choose OCR language (English, Hindi, etc.), contrast preprocessing filter, and output format.',
        'Click Extract Text from Image to run optical text recognition.',
        'Copy the recognized text or download it in TXT, Markdown, or JSON format.',
      ],
      tip: 'Select "High Contrast" preprocessing when reading dark or low-light receipts/notes.',
    },
    hi: {
      steps: [
        'टेक्स्ट वाली फोटो या स्क्रीनशॉट अपलोड करें।',
        'भाषा, कॉन्ट्रास्ट फिल्टर और आउटपुट फॉर्मेट (TXT/MD/JSON) चुनें।',
        'Extract Text बटन पर क्लिक करें।',
        'निकाले गए टेक्स्ट को सीधे कॉपी करें या फाइल डाउनलोड करें।',
      ],
      tip: 'कम रोशनी में खींची गई फोटो के लिए High Contrast विकल्प ऑन करें।',
    },
  },
  'text-to-pdf': {
    en: {
      steps: [
        'Type or paste your text (supports English and Hindi) or upload a .txt file.',
        'Keep "Auto-Detect Headings" on to automatically style main headlines and subheadings in dark bold.',
        'Choose Body Font Color, Heading Color, Font Style, Quality, and keep Editable PDF enabled if needed.',
        'Click Create PDF, inspect the live preview, and download your polished PDF.',
      ],
      tip: 'Headlines like "1. Introduction", "SUMMARY", or short title lines are automatically bolded and highlighted.',
    },
    hi: {
      steps: [
        'अपना टेक्स्ट (हिंदी या अंग्रेजी) पेस्ट करें या .txt फाइल अपलोड करें।',
        'ऑटो-हेडिंग को डार्क बोल्ड करने के लिए "Auto-Detect Headings" ऑन रखें।',
        'अपना पसंदीदा फॉन्ट कलर, हेडिंग कलर, फॉन्ट और Editable PDF विकल्प चुनें।',
        'Create PDF बटन दबाएं, प्रीव्यू देखें और तैयार एडिटेबल PDF डाउनलोड करें।',
      ],
      tip: 'छोटे शीर्षक या नंबर वाली हेडिंग अपने-आप डार्क बोल्ड और सुंदर बन जाती हैं।',
    },
  },
  'html-to-pdf': {
    en: {
      steps: [
        'Paste clean HTML code or upload an .html/.htm file.',
        'Configure page orientation, font size, margins, and page numbers.',
        'Click Convert HTML to PDF to render your markup cleanly.',
        'Preview Page 1 and download the generated PDF.',
      ],
      tip: 'Include clean heading tags (<h1>, <h2>, <p>, <table>) for crisp structured PDF output.',
    },
    hi: {
      steps: [
        'अपना HTML कोड पेस्ट करें या .html फाइल अपलोड करें।',
        'पेज ओरिएंटेशन, फॉन्ट साइज और मार्जिन सेट करें।',
        'Convert HTML to PDF बटन पर क्लिक करें।',
        'तैयार PDF को प्रीव्यू करके डाउनलोड करें।',
      ],
      tip: 'बेहतर फॉर्मेटिंग के लिए HTML में साफ <h1>, <p> और <table> टैग्स का उपयोग करें।',
    },
  },
  'word-to-pdf': {
    en: {
      steps: [
        'Upload your Word file (.docx or .doc).',
        'Adjust font size, page margins, orientation, and header/page-number preferences.',
        'Click Convert Word to PDF to preserve headings, lists, and paragraphs.',
        'Download your print-ready PDF document.',
      ],
      tip: 'Standard .docx files retain paragraphs, bold/italic styles, and bulleted structure.',
    },
    hi: {
      steps: [
        'अपनी Word फाइल (.docx या .doc) अपलोड करें।',
        'पेज साइज, मार्जिन, ओरिएंटेशन और पेज नंबर विकल्प चुनें।',
        'Convert Word to PDF बटन पर क्लिक करें।',
        'प्रोसेस पूरा होने पर अपनी PDF डाउनलोड करें।',
      ],
      tip: 'तैयार PDF किसी भी डिवाइस पर बिना लेआउट बिगड़े खुलती है।',
    },
  },
  'excel-to-pdf': {
    en: {
      steps: [
        'Upload your Excel workbook (.xlsx, .xls, or .csv).',
        'Choose orientation (Landscape recommended for wide tables), gridlines, and sheet selection.',
        'Click Convert Excel to PDF to paginate your tables cleanly.',
        'Download the formatted PDF report.',
      ],
      tip: 'Use Landscape orientation when your spreadsheet has more than 5 columns.',
    },
    hi: {
      steps: [
        'अपनी Excel फाइल (.xlsx, .xls या .csv) अपलोड करें।',
        'ओरिएंटेशन (ज्यादा कॉलम के लिए Landscape चुनें), बॉर्डर और शीट विकल्प सेट करें।',
        'Convert Excel to PDF बटन दबाएं।',
        'साफ टेबल वाली PDF डाउनलोड करें।',
      ],
      tip: 'अधिक कॉलम वाली शीट्स के लिए Landscape मोड चुनने से टेबल कटती नहीं है।',
    },
  },
  'powerpoint-to-pdf': {
    en: {
      steps: [
        'Upload your PowerPoint presentation (.pptx or .ppt).',
        'Pick slide layout theme, orientation, and slide numbering options.',
        'Click Convert to PDF to extract and format all slides.',
        'Download the PDF deck ready for sharing or printing.',
      ],
      tip: 'Ideal for sharing slides cleanly when recipients do not have PowerPoint installed.',
    },
    hi: {
      steps: [
        'अपनी PowerPoint फाइल (.pptx या .ppt) अपलोड करें।',
        'स्लाइड लेआउट, ओरिएंटेशन और पेज नंबर सेट करें।',
        'Convert to PDF पर क्लिक करें।',
        'तैयार प्रेजेंटेशन PDF डाउनलोड करें।',
      ],
      tip: 'शेयरिंग और प्रिंटिंग के लिए स्लाइड्स को PDF में बदलना सबसे सुरक्षित रहता है।',
    },
  },
  'pdf-to-powerpoint': {
    en: {
      steps: [
        'Upload the PDF document you want to convert into slides.',
        'Choose presentation mode (High-Res Visual Slides or Editable Text Slides) and slide theme.',
        'Click Convert to PowerPoint to build your .pptx presentation.',
        'Download the .pptx file and open it in PowerPoint or Google Slides.',
      ],
      tip: 'Choose Editable Text mode to modify bullet points, or Visual Slide mode to preserve exact graphics.',
    },
    hi: {
      steps: [
        'जिस PDF से स्लाइड्स बनानी हैं उसे अपलोड करें।',
        'स्लाइड मोड (Editable Text या High-Res Visual) और थीम चुनें।',
        'प्रोसेस बटन पर क्लिक करें।',
        'तैयार PowerPoint (.pptx) फाइल डाउनलोड करें।',
      ],
      tip: 'टेक्स्ट बदलने के लिए Editable मोड और हूबहू डिज़ाइन के लिए Visual मोड चुनें।',
    },
  },
  'pdf-to-pdfa': {
    en: {
      steps: [
        'Upload the PDF you want to archive for long-term compliance.',
        'Select ISO conformance level (PDF/A-1b, PDF/A-2b, PDF/A-3b) and edit document metadata.',
        'Optionally flatten interactive form fields for strict archival stability.',
        'Click Convert to PDF/A and download your archival-grade PDF.',
      ],
      tip: 'Embed accurate Title, Author, and Keywords so archived documents stay searchable.',
    },
    hi: {
      steps: [
        'लंबे समय तक सुरक्षित रखने वाली PDF फाइल अपलोड करें।',
        'PDF/A कंफॉर्मेंस लेवल (1b, 2b, 3b) और मेटाडेटा (Title, Author) भरें।',
        'जरूरत हो तो फॉर्म फील्ड्स को फ्लैटन करने का विकल्प ऑन करें।',
        'Convert to PDF/A दबाएं और फाइल डाउनलोड करें।',
      ],
      tip: 'ऑफिशियल आर्काइव और कानूनी दस्तावेज़ों के लिए PDF/A फॉर्मेट सबसे उपयुक्त है।',
    },
  },
  'flatten-pdf': {
    en: {
      steps: [
        'Upload a PDF containing fillable forms, checkboxes, signatures, or annotations.',
        'Choose whether to lock interactive fields or rasterize pages into pure tamper-proof images.',
        'Adjust DPI if using rasterized flattening.',
        'Click Flatten PDF and download your finalized read-only PDF.',
      ],
      tip: 'Flattening locks signatures and filled values permanently so nobody can edit them.',
    },
    hi: {
      steps: [
        'भरे हुए फॉर्म, साइन या कमेंट्स वाली PDF फाइल अपलोड करें।',
        'लॉक/फ्लैटन मोड (Interactive Form Lock या Full Rasterize) चुनें।',
        'Flatten PDF बटन पर क्लिक करें।',
        'फाइनल लॉक की गई PDF डाउनलोड करें ताकि कोई जानकारी बदल न सके।',
      ],
      tip: 'डॉक्यूमेंट भेजने से पहले फ्लैटन करने से सिग्नेचर और डेटा स्थायी रूप से सुरक्षित हो जाते हैं।',
    },
  },
  'header-footer': {
    en: {
      steps: [
        'Upload your PDF document.',
        'Enter your custom Header and Footer text (left, center, or right aligned).',
        'Pick font size, color, divider line, and page range (or skip cover page).',
        'Click Apply Header & Footer and download the updated PDF.',
      ],
      tip: 'Include page tags or confidential notices neatly across reports and agreements.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'ऊपर (Header) और नीचे (Footer) लिखा जाने वाला टेक्स्ट दर्ज करें।',
        'फॉन्ट साइज, रंग, अलाइनमेंट और कवर पेज छोड़ने का विकल्प सेट करें।',
        'Apply बटन दबाएं और नई PDF डाउनलोड करें।',
      ],
      tip: 'कंपनी का नाम, तारीख या गोपनीय नोट हर पेज पर जोड़ने के लिए यह टूल बेहतरीन है।',
    },
  },
  'pdf-annotation': {
    en: {
      steps: [
        'Upload the PDF file you want to mark up or review.',
        'Choose annotation type (Sticky Note, Highlight Box, Callout Banner, or Stamp) and color.',
        'Set target page, position coordinates, opacity, and custom note text.',
        'Click Apply Annotation and download your marked-up PDF.',
      ],
      tip: 'Use bright yellow/cyan highlights with low opacity so underlying text remains easy to read.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'एनोटेशन का प्रकार (नोट, हाईलाइट, स्टैम्प) और रंग चुनें।',
        'नोट टेक्स्ट, पेज नंबर और पोजीशन सेट करें।',
        'Apply Annotation पर क्लिक करके अपडेटेड PDF डाउनलोड करें।',
      ],
      tip: 'हाईलाइट के लिए हल्की ओपेसिटी रखें ताकि नीचे लिखा टेक्स्ट साफ दिखता रहे।',
    },
  },
  'sign-pdf': {
    en: {
      steps: [
        'Upload your PDF document.',
        'Pick signature method: Draw Signature in the locked canvas, Type Signature, or use Official Seal Stamp.',
        'In Official Seal Stamp, press directly on the empty stamp box to emerge ink in your chosen color, OR upload a physical stamp photo (Gallery/Camera/Media) with automatic mirror/water-image correction.',
        'Set placement/page options, enter signer name/date, click Sign PDF, and download your signed document.',
      ],
      tip: 'If an uploaded rubber stamp looks backwards like a mirror/water-image, Auto-Fix automatically flips it into a crisp readable seal.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'सिग्नेचर मोड चुनें: हाथ से साइन करें (Draw), नाम टाइप करें (Type) या ऑफिशियल सील स्टैम्प लगाएं।',
        'सील स्टैम्प में खाली बॉक्स पर दबाकर इंक रंग चुनें, या गैलरी/कैमरा/मीडिया से असली स्टैम्प फोटो अपलोड करें (उल्टा/वॉटर-इमेज स्टैम्प अपने-आप सीधा हो जाता है)।',
        'पेज पोजीशन चुनकर Sign PDF दबाएं और साइन की हुई PDF डाउनलोड करें।',
      ],
      tip: 'साइन करते समय बॉक्स का स्क्रॉल लॉक रहता है ताकि आप बिना हिले बिल्कुल साफ सिग्नेचर बना सकें।',
    },
  },
  'protect-pdf': {
    en: {
      steps: [
        'Upload the PDF document you want to password-protect.',
        'Enter and confirm an Opening Password (plus optional Permissions Password).',
        'Choose security mode and configure print/copy/annotation restrictions.',
        'Click Protect PDF and download your encrypted PDF.',
      ],
      tip: 'Store your password safely — strong 128-bit encryption requires the exact password to open.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें जिसे लॉक करना है।',
        'Opening Password डालें और कन्फर्म करें (जरूरत हो तो प्रिंट/कॉपी परमिशन भी सेट करें)।',
        'Protect PDF बटन पर क्लिक करें।',
        'पासवर्ड से सुरक्षित PDF डाउनलोड करें।',
      ],
      tip: 'अपना पासवर्ड सुरक्षित जगह लिखकर रखें क्योंकि बिना पासवर्ड के फाइल नहीं खुलेगी।',
    },
  },
  'unlock-pdf': {
    en: {
      steps: [
        'Upload the password-protected PDF file.',
        'Enter the current PDF password in the password field.',
        'Click Unlock PDF to decrypt and remove password restrictions.',
        'Download the unlocked copy for unrestricted viewing and printing.',
      ],
      tip: 'Only unlock documents you are authorized to access and hold the valid password for.',
    },
    hi: {
      steps: [
        'पासवर्ड लॉक वाली PDF फाइल अपलोड करें।',
        'सही मौजूदा पासवर्ड दर्ज करें।',
        'Unlock PDF बटन पर क्लिक करें।',
        'बिना पासवर्ड वाली अनलॉक PDF डाउनलोड करें।',
      ],
      tip: 'अनलॉक की गई PDF भविष्य में बिना पासवर्ड डाले सीधे खुल जाएगी।',
    },
  },
  'redact-pdf': {
    en: {
      steps: [
        'Upload the PDF containing sensitive text or areas to black out.',
        'Specify exact keywords/patterns (or blackout box coordinates) and redaction color/label.',
        'Click Redact PDF to permanently scrub or mask sensitive content.',
        'Download the redacted safe-to-share PDF.',
      ],
      tip: 'Enable full page rasterization on sensitive legal/financial files so hidden text cannot be copied.',
    },
    hi: {
      steps: [
        'संवेदनशील जानकारी वाली PDF फाइल अपलोड करें।',
        'वे शब्द या क्षेत्र चुनें जिन्हें स्थायी रूप से ब्लैकआउट/हाइड करना है।',
        'Redact PDF बटन पर क्लिक करें।',
        'गोपनीय जानकारी छिपी हुई सुरक्षित PDF डाउनलोड करें।',
      ],
      tip: 'बैंक विवरण या आधार/पैन नंबर साझा करने से पहले ब्लैकआउट करके सुरक्षित करें।',
    },
  },
  'compare-pdfs': {
    en: {
      steps: [
        'Upload exactly two PDF files (Document A and Document B).',
        'Choose comparison focus (Text Differences, Page Counts, Similarity Percentage).',
        'Click Compare PDFs to analyze page-by-page matches, additions, and removals.',
        'Review the visual match summary, removed/added lines, and download the comparison report.',
      ],
      tip: 'Great for checking revised contracts, legal drafts, and updated invoices side by side.',
    },
    hi: {
      steps: [
        'तुलना करने के लिए दो PDF फाइलें (Document A और Document B) अपलोड करें।',
        'Compare PDFs बटन पर क्लिक करें।',
        'दोनों डॉक्यूमेंट के बीच मैच प्रतिशत, नए जोड़े गए और हटाए गए टेक्स्ट देखें।',
        'जरूरत हो तो तुलना रिपोर्ट डाउनलोड करें।',
      ],
      tip: 'कॉन्ट्रैक्ट या डॉक्यूमेंट के पुराने और नए वर्जन का फर्क जांचने के लिए उपयोगी है।',
    },
  },
  'pdf-info': {
    en: {
      steps: [
        'Upload any PDF document to inspect its internal technical structure.',
        'Click Inspect PDF to read page sizes, encryption status, metadata, word counts, and fonts.',
        'Review the per-page dimension table and detected font badges.',
        'Optionally save or review updated metadata/audit summary.',
      ],
      tip: 'Quickly verify whether a PDF is A4 or Letter size and check if pages contain selectable text.',
    },
    hi: {
      steps: [
        'किसी भी PDF फाइल की तकनीकी जानकारी देखने के लिए उसे अपलोड करें।',
        'Inspect PDF बटन पर क्लिक करें।',
        'कुल पेज, पेपर साइज, शब्दों की संख्या, फॉन्ट्स और एन्क्रिप्शन स्टेटस देखें।',
        'चाहें तो जानकारी का सार रिपोर्ट में सेव करें।',
      ],
      tip: 'प्रिंटिंग से पहले पेज साइज (A4/Letter) और मेटाडेटा जांचने के लिए बेहतरीन है।',
    },
  },
  'search-pdf': {
    en: {
      steps: [
        'Upload your PDF document.',
        'Enter the keyword or phrase you want to search (toggle Case-Sensitive or Whole Word if needed).',
        'Click Search PDF to scan all pages instantly.',
        'Review matched page numbers and text snippets, or download the search report.',
      ],
      tip: 'Matches show exact surrounding context snippets so you can jump straight to the right page.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'जो शब्द या वाक्य खोजना है उसे सर्च बॉक्स में लिखें।',
        'Search PDF बटन दबाएं।',
        'किस पेज पर कितनी बार वह शब्द आया है, उसकी पूरी सूची और स्निपेट देखें।',
      ],
      tip: 'बड़ी PDF में जरूरी जानकारी तुरंत ढूंढने के लिए इसका उपयोग करें।',
    },
  },
  'scan-to-pdf': {
    en: {
      steps: [
        'Click Camera / Scan Capture to photograph documents live or upload scanned photos.',
        'Apply document enhancement filters (Auto Clean, B&W Document, High Contrast) and reorder pages.',
        'Select output paper size (A4 / Auto Fit) and margin style.',
        'Click Create Scanned PDF and download your crisp digital document.',
      ],
      tip: 'Use B&W Document mode for notes, receipts, and printed letters so text pops cleanly.',
    },
    hi: {
      steps: [
        'कैमरा से दस्तावेज़ की फोटो खींचें या स्कैन फोटो अपलोड करें।',
        'दस्तावेज़ साफ दिखाने के लिए B&W Document या High Contrast फिल्टर चुनें।',
        'पेज क्रम और A4 पेपर साइज सेट करें।',
        'प्रोसेस बटन दबाकर साफ स्कैन्ड PDF डाउनलोड करें।',
      ],
      tip: 'रसीदों और नोट्स को साफ बनाने के लिए B&W Document मोड चुनें।',
    },
  },
  'qr-code-to-pdf': {
    en: {
      steps: [
        'Enter your URL, text, Wi-Fi details, or contact info to encode into a QR code.',
        'Customize foreground/background color, QR label/caption, error correction, and page grid count.',
        'Click Generate QR PDF to place print-sharp vector QR codes onto PDF.',
        'Download the printable PDF sheet.',
      ],
      tip: 'Print multiple copies per page cleanly for posters, tables, shops, or product labels.',
    },
    hi: {
      steps: [
        'वह लिंक (URL), टेक्स्ट या जानकारी लिखें जिसका QR कोड PDF में बनाना है।',
        'QR का रंग, कैप्शन लेबल और एक पेज पर कितने QR चाहिए वह चुनें।',
        'Generate QR PDF बटन दबाएं।',
        'प्रिंट करने के लिए तैयार हाई-क्वालिटी PDF डाउनलोड करें।',
      ],
      tip: 'दुकान, मेन्यू या पोस्टर के लिए एक ही पेज पर कई QR कोड प्रिंट कर सकते हैं।',
    },
  },
  'qr-code-maker': {
    en: {
      steps: [
        'Enter any URL, UPI link, plain text, email, or phone number.',
        'Choose QR foreground/background colors, size, margin, error correction level, and export format (PNG/SVG/WEBP).',
        'Click Generate QR Code to preview instantly.',
        'Download the sharp QR code image ready for digital or print use.',
      ],
      tip: 'Keep dark foreground on a light background so every phone camera scans instantaneously.',
    },
    hi: {
      steps: [
        'अपना लिंक (URL), टेक्स्ट या UPI जानकारी दर्ज करें।',
        'QR का रंग, साइज, एरर करेक्शन और फॉर्मेट (PNG/SVG/WEBP) चुनें।',
        'Generate QR Code बटन दबाएं।',
        'तुरंत स्कैन होने वाला साफ QR कोड डाउनलोड करें।',
      ],
      tip: 'तेज स्कैनिंग के लिए हमेशा हल्के बैकग्राउंड पर गहरे रंग का QR कोड बनाएं।',
    },
  },
  'barcode-maker': {
    en: {
      steps: [
        'Enter your product SKU, retail digits, or alphanumeric code.',
        'Select barcode standard (CODE128, EAN-13, UPC, CODE39), bar color, height, and label display.',
        'Choose output format (PNG, SVG, JPG, or PDF label sheet).',
        'Click Generate Barcode and download your scannable barcode.',
      ],
      tip: 'CODE128 supports letters and numbers together; EAN-13 requires 12–13 numeric digits.',
    },
    hi: {
      steps: [
        'अपना प्रोडक्ट कोड, SKU या नंबर दर्ज करें।',
        'बारकोड फॉर्मेट (CODE128, EAN-13, UPC आदि), रंग, ऊंचाई और फॉर्मेट चुनें।',
        'Generate Barcode बटन पर क्लिक करें।',
        'इन्वेंट्री या रिटेल लेबल के लिए बारकोड डाउनलोड करें।',
      ],
      tip: 'अक्षर और अंक दोनों के लिए CODE128 चुनें; 13 अंकों के रिटेल कोड के लिए EAN-13 चुनें।',
    },
  },
  'invoice-maker': {
    en: {
      steps: [
        'Fill in your business/sender details, client details, invoice number, and dates.',
        'Add line items with quantity, unit price, currency, tax %, and discount.',
        'Pick an accent theme color and add optional payment notes or signature line.',
        'Click Generate Invoice PDF, preview the layout, and download.',
      ],
      tip: 'Totals, tax amounts, and subtotals calculate automatically for every line item.',
    },
    hi: {
      steps: [
        'अपनी कंपनी और ग्राहक का नाम, इनवॉइस नंबर व तारीख भरें।',
        'आइटम की लिस्ट, मात्रा (Qty), कीमत, टैक्स (%) और डिस्काउंट जोड़ें।',
        'थीम कलर और पेमेंट नोट्स चुनें।',
        'Generate Invoice PDF बटन दबाएं और प्रोफेशनल बिल डाउनलोड करें।',
      ],
      tip: 'सभी आइटम का कुल जोड़ और GST/टैक्स अपने-आप कैलकुलेट हो जाता है।',
    },
  },
  'resume-builder': {
    en: {
      steps: [
        'Enter your full name, job title, contact info, summary, and optional profile photo.',
        'Add work experience, education history, and skills.',
        'Select your preferred resume template layout and accent color.',
        'Click Build Resume PDF, review Page 1 preview, and download your ATS-ready CV.',
      ],
      tip: 'Use concise bullet points with action verbs and measurable achievements.',
    },
    hi: {
      steps: [
        'अपना नाम, पद, संपर्क जानकारी, प्रोफाइल समरी और फोटो (वैकल्पिक) भरें।',
        'कार्य अनुभव (Experience), शिक्षा (Education) और स्किल्स जोड़ें।',
        'अपना पसंदीदा रिज्यूमे टेम्पलेट और कलर थीम चुनें।',
        'Build Resume PDF दबाएं और जॉब के लिए तैयार PDF डाउनलोड करें।',
      ],
      tip: 'अपनी उपलब्धियों को छोटे और स्पष्ट बुलेट पॉइंट्स में लिखें।',
    },
  },
  'certificate-maker': {
    en: {
      steps: [
        'Optionally upload a reference Certificate Design Photo so the analyzer auto-extracts matching colors, background texture, and layout mode.',
        'Customize Recipient Name, Organization, Award Title, Course/Event, Date, Seal Text, and Signatories.',
        'Pick Color Theme, Border Pattern, Paper Texture, Font Style, and Seal Style while watching the Live Canvas Preview update immediately.',
        'Click Create Certificate PDF and download your ultra-crisp, print-ready certificate.',
      ],
      tip: 'Use "Matched Theme" mode with an uploaded design image to cleanly combine its color palette with sharp editable typography.',
    },
    hi: {
      steps: [
        'यदि आपके पास कोई सर्टिफिकेट डिज़ाइन फोटो है तो उसे अपलोड करें—सिस्टम अपने-आप उसके रंग और थीम को एनालाइज़ कर लेगा (या नीचे से रेडीमेड डिज़ाइन चुनें)।',
        'प्राप्तकर्ता का नाम, संस्था का नाम, अवॉर्ड टाइटल, कोर्स/इवेंट, तारीख और हस्ताक्षर की जानकारी भरें।',
        'बॉर्डर पैटर्न, पेपर टेक्सचर, फॉन्ट और सील स्टाइल बदलकर Live Preview में तुरंत देखें।',
        'Create Certificate PDF बटन दबाएं और हाई-रेजोल्यूशन प्रिंट-रेडी सर्टिफिकेट डाउनलोड करें।',
      ],
      tip: 'अपलोड की गई फोटो के रंगों और साफ टेक्स्ट के बेहतरीन तालमेल के लिए Matched Theme या Overlay मोड आजमाएं।',
    },
  },
  'letter-to-pdf': {
    en: {
      steps: [
        'Choose letter style/tone (Formal Business, Cover Letter, Resignation, Notice) and enter sender/recipient details.',
        'Write your subject line, salutation, body paragraphs, and sign-off.',
        'Adjust font family, color accent, and date formatting.',
        'Click Generate Letter PDF and download your neatly formatted letter.',
      ],
      tip: 'Keep paragraphs separated by blank lines for clean automatic spacing.',
    },
    hi: {
      steps: [
        'पत्र का प्रकार चुनें और भेजने वाले व पाने वाले का पता/नाम भरें।',
        'विषय (Subject), संबोधन और पत्र का मुख्य टेक्स्ट लिखें।',
        'फॉन्ट और लेआउट स्टाइल चुनें।',
        'Generate Letter PDF दबाएं और ऑफिशियल पत्र डाउनलोड करें।',
      ],
      tip: 'साफ लेआउट के लिए हर पैराग्राफ के बीच एक खाली लाइन छोड़ें।',
    },
  },
  'poster-to-pdf': {
    en: {
      steps: [
        'Enter event headline, subtitle, date/time, venue, CTA badge, and description.',
        'Select visual layout style, color palette, and optional uploaded event graphic/QR.',
        'Preview proportions and paper size (A4 / A3).',
        'Click Create Poster PDF and download your print-ready flyer.',
      ],
      tip: 'Short, punchy headlines make printed and digital event posters stand out cleanly.',
    },
    hi: {
      steps: [
        'इवेंट या पोस्टर की मुख्य हेडिंग, तारीख, समय और स्थान दर्ज करें।',
        'पसंदीदा कलर थीम, लेआउट स्टाइल और वैकल्पिक फोटो चुनें।',
        'पेपर साइज (A4/A3) सेट करें।',
        'Create Poster PDF दबाएं और प्रिंट-रेडी पोस्टर डाउनलोड करें।',
      ],
      tip: 'छोटी और आकर्षक हेडिंग रखने से पोस्टर दूर से भी साफ पढ़ा जाता है।',
    },
  },
  'resize-image': {
    en: {
      steps: [
        'Upload your image (JPG, PNG, or WEBP).',
        'Set exact Width × Height pixels or tap a quick percentage scale button (25%, 50%, 150%, 200%).',
        'Choose Fit Mode (Stretch, Contain with padding, or Cover) and output format.',
        'Click Resize & Save Image and download your resized photo.',
      ],
      tip: 'Keep Aspect Ratio locked to prevent faces or logos from stretching.',
    },
    hi: {
      steps: [
        'अपनी इमेज (JPG, PNG या WEBP) अपलोड करें।',
        'नया Width और Height पिक्सल डालें या 25%, 50%, 150% जैसे क्विक बटन दबाएं।',
        'Fit Mode और आउटपुट फॉर्मेट चुनें।',
        'Resize & Save Image बटन दबाकर नई इमेज डाउनलोड करें।',
      ],
      tip: 'फोटो को खिंचने या खराब होने से बचाने के लिए Lock Aspect Ratio ऑन रखें।',
    },
  },
  'convert-image': {
    en: {
      steps: [
        'Upload your source image file.',
        'Pick target output format: PNG (lossless & transparent), JPG (compact photos), or WEBP (modern web).',
        'Adjust export quality, optional max dimension cap, or JPG matte background color.',
        'Click Convert Image and download the converted file.',
      ],
      tip: 'When converting transparent PNG to JPG, choose a clean white or custom matte background color.',
    },
    hi: {
      steps: [
        'अपनी फोटो अपलोड करें।',
        'नया फॉर्मेट चुनें: PNG, JPG या WEBP।',
        'क्वालिटी, मैक्सिमम साइज या JPG के लिए बैकग्राउंड रंग सेट करें।',
        'Convert Image बटन दबाएं और बदली हुई इमेज डाउनलोड करें।',
      ],
      tip: 'पारदर्शी PNG को JPG में बदलते समय सही बैकग्राउंड रंग (जैसे सफेद) चुनें।',
    },
  },
  'crop-image': {
    en: {
      steps: [
        'Upload your image to inspect it in the live crop preview.',
        'Select Aspect Ratio (Free, 1:1 Square, 16:9, 4:3, 4:5, 9:16) or switch between Crop Box & Margin Trim.',
        'Adjust X/Y position and Width/Height sliders while checking the live crop frame.',
        'Click Crop & Save Image and download the cropped photo.',
      ],
      tip: 'Use 1:1 Square for profile pictures and 16:9 for banners or thumbnails.',
    },
    hi: {
      steps: [
        'फोटो अपलोड करें ताकि लाइव क्रॉप प्रीव्यू दिख सके।',
        'अनुपात (1:1 Square, 16:9, 4:3 या Free) चुनें और स्लाइडर से क्रॉप बॉक्स सेट करें।',
        'लाइव प्रीव्यू में पक्का करें कि जरूरी हिस्सा बॉक्स के अंदर है।',
        'Crop & Save Image बटन दबाकर फोटो डाउनलोड करें।',
      ],
      tip: 'प्रोफाइल फोटो के लिए 1:1 और थंबनेल के लिए 16:9 अनुपात चुनें।',
    },
  },
  'sign-image': {
    en: {
      steps: [
        'Upload your photo, certificate, or ID image.',
        'Draw your signature in the locked pad, type your signature, or press/upload an Official Stamp.',
        'Select signature placement corner or custom coordinates, scale size, and ink color.',
        'Click Sign & Save Image and download your signed picture.',
      ],
      tip: 'Use PNG output if you want lossless sharp ink edges on scanned forms.',
    },
    hi: {
      steps: [
        'जिस फोटो या इमेज पर साइन करना है उसे अपलोड करें।',
        'हाथ से सिग्नेचर बनाएं (Draw), टाइप करें या ऑफिशियल स्टैम्प चुनें।',
        'इमेज पर साइन की जगह, साइज और स्याही का रंग सेट करें।',
        'Sign & Save Image दबाकर साइन की गई फोटो डाउनलोड करें।',
      ],
      tip: 'साफ और क्रिस्प सिग्नेचर के लिए PNG या उच्च क्वालिटी JPG फॉर्मेट चुनें।',
    },
  },
  'color-picker': {
    en: {
      steps: [
        'Upload an image or screenshot to extract its color palette.',
        'Click anywhere on the image canvas to pick an exact pixel color or view auto-extracted dominant swatches.',
        'Copy HEX, RGB, or HSL codes with one click.',
        'Optionally export the full color palette sheet as a PNG swatch card, CSS variables, or JSON.',
      ],
      tip: 'Great for matching brand colors directly from logos, posters, or UI screenshots.',
    },
    hi: {
      steps: [
        'कोई फोटो या लोगो इमेज अपलोड करें।',
        'इमेज पर कहीं भी क्लिक करके उसका सटीक रंग चुनें या प्रमुख रंगों की पैलेट देखें।',
        'HEX, RGB या HSL कोड एक क्लिक में कॉपी करें।',
        'चाहें तो पूरी कलर पैलेट को PNG, CSS या JSON के रूप में डाउनलोड करें।',
      ],
      tip: 'अपने डिज़ाइन या वेबसाइट के लिए किसी फोटो से सटीक ब्रांड कलर निकालने में बहुत उपयोगी है।',
    },
  },
  'pdf-converter': {
    en: {
      steps: [
        'Upload your PDF file.',
        'Select target export format: Word (.docx), Text (.txt), HTML, Excel (.xlsx), JPG, or PNG.',
        'Configure quality, page range, or formatting options for the chosen output.',
        'Click Convert PDF and download the converted file or ZIP bundle.',
      ],
      tip: 'Switch target formats easily in one place without re-uploading your PDF.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'आउटपुट फॉर्मेट चुनें: Word, Text, HTML, Excel, JPG या PNG।',
        'जरूरी क्वालिटी और पेज विकल्प सेट करें।',
        'Convert PDF बटन पर क्लिक करके नई फाइल डाउनलोड करें।',
      ],
      tip: 'एक ही जगह से बिना फाइल दोबारा अपलोड किए अलग-अलग फॉर्मेट में बदल सकते हैं।',
    },
  },
  'edit-pdf': {
    en: {
      steps: [
        'Upload your PDF document to inspect pages and add elements.',
        'Add custom text blocks, highlight rectangles, callouts, shapes, or watermark overlays on any page.',
        'Adjust coordinates, font size, color, and opacity for each added element.',
        'Click Save Edited PDF and download your updated document.',
      ],
      tip: 'Preview Page 1 before downloading to verify alignment of added text and highlights.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'जिस पेज पर बदलाव करना है उस पर नया टेक्स्ट, शेप, बॉक्स या हाईलाइट जोड़ें।',
        'जोड़े गए एलिमेंट का रंग, साइज और पोजीशन सेट करें।',
        'Save Edited PDF दबाएं और एडिट की गई PDF डाउनलोड करें।',
      ],
      tip: 'डाउनलोड करने से पहले पेज का प्रीव्यू जांच लें ताकि टेक्स्ट सही जगह दिखे।',
    },
  },
  'pdf-reader': {
    en: {
      steps: [
        'Upload any PDF document.',
        'Click Open PDF Reader to render pages crisply inside the built-in viewer.',
        'Use Prev/Next buttons and Zoom In/Out controls (75%–175%) to read comfortably.',
        'Optionally copy extracted page text or download a clean reader copy.',
      ],
      tip: 'Works completely offline inside your browser without uploading files to external servers.',
    },
    hi: {
      steps: [
        'अपनी PDF फाइल अपलोड करें।',
        'Open PDF Reader बटन दबाएं ताकि सभी पेज साफ दिखाई दें।',
        'Prev/Next बटनों से पेज बदलें और Zoom In/Out से टेक्स्ट बड़ा-छोटा करके पढ़ें।',
        'चाहें तो टेक्स्ट कॉपी करें या फाइल सेव करें।',
      ],
      tip: 'पूरी तरह सुरक्षित और प्राइवेट—फाइल केवल आपके डिवाइस पर खुलती है।',
    },
  },
  'pdf-form-filler': {
    en: {
      steps: [
        'Upload an interactive fillable PDF form.',
        'The workspace automatically detects text fields, checkboxes, dropdowns, and radio options.',
        'Fill in every field directly inside the workspace and choose whether to flatten/lock values.',
        'Click Fill & Save Form PDF to download your completed form.',
      ],
      tip: 'Keep Flatten enabled when submitting completed government or HR forms so fields stay locked.',
    },
    hi: {
      steps: [
        'अपना भरने योग्य (Fillable) PDF फॉर्म अपलोड करें।',
        'सिस्टम अपने-आप फॉर्म के सभी टेक्स्ट बॉक्स, चेकबॉक्स और ड्रॉपडाउन दिखा देगा।',
        'सभी जानकारी भरें और जरूरत हो तो लॉक (Flatten) विकल्प चुनें।',
        'प्रोसेस बटन दबाकर भरा हुआ PDF फॉर्म डाउनलोड करें।',
      ],
      tip: 'फॉर्म जमा करने से पहले Flatten ऑन करने से भरी हुई जानकारी कोई बदल नहीं सकता।',
    },
  },
  'share-pdf': {
    en: {
      steps: [
        'Upload the PDF document you want to package for sharing.',
        'Enter share title, sender/recipient note, optimization level, and optional QR cover badge.',
        'Click Prepare Share PDF to optimize size and generate a scannable QR badge.',
        'Click Share Now or Download to send your ready-to-share packet.',
      ],
      tip: 'Choose Compact Share optimization to keep large PDFs fast over WhatsApp or email.',
    },
    hi: {
      steps: [
        'शेयर करने के लिए अपनी PDF फाइल अपलोड करें।',
        'टाइटल, नोट, ऑप्टिमाइज़ेशन लेवल और वैकल्पिक कवर पेज/QR बैज चुनें।',
        'Prepare Share PDF दबाएं।',
        'सीधे Share Now करें या फाइल और QR कोड डाउनलोड करके भेजें।',
      ],
      tip: 'व्हाट्सएप या ईमेल पर जल्दी भेजने के लिए Compact Share मोड का उपयोग करें।',
    },
  },
  'request-signatures': {
    en: {
      steps: [
        'Upload the contract or PDF agreement requiring signatures.',
        'Enter Recipient Name, Email, Role, Message, Due Date, and Stamp Style.',
        'Choose Signature Block Placement (Bottom of Last Page, Dedicated Sign Page, or All Pages) and accent color.',
        'Click Prepare Signature Request and download or share the signature-ready PDF.',
      ],
      tip: 'Enable Request ID & Date Line to give signers a formal authorization block.',
    },
    hi: {
      steps: [
        'वह PDF दस्तावेज़ अपलोड करें जिस पर किसी से साइन करवाने हैं।',
        'प्राप्तकर्ता का नाम, ईमेल, पद, संदेश और तारीख भरें।',
        'सिग्नेचर ब्लॉक की जगह (आखिरी पेज, नया पेज या सभी पेज) और रंग चुनें।',
        'प्रोसेस बटन दबाएं और सिग्नेचर बॉक्स वाली PDF डाउनलोड या शेयर करें।',
      ],
      tip: 'प्रोफेशनल लुक के लिए Date Line और Request ID विकल्प को ऑन रखें।',
    },
  },
  'repair-pdf': {
    en: {
      steps: [
        'Upload a corrupted, damaged, or non-opening PDF file.',
        'Select repair mode (Structural Rebuild, Re-index Cross References, or Deep Page Recovery).',
        'Click Repair PDF to recover readable objects and rebuild valid PDF headers.',
        'Download the repaired PDF and verify it opens cleanly.',
      ],
      tip: 'Deep Page Recovery helps rescue readable pages even when file headers are damaged.',
    },
    hi: {
      steps: [
        'खराब या न खुलने वाली PDF फाइल अपलोड करें।',
        'रिपेयर मोड (Structural Rebuild या Deep Page Recovery) चुनें।',
        'Repair PDF बटन पर क्लिक करें।',
        'ठीक की गई नई PDF डाउनलोड करके खोलें।',
      ],
      tip: 'यदि फाइल का हेडर खराब हो तो Deep Page Recovery से पेज निकालने में मदद मिलती है।',
    },
  },
  'upscale-image': {
    en: {
      steps: [
        'Upload a small or low-resolution photo (JPG, PNG, WEBP).',
        'Select Upscale Multiplier (2x, 3x, or 4x) and Edge Sharpening / Denoise sliders.',
        'Pick output format and clarity enhancement presets.',
        'Click Upscale Image, compare the crisp result, and click Download.',
      ],
      tip: '2x upscale with subtle edge sharpening produces natural, crisp portraits and text.',
    },
    hi: {
      steps: [
        'छोटी या कम रेजोल्यूशन वाली फोटो अपलोड करें।',
        'अपस्केल स्केल (2x, 3x, या 4x) और शार्पनिंग/डीनॉइज स्लाइडर चुनें।',
        'आउटपुट फॉर्मेट चुनकर Upscale Image बटन दबाएं।',
        'बेहतर क्लैरिटी वाली HD फोटो प्रीव्यू देखें और डाउनलोड करें।',
      ],
      tip: 'चेहरे और टेक्स्ट की प्राकृतिक स्पष्टता के लिए 2x स्केल और मध्यम शार्पनिंग सबसे अच्छी रहती है।',
    },
  },
  'remove-background': {
    en: {
      steps: [
        'Upload a portrait, product photo, signature, or logo.',
        'Choose background removal mode (Auto Subject / Solid Backdrop Color / Stamp Cutout) and sensitivity threshold.',
        'Optionally pick a transparent PNG cutout or replace background with white/solid studio color.',
        'Click Remove Background and download your clean cutout.',
      ],
      tip: 'For transparent cutouts, make sure output format is set to PNG.',
    },
    hi: {
      steps: [
        'फोटो, प्रोडक्ट, लोगो या सिग्नेचर की इमेज अपलोड करें।',
        'बैकग्राउंड हटाने का मोड और सेंसिटिविटी स्लाइडर सेट करें।',
        'पारदर्शी (Transparent) कटआउट के लिए PNG फॉर्मेट या नया बैकग्राउंड रंग चुनें।',
        'Remove Background बटन दबाएं और बिना बैकग्राउंड की फोटो डाउनलोड करें।',
      ],
      tip: 'पारदर्शी बैकग्राउंड के लिए आउटपुट फॉर्मेट हमेशा PNG रखें।',
    },
  },
  'meme-generator': {
    en: {
      steps: [
        'Upload any image or photo template.',
        'Enter Top Text and Bottom Text (plus optional font size, stroke color, and text color).',
        'Preview placement and choose JPG or PNG output.',
        'Click Generate Meme and download your share-ready meme.',
      ],
      tip: 'White bold text with a black outline stays readable over any bright or dark image.',
    },
    hi: {
      steps: [
        'अपनी पसंद की कोई फोटो अपलोड करें।',
        'ऊपर (Top Text) और नीचे (Bottom Text) का कैप्शन लिखें व फॉन्ट साइज/रंग चुनें।',
        'Generate Meme बटन पर क्लिक करें।',
        'प्रीव्यू देखकर शेयर करने के लिए मीम डाउनलोड करें।',
      ],
      tip: 'काले आउटलाइन के साथ सफेद बोल्ड टेक्स्ट हर तरह की फोटो पर साफ दिखता है।',
    },
  },
  'photo-editor': {
    en: {
      steps: [
        'Upload the photo you want to enhance.',
        'Adjust Brightness, Contrast, Saturation, Warmth/Hue, Sharpness, or apply quick studio filter presets.',
        'Inspect adjustments in the live interactive preview.',
        'Click Apply & Save Photo and download your edited image.',
      ],
      tip: 'Slight contrast (+10%) and saturation (+8%) boosts dull mobile photos naturally.',
    },
    hi: {
      steps: [
        'अपनी फोटो अपलोड करें।',
        'Brightness, Contrast, Saturation, Sharpness या रेडीमेड फिल्टर प्रीसेट सेट करें।',
        'लाइव प्रीव्यू में बदलाव तुरंत देखें।',
        'Apply बटन दबाकर एडिट की गई फोटो डाउनलोड करें।',
      ],
      tip: 'थोड़ा सा Contrast और Sharpness बढ़ाने से धुंधली या फीकी फोटो जीवंत दिखने लगती है।',
    },
  },
  'rotate-image': {
    en: {
      steps: [
        'Upload your photo (JPG, PNG, or WEBP).',
        'Choose rotation angle (90° Left, 90° Right, 180°, or custom angle) and optional Horizontal/Vertical flip.',
        'Select output format and quality.',
        'Click Rotate & Save Image and download your oriented photo.',
      ],
      tip: 'Use Horizontal Flip to fix reversed selfie camera photos.',
    },
    hi: {
      steps: [
        'अपनी फोटो अपलोड करें।',
        'रोटेशन एंगल (90°, 180°, 270°) या Flip (बाएं-दाएं / ऊपर-नीचे पलटना) चुनें।',
        'आउटपुट फॉर्मेट चुनें।',
        'प्रोसेस बटन दबाएं और सीधी की गई फोटो डाउनलोड करें।',
      ],
      tip: 'सेल्फी कैमरे से उल्टी आई फोटो को सुधारने के लिए Horizontal Flip का उपयोग करें।',
    },
  },
  'html-to-image': {
    en: {
      steps: [
        'Paste your HTML/CSS snippet or upload an .html file.',
        'Set viewport canvas width, padding, background color, and export image format (PNG/JPG/WEBP).',
        'Click Render HTML to Image to capture crisp graphics.',
        'Preview the rendered image and click Download.',
      ],
      tip: 'Use inline CSS styles inside your HTML for exact colors, badges, and cards.',
    },
    hi: {
      steps: [
        'अपना HTML/CSS कोड पेस्ट करें या .html फाइल अपलोड करें।',
        'इमेज की चौड़ाई, बैकग्राउंड रंग और फॉर्मेट (PNG/JPG/WEBP) चुनें।',
        'Render बटन पर क्लिक करें।',
        'तैयार ग्राफिक इमेज को प्रीव्यू करें और डाउनलोड करें।',
      ],
      tip: 'सटीक रंग और स्टाइल के लिए HTML में इनलाइन CSS का उपयोग करें।',
    },
  },
  'watermark-image': {
    en: {
      steps: [
        'Upload the photo you want to brand or protect.',
        'Choose Text Watermark or Logo Image Stamp, then customize text, opacity, angle, size, and position (Corner, Center, or Full Tile).',
        'Choose output format (JPG/PNG/WEBP) and quality.',
        'Click Apply Watermark to Image and download your protected photo.',
      ],
      tip: 'Use tiled watermarks on portfolio samples and corner logos on finished social posts.',
    },
    hi: {
      steps: [
        'जिस फोटो पर वॉटरमार्क लगाना है उसे अपलोड करें।',
        'Text या Logo Image चुनकर टेक्स्ट, ओपेसिटी, एंगल और पोजीशन (कोना, बीच या Tile) सेट करें।',
        'आउटपुट फॉर्मेट चुनें।',
        'Apply Watermark दबाएं और ब्रांडेड फोटो डाउनलोड करें।',
      ],
      tip: 'सैंपल फोटो सुरक्षित रखने के लिए Tile मोड और हल्की ओपेसिटी का उपयोग करें।',
    },
  },
  'blur-face': {
    en: {
      steps: [
        'Upload a photo containing faces, license plates, or private details to hide.',
        'Click directly on the preview image to place blur circles or rectangular mask bars (add multiple regions if needed).',
        'Choose blur style (Gaussian Blur, Pixel Mosaic, or Solid Blackout), size, and intensity.',
        'Click Apply Privacy Blur and download the anonymized photo.',
      ],
      tip: 'You can add multiple independent blur spots on one photo to cover multiple faces or IDs.',
    },
    hi: {
      steps: [
        'वह फोटो अपलोड करें जिसमें चेहरा, नंबर प्लेट या निजी जानकारी छिपानी है।',
        'प्रीव्यू इमेज पर क्लिक करके ब्लर गोला या बॉक्स रखें (एक साथ कई जगह भी चुन सकते हैं)।',
        'ब्लर स्टाइल (Gaussian Blur, Pixel Mosaic या Blackout), साइज और तीव्रता सेट करें।',
        'Apply Privacy Blur बटन दबाएं और सुरक्षित फोटो डाउनलोड करें।',
      ],
      tip: 'एक ही फोटो में कई चेहरे या दस्तावेज़ नंबर छिपाने के लिए एक से अधिक ब्लर रीजन जोड़ सकते हैं।',
    },
  },
  'exam-form-prepper': {
    en: {
      steps: [
        'Upload your marksheets, certificates, ID cards, or scanned photos (PDF, JPG, PNG, WEBP).',
        'Drag or reorder files into the exact sequence required by your exam or government portal.',
        'Enable auto-crop dark edges and pick your strict target KB limit (e.g. 100 KB, 200 KB, 500 KB, or custom).',
        'Click Build Form PDF to generate a sharp, portal-ready document within the exact KB budget.',
      ],
      tip: 'Choose the exact portal preset (SSC, UPSC, NEET, JEE, or custom KB) so your upload passes size checks on the first try.',
    },
    hi: {
      steps: [
        'अपनी मार्कशीट, सर्टिफिकेट, आईडी कार्ड या स्कैन फोटो (PDF, JPG, PNG, WEBP) अपलोड करें।',
        'एग्ज़ाम या सरकारी पोर्टल के अनुसार फाइलों का सही क्रम सेट करें।',
        'काले किनारे ऑटो-क्रॉप ऑन करें और सटीक KB लिमिट (100 KB, 200 KB, 500 KB या कस्टम) चुनें।',
        'तैयार बटन पर क्लिक करें और तय KB के अंदर साफ़ PDF डाउनलोड करें।',
      ],
      tip: 'SSC, UPSC या किसी भी फॉर्म पोर्टल के लिए सही KB प्रीसेट चुनने से अपलोड पहली बार में पास हो जाता है।',
    },
  },
  'pdf-clutter-stripper': {
    en: {
      steps: [
        'Upload your PDF containing repeated headers, footers, watermark links, or blank pages.',
        'Inspect the live preview to adjust top/bottom strip zones and blank-page sensitivity.',
        'Review automatically detected blank or cluttered pages and toggle any page if needed.',
        'Click Clean PDF to export a clutter-free document ready for reading or printing.',
      ],
      tip: 'Use the live red trim guides to avoid accidentally clipping page numbers or main body lines.',
    },
    hi: {
      steps: [
        'वह PDF अपलोड करें जिसमें बार-बार आने वाले हेडर, फुटर, विज्ञापन लिंक या खाली पन्ने हों।',
        'लाइव प्रीव्यू देखकर ऊपर/नीचे हटाने का हिस्सा और खाली पेज की सेंसिटिविटी सेट करें।',
        'ऑटो-डिटेक्ट हुए खाली या बेकार पन्नों को जांचें और चाहें तो ऑन/ऑफ करें।',
        'Clean PDF पर क्लिक करें और बिल्कुल साफ़ PDF डाउनलोड करें।',
      ],
      tip: 'लाइव प्रीव्यू गाइड देखकर सीमा सेट करें ताकि मुख्य टेक्स्ट या पेज नंबर न कटें।',
    },
  },
  'pdf-reading-analyzer': {
    en: {
      steps: [
        'Upload any PDF book, study notes, or report you want to analyze.',
        'Set your reading speed (words per minute) to calculate accurate study or reading time.',
        'Explore the page-by-page word/image density map and extracted key headings index.',
        'Export the full summary and key outline as a clean TXT or PDF study sheet.',
      ],
      tip: 'Use the density heatmap to spot heavy chapters versus light diagram pages before exam revision.',
    },
    hi: {
      steps: [
        'कोई भी PDF किताब, नोट्स या रिपोर्ट अपलोड करें जिसे आप एनालाइज़ करना चाहते हैं।',
        'अपनी पढ़ने की गति (शब्द प्रति मिनट) सेट करें ताकि सटीक रीडिंग टाइम पता चल सके।',
        'पेज-वाइज़ टेक्स्ट/इमेज डेंसिटी मैप और मुख्य हेडिंग्स की इंडेक्स सूची देखें।',
        'पूरी रिपोर्ट और मुख्य नोट्स को TXT या PDF में डाउनलोड करें।',
      ],
      tip: 'एग्ज़ाम रिवीजन से पहले डेंसिटी मैप से भारी चैप्टर और आसान पेजों का तुरंत अंदाज़ा लगाया जा सकता है।',
    },
  },
  'booklet-duplex-simulator': {
    en: {
      steps: [
        'Upload the PDF document you want to print as a folded 2-Up booklet, 4-Up handout, or duplex stack.',
        'Select booklet imposition mode, binding side, gutter margin, and paper orientation.',
        'Preview front and back sheet pairs side-by-side to verify exact page order before wasting paper.',
        'Export the print-ready imposed PDF and print with standard double-sided flip settings.',
      ],
      tip: 'Always check the Front/Back sheet preview and choose Short-Edge Flip for landscape 2-Up booklets.',
    },
    hi: {
      steps: [
        'वह PDF अपलोड करें जिसे आप 2-Up बुकलेट, 4-Up हैंडआउट या डुप्लेक्स (दोनों तरफ़) प्रिंट करना चाहते हैं।',
        'बुकलेट मोड, बाइंडिंग साइड, गटर मार्जिन और पेपर ओरिएंटेशन चुनें।',
        'कागज़ बर्बाद करने से पहले फ्रंट और बैक शीट का लाइव प्रीव्यू जांच लें।',
        'प्रिंट-रेडी PDF डाउनलोड करें और डबल-साइड प्रिंटिंग में इस्तेमाल करें।',
      ],
      tip: 'लैंडस्केप 2-Up बुकलेट प्रिंट करते समय प्रिंटर सेटिंग में Short-Edge Flip चुनना सबसे सही रहता है।',
    },
  },
  'pdf-privacy-sanitizer': {
    en: {
      steps: [
        'Upload the PDF you plan to share publicly or submit to external portals.',
        'Review the automatic privacy audit showing hidden Author, Creator software, dates, XMP, annotations, and form data.',
        'Select which hidden metadata fields and private traces you want permanently scrubbed.',
        'Click Sanitize PDF, verify the Before/After privacy report, and download your zero-trace file.',
      ],
      tip: 'Run this sanitizer before uploading resumes, legal drafts, or public reports to remove hidden author names and edit history.',
    },
    hi: {
      steps: [
        'वह PDF अपलोड करें जिसे आप पब्लिकली शेयर या किसी पोर्टल पर अपलोड करने वाले हैं।',
        'ऑटोमैटिक प्राइवेसी ऑडिट में छिपा Author नाम, सॉफ्टवेयर, तारीख, XMP, कमेंट्स और फॉर्म डेटा देखें।',
        'वे सभी छिपी जानकारियाँ चुनें जिन्हें आप स्थायी रूप से हटाना चाहते हैं।',
        'Sanitize PDF दबाएं, Before/After रिपोर्ट जांचें और सुरक्षित PDF डाउनलोड करें।',
      ],
      tip: 'रिज़्यूमे, सरकारी या कानूनी दस्तावेज़ शेयर करने से पहले छिपा मेटाडेटा हटाना आपकी प्राइवेसी सुरक्षित रखता है।',
    },
  },
  'spot-diff-pdf': {
    en: {
      steps: [
        'Upload the Original (Old) PDF on the left and the Revised (New) PDF on the right.',
        'Run page-by-page comparison to highlight pixel and text differences clearly in red.',
        'Turn on "Only Changed Pages" to jump straight to modified sections without scrolling unchanged pages.',
        'Export a visual Diff Report PDF containing all changed pages for quick team review.',
      ],
      tip: 'Ideal for verifying revised contracts, updated invoices, or corrected exam answer keys in seconds.',
    },
    hi: {
      steps: [
        'बाईं ओर पुराना (Original) PDF और दाईं ओर नया (Revised) PDF अपलोड करें।',
        'पेज-बाय-पेज तुलना चलाएं ताकि हर छोटा-बड़ा बदलाव लाल हाइलाइट में साफ दिखे।',
        'सिर्फ़ बदले हुए पेज देखने के लिए "Only Changed Pages" फ़िल्टर ऑन करें।',
        'सारे बदलावों वाली Diff Report PDF डाउनलोड करके टीम या क्लाइंट के साथ साझा करें।',
      ],
      tip: 'नए कॉन्ट्रैक्ट, इनवॉइस या संशोधित नोट्स में बदलाव पकड़ने के लिए यह सबसे तेज़ तरीका है।',
    },
  },
};

const DOC_FORMAT_META: Record<string, { label: string; ext: string }> = {
  'odt-to-pdf': { label: 'ODT (OpenDocument Text)', ext: '.odt' },
  'ods-to-pdf': { label: 'ODS (OpenDocument Spreadsheet)', ext: '.ods' },
  'odp-to-pdf': { label: 'ODP (OpenDocument Presentation)', ext: '.odp' },
  'rtf-to-pdf': { label: 'RTF (Rich Text Format)', ext: '.rtf' },
  'hwp-to-pdf': { label: 'HWP (Hangul Document)', ext: '.hwp' },
  'epub-to-pdf': { label: 'EPUB (eBook)', ext: '.epub' },
  'zip-to-pdf': { label: 'ZIP Archive (Bundled docs/images)', ext: '.zip' },
  'csv-to-pdf': { label: 'CSV Spreadsheet', ext: '.csv' },
  'pages-to-pdf': { label: 'Apple Pages Document', ext: '.pages' },
};

const DOC_FORMAT_GUIDES: Record<string, BilingualToolGuide> = Object.fromEntries(
  Object.entries(DOC_FORMAT_META).map(([id, meta]) => [id, createDocGuide(meta.label, meta.ext)])
);

function createDocGuide(label: string, ext: string): BilingualToolGuide {
  return {
    en: {
      steps: [
        `Upload your ${label} (${ext}) file using the upload box.`,
        'Adjust page orientation, font size, margins, and optional page numbers.',
        'Click Convert to PDF to typeset the file cleanly inside your browser.',
        'Preview Page 1 and click Download to save your PDF.',
      ],
      tip: `For wide ${ext} tables or multi-section files, choose Landscape orientation for extra horizontal room.`,
    },
    hi: {
      steps: [
        `अपनी ${label} (${ext}) फाइल अपलोड करें।`,
        'पेज ओरिएंटेशन, फॉन्ट साइज, मार्जिन और पेज नंबर विकल्प सेट करें।',
        'PDF में बदलने के बटन पर क्लिक करें।',
        'पेज 1 का प्रीव्यू देखें और तैयार PDF डाउनलोड करें।',
      ],
      tip: `${ext} फाइलों में चौड़े टेक्स्ट या टेबल के लिए लैंडस्केप ओरिएंटेशन चुनना बेहतर रहता है।`,
    },
  };
}

interface LoadedGuideBundle {
  guides: Record<string, ToolHowToGuide>;
  createDocGuide: (label: string, ext: string) => ToolHowToGuide;
  fallbackGuide: (isFormOrText: boolean) => ToolHowToGuide;
}

const LOCALE_GUIDE_CACHE: Partial<Record<SupportedLanguage, LoadedGuideBundle>> = {};
const LOCALE_GUIDE_PROMISES: Partial<Record<SupportedLanguage, Promise<boolean>>> = {};

export async function ensureGuideLocaleLoaded(lang: SupportedLanguage): Promise<boolean> {
  if (lang === 'en' || lang === 'hi' || LOCALE_GUIDE_CACHE[lang]) return false;
  if (LOCALE_GUIDE_PROMISES[lang]) return LOCALE_GUIDE_PROMISES[lang]!;

  const loader = (async () => {
    try {
      let bundle: LoadedGuideBundle | undefined;
      switch (lang) {
        case 'es': {
          const m = await import('./guideLocales/es');
          bundle = { guides: m.GUIDE_ES, createDocGuide: m.createDocGuideEs, fallbackGuide: m.fallbackGuideEs };
          break;
        }
        case 'de': {
          const m = await import('./guideLocales/de');
          bundle = { guides: m.GUIDE_DE, createDocGuide: m.createDocGuideDe, fallbackGuide: m.fallbackGuideDe };
          break;
        }
        case 'fr': {
          const m = await import('./guideLocales/fr');
          bundle = { guides: m.GUIDE_FR, createDocGuide: m.createDocGuideFr, fallbackGuide: m.fallbackGuideFr };
          break;
        }
        case 'pt': {
          const m = await import('./guideLocales/pt');
          bundle = { guides: m.GUIDE_PT, createDocGuide: m.createDocGuidePt, fallbackGuide: m.fallbackGuidePt };
          break;
        }
        case 'id': {
          const m = await import('./guideLocales/id');
          bundle = { guides: m.GUIDE_ID, createDocGuide: m.createDocGuideId, fallbackGuide: m.fallbackGuideId };
          break;
        }
        case 'ru': {
          const m = await import('./guideLocales/ru');
          bundle = { guides: m.GUIDE_RU, createDocGuide: m.createDocGuideRu, fallbackGuide: m.fallbackGuideRu };
          break;
        }
        case 'ar': {
          const m = await import('./guideLocales/ar');
          bundle = { guides: m.GUIDE_AR, createDocGuide: m.createDocGuideAr, fallbackGuide: m.fallbackGuideAr };
          break;
        }
        case 'zh': {
          const m = await import('./guideLocales/zh');
          bundle = { guides: m.GUIDE_ZH, createDocGuide: m.createDocGuideZh, fallbackGuide: m.fallbackGuideZh };
          break;
        }
        case 'ja': {
          const m = await import('./guideLocales/ja');
          bundle = { guides: m.GUIDE_JA, createDocGuide: m.createDocGuideJa, fallbackGuide: m.fallbackGuideJa };
          break;
        }
      }
      if (bundle) {
        LOCALE_GUIDE_CACHE[lang] = bundle;
        return true;
      }
    } catch {
      // Ignore load error and gracefully fall back to English guide
    }
    return false;
  })();

  LOCALE_GUIDE_PROMISES[lang] = loader;
  return loader;
}

export function getToolHowToGuide(
  tool: ToolDefinition,
  lang: SupportedLanguage = 'en'
): ToolHowToGuide {
  const isFormOrText = tool.inputType === 'none' || tool.inputType === 'form' || tool.inputType === 'text';

  if (lang === 'hi') {
    const entry = TOOL_GUIDES[tool.id] || DOC_FORMAT_GUIDES[tool.id];
    if (entry) return entry.hi;
    return {
      steps: [
        isFormOrText
          ? 'ऊपर दिए गए फॉर्म या टेक्स्ट बॉक्स में अपनी आवश्यक जानकारी दर्ज करें।'
          : 'ऊपर दिए गए अपलोड बॉक्स से अपनी फाइल चुनें या ड्रैग-ड्रॉप करें।',
        'उपलब्ध सेटिंग्स और आउटपुट विकल्पों को अपनी जरूरत के अनुसार एडजस्ट करें।',
        'नीचे दिए गए मुख्य प्रोसेस बटन पर क्लिक करें और प्रोसेसिंग पूरी होने दें।',
        'आउटपुट प्रीव्यू जांचें और डाउनलोड बटन पर क्लिक करके फाइल सेव करें।',
      ],
      tip: 'सभी फाइलें सीधे आपके ब्राउज़र में सुरक्षित रूप से प्रोसेस होती हैं।',
    };
  }

  if (lang !== 'en') {
    const bundle = LOCALE_GUIDE_CACHE[lang];
    if (bundle) {
      if (bundle.guides[tool.id]) {
        return bundle.guides[tool.id];
      }
      const docMeta = DOC_FORMAT_META[tool.id];
      if (docMeta) {
        return bundle.createDocGuide(docMeta.label, docMeta.ext);
      }
      return bundle.fallbackGuide(isFormOrText);
    }
  }

  const entry = TOOL_GUIDES[tool.id] || DOC_FORMAT_GUIDES[tool.id];
  if (entry) return entry.en;

  return {
    steps: [
      isFormOrText
        ? 'Enter your details or text content in the input panel above.'
        : 'Upload your file(s) using the upload zone above.',
      'Adjust the tool settings and output preferences as needed.',
      'Click the main action button to process your file.',
      'Check the output preview and click Download to save the result.',
    ],
    tip: 'All processing runs privately right inside your browser for speed and privacy.',
  };
}
