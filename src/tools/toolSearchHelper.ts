import { ToolDefinition } from '../types';

/**
 * Intent / Hinglish / Multilingual synonym mapping to boost search accuracy
 * when users type natural phrases like "photo kam size", "pdf jodna", "bg hatao", etc.
 */
const INTENT_SYNONYMS: Array<{ patterns: string[]; boostIds: string[] }> = [
  {
    patterns: ['kam size', 'chhota', 'small', 'size kam', 'kb', 'mb', 'photo size', 'image kam', 'compress photo', 'संकुचित', 'छोटा'],
    boostIds: ['image-compressor', 'compress-pdf', 'resize-image'],
  },
  {
    patterns: ['jod', 'jodna', 'combine', 'ek sath', 'milana', 'mila', 'जोड़', 'मर्ज'],
    boostIds: ['merge-pdf', 'jpg-to-pdf'],
  },
  {
    patterns: ['tod', 'todna', 'alag', 'katna', 'hatao', 'delete page', 'अलग', 'काट', 'हटा'],
    boostIds: ['split-pdf', 'remove-pages', 'crop-pdf', 'organize-pdf'],
  },
  {
    patterns: ['sign', 'signature', 'hastakshar', 'dastkhat', 'हस्ताक्षर', 'दस्तखत', 'साइन'],
    boostIds: ['sign-pdf', 'sign-image', 'request-signatures'],
  },
  {
    patterns: ['password', 'lock', 'suraksha', 'tala', 'unlock', 'kholo', 'लॉक', 'पासवर्ड', 'ताला'],
    boostIds: ['protect-pdf', 'unlock-pdf', 'redact-pdf'],
  },
  {
    patterns: ['bg', 'background', 'piche', 'transparent', 'cutout', 'हटाओ', 'बैकग्राउंड'],
    boostIds: ['remove-background', 'photo-editor'],
  },
  {
    patterns: ['hd', 'clear', 'saaf', 'badhao', 'quality', 'upscale', 'बड़ा'],
    boostIds: ['upscale-image', 'photo-editor'],
  },
  {
    patterns: ['blur', 'hide', 'chhupa', 'face', 'chehra', 'धुंधला', 'चेहरा'],
    boostIds: ['blur-face', 'redact-pdf'],
  },
  {
    patterns: ['rotate', 'ghuma', 'tedha', 'seedha', 'पलट', 'घुमा'],
    boostIds: ['rotate-pdf', 'rotate-image'],
  },
  {
    patterns: ['word', 'doc', 'docx', 'likha', 'edit text'],
    boostIds: ['pdf-to-word', 'word-to-pdf', 'edit-pdf'],
  },
  {
    patterns: ['excel', 'sheet', 'csv', 'table'],
    boostIds: ['pdf-to-excel', 'excel-to-pdf', 'csv-to-pdf'],
  },
  {
    patterns: ['ppt', 'slide', 'presentation', 'powerpoint'],
    boostIds: ['pdf-to-powerpoint', 'powerpoint-to-pdf'],
  },
  {
    patterns: ['scan', 'ocr', 'text nikal', 'padh', 'hindi ocr', 'टेक्स्ट'],
    boostIds: ['ocr-pdf', 'image-ocr', 'scan-to-pdf', 'pdf-reader'],
  },
  {
    patterns: ['photo to pdf', 'image to pdf', 'jpg to pdf', 'tasveer', 'फोटो से पीडीएफ'],
    boostIds: ['jpg-to-pdf', 'scan-to-pdf'],
  },
  {
    patterns: ['pdf to photo', 'pdf to image', 'pdf to jpg', 'पीडीएफ से फोटो'],
    boostIds: ['pdf-to-jpg', 'pdf-to-png', 'pdf-converter'],
  },
  {
    patterns: ['qr', 'barcode', 'code'],
    boostIds: ['qr-code-maker', 'barcode-maker', 'qr-code-to-pdf'],
  },
  {
    patterns: ['bill', 'invoice', 'rasid', 'रसीद', 'बिल'],
    boostIds: ['invoice-maker'],
  },
  {
    patterns: ['cv', 'resume', 'biodata', 'बायोडाटा'],
    boostIds: ['resume-builder'],
  },
  {
    patterns: ['certificate', 'praman', 'प्रमाणपत्र'],
    boostIds: ['certificate-maker'],
  },
];

