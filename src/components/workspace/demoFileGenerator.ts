import { ToolDefinition } from '../../types';

export interface DemoSampleResult {
  files: File[];
  appendFiles?: boolean;
  mergeFileRanges?: string[];
  textContentInput?: string;
  htmlInputMarkup?: string;
  inspectImagePreview?: boolean;
  detectPageCounts?: boolean;
  stageMessage: string;
}

function canvasToPngBlob(canvas: HTMLCanvasElement, quality = 0.92): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png', quality);
  });
}

/**
 * Generates an instant in-browser demo sample file tailored to the active tool.
 * Extracted verbatim from ToolWorkspace.tsx to keep the workspace modular.
 */
export async function generateDemoSampleForTool(
  tool: ToolDefinition,
  defaultHtmlSample: string
): Promise<DemoSampleResult | null> {
  // Specialized Demo Generators for New Document & Archive Formats
  if (tool.id === 'csv-to-pdf') {
    const csvStr =
      'Department,Q1 Revenue,Q2 Revenue,Growth,Status\nEngineering,$142000,$168500,+18.6%,On Track\nProduct Design,$89000,$104000,+16.8%,Approved\nCloud Privacy,$210000,$265000,+26.1%,Exceeding';
    const f = new File([csvStr], 'quarterly_metrics_demo.csv', { type: 'text/csv' });
    return { files: [f], stageMessage: 'Demo CSV loaded!' };
  }

  if (tool.id === 'ods-to-pdf' || tool.id === 'excel-to-pdf') {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Item', 'Category', 'Units', 'Unit Price', 'Total'],
      ['Smart PDF Pro License', 'Software', 12, 49, 588],
      ['Image Batch Engine', 'Optimization', 8, 35, 280],
      ['Privacy Archive Pack', 'Security', 5, 60, 300],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Summary');
    const ext = tool.id === 'ods-to-pdf' ? 'ods' : 'xlsx';
    const arr = XLSX.write(wb, { bookType: ext, type: 'array' });
    const f = new File([arr], `sample_sheet.${ext}`, { type: 'application/octet-stream' });
    return { files: [f], stageMessage: `Demo .${ext.toUpperCase()} loaded!` };
  }

  if (tool.id === 'odt-to-pdf') {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file(
      'content.xml',
      `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:h>OpenDocument Writer Sample</text:h><text:p>This sample ODT document was generated locally in Smart PDF Studio.</text:p><text:p>All paragraphs and headings convert cleanly to PDF directly inside your browser.</text:p></office:text></office:body></office:document-content>`
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    return {
      files: [new File([blob], 'sample_document.odt', { type: 'application/vnd.oasis.opendocument.text' })],
      stageMessage: 'Demo ODT loaded!',
    };
  }

  if (tool.id === 'odp-to-pdf') {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file(
      'content.xml',
      `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:presentation><draw:page><text:p>Quarterly Strategy Deck</text:p><text:p>100% Private Browser Processing</text:p><text:p>Zero Server Transmission</text:p></draw:page><draw:page><text:p>Key Milestones</text:p><text:p>74 Built-in PDF and Image Utilities</text:p><text:p>Multi-language Workspace Support</text:p></draw:page></office:presentation></office:body></office:document-content>`
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    return {
      files: [new File([blob], 'sample_presentation.odp', { type: 'application/vnd.oasis.opendocument.presentation' })],
      stageMessage: 'Demo ODP loaded!',
    };
  }

  if (tool.id === 'rtf-to-pdf') {
    const rtf = `{\\rtf1\\ansi\\deff0 Smart PDF Studio RTF Sample\\par\\par This Rich Text Format document includes clean paragraphs ready to export into a polished PDF file inside your browser.\\par\\par Confidentiality & Speed: 100% Local Processing.}`;
    return {
      files: [new File([rtf], 'sample_notes.rtf', { type: 'application/rtf' })],
      stageMessage: 'Demo RTF loaded!',
    };
  }

  if (tool.id === 'hwp-to-pdf') {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file(
      'Contents/section0.xml',
      '<hs:sec><hp:p><hp:run><hp:t>Smart PDF Studio Hangul Sample Document — Ready for fast local PDF conversion.</hp:t></hp:run></hp:p></hs:sec>'
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    return {
      files: [new File([blob], 'sample_hangul.hwpx', { type: 'application/octet-stream' })],
      stageMessage: 'Demo HWPX loaded!',
    };
  }

  if (tool.id === 'epub-to-pdf') {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file(
      'OEBPS/chapter1.xhtml',
      '<html><body><h1>Chapter 1: Digital Privacy</h1><p>Client-side processing ensures documents never leave your device memory.</p></body></html>'
    );
    zip.file(
      'OEBPS/chapter2.xhtml',
      '<html><body><h1>Chapter 2: Universal Formats</h1><p>Convert eBooks, office spreadsheets, and archives into crisp printable PDFs.</p></body></html>'
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    return {
      files: [new File([blob], 'sample_ebook.epub', { type: 'application/epub+zip' })],
      stageMessage: 'Demo EPUB loaded!',
    };
  }

  if (tool.id === 'pages-to-pdf') {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file(
      'index.xml',
      '<document><title>Apple Pages Sample</title><section>Prepared with Smart PDF Studio for universal PDF export.</section></document>'
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    return {
      files: [new File([blob], 'sample_report.pages', { type: 'application/octet-stream' })],
      stageMessage: 'Demo Pages file loaded!',
    };
  }

  if (tool.id === 'zip-to-pdf') {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file(
      'README.txt',
      'Archive Bundle Overview\n1. Contains documentation notes\n2. Contains embedded sample graphic\nConverted cleanly by Smart PDF Studio.'
    );
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 300;
    const cx = c.getContext('2d');
    if (cx) {
      cx.fillStyle = '#072a66';
      cx.fillRect(0, 0, 480, 300);
      cx.fillStyle = '#ffffff';
      cx.font = 'bold 24px sans-serif';
      cx.fillText('Embedded ZIP Graphic', 90, 160);
    }
    const pngData = c.toDataURL('image/png').split(',')[1];
    zip.file('preview_card.png', pngData, { base64: true });
    const blob = await zip.generateAsync({ type: 'blob' });
    return {
      files: [new File([blob], 'project_bundle.zip', { type: 'application/zip' })],
      stageMessage: 'Demo ZIP archive loaded!',
    };
  }

  if (tool.id === 'word-to-pdf') {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
    );
    zip.file(
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
    );
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Smart PDF Studio — Sample Word Report</w:t></w:r></w:p>
    <w:p><w:r><w:t>This genuine .DOCX document preserves headings, bullet lists, paragraphs, and structured tables directly inside your browser.</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Key Highlights</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>100% client-side conversion with full Unicode text rendering</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Automatic column sizing and full grid table layout</w:t></w:r></w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>Deliverable</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Status</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Format</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Quarterly Audit</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Approved</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>PDF/A Ready</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Security Review</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Verified</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Local Memory</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
  </w:body>
</w:document>`
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    return {
      files: [
        new File([blob], 'sample_document.docx', {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        }),
      ],
      stageMessage: 'Demo DOCX loaded!',
    };
  }

  if (tool.id === 'powerpoint-to-pdf') {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>'
    );
    zip.file(
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>'
    );
    zip.file(
      'ppt/slides/slide1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Smart PDF Studio — Product Overview</a:t></a:r></a:p></p:txBody></p:sp>
    <p:sp><p:nvSpPr><p:nvPr/></p:nvSpPr><p:txBody>
      <a:p><a:r><a:t>Instant PowerPoint to PDF slide rendering in the browser</a:t></a:r></a:p>
      <a:p><a:r><a:t>Preserves titles, bullet points, tables, and embedded visuals</a:t></a:r></a:p>
      <a:p><a:r><a:t>Choose Light, Navy, Emerald, or Crimson slide themes</a:t></a:r></a:p>
    </p:txBody></p:sp>
  </p:spTree></p:cSld>
</p:sld>`
    );
    zip.file(
      'ppt/slides/slide2.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Performance &amp; Format Coverage</a:t></a:r></a:p></p:txBody></p:sp>
    <a:tbl>
      <a:tr><a:tc><a:txBody><a:p><a:r><a:t>Category</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Engine</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Output</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
      <a:tr><a:tc><a:txBody><a:p><a:r><a:t>Office Decks</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>PPTX / ODP</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>16:9 Vector PDF</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
    </a:tbl>
  </p:spTree></p:cSld>
</p:sld>`
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    return {
      files: [
        new File([blob], 'sample_presentation.pptx', {
          type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        }),
      ],
      stageMessage: 'Demo PPTX loaded!',
    };
  }

  if (tool.id === 'html-to-pdf') {
    const htmlSample = defaultHtmlSample;
    return {
      files: [new File([htmlSample], 'sample_webpage.html', { type: 'text/html' })],
      textContentInput: htmlSample,
      stageMessage: 'Demo HTML loaded!',
    };
  }

  if (tool.id === 'text-to-pdf') {
    const textSample =
      'Smart PDF Studio — Formatted Text Sample\n\nSection 1: Overview\nThis sample plain text file demonstrates automatic line wrapping, clean paragraph spacing, and full Unicode support inside the generated PDF.\n\nSection 2: Privacy Guarantee\nEvery line is processed directly inside your browser memory without transmitting any file to external servers.';
    return {
      files: [new File([textSample], 'sample_notes.txt', { type: 'text/plain' })],
      textContentInput: textSample,
      stageMessage: 'Demo TXT loaded!',
    };
  }

  if (tool.id === 'scan-to-pdf') {
    const c = document.createElement('canvas');
    c.width = 900;
    c.height = 1200;
    const cx = c.getContext('2d');
    if (cx) {
      cx.fillStyle = '#f8fafc';
      cx.fillRect(0, 0, 900, 1200);
      cx.fillStyle = '#ffffff';
      cx.fillRect(50, 50, 800, 1100);
      cx.strokeStyle = '#cbd5e1';
      cx.lineWidth = 3;
      cx.strokeRect(50, 50, 800, 1100);
      cx.fillStyle = '#072a66';
      cx.fillRect(50, 50, 800, 90);
      cx.fillStyle = '#ffffff';
      cx.font = 'bold 32px sans-serif';
      cx.fillText('SCANNED DOCUMENT — DEMO PAGE', 90, 108);
      cx.fillStyle = '#1e293b';
      cx.font = 'bold 24px sans-serif';
      cx.fillText('Invoice / Receipt #SCN-2026-041', 90, 210);
      cx.font = '20px sans-serif';
      cx.fillStyle = '#475569';
      cx.fillText('Date: November 13, 2026', 90, 255);
      cx.fillText('Client: Smart PDF Studio Workspace', 90, 290);
      cx.strokeStyle = '#94a3b8';
      cx.lineWidth = 2;
      cx.beginPath();
      cx.moveTo(90, 330);
      cx.lineTo(810, 330);
      cx.stroke();
      cx.fillStyle = '#0f172a';
      cx.fillText('1. High-Contrast Scanned Photo Capture ............... OK', 90, 390);
      cx.fillText('2. Auto-Fit Page Margin & Aspect Ratio Preservation .... OK', 90, 435);
      cx.fillText('3. Multi-Page PDF Compilation Ready .................... OK', 90, 480);
      cx.strokeStyle = '#16a34a';
      cx.lineWidth = 4;
      cx.strokeRect(560, 560, 220, 80);
      cx.fillStyle = '#16a34a';
      cx.font = 'bold 26px sans-serif';
      cx.fillText('VERIFIED SCAN', 575, 610);
    }
    const blob = await canvasToPngBlob(c, 0.92);
    if (!blob) return null;
    const scannedFile = new File([blob], 'demo_scanned_page.png', { type: 'image/png' });
    return {
      files: [scannedFile],
      appendFiles: true,
      stageMessage: 'Demo scanned page loaded!',
    };
  }

  if (tool.id === 'html-to-image') {
    const sampleHtml =
      '<h1>Quarterly Studio Update</h1>\n<p>All 74 PDF & image utilities are running locally with zero external uploads.</p>\n<p>High-contrast HTML snapshot ready for PNG, JPG or WEBP export.</p>';
    return {
      files: [new File([sampleHtml], 'snapshot_template.html', { type: 'text/html' })],
      htmlInputMarkup: sampleHtml,
      stageMessage: 'Demo HTML loaded!',
    };
  }

  if (
    tool.inputType === 'image' ||
    tool.inputType === 'multiple-images' ||
    tool.id === 'color-picker' ||
    tool.id === 'sign-image'
  ) {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 600;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      if (tool.id === 'image-ocr') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 800, 600);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 3;
        ctx.strokeRect(30, 30, 740, 540);
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 34px Arial, sans-serif';
        ctx.fillText('INVOICE & RECEIPT SAMPLE', 64, 105);
        ctx.font = '24px Arial, sans-serif';
        ctx.fillText('Invoice No: INV-2026-4092', 64, 175);
        ctx.fillText('Date: November 14, 2026', 64, 220);
        ctx.fillText('Client: Smart Studio Workspace', 64, 265);
        ctx.fillText('Subtotal: $480.00   Tax: $48.00', 64, 330);
        ctx.font = 'bold 28px Arial, sans-serif';
        ctx.fillText('Total Paid: $528.00 USD', 64, 395);
        ctx.font = '20px Arial, sans-serif';
        ctx.fillText('Status: Approved & Processed Locally', 64, 470);
      } else if (tool.id === 'color-picker') {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, 800, 600);
        const demoPalette = [
          { c: '#072a66', label: 'Royal Navy' },
          { c: '#0b5ed7', label: 'Azure Blue' },
          { c: '#06b6d4', label: 'Electric Cyan' },
          { c: '#10b981', label: 'Emerald Mint' },
          { c: '#f59e0b', label: 'Amber Gold' },
          { c: '#ef4444', label: 'Coral Red' },
          { c: '#8b5cf6', label: 'Vivid Violet' },
          { c: '#ec4899', label: 'Rose Magenta' },
        ];
        demoPalette.forEach((item, idx) => {
          const col = idx % 4;
          const row = Math.floor(idx / 4);
          const bx = 48 + col * 180;
          const by = 60 + row * 245;
          ctx.fillStyle = item.c;
          ctx.fillRect(bx, by, 162, 185);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 16px sans-serif';
          ctx.fillText(item.label, bx + 10, by + 212);
          ctx.fillStyle = '#94a3b8';
          ctx.font = '13px monospace';
          ctx.fillText(item.c.toUpperCase(), bx + 10, by + 232);
        });
      } else {
        const grad = ctx.createLinearGradient(0, 0, 800, 600);
        grad.addColorStop(0, '#0284c7');
        grad.addColorStop(0.5, '#0369a1');
        grad.addColorStop(1, '#0f172a');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 800, 600);

        if (tool.id === 'blur-face' || tool.id === 'remove-background') {
          if (tool.id === 'remove-background') {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, 800, 600);
          }
          // Portrait circle subject in center for interactive blur/cutout testing
          ctx.fillStyle = '#072a66';
          ctx.beginPath();
          ctx.arc(400, 260, 110, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fde68a';
          ctx.beginPath();
          ctx.arc(400, 240, 72, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#0f172a';
          ctx.beginPath();
          ctx.arc(375, 228, 7, 0, Math.PI * 2);
          ctx.arc(425, 228, 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(400, 248, 28, 0.15 * Math.PI, 0.85 * Math.PI);
          ctx.stroke();
        }

        ctx.fillStyle = tool.id === 'remove-background' ? '#072a66' : '#ffffff';
        ctx.font = 'bold 34px sans-serif';
        ctx.fillText('Smart PDF Studio – Sample Graphic', 60, 480);

        ctx.fillStyle = tool.id === 'remove-background' ? '#475569' : '#94a3b8';
        ctx.font = '20px sans-serif';
        ctx.fillText('Client-side processing demonstration graphic (800x600)', 60, 520);

        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 4;
        ctx.strokeRect(40, 40, 720, 520);
      }
    }

    const blob = await canvasToPngBlob(canvas, 0.92);
    if (!blob) return null;
    const demoImg = new File(
      [blob],
      tool.id === 'image-ocr' ? 'demo_ocr_receipt.png' : 'demo_sample_image.png',
      { type: 'image/png' }
    );
    return {
      files: [demoImg],
      inspectImagePreview: true,
      stageMessage: 'Demo image loaded!',
    };
  }

  // PDF Sample File (3 Pages with text, tables, and sections)
  const { default: jsPDF } = await import('jspdf');
  const doc = new jsPDF();
  // Page 1
  doc.setFontSize(22);
  doc.setTextColor(15, 23, 42);
  doc.text('Smart PDF Studio — Demonstration File', 20, 32);

  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text('Generated In-Browser · Valid ISO-32000 PDF · Page 1 of 3', 20, 42);
  doc.setDrawColor(2, 132, 199);
  doc.setLineWidth(0.5);
  doc.line(20, 48, 190, 48);

  doc.setFontSize(12);
  doc.setTextColor(51, 65, 85);
  doc.text('1. Purpose & Local Architecture', 20, 60);
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text('This sample document enables instant live testing of all document operations.', 20, 70);
  doc.text('You can test rotation, compression, watermarks, page numbers, splitting, and OCR.', 20, 78);
  doc.text('All byte manipulation executes locally in your browser with zero remote transmission.', 20, 86);

  // Page 2
  doc.addPage();
  doc.setFontSize(20);
  doc.setTextColor(15, 23, 42);
  doc.text('Page 2 — Document Specifications & Data Table', 20, 32);
  doc.setDrawColor(226, 232, 240);
  doc.line(20, 40, 190, 40);

  doc.setFillColor(241, 245, 249);
  doc.rect(20, 50, 170, 8, 'F');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text('Code', 25, 55.5);
  doc.text('Feature Description', 70, 55.5);
  doc.text('Integrity', 160, 55.5);

  doc.setTextColor(15, 23, 42);
  doc.text('ISO-01', 25, 66);
  doc.text('Client-Side WebAssembly Pipeline', 70, 66);
  doc.text('Verified 100%', 160, 66);

  doc.text('SEC-02', 25, 76);
  doc.text('Memory Isolation & Privacy Sandbox', 70, 76);
  doc.text('Verified 100%', 160, 76);

  // Page 3
  doc.addPage();
  doc.setFontSize(20);
  doc.setTextColor(15, 23, 42);
  doc.text('Page 3 — Authorization & Signatures', 20, 32);
  doc.setDrawColor(226, 232, 240);
  doc.line(20, 40, 190, 40);
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text('Ready for extraction, watermark stamping, rotation or reorganization.', 20, 55);

  if (tool.id === 'merge-pdf' || tool.id === 'compare-pdfs') {
    const docA = new jsPDF();
    docA.setFontSize(22);
    docA.setTextColor(7, 42, 102);
    docA.text('Document Part 1 — Executive Summary', 20, 32);
    docA.setFontSize(11);
    docA.setTextColor(71, 85, 105);
    docA.text('Prepared locally inside Smart PDF Studio for Merge & Compare testing.', 20, 48);
    docA.text('Page 1 of Part 1: Overview, Architecture & Key Privacy Metrics.', 20, 62);
    docA.addPage();
    docA.setFontSize(18);
    docA.setTextColor(7, 42, 102);
    docA.text('Part 1 (Page 2) — Checklist', 20, 32);
    docA.setFontSize(11);
    docA.setTextColor(51, 65, 85);
    docA.text('• Local WebAssembly & Canvas processing active', 20, 48);
    docA.text('• Zero server uploads required', 20, 58);

    const docB = new jsPDF();
    docB.setFontSize(22);
    docB.setTextColor(2, 132, 199);
    docB.text('Document Part 2 — Financial Appendix', 20, 32);
    docB.setFontSize(11);
    docB.setTextColor(71, 85, 105);
    docB.text('Second sample PDF file ready to merge, interleave, or reorder.', 20, 48);
    docB.text('Page 1 of Part 2: Quarterly Summary & Totals.', 20, 62);

    const fileA = new File([docA.output('blob')], 'Part_1_Summary.pdf', { type: 'application/pdf' });
    const fileB = new File([docB.output('blob')], 'Part_2_Appendix.pdf', { type: 'application/pdf' });
    return {
      files: [fileA, fileB],
      mergeFileRanges: ['all', 'all'],
      detectPageCounts: true,
      stageMessage: '2 Demo PDFs loaded!',
    };
  }

  const blob = doc.output('blob');
  const demoFile = new File([blob], 'demo_sample_document.pdf', { type: 'application/pdf' });
  return {
    files: [demoFile],
    mergeFileRanges: ['all'],
    detectPageCounts: true,
    stageMessage: 'Demo PDF loaded!',
  };
}
