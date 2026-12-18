import { SupportedLanguage } from '../../types';

export function buildUniqueZipEntryName(rawName: string, usedNames: Set<string>): string {
  const safeName = rawName.replace(/[\\/:*?"<>|]+/g, '_') || 'file';
  if (!usedNames.has(safeName)) {
    usedNames.add(safeName);
    return safeName;
  }
  const dotIdx = safeName.lastIndexOf('.');
  const base = dotIdx > 0 ? safeName.slice(0, dotIdx) : safeName;
  const ext = dotIdx > 0 ? safeName.slice(dotIdx) : '';
  let counter = 2;
  let candidate = `${base}_${counter}${ext}`;
  while (usedNames.has(candidate)) {
    counter += 1;
    candidate = `${base}_${counter}${ext}`;
  }
  usedNames.add(candidate);
  return candidate;
}

export function sanitizeHtmlForPreview(rawHtml: string): string {
  if (typeof DOMParser === 'undefined' || !rawHtml) return '';
  try {
    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
    doc
      .querySelectorAll('script, iframe, object, embed, meta, base, link, form')
      .forEach((el) => el.remove());
    doc.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim().toLowerCase();
        if (name.startsWith('on')) {
          el.removeAttribute(attr.name);
        } else if (
          (name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action' || name === 'formaction') &&
          (val.startsWith('javascript:') || val.startsWith('vbscript:') || val.startsWith('data:text/html'))
        ) {
          el.removeAttribute(attr.name);
        }
      }
    });
    return doc.body?.innerHTML || '';
  } catch {
    return '';
  }
}

export interface DeviceMemorySnapshot {
  deviceRamGb?: number;
  remainingHeapBytes: number | null;
  isMobileOrTablet: boolean;
}

export function getDeviceMemorySnapshot(): DeviceMemorySnapshot {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const deviceRamGb = typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : undefined;
  const isMobileOrTablet = Boolean(nav?.userAgent && /Android|iPhone|iPad|iPod|Tablet|Mobile/i.test(nav.userAgent));

  let remainingHeapBytes: number | null = null;
  if (typeof performance !== 'undefined') {
    const perfMem = (performance as Performance & {
      memory?: { jsHeapSizeLimit?: number; usedJSHeapSize?: number };
    }).memory;
    if (
      perfMem &&
      typeof perfMem.jsHeapSizeLimit === 'number' &&
      typeof perfMem.usedJSHeapSize === 'number' &&
      perfMem.jsHeapSizeLimit > 0
    ) {
      remainingHeapBytes = Math.max(0, perfMem.jsHeapSizeLimit - perfMem.usedJSHeapSize);
    }
  }

  return { deviceRamGb, remainingHeapBytes, isMobileOrTablet };
}