export function scoreToolSearch(tool: ToolDefinition, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;

  let score = 0;
  const name = tool.name.toLowerCase();
  const shortDesc = tool.shortDescription.toLowerCase();
  const desc = tool.description.toLowerCase();
  const cat = tool.category.toLowerCase();

  if (name === q) score += 120;
  else if (name.startsWith(q)) score += 90;
  else if (name.includes(q)) score += 65;

  if (tool.id.toLowerCase().includes(q)) score += 50;
  if (cat.includes(q)) score += 25;
  if (shortDesc.includes(q)) score += 30;
  if (desc.includes(q)) score += 18;

  for (const kw of tool.keywords) {
    const kl = kw.toLowerCase();
    if (kl === q) score += 55;
    else if (kl.includes(q) || q.includes(kl)) score += 28;
  }

  // Multi-word partial token matching
  const tokens = q.split(/\s+/).filter((tok) => tok.length >= 2);
  if (tokens.length > 1) {
    const haystack = `${name} ${shortDesc} ${desc} ${cat} ${tool.keywords.join(' ')}`.toLowerCase();
    const matchedTokens = tokens.filter((tok) => haystack.includes(tok));
    if (matchedTokens.length === tokens.length) {
      score += 45;
    } else if (matchedTokens.length > 0) {
      score += matchedTokens.length * 10;
    }
  }

  // Intent / Hinglish synonym boost
  for (const intent of INTENT_SYNONYMS) {
    if (intent.patterns.some((pat) => q.includes(pat) || pat.includes(q))) {
      const idx = intent.boostIds.indexOf(tool.id);
      if (idx !== -1) {
        score += 75 - idx * 10;
      }
    }
  }

  return score;
}

export function searchToolsSmart(tools: ToolDefinition[], query: string): ToolDefinition[] {
  const q = query.trim();
  if (!q) return tools;

  return tools
    .map((tool) => ({ tool, score: scoreToolSearch(tool, q) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.tool);
}

export type DroppedFileKind = 'pdf' | 'image' | 'document' | 'mixed';

export function classifyDroppedFiles(files: File[]): DroppedFileKind {
  if (!files || files.length === 0) return 'mixed';
  let pdfCount = 0;
  let imgCount = 0;
  let docCount = 0;

  for (const f of files) {
    const name = f.name.toLowerCase();
    const type = (f.type || '').toLowerCase();
    if (type === 'application/pdf' || name.endsWith('.pdf')) {
      pdfCount++;
    } else if (
      type.startsWith('image/') ||
      /\.(jpg|jpeg|png|webp|gif|bmp|svg)$/i.test(name)
    ) {
      imgCount++;
    } else {
      docCount++;
    }
  }

  if (pdfCount === files.length) return 'pdf';
  if (imgCount === files.length) return 'image';
  if (docCount === files.length) return 'document';
  return 'mixed';
}

export function getSuggestedToolsForFiles(
  files: File[],
  allTools: ToolDefinition[]
): { kind: DroppedFileKind; suggested: ToolDefinition[] } {
  const kind = classifyDroppedFiles(files);
  const count = files.length;

  let priorityIds: string[] = [];

  if (kind === 'pdf') {
    if (count > 1) {
      priorityIds = [
        'merge-pdf',
        'compress-pdf',
        'compare-pdfs',
        'split-pdf',
        'pdf-to-word',
        'pdf-to-jpg',
        'watermark-pdf',
        'protect-pdf',
      ];
    } else {
      priorityIds = [
        'compress-pdf',
        'pdf-to-word',
        'split-pdf',
        'edit-pdf',
        'sign-pdf',
        'pdf-to-jpg',
        'watermark-pdf',
        'protect-pdf',
        'organize-pdf',
        'unlock-pdf',
        'ocr-pdf',
        'page-numbers',
      ];
    }
  } else if (kind === 'image') {
    if (count > 1) {
      priorityIds = [
        'jpg-to-pdf',
        'image-compressor',
        'resize-image',
        'convert-image',
        'watermark-image',
        'scan-to-pdf',
      ];
    } else {
      priorityIds = [
        'image-compressor',
        'jpg-to-pdf',
        'upscale-image',
        'remove-background',
        'resize-image',
        'crop-image',
        'photo-editor',
        'blur-face',
        'watermark-image',
        'image-ocr',
      ];
    }
  } else if (kind === 'document') {
    const firstName = (files[0]?.name || '').toLowerCase();
    if (/\.(docx?|odt|rtf)$/i.test(firstName)) {
      priorityIds = ['word-to-pdf', 'odt-to-pdf', 'rtf-to-pdf', 'text-to-pdf'];
    } else if (/\.(xlsx?|ods|csv)$/i.test(firstName)) {
      priorityIds = ['excel-to-pdf', 'ods-to-pdf', 'csv-to-pdf'];
    } else if (/\.(pptx?|odp)$/i.test(firstName)) {
      priorityIds = ['powerpoint-to-pdf', 'odp-to-pdf'];
    } else if (/\.html?$/i.test(firstName)) {
      priorityIds = ['html-to-pdf', 'html-to-image'];
    } else if (/\.zip$/i.test(firstName)) {
      priorityIds = ['zip-to-pdf'];
    } else if (/\.epub$/i.test(firstName)) {
      priorityIds = ['epub-to-pdf'];
    } else {
      priorityIds = ['text-to-pdf', 'word-to-pdf', 'excel-to-pdf', 'powerpoint-to-pdf', 'html-to-pdf'];
    }
  } else {
    priorityIds = ['merge-pdf', 'jpg-to-pdf', 'compress-pdf', 'image-compressor', 'pdf-converter'];
  }

  const mapById = new Map(allTools.map((t) => [t.id, t]));
  const suggested = priorityIds
    .map((id) => mapById.get(id))
    .filter((item): item is ToolDefinition => Boolean(item))
    .slice(0, 8);

  return { kind, suggested };
}

export function getOutputFileExtension(
  resultFileName: string | undefined,
  currentTool?: ToolDefinition
): string {
  const lower = (resultFileName || '').trim().toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx >= 0 && dotIdx < lower.length - 1) {
    return lower.slice(dotIdx);
  }
  if (currentTool?.outputExtension) {
    const ext = currentTool.outputExtension.trim().toLowerCase();
    return ext.startsWith('.') ? ext : `.${ext}`;
  }
  switch (currentTool?.outputType) {
    case 'pdf':
      return '.pdf';
    case 'image':
      return '.png';
    case 'docx':
      return '.docx';
    case 'xlsx':
      return '.xlsx';
    case 'pptx':
      return '.pptx';
    case 'txt':
      return '.txt';
    case 'zip':
      return '.zip';
    case 'svg':
      return '.svg';
    default:
      return '';
  }
}

export function isToolCompatibleWithOutput(
  targetTool: ToolDefinition,
  resultFileName: string | undefined,
  currentTool?: ToolDefinition
): boolean {
  const ext = getOutputFileExtension(resultFileName, currentTool);
  if (!ext) return false;

  if (ext === '.pdf') {
    return targetTool.inputType === 'pdf' || targetTool.inputType === 'multiple-pdf';
  }
  if (/^\.(jpg|jpeg|png|webp|gif|bmp|svg)$/.test(ext)) {
    return (
      targetTool.inputType === 'image' ||
      targetTool.inputType === 'multiple-images' ||
      targetTool.id === 'exam-form-prepper'
    );
  }
  if (ext === '.zip') {
    return targetTool.id === 'zip-to-pdf';
  }
  if (ext === '.docx' || ext === '.doc') {
    return targetTool.id === 'word-to-pdf';
  }
  if (ext === '.xlsx' || ext === '.xls') {
    return targetTool.id === 'excel-to-pdf';
  }
  if (ext === '.csv' || ext === '.tsv') {
    return targetTool.id === 'csv-to-pdf' || targetTool.id === 'excel-to-pdf';
  }
  if (ext === '.pptx' || ext === '.ppt') {
    return targetTool.id === 'powerpoint-to-pdf';
  }
  if (ext === '.html' || ext === '.htm') {
    return targetTool.id === 'html-to-pdf' || targetTool.id === 'html-to-image';
  }
  if (ext === '.txt') {
    return targetTool.id === 'text-to-pdf';
  }
  if (ext === '.rtf') {
    return targetTool.id === 'rtf-to-pdf' || targetTool.id === 'word-to-pdf';
  }
  if (ext === '.odt') {
    return targetTool.id === 'odt-to-pdf';
  }
  if (ext === '.ods') {
    return targetTool.id === 'ods-to-pdf';
  }
  if (ext === '.odp') {
    return targetTool.id === 'odp-to-pdf';
  }
  if (ext === '.epub') {
    return targetTool.id === 'epub-to-pdf';
  }
  return false;
}

export function getNextStepTools(
  currentTool: ToolDefinition,
  resultFileName: string | undefined,
  allTools: ToolDefinition[],
  limit = 6
): ToolDefinition[] {
  const ext = getOutputFileExtension(resultFileName, currentTool);
  const isPdfResult = ext === '.pdf';
  const isImageResult = /^\.(jpg|jpeg|png|webp|gif|bmp|svg)$/.test(ext);

  let candidateIds: string[] = [];

  if (isPdfResult) {
    if (currentTool.id === 'merge-pdf') {
      candidateIds = ['compress-pdf', 'split-pdf', 'page-numbers', 'watermark-pdf', 'protect-pdf', 'sign-pdf'];
    } else if (currentTool.id === 'compress-pdf') {
      candidateIds = ['split-pdf', 'watermark-pdf', 'protect-pdf', 'sign-pdf', 'merge-pdf', 'pdf-to-word'];
    } else if (currentTool.id === 'jpg-to-pdf' || currentTool.id === 'word-to-pdf') {
      candidateIds = ['compress-pdf', 'watermark-pdf', 'protect-pdf', 'sign-pdf', 'page-numbers', 'merge-pdf'];
    } else if (currentTool.id === 'sign-pdf') {
      candidateIds = ['flatten-pdf', 'compress-pdf', 'protect-pdf', 'watermark-pdf', 'share-pdf', 'split-pdf'];
    } else if (currentTool.id === 'unlock-pdf') {
      candidateIds = ['compress-pdf', 'split-pdf', 'edit-pdf', 'sign-pdf', 'watermark-pdf', 'pdf-to-word'];
    } else if (currentTool.id === 'protect-pdf') {
      candidateIds = ['unlock-pdf', 'share-pdf', 'compress-pdf', 'pdf-info', 'merge-pdf', 'split-pdf'];
    } else {
      candidateIds = ['compress-pdf', 'split-pdf', 'watermark-pdf', 'sign-pdf', 'protect-pdf', 'merge-pdf'];
    }
  } else if (isImageResult) {
    if (currentTool.id === 'image-compressor') {
      candidateIds = ['jpg-to-pdf', 'resize-image', 'watermark-image', 'crop-image', 'convert-image', 'rotate-image'];
    } else if (currentTool.id === 'remove-background' || currentTool.id === 'upscale-image') {
      candidateIds = ['image-compressor', 'photo-editor', 'watermark-image', 'jpg-to-pdf', 'resize-image', 'crop-image'];
    } else {
      candidateIds = ['image-compressor', 'jpg-to-pdf', 'resize-image', 'watermark-image', 'crop-image', 'photo-editor'];
    }
  } else if (ext === '.zip') {
    candidateIds = ['zip-to-pdf'];
  } else if (ext === '.docx' || ext === '.doc') {
    candidateIds = ['word-to-pdf'];
  } else if (ext === '.xlsx' || ext === '.xls') {
    candidateIds = ['excel-to-pdf'];
  } else if (ext === '.pptx' || ext === '.ppt') {
    candidateIds = ['powerpoint-to-pdf'];
  } else if (ext === '.html' || ext === '.htm') {
    candidateIds = ['html-to-pdf', 'html-to-image'];
  } else if (ext === '.txt') {
    candidateIds = ['text-to-pdf'];
  }

  const mapById = new Map(allTools.map((t) => [t.id, t]));
  return candidateIds
    .filter((id) => id !== currentTool.id)
    .map((id) => mapById.get(id))
    .filter(
      (item): item is ToolDefinition =>
        item !== undefined && isToolCompatibleWithOutput(item, resultFileName, currentTool)
    )
    .slice(0, limit);
}