export function buildLargeFileErrorGuidance(params: {
  toolId: string;
  files: File[];
  currentLang: SupportedLanguage;
  reasonCode?: string;
  rawError?: string;
}): { errorTitle: string; errorMessage: string; errorSolutions: string[] } {
  const { toolId, files, currentLang, reasonCode, rawError } = params;
  const isHi = currentLang === 'hi';
  const totalBytes = files.reduce((s, f) => s + f.size, 0);
  const maxBytes = files.reduce((m, f) => Math.max(m, f.size), 0);
  const displayMb = Math.max(1, Math.round((totalBytes || maxBytes) / (1024 * 1024)));
  const snap = getDeviceMemorySnapshot();
  const ramHint = snap.deviceRamGb
    ? `${snap.deviceRamGb} GB RAM`
    : snap.isMobileOrTablet
      ? isHi
        ? 'मोबाइल/टैबलेट ब्राउज़र'
        : 'Mobile/Tablet Browser'
      : isHi
        ? 'वर्तमान ब्राउज़र टैब'
        : 'Current Browser Tab';

  let baseTitle = isHi
    ? `ब्राउज़र मेमोरी कम पड़ने के कारण ${displayMb} MB फाइल प्रोसेस नहीं हो पाई (${ramHint})`
    : `Browser tab ran out of free memory while processing ${displayMb} MB (${ramHint})`;

  let reasonMsg = isHi
    ? 'पूरी प्रोसेसिंग बिना सर्वर के सीधे आपके ब्राउज़र में होती है। इस टैब में पर्याप्त खाली RAM न होने के कारण प्रोसेसिंग रुक गई।'
    : 'Processing runs 100% locally in your browser with zero server uploads. This browser tab ran low on free memory during execution.';

  if (reasonCode === 'merge-interleave-300mb') {
    reasonMsg = isHi
      ? 'Interleave मोड सभी बड़ी फाइलों को एक साथ RAM में खोलता है, जिससे बहुत बड़ी फाइलों पर ब्राउज़र की मेमोरी भर सकती है।'
      : 'Interleave mode must hold all large PDFs in memory simultaneously, which can exhaust tab memory on very large batches.';
  } else if (reasonCode === 'compress-raster-300mb') {
    reasonMsg = isHi
      ? 'Deep Image Shrink पूरे डॉक्यूमेंट के हर पेज को हाई-रेज़ॉल्यूशन इमेज में बदलता है, जिससे इस टैब की मेमोरी भर गई।'
      : 'Deep Image Shrink rasterizes pages into high-resolution bitmaps, which exceeded free tab memory.';
  } else if (reasonCode === 'protect-flatten-300mb') {
    reasonMsg = isHi
      ? 'Strict Read-Only (Flatten) मोड हर पेज को रेंडर करके दोबारा बनाता है, जिससे वर्तमान टैब की RAM भर गई।'
      : 'Strict Read-Only (Flatten) renders every page into a new image before encrypting, which exceeded free tab memory.';
  } else if (reasonCode === 'excel-unbounded-heavy') {
    reasonMsg = isHi
      ? 'इतनी बड़ी Excel फाइल की सभी शीट्स और सभी रो (Rows) एक साथ खोलने पर ब्राउज़र की RAM समाप्त हो गई।'
      : 'Loading every sheet and all rows of such a massive spreadsheet at once exceeded free browser memory.';
  } else if (reasonCode === 'giant-pdf-offset-limit') {
    baseTitle = isHi
      ? `बड़ी PDF फाइल (${displayMb} MB) के लिए मानक पेज-रेंडर लिमिट पार हुई`
      : `Standard PDF page reader hit a buffer offset limit on ${displayMb} MB`;
    reasonMsg = isHi
      ? '1.5 GB से बड़ी फाइलों पर मानक PDF रेंडरर ब्राउज़र की 32-बिट ऑफ़सेट सीमा से बाहर जा सकता है। इनके लिए Ultra-Scale Direct (10 GB+) इंजन आवश्यक है।'
      : 'Files larger than 1.5–2 GB can exceed standard browser PDF reader buffer offset limits. Use Ultra-Scale Direct (10 GB+) zero-buffer streaming instead.';
  } else if (reasonCode === 'heap-budget-exceeded' || reasonCode === 'low-ram-2gb' || reasonCode === 'low-ram-4gb') {
    reasonMsg = isHi
      ? `आपके वर्तमान ब्राउज़र टैब की खाली मेमोरी (${ramHint}) इस ${displayMb} MB फाइल के लिए कम पड़ गई।`
      : `Your current browser tab ran out of free memory (${ramHint}) for this ${displayMb} MB job.`;
  }

  const cleanDetail = rawError && !rawError.startsWith('__DEVICE_MEMORY_UNSUPPORTED__') ? rawError.trim() : '';
  if (cleanDetail) {
    reasonMsg = `${reasonMsg} (${cleanDetail})`;
  }

  const toolSolution = (() => {
    if (toolId === 'merge-pdf') {
      return isHi
        ? 'Merge Mode को Sequential (या Reverse) पर सेट करें और सभी फाइलें एक साथ जोड़ने के बजाय 2 छोटे भागों (जैसे 150–150 MB) में मर्ज करें।'
        : 'Switch Merge Mode to Sequential (or Reverse) and combine files in 2 smaller batches (~150 MB each) instead of all at once.';
    }
    if (toolId === 'compress-pdf' || toolId === 'pdf-compressor') {
      if (reasonCode === 'giant-pdf-offset-limit' || maxBytes >= 1.5 * 1024 * 1024 * 1024) {
        return isHi
          ? 'ऑप्शन में "Ultra-Scale Direct (10 GB+ & 1M+ Pages)" को ON रखें (या बहुत ज़्यादा अलग-अलग हिस्सों के लिए "Compress by Part" चुनें) और दोबारा प्रोसेस करें।'
          : 'Keep "Ultra-Scale Direct (10 GB+ & 1M+ Pages)" enabled in Options (or use "Compress by Part" with Save Directly to Disk) and run again.';
      }
      return isHi
        ? 'Vector Lossless मोड व High-MB Crash Guard चालू करें, या Target Page Range (जैसे 1-40, 41-80) डालकर हिस्सों में कम्प्रैस करें।'
        : 'Use Vector Lossless mode with High-MB Crash Guard enabled, or compress in chunks using Target Page Range (e.g. 1-40, 41-80).';
    }
    if (toolId === 'protect-pdf') {
      return isHi
        ? 'Modern Vector Encryption चुनें (यह तेज़ व हल्का है) या Target Page Range (जैसे 1-50) से जरूरी पेज ही लॉक करें।'
        : 'Switch to Modern Vector Encryption (much lighter than Flatten mode) or lock pages in chunks via Target Page Range (e.g. 1-50).';
    }
    if (toolId === 'excel-to-pdf') {
      return isHi
        ? 'Sheet Filter में "first" (या एक शीट का नाम) लिखें और Max Rows Per Sheet (जैसे 5000) सेट करें, या Excel से फाइल को छोटे CSV/शीट्स में सेव करके बदलें।'
        : 'Set Sheet Filter to "first" (or a single sheet name) and set Max Rows Per Sheet (e.g. 5000), or export smaller CSV sheets first.';
    }
    if (toolId === 'pdf-to-excel') {
      return isHi
        ? 'High-MB मोड में "Fast Text-Only" चुनें और Page Range (जैसे 1-30) डालकर हिस्सों में डेटा निकालें।'
        : 'Select "Fast Text-Only (High-MB)" mode and extract in smaller batches using Page Range (e.g. 1-30).';
    }
    if (toolId === 'split-pdf') {
      return isHi
        ? 'Extract Range मोड में एक बार में 20–40 पेजों की रेंज (जैसे 1-30) निकालें बजाय "Every Page (ZIP)" या पूरा डॉक्यूमेंट एक साथ चलाने के।'
        : 'Use Extract Range with smaller ranges (e.g. 1-30) instead of splitting every single page into a giant ZIP at once.';
    }
    return isHi
      ? 'पहले Split PDF टूल से इस भारी PDF को छोटे भागों (50–100 MB या 30–50 पेज) में बाँट लें, फिर प्रत्येक भाग पर यह टूल चलाएं।'
      : 'First divide this heavy PDF into smaller 50–100 MB parts using Split PDF, then run this tool on each part.';
  })();

  const errorSolutions = isHi
    ? [
        toolSolution,
        ...(toolId !== 'split-pdf'
          ? ['नीचे दिए "Split PDF से छोटे हिस्से करें" बटन से पहले फाइल को 2–3 छोटे हिस्सों में बाँट लें—फिर हर हिस्से पर आसानी से आउटपुट मिल जाएगा।']
          : []),
        'ब्राउज़र के अन्य सभी भारी टैब्स, वीडियो और बैकग्राउंड ऐप्स बंद करें, पेज को Refresh करके दोबारा प्रयास करें।',
        'यदि यह मोबाइल या कम RAM (4–6 GB) वाला टैबलेट है और फाइल 300+ MB से अधिक है, तो बेहतर परिणाम के लिए 8 GB+ RAM वाले लैपटॉप/डेस्कटॉप ब्राउज़र (Chrome/Edge) का उपयोग करें।',
      ]
    : [
        toolSolution,
        ...(toolId !== 'split-pdf'
          ? ['Use "Split PDF First" below to divide the 300+ MB file into smaller 50–100 MB chunks, then process each chunk smoothly.']
          : []),
        'Close all other heavy browser tabs and background apps, refresh this page to free memory, and retry.',
        'For very heavy 300+ MB files, use a 64-bit Desktop/Laptop browser (Chrome/Edge/Firefox on 8 GB+ RAM) instead of mobile/tablet tabs.',
      ];

  return { errorTitle: baseTitle, errorMessage: reasonMsg, errorSolutions };
}
