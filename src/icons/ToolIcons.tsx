import React from 'react';

// Map each tool/category icon gradient to a matching edge-glow CSS class
export function getToolEdgeClass(name: string): string {
  switch (name) {
    case 'image-compressor':
    case 'compress-image':
    case 'cat-organize-pdf':
    case 'repair-pdf':
    case 'upscale-image':
    case 'remove-background':
    case 'exam-form-prepper':
      return 'tool-edge-emerald';

    case 'merge-pdf':
    case 'powerpoint-to-pdf':
    case 'pdf-to-powerpoint':
    case 'protect-pdf':
    case 'encrypt-pdf':
    case 'cat-convert-from-pdf':
    case 'pdf-converter':
    case 'pdf-privacy-sanitizer':
      return 'tool-edge-rose';

    case 'compress-pdf':
    case 'ocr-pdf':
    case 'image-ocr':
    case 'poster-to-pdf':
    case 'photo-editor':
      return 'tool-edge-purple-pink';

    case 'pdf-to-word':
    case 'word-to-pdf':
    case 'cat-convert-to-pdf':
    case 'odt-to-pdf':
    case 'rtf-to-pdf':
    case 'hwp-to-pdf':
    case 'cat-security':
    case 'watermark-image':
    case 'blur-face':
      return 'tool-edge-royal-blue';

    case 'pdf-to-jpg':
    case 'pdf-to-png':
    case 'jpg-to-pdf':
    case 'images-to-pdf':
    case 'crop-pdf':
    case 'crop-image':
    case 'html-to-pdf':
    case 'pdf-annotation':
    case 'certificate-maker':
    case 'pages-to-pdf':
    case 'odp-to-pdf':
    case 'request-signatures':
    case 'convert-to-jpg':
    case 'convert-from-jpg':
    case 'html-to-image':
    case 'pdf-clutter-stripper':
      return 'tool-edge-orange';

    case 'split-pdf':
    case 'pdf-split-by-count':
    case 'split-every-n-pages':
    case 'extract-pages':
    case 'remove-pages':
    case 'reorder-pages':
    case 'duplicate-pages':
    case 'organize-pdf':
    case 'compare-pdfs':
    case 'spot-diff-pdf':
    case 'convert-image':
    case 'cat-utilities':
    case 'epub-to-pdf':
    case 'edit-pdf':
    case 'share-pdf':
      return 'tool-edge-teal';

    case 'pdf-to-excel':
    case 'excel-to-pdf':
    case 'unlock-pdf':
    case 'invoice-maker':
    case 'ods-to-pdf':
    case 'csv-to-pdf':
      return 'tool-edge-green';

    case 'rotate-pdf':
    case 'sign-pdf':
    case 'sign-image':
    case 'scan-to-pdf':
    case 'booklet-duplex-simulator':
      return 'tool-edge-sky';

    case 'watermark-pdf':
    case 'qr-code-to-pdf':
    case 'qr-code-maker':
    case 'zip-to-pdf':
    case 'pdf-reading-analyzer':
      return 'tool-edge-indigo';

    case 'resize-pdf':
    case 'resize-image':
    case 'pdf-to-text':
    case 'text-to-pdf':
    case 'flatten-pdf':
    case 'resume-builder':
    case 'pdf-form-filler':
      return 'tool-edge-blue-indigo';

    case 'redact-pdf':
    case 'barcode-maker':
    case 'cat-more-tools':
      return 'tool-edge-slate';

    case 'cat-edit-pdf':
      return 'tool-edge-vivid-purple';

    case 'cat-image-tools':
    case 'meme-generator':
      return 'tool-edge-magenta';

    case 'color-picker':
      return 'tool-edge-color-wheel';

    case 'page-numbers':
    case 'header-footer':
    case 'pdf-to-pdfa':
    case 'pdf-metadata':
    case 'pdf-info':
    case 'pdf-page-preview':
    case 'search-pdf':
    case 'letter-to-pdf':
    case 'pdf-reader':
    case 'rotate-image':
    default:
      return 'tool-edge-cyan';
  }
}

export const ToolIconDefs: React.FC = () => (
  <svg
    aria-hidden="true"
    width="0"
    height="0"
    style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', pointerEvents: 'none' }}
  >
    <defs>
      <linearGradient id="gradBlueIndigo" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#0284c7" />
        <stop offset="100%" stopColor="#4338ca" />
      </linearGradient>
      <linearGradient id="gradCyanBlue" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#38bdf8" />
        <stop offset="100%" stopColor="#0284c7" />
      </linearGradient>
      <linearGradient id="gradPurplePink" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#a855f7" />
        <stop offset="100%" stopColor="#ec4899" />
      </linearGradient>
      <linearGradient id="gradTealCyan" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#14b8a6" />
        <stop offset="100%" stopColor="#0284c7" />
      </linearGradient>
      <linearGradient id="gradOrangeAmber" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#f97316" />
        <stop offset="100%" stopColor="#eab308" />
      </linearGradient>
      <linearGradient id="gradRoseRed" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#f43f5e" />
        <stop offset="100%" stopColor="#e11d48" />
      </linearGradient>
      <linearGradient id="gradExcelGreen" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#22c55e" />
        <stop offset="100%" stopColor="#15803d" />
      </linearGradient>
      <linearGradient id="gradWordBlue" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#3b82f6" />
        <stop offset="100%" stopColor="#1d4ed8" />
      </linearGradient>
      <linearGradient id="gradSkyBlue" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#38bdf8" />
        <stop offset="100%" stopColor="#0369a1" />
      </linearGradient>
      <linearGradient id="gradIndigoPurple" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#6366f1" />
        <stop offset="100%" stopColor="#9333ea" />
      </linearGradient>
      <linearGradient id="gradDarkSlate" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#334155" />
        <stop offset="100%" stopColor="#0f172a" />
      </linearGradient>
      <linearGradient id="gradEmeraldGreen" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#10b981" />
        <stop offset="100%" stopColor="#059669" />
      </linearGradient>
      <linearGradient id="gradRoyalBlue" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#2563eb" />
        <stop offset="100%" stopColor="#1e40af" />
      </linearGradient>
      <linearGradient id="gradPurpleVivid" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#a855f7" />
        <stop offset="100%" stopColor="#7e22ce" />
      </linearGradient>
      <linearGradient id="gradMagentaPink" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#ec4899" />
        <stop offset="100%" stopColor="#be185d" />
      </linearGradient>
      <linearGradient id="gradMutedSlate" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#64748b" />
        <stop offset="100%" stopColor="#475569" />
      </linearGradient>
      <linearGradient id="gradColorWheel" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#06b6d4" />
        <stop offset="100%" stopColor="#8b5cf6" />
      </linearGradient>
      <clipPath id="softSquircleClip">
        <rect width="48" height="48" rx="15.5" />
      </clipPath>
      <linearGradient id="crystalIconGlare" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.62" />
        <stop offset="52%" stopColor="#ffffff" stopOpacity="0.2" />
        <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
      </linearGradient>
      <linearGradient id="crystalRimStroke" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
        <stop offset="48%" stopColor="#ffffff" stopOpacity="0.4" />
        <stop offset="100%" stopColor="#ffffff" stopOpacity="0.16" />
      </linearGradient>
    </defs>
  </svg>
);

interface ToolIconProps {
  name: string;
  className?: string;
  size?: number;
}

export const ToolIcon: React.FC<ToolIconProps> = React.memo(({ name, className = '', size = 48 }) => {
  // Return tailored SVG icons with rounded gradient backgrounds and clean vector glyphs
  const renderGlyph = () => {
    switch (name) {
      // 1. Image Compressor (Vibrant Emerald Green matching mockup)
      case 'image-compressor':
      case 'compress-image':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradEmeraldGreen)" />
            {/* Compression equalizer sliders */}
            <line x1="12" y1="16" x2="36" y2="16" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="20" cy="16" r="3" fill="#ffffff" />
            <line x1="12" y1="24" x2="36" y2="24" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="30" cy="24" r="3" fill="#ffffff" />
            <line x1="12" y1="32" x2="36" y2="32" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="22" cy="32" r="3" fill="#ffffff" />
          </g>
        );

      // 2. Merge PDF (Vibrant Crimson Red matching mockup)
      case 'merge-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradRoseRed)" />
            {/* Back document */}
            <rect x="13" y="10" width="17" height="22" rx="3" fill="#ffffff" opacity="0.7" />
            {/* Front document with lines */}
            <rect x="18" y="15" width="18" height="23" rx="3" fill="#ffffff" />
            <line x1="22" y1="21" x2="32" y2="21" stroke="#dc2626" strokeWidth="2" strokeLinecap="round" />
            <line x1="22" y1="26" x2="32" y2="26" stroke="#dc2626" strokeWidth="2" strokeLinecap="round" />
            <line x1="22" y1="31" x2="28" y2="31" stroke="#f87171" strokeWidth="2" strokeLinecap="round" />
          </g>
        );

      // 3. Compress PDF
      case 'compress-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradPurplePink)" />
            <rect x="13" y="9" width="22" height="30" rx="3" fill="#ffffff" />
            <line x1="18" y1="16" x2="30" y2="16" stroke="#9333ea" strokeWidth="2" strokeLinecap="round" />
            <line x1="18" y1="21" x2="28" y2="21" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
            {/* Inward compression clamps */}
            <path d="M8 24 L14 24 M12 21 L14 24 L12 27" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M40 24 L34 24 M36 21 L34 24 L36 27" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        );

      // 4. PDF to Word
      case 'pdf-to-word':
      case 'word-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradWordBlue)" />
            <rect x="11" y="11" width="26" height="26" rx="4" fill="#ffffff" />
            {/* Word stylised W */}
            <path d="M16 18 L19 30 L24 22 L29 30 L32 18" stroke="#1d4ed8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <circle cx="36" cy="14" r="5" fill="#ef4444" />
            <text x="36" y="16.5" fill="#fff" fontSize="6" fontWeight="bold" textAnchor="middle">P</text>
          </g>
        );

      // 5. PDF to JPG & 19. PDF to PNG
      case 'pdf-to-jpg':
      case 'pdf-to-png':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradOrangeAmber)" />
            <rect x="10" y="10" width="28" height="28" rx="4" fill="#ffffff" />
            <path d="M12 30 L19 21 L27 30 L32 24 L36 30" fill="#f97316" opacity="0.8" />
            <circle cx="18" cy="18" r="3" fill="#ea580c" />
            <rect x="24" y="24" width="16" height="14" rx="2" fill="#0284c7" />
            <text x="32" y="34" fill="#fff" fontSize="7" fontWeight="bold" textAnchor="middle">{name.includes('png') ? 'PNG' : 'JPG'}</text>
          </g>
        );

      // 6. Split PDF & 43 & 44
      case 'split-pdf':
      case 'pdf-split-by-count':
      case 'split-every-n-pages':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradTealCyan)" />
            {/* Document split with scissors or dashed line */}
            <rect x="9" y="11" width="13" height="26" rx="2" fill="#ffffff" />
            <rect x="26" y="11" width="13" height="26" rx="2" fill="#ffffff" />
            <line x1="24" y1="9" x2="24" y2="39" stroke="#ffffff" strokeWidth="2" strokeDasharray="3 2" />
            {/* Left and right arrows */}
            <path d="M14 24 L10 24 M12 21 L9 24 L12 27" stroke="#0d9488" strokeWidth="1.5" strokeLinecap="round" />
            <path d="M34 24 L38 24 M36 21 L39 24 L36 27" stroke="#0d9488" strokeWidth="1.5" strokeLinecap="round" />
          </g>
        );

      // 7. PDF to Excel & 26. Excel to PDF
      case 'pdf-to-excel':
      case 'excel-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradExcelGreen)" />
            <rect x="11" y="11" width="26" height="26" rx="3" fill="#ffffff" />
            {/* Table grid */}
            <line x1="11" y1="20" x2="37" y2="20" stroke="#15803d" strokeWidth="1.5" />
            <line x1="11" y1="28" x2="37" y2="28" stroke="#15803d" strokeWidth="1.5" />
            <line x1="21" y1="11" x2="21" y2="37" stroke="#15803d" strokeWidth="1.5" />
            <line x1="30" y1="11" x2="30" y2="37" stroke="#15803d" strokeWidth="1.5" />
            {/* Stylised X */}
            <rect x="8" y="16" width="14" height="16" rx="2" fill="#16a34a" />
            <text x="15" y="28" fill="#fff" fontSize="11" fontWeight="bold" textAnchor="middle">X</text>
          </g>
        );

      // 8. JPG to PDF & 45. Images to PDF (Vibrant Orange Amber matching mockup)
      case 'jpg-to-pdf':
      case 'images-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradOrangeAmber)" />
            <rect x="10" y="11" width="28" height="26" rx="4" fill="#ffffff" />
            <circle cx="17.5" cy="18.5" r="2.5" fill="#f97316" />
            <path d="M13 33 L21 23 L27 29 L31 25 L35 33 Z" fill="#ea580c" />
          </g>
        );

      // 9. Rotate PDF
      case 'rotate-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradSkyBlue)" />
            <rect x="16" y="14" width="18" height="24" rx="2" fill="#ffffff" />
            {/* Circular rotation arrow */}
            <path
              d="M38 24 A15 15 0 1 1 27 10"
              fill="none"
              stroke="#ffffff"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <path d="M29 6 L27 11 L33 11" fill="none" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        );

      // 10. Watermark PDF
      case 'watermark-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradIndigoPurple)" />
            <rect x="12" y="9" width="24" height="30" rx="3" fill="#ffffff" />
            <line x1="16" y1="15" x2="28" y2="15" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" />
            <line x1="16" y1="20" x2="30" y2="20" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" />
            {/* Diagonal Stamp Text */}
            <rect x="9" y="22" width="30" height="10" rx="2" fill="#6366f1" opacity="0.85" transform="rotate(-20 24 27)" />
            <text x="24" y="29.5" fill="#fff" fontSize="6.5" fontWeight="bold" textAnchor="middle" transform="rotate(-20 24 27)">SAMPLE</text>
          </g>
        );

      // 11. Page Numbers & 32. Header & Footer
      case 'page-numbers':
      case 'header-footer':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradCyanBlue)" />
            <rect x="12" y="8" width="24" height="32" rx="3" fill="#ffffff" />
            <line x1="16" y1="14" x2="32" y2="14" stroke="#94a3b8" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="16" y1="20" x2="30" y2="20" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="16" y1="26" x2="32" y2="26" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
            {/* Number badge at bottom */}
            <circle cx="24" cy="34" r="4.5" fill="#0284c7" />
            <text x="24" y="37" fill="#fff" fontSize="6.5" fontWeight="bold" textAnchor="middle">1</text>
          </g>
        );

      // 12. Crop PDF & 58. Crop Image
      case 'crop-pdf':
      case 'crop-image':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradOrangeAmber)" />
            {/* Crop corners */}
            <path d="M12 17 L12 12 L17 12" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M31 12 L36 12 L36 17" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M36 31 L36 36 L31 36" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M17 36 L12 36 L12 31" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <rect x="17" y="17" width="14" height="14" stroke="#ffffff" strokeWidth="1.5" strokeDasharray="2 2" fill="none" />
          </g>
        );

      // 13. Resize PDF & 56. Resize Image
      case 'resize-pdf':
      case 'resize-image':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradBlueIndigo)" />
            <rect x="11" y="17" width="18" height="20" rx="2" fill="none" stroke="#93c5fd" strokeWidth="1.5" />
            <rect x="17" y="11" width="20" height="24" rx="2" fill="none" stroke="#ffffff" strokeWidth="2" strokeDasharray="3 2" />
            {/* Diagonal expansion arrow */}
            <path d="M21 27 L33 15 M27 15 L33 15 L33 21" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        );

      // 14. Extract Pages & 15. Remove Pages & 16. Reorder & 17. Duplicate & 18. Organize
      case 'extract-pages':
      case 'remove-pages':
      case 'reorder-pages':
      case 'duplicate-pages':
      case 'organize-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradTealCyan)" />
            {/* 3 mini pages arranged */}
            <rect x="10" y="10" width="12" height="16" rx="2" fill="#ffffff" opacity="0.9" />
            <rect x="26" y="10" width="12" height="16" rx="2" fill="#ffffff" opacity="0.9" />
            <rect x="18" y="22" width="12" height="16" rx="2" fill="#ffffff" />
            {name === 'remove-pages' ? (
              <path d="M22 28 L26 32 M26 28 L22 32" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" />
            ) : (
              <path d="M16 18 L20 18 M20 18 L18 16 M20 18 L18 20" stroke="#0d9488" strokeWidth="1.5" strokeLinecap="round" />
            )}
          </g>
        );

      // 20. PDF to Text & 23. Text to PDF
      case 'pdf-to-text':
      case 'text-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradBlueIndigo)" />
            <rect x="12" y="8" width="24" height="32" rx="3" fill="#ffffff" />
            <line x1="16" y1="15" x2="32" y2="15" stroke="#0284c7" strokeWidth="2" strokeLinecap="round" />
            <line x1="16" y1="21" x2="28" y2="21" stroke="#64748b" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="16" y1="26" x2="30" y2="26" stroke="#64748b" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="16" y1="31" x2="24" y2="31" stroke="#64748b" strokeWidth="1.5" strokeLinecap="round" />
            <rect x="25" y="27" width="14" height="11" rx="2" fill="#38bdf8" />
            <text x="32" y="35.5" fill="#fff" fontSize="6.5" fontWeight="bold" textAnchor="middle">TXT</text>
          </g>
        );

      // 21. OCR PDF & 22. Image OCR
      case 'ocr-pdf':
      case 'image-ocr':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradPurplePink)" />
            {/* Scanner frame */}
            <rect x="11" y="11" width="26" height="26" rx="4" fill="#ffffff" />
            <line x1="15" y1="18" x2="33" y2="18" stroke="#9333ea" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="15" y1="24" x2="29" y2="24" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="15" y1="30" x2="31" y2="30" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
            {/* Glowing laser scan beam */}
            <line x1="8" y1="23" x2="40" y2="23" stroke="#f43f5e" strokeWidth="2.5" strokeLinecap="round" />
          </g>
        );

      // 24. HTML to PDF
      case 'html-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradOrangeAmber)" />
            <rect x="11" y="9" width="26" height="30" rx="3" fill="#ffffff" />
            <path d="M17 21 L13 24 L17 27 M31 21 L35 24 L31 27" stroke="#ea580c" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <line x1="26" y1="19" x2="22" y2="29" stroke="#ea580c" strokeWidth="2" strokeLinecap="round" />
          </g>
        );

      // 27. PowerPoint to PDF & 28. PDF to PowerPoint
      case 'powerpoint-to-pdf':
      case 'pdf-to-powerpoint':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradRoseRed)" />
            <rect x="10" y="12" width="28" height="24" rx="3" fill="#ffffff" />
            {/* Presentation chart */}
            <rect x="14" y="24" width="4" height="8" rx="1" fill="#e11d48" />
            <rect x="21" y="19" width="4" height="13" rx="1" fill="#e11d48" />
            <rect x="28" y="16" width="4" height="16" rx="1" fill="#e11d48" />
            <rect x="7" y="10" width="12" height="14" rx="2" fill="#be123c" />
            <text x="13" y="20.5" fill="#fff" fontSize="9" fontWeight="bold" textAnchor="middle">P</text>
          </g>
        );

      // 29. PDF to PDF/A & 30. PDF Metadata & 41. PDF Info
      case 'pdf-to-pdfa':
      case 'pdf-metadata':
      case 'pdf-info':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradCyanBlue)" />
            <rect x="12" y="8" width="24" height="32" rx="3" fill="#ffffff" />
            <circle cx="24" cy="20" r="5" fill="#0284c7" />
            <text x="24" y="23" fill="#fff" fontSize="8" fontWeight="bold" textAnchor="middle">i</text>
            <line x1="16" y1="28" x2="32" y2="28" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" />
            <line x1="16" y1="33" x2="26" y2="33" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" />
          </g>
        );

      // 31. Flatten PDF
      case 'flatten-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradBlueIndigo)" />
            <rect x="12" y="10" width="24" height="28" rx="2" fill="#ffffff" opacity="0.5" transform="rotate(-6 24 24)" />
            <rect x="12" y="10" width="24" height="28" rx="2" fill="#ffffff" />
            {/* Flat press bar */}
            <rect x="8" y="22" width="32" height="6" rx="2" fill="#38bdf8" />
            <path d="M24 16 L24 21 M20 18 L24 21 L28 18" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        );

      // 33. PDF Annotation
      case 'pdf-annotation':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradOrangeAmber)" />
            <rect x="11" y="9" width="26" height="30" rx="3" fill="#ffffff" />
            <line x1="15" y1="16" x2="31" y2="16" stroke="#f59e0b" strokeWidth="3" strokeLinecap="round" opacity="0.6" />
            <line x1="15" y1="22" x2="27" y2="22" stroke="#94a3b8" strokeWidth="1.5" strokeLinecap="round" />
            {/* Highlighter pen */}
            <path d="M28 26 L36 18 L38 20 L30 28 Z" fill="#d97706" />
            <path d="M26 30 L28 26 L30 28 Z" fill="#b45309" />
          </g>
        );

      // 34. Sign PDF & 59. Sign Image
      case 'sign-pdf':
      case 'sign-image':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradSkyBlue)" />
            <rect x="11" y="9" width="26" height="30" rx="3" fill="#ffffff" />
            {/* Elegant signature curve */}
            <path
              d="M15 28 C 18 20, 21 34, 25 24 C 28 26, 31 22, 33 28"
              fill="none"
              stroke="#0284c7"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            {/* Fountain pen nib */}
            <path d="M30 14 L36 8 L39 11 L33 17 Z" fill="#0369a1" />
            <path d="M28 16 L30 14 L33 17 Z" fill="#38bdf8" />
          </g>
        );

      // 35. Protect PDF & 37. Encrypt PDF
      case 'protect-pdf':
      case 'encrypt-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradRoseRed)" />
            <rect x="12" y="9" width="24" height="30" rx="3" fill="#ffffff" />
            {/* Padlock */}
            <rect x="18" y="24" width="16" height="13" rx="3" fill="#e11d48" />
            <path d="M21 24 L21 20 A5 5 0 0 1 31 20 L31 24" fill="none" stroke="#e11d48" strokeWidth="2.5" />
            <circle cx="26" cy="30" r="1.5" fill="#ffffff" />
          </g>
        );

      // 36. Unlock PDF
      case 'unlock-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradExcelGreen)" />
            <rect x="12" y="9" width="24" height="30" rx="3" fill="#ffffff" />
            {/* Open padlock */}
            <rect x="18" y="24" width="16" height="13" rx="3" fill="#16a34a" />
            <path d="M21 21 L21 17 A5 5 0 0 1 31 17" fill="none" stroke="#16a34a" strokeWidth="2.5" />
            <circle cx="26" cy="30" r="1.5" fill="#ffffff" />
          </g>
        );

      // 38. Redact PDF
      case 'redact-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradDarkSlate)" />
            <rect x="12" y="9" width="24" height="30" rx="3" fill="#ffffff" />
            {/* Blackout redact bars */}
            <rect x="16" y="16" width="16" height="5" rx="1" fill="#0f172a" />
            <rect x="16" y="24" width="12" height="5" rx="1" fill="#0f172a" />
            <line x1="16" y1="33" x2="26" y2="33" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" />
          </g>
        );

      // 39. Compare PDFs
      case 'compare-pdfs':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradTealCyan)" />
            {/* Side by side comparison */}
            <rect x="8" y="11" width="14" height="26" rx="2" fill="#ffffff" />
            <rect x="26" y="11" width="14" height="26" rx="2" fill="#ffffff" />
            <line x1="11" y1="18" x2="19" y2="18" stroke="#0284c7" strokeWidth="1.5" />
            <line x1="29" y1="18" x2="37" y2="18" stroke="#10b981" strokeWidth="1.5" />
            {/* Split diff icon */}
            <path d="M21 24 L27 24 M24 21 L24 27" stroke="#ffffff" strokeWidth="2" />
          </g>
        );

      // 40. PDF Page Preview & 42. Search PDF
      case 'pdf-page-preview':
      case 'search-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradCyanBlue)" />
            <rect x="11" y="9" width="26" height="30" rx="3" fill="#ffffff" />
            {/* Magnifying glass */}
            <circle cx="23" cy="22" r="7" fill="none" stroke="#0284c7" strokeWidth="2.5" />
            <path d="M28 27 L35 34" stroke="#0284c7" strokeWidth="3" strokeLinecap="round" />
          </g>
        );

      // 46. Scan to PDF
      case 'scan-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradSkyBlue)" />
            <rect x="10" y="24" width="28" height="14" rx="3" fill="#ffffff" />
            <rect x="15" y="10" width="18" height="18" rx="2" fill="#bae6fd" />
            <line x1="7" y1="24" x2="41" y2="24" stroke="#38bdf8" strokeWidth="2" />
            <circle cx="33" cy="31" r="2" fill="#0284c7" />
          </g>
        );

      // 47. QR Code to PDF & 48. QR Code Maker
      case 'qr-code-to-pdf':
      case 'qr-code-maker':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradIndigoPurple)" />
            <rect x="10" y="10" width="28" height="28" rx="4" fill="#ffffff" />
            {/* QR Pattern */}
            <rect x="14" y="14" width="7" height="7" fill="#4338ca" />
            <rect x="16" y="16" width="3" height="3" fill="#ffffff" />
            <rect x="27" y="14" width="7" height="7" fill="#4338ca" />
            <rect x="29" y="16" width="3" height="3" fill="#ffffff" />
            <rect x="14" y="27" width="7" height="7" fill="#4338ca" />
            <rect x="16" y="29" width="3" height="3" fill="#ffffff" />
            <rect x="27" y="27" width="4" height="4" fill="#4338ca" />
            <rect x="24" y="22" width="3" height="3" fill="#4338ca" />
          </g>
        );

      // 49. Barcode Maker
      case 'barcode-maker':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradDarkSlate)" />
            <rect x="10" y="12" width="28" height="24" rx="3" fill="#ffffff" />
            {/* Barcode lines */}
            <line x1="14" y1="16" x2="14" y2="30" stroke="#0f172a" strokeWidth="2.5" />
            <line x1="18" y1="16" x2="18" y2="30" stroke="#0f172a" strokeWidth="1" />
            <line x1="21" y1="16" x2="21" y2="30" stroke="#0f172a" strokeWidth="2" />
            <line x1="25" y1="16" x2="25" y2="30" stroke="#0f172a" strokeWidth="3" />
            <line x1="30" y1="16" x2="30" y2="30" stroke="#0f172a" strokeWidth="1.5" />
            <line x1="34" y1="16" x2="34" y2="30" stroke="#0f172a" strokeWidth="2.5" />
          </g>
        );

      // 50. Invoice Maker
      case 'invoice-maker':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradExcelGreen)" />
            <rect x="11" y="8" width="26" height="32" rx="3" fill="#ffffff" />
            {/* Invoice header & total */}
            <rect x="15" y="13" width="10" height="3" fill="#15803d" />
            <line x1="15" y1="20" x2="33" y2="20" stroke="#cbd5e1" strokeWidth="1.5" />
            <line x1="15" y1="25" x2="33" y2="25" stroke="#cbd5e1" strokeWidth="1.5" />
            <rect x="23" y="30" width="10" height="4" rx="1" fill="#16a34a" />
            <text x="28" y="33.5" fill="#fff" fontSize="5" fontWeight="bold" textAnchor="middle">$</text>
          </g>
        );

      // 51. Resume Builder
      case 'resume-builder':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradBlueIndigo)" />
            <rect x="11" y="8" width="26" height="32" rx="3" fill="#ffffff" />
            {/* Avatar & text lines */}
            <circle cx="18" cy="15" r="3.5" fill="#0284c7" />
            <line x1="24" y1="14" x2="33" y2="14" stroke="#0369a1" strokeWidth="2" strokeLinecap="round" />
            <line x1="24" y1="18" x2="30" y2="18" stroke="#94a3b8" strokeWidth="1" strokeLinecap="round" />
            <line x1="15" y1="24" x2="33" y2="24" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="15" y1="28" x2="33" y2="28" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="15" y1="32" x2="27" y2="32" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
          </g>
        );

      // 52. Certificate Maker
      case 'certificate-maker':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradOrangeAmber)" />
            <rect x="9" y="11" width="30" height="26" rx="3" fill="#ffffff" stroke="#f59e0b" strokeWidth="1" />
            <circle cx="24" cy="20" r="5" fill="#f59e0b" />
            <path d="M22 24 L20 30 L24 28 L28 30 L26 24" fill="#d97706" />
            <line x1="14" y1="32" x2="34" y2="32" stroke="#cbd5e1" strokeWidth="1" />
          </g>
        );

      // 53. Letter to PDF
      case 'letter-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradCyanBlue)" />
            <rect x="11" y="9" width="26" height="30" rx="3" fill="#ffffff" />
            <rect x="15" y="14" width="10" height="2" fill="#0284c7" />
            <line x1="15" y1="20" x2="33" y2="20" stroke="#64748b" strokeWidth="1.5" />
            <line x1="15" y1="24" x2="33" y2="24" stroke="#64748b" strokeWidth="1.5" />
            <line x1="15" y1="28" x2="28" y2="28" stroke="#64748b" strokeWidth="1.5" />
            <path d="M27 32 C 29 30, 31 34, 33 32" stroke="#0284c7" strokeWidth="1.5" fill="none" />
          </g>
        );

      // 54. Poster to PDF
      case 'poster-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradPurplePink)" />
            <rect x="10" y="8" width="28" height="32" rx="3" fill="#ffffff" />
            {/* Bold graphic poster */}
            <circle cx="24" cy="20" r="7" fill="#ec4899" />
            <rect x="15" y="30" width="18" height="4" rx="2" fill="#8b5cf6" />
          </g>
        );

      // 57. Convert Image
      case 'convert-image':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradTealCyan)" />
            <rect x="10" y="14" width="18" height="18" rx="2" fill="#ffffff" />
            <path d="M28 20 L35 24 L28 28 Z" fill="#ffffff" />
            <circle cx="15" cy="19" r="2" fill="#0d9488" />
          </g>
        );

      // 60. Color Picker
      case 'color-picker':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradColorWheel)" />
            <circle cx="24" cy="24" r="14" fill="#ffffff" />
            {/* Rainbow segments */}
            <path d="M24 24 L24 12 A12 12 0 0 1 36 24 Z" fill="#ef4444" />
            <path d="M24 24 L36 24 A12 12 0 0 1 24 36 Z" fill="#eab308" />
            <path d="M24 24 L24 36 A12 12 0 0 1 12 24 Z" fill="#22c55e" />
            <path d="M24 24 L12 24 A12 12 0 0 1 24 12 Z" fill="#3b82f6" />
            <circle cx="24" cy="24" r="5" fill="#ffffff" stroke="#0f172a" strokeWidth="1.5" />
          </g>
        );

      // Distinct Category Icons matching mockup colors & glyphs
      case 'cat-convert-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradWordBlue)" />
            <path d="M14 19 H32 M27 14 L32 19 L27 24" stroke="#ffffff" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M34 29 H16 M21 24 L16 29 L21 34" stroke="#bae6fd" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        );

      case 'cat-convert-from-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradRoseRed)" />
            <rect x="13" y="10" width="22" height="28" rx="3" fill="#ffffff" />
            <path d="M28 10 L35 17 H28 V10 Z" fill="#fecaca" />
            <rect x="16" y="21" width="16" height="8" rx="2" fill="#ef4444" />
            <text x="24" y="27.2" fill="#ffffff" fontSize="6.5" fontWeight="bold" textAnchor="middle">PDF</text>
          </g>
        );

      case 'cat-organize-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradEmeraldGreen)" />
            <rect x="12" y="12" width="10" height="10" rx="2.5" fill="#ffffff" />
            <rect x="26" y="12" width="10" height="10" rx="2.5" fill="#ffffff" opacity="0.85" />
            <rect x="12" y="26" width="10" height="10" rx="2.5" fill="#ffffff" opacity="0.85" />
            <rect x="26" y="26" width="10" height="10" rx="2.5" fill="#ffffff" />
          </g>
        );

      case 'cat-edit-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradPurpleVivid)" />
            <path d="M15 33 L17 25 L29 13 L35 19 L23 31 Z" fill="#ffffff" />
            <path d="M27 15 L33 21" stroke="#9333ea" strokeWidth="2" />
            <path d="M14 34 L17 33 L15 31 Z" fill="#e9d5ff" />
          </g>
        );

      case 'cat-security':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradRoyalBlue)" />
            <path d="M24 10 L36 15 V24 C36 31.5 24 38 24 38 C24 38 12 31.5 12 24 V15 L24 10 Z" fill="#ffffff" />
            <path d="M19 24 L22.5 27.5 L29.5 20.5" stroke="#1d4ed8" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        );

      case 'cat-image-tools':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradMagentaPink)" />
            <rect x="11" y="12" width="26" height="24" rx="4" fill="#ffffff" />
            <circle cx="18.5" cy="19.5" r="2.5" fill="#db2777" />
            <path d="M14 32 L21 23 L26 28 L30 24 L34 32 Z" fill="#db2777" />
          </g>
        );

      case 'cat-utilities':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradTealCyan)" />
            <circle cx="24" cy="24" r="9.5" stroke="#ffffff" strokeWidth="4.5" fill="none" />
            <circle cx="24" cy="24" r="4" fill="#ffffff" />
            <path d="M24 10 V14 M24 34 V38 M10 24 H14 M34 24 H38 M14.2 14.2 L17 17 M31 31 L33.8 33.8 M33.8 14.2 L31 17 M17 31 L14.2 33.8" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" />
          </g>
        );

      case 'cat-more-tools':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradMutedSlate)" />
            <circle cx="15" cy="24" r="3.2" fill="#ffffff" />
            <circle cx="24" cy="24" r="3.2" fill="#ffffff" />
            <circle cx="33" cy="24" r="3.2" fill="#ffffff" />
          </g>
        );

      // 61. PDF Converter
      case 'pdf-converter':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradRoseRed)" />
            <rect x="9" y="10" width="14" height="16" rx="2.5" fill="#ffffff" />
            <rect x="25" y="22" width="14" height="16" rx="2.5" fill="#fecaca" />
            <path d="M27 14 H35 M32 11 L35 14 L32 17" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M21 34 H13 M16 31 L13 34 L16 37" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        );

      // 62. ODT / RTF / HWP / EPUB / Pages Document-to-PDF Badges
      case 'odt-to-pdf':
      case 'rtf-to-pdf':
      case 'hwp-to-pdf':
      case 'epub-to-pdf':
      case 'pages-to-pdf': {
        const badgeText =
          name === 'odt-to-pdf'
            ? 'ODT'
            : name === 'rtf-to-pdf'
              ? 'RTF'
              : name === 'hwp-to-pdf'
                ? 'HWP'
                : name === 'epub-to-pdf'
                  ? 'EPUB'
                  : 'PAGES';
        const badgeFill =
          name === 'epub-to-pdf'
            ? 'url(#gradTealCyan)'
            : name === 'pages-to-pdf'
              ? 'url(#gradOrangeAmber)'
              : 'url(#gradWordBlue)';
        const accentColor = name === 'epub-to-pdf' ? '#0d9488' : name === 'pages-to-pdf' ? '#ea580c' : '#1d4ed8';
        return (
          <g>
            <rect width="48" height="48" rx="12" fill={badgeFill} />
            <rect x="11" y="8" width="26" height="32" rx="3" fill="#ffffff" />
            <rect x="13" y="13" width="22" height="10" rx="2" fill={accentColor} />
            <text x="24" y="20" fill="#ffffff" fontSize="6" fontWeight="bold" textAnchor="middle">{badgeText}</text>
            <line x1="15" y1="28" x2="33" y2="28" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
            <line x1="15" y1="33" x2="29" y2="33" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" />
          </g>
        );
      }

      // 63. ODS & CSV Spreadsheets to PDF
      case 'ods-to-pdf':
      case 'csv-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradExcelGreen)" />
            <rect x="10" y="9" width="28" height="30" rx="3" fill="#ffffff" />
            <rect x="13" y="13" width="22" height="9" rx="2" fill="#15803d" />
            <text x="24" y="19.5" fill="#ffffff" fontSize="6.5" fontWeight="bold" textAnchor="middle">
              {name === 'ods-to-pdf' ? 'ODS' : 'CSV'}
            </text>
            <line x1="13" y1="27" x2="35" y2="27" stroke="#86efac" strokeWidth="1.5" />
            <line x1="13" y1="32" x2="35" y2="32" stroke="#86efac" strokeWidth="1.5" />
            <line x1="22" y1="24" x2="22" y2="35" stroke="#86efac" strokeWidth="1.5" />
          </g>
        );

      // 64. ODP to PDF
      case 'odp-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradOrangeAmber)" />
            <rect x="9" y="12" width="30" height="24" rx="3" fill="#ffffff" />
            <rect x="13" y="16" width="22" height="9" rx="2" fill="#ea580c" />
            <text x="24" y="22.5" fill="#ffffff" fontSize="6.5" fontWeight="bold" textAnchor="middle">ODP</text>
            <line x1="14" y1="30" x2="34" y2="30" stroke="#fdba74" strokeWidth="2" strokeLinecap="round" />
          </g>
        );

      // 65. ZIP to PDF
      case 'zip-to-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradIndigoPurple)" />
            <rect x="12" y="9" width="24" height="30" rx="3" fill="#ffffff" />
            <rect x="21" y="11" width="6" height="14" fill="#6366f1" />
            <rect x="15" y="27" width="18" height="8" rx="2" fill="#4f46e5" />
            <text x="24" y="33" fill="#ffffff" fontSize="6.5" fontWeight="bold" textAnchor="middle">ZIP</text>
          </g>
        );

      // 66. Edit PDF
      case 'edit-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradTealCyan)" />
            <rect x="11" y="9" width="24" height="30" rx="3" fill="#ffffff" />
            <text x="20" y="24" fill="#0d9488" fontSize="12" fontWeight="bold" textAnchor="middle">T</text>
            <path d="M23 32 L34 21 L38 25 L27 36 H23 Z" fill="#0f766e" stroke="#ffffff" strokeWidth="1" />
          </g>
        );

      // 67. PDF Reader
      case 'pdf-reader':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradCyanBlue)" />
            <rect x="11" y="9" width="26" height="30" rx="3" fill="#ffffff" />
            <line x1="16" y1="16" x2="32" y2="16" stroke="#0284c7" strokeWidth="2" strokeLinecap="round" />
            <line x1="16" y1="21" x2="32" y2="21" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
            <circle cx="29" cy="29" r="5" fill="#e0f2fe" stroke="#0284c7" strokeWidth="2" />
            <line x1="33" y1="33" x2="37" y2="37" stroke="#0284c7" strokeWidth="2.5" strokeLinecap="round" />
          </g>
        );

      // 68. PDF Form Filler
      case 'pdf-form-filler':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradBlueIndigo)" />
            <rect x="10" y="9" width="28" height="30" rx="3" fill="#ffffff" />
            <rect x="14" y="14" width="20" height="5" rx="1" fill="#dbeafe" stroke="#2563eb" strokeWidth="1" />
            <rect x="14" y="22" width="20" height="5" rx="1" fill="#dbeafe" stroke="#2563eb" strokeWidth="1" />
            <path d="M15 32 L18 35 L23 30" stroke="#16a34a" strokeWidth="2.2" fill="none" strokeLinecap="round" />
            <line x1="26" y1="33" x2="33" y2="33" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
          </g>
        );

      // 69. Share PDF
      case 'share-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradTealCyan)" />
            <circle cx="16" cy="24" r="4" fill="#ffffff" />
            <circle cx="31" cy="15" r="4" fill="#ffffff" />
            <circle cx="31" cy="33" r="4" fill="#ffffff" />
            <line x1="19.5" y1="22" x2="27.5" y2="17" stroke="#ffffff" strokeWidth="2.5" />
            <line x1="19.5" y1="26" x2="27.5" y2="31" stroke="#ffffff" strokeWidth="2.5" />
          </g>
        );

      // 70. Request Signatures
      case 'request-signatures':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradOrangeAmber)" />
            <rect x="11" y="9" width="26" height="30" rx="3" fill="#ffffff" />
            <path d="M18 28 L29 17 L32 20 L21 31 H18 Z" fill="#0f172a" />
            <line x1="15" y1="34" x2="33" y2="34" stroke="#f59e0b" strokeWidth="2" strokeLinecap="round" />
          </g>
        );

      // 71. Repair PDF
      case 'repair-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradEmeraldGreen)" />
            <rect x="12" y="9" width="24" height="30" rx="3" fill="#ffffff" />
            <path d="M28 17 A5 5 0 0 0 21 24 L17 28 L20 31 L24 27 A5 5 0 0 0 31 20 L28 22 L26 20 Z" fill="#059669" />
          </g>
        );

      // 72. Upscale Image
      case 'upscale-image':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradEmeraldGreen)" />
            <rect x="10" y="24" width="12" height="12" rx="2" fill="#a7f3d0" />
            <rect x="20" y="12" width="18" height="18" rx="3" fill="#ffffff" />
            <path d="M25 22 L33 14 M28 14 H33 V19" stroke="#059669" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        );

      // 73. Remove Background
      case 'remove-background':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradEmeraldGreen)" />
            <rect x="11" y="11" width="26" height="26" rx="4" fill="#ffffff" />
            <rect x="14" y="14" width="6" height="6" fill="#cbd5e1" />
            <rect x="26" y="14" width="6" height="6" fill="#cbd5e1" />
            <rect x="20" y="20" width="6" height="6" fill="#cbd5e1" />
            <rect x="14" y="26" width="6" height="6" fill="#cbd5e1" />
            <rect x="26" y="26" width="6" height="6" fill="#cbd5e1" />
            <circle cx="24" cy="24" r="6" fill="#10b981" stroke="#ffffff" strokeWidth="1.5" />
          </g>
        );

      // 74. Meme Generator
      case 'meme-generator':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradMagentaPink)" />
            <circle cx="24" cy="24" r="13" fill="#ffffff" />
            <circle cx="19.5" cy="21" r="1.8" fill="#be185d" />
            <circle cx="28.5" cy="21" r="1.8" fill="#be185d" />
            <path d="M18 26 C19.5 31, 28.5 31, 30 26 Z" fill="#be185d" />
          </g>
        );

      // 75. Photo Editor
      case 'photo-editor':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradPurplePink)" />
            <rect x="11" y="12" width="26" height="24" rx="4" fill="#ffffff" />
            <line x1="15" y1="19" x2="33" y2="19" stroke="#a855f7" strokeWidth="2" strokeLinecap="round" />
            <circle cx="21" cy="19" r="2.5" fill="#ec4899" />
            <line x1="15" y1="28" x2="33" y2="28" stroke="#a855f7" strokeWidth="2" strokeLinecap="round" />
            <circle cx="28" cy="28" r="2.5" fill="#ec4899" />
          </g>
        );

      // 76. Rotate Image
      case 'rotate-image':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradCyanBlue)" />
            <path d="M33 22 A9 9 0 1 0 30 31" stroke="#ffffff" strokeWidth="3" fill="none" strokeLinecap="round" />
            <path d="M35 16 V23 H28" stroke="#ffffff" strokeWidth="2.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        );

      // 77. Convert to JPG & Convert from JPG
      case 'convert-to-jpg':
      case 'convert-from-jpg':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradOrangeAmber)" />
            <rect x="10" y="11" width="28" height="26" rx="4" fill="#ffffff" />
            <rect x="13" y="16" width="22" height="10" rx="2" fill="#d97706" />
            <text x="24" y="23.5" fill="#ffffff" fontSize="6.5" fontWeight="bold" textAnchor="middle">
              {name === 'convert-to-jpg' ? '→ JPG' : 'JPG →'}
            </text>
            <path d="M16 33 L21 28 L25 31 L29 27 L32 33 Z" fill="#f59e0b" />
          </g>
        );

      // 78. HTML to Image
      case 'html-to-image':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradOrangeAmber)" />
            <rect x="10" y="11" width="28" height="26" rx="4" fill="#ffffff" />
            <text x="24" y="23" fill="#ea580c" fontSize="8" fontWeight="bold" textAnchor="middle">&lt;/&gt;</text>
            <path d="M16 33 L21 28 L25 31 L29 27 L32 33 Z" fill="#f97316" />
          </g>
        );

      // 79. Watermark Image
      case 'watermark-image':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradRoyalBlue)" />
            <rect x="11" y="11" width="26" height="26" rx="4" fill="#ffffff" />
            <path d="M21 17 H27 V24 L30 27 H18 L21 24 Z" fill="#1d4ed8" />
            <rect x="16" y="29" width="16" height="3" rx="1.5" fill="#3b82f6" />
          </g>
        );

      // 80. Blur Face
      case 'blur-face':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradRoyalBlue)" />
            <circle cx="24" cy="21" r="7" fill="#ffffff" opacity="0.9" />
            <rect x="20" y="17" width="3" height="3" fill="#60a5fa" />
            <rect x="25" y="17" width="3" height="3" fill="#93c5fd" />
            <rect x="20" y="21" width="3" height="3" fill="#93c5fd" />
            <rect x="25" y="21" width="3" height="3" fill="#3b82f6" />
            <path d="M14 35 C16 30, 32 30, 34 35" stroke="#ffffff" strokeWidth="3" fill="none" strokeLinecap="round" />
          </g>
        );

      // 81. Exam & Form Smart Prepper
      case 'exam-form-prepper':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradEmeraldGreen)" />
            <rect x="11" y="9" width="22" height="28" rx="3" fill="#ffffff" />
            <rect x="15" y="14" width="10" height="2.4" rx="1.2" fill="#059669" />
            <rect x="15" y="19" width="14" height="2" rx="1" fill="#94a3b8" />
            <rect x="15" y="23.5" width="11" height="2" rx="1" fill="#cbd5e1" />
            <rect x="15" y="28" width="9" height="5" rx="1.5" fill="#d1fae5" />
            <text x="19.5" y="31.8" textAnchor="middle" fontSize="4.6" fontWeight="800" fill="#047857" fontFamily="system-ui">KB</text>
            <circle cx="33" cy="31" r="7.5" fill="#047857" stroke="#ffffff" strokeWidth="2" />
            <path d="M29.8 31.2 L32 33.4 L36.4 28.8" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </g>
        );

      // 82. Clutter & Blank Page Stripper
      case 'pdf-clutter-stripper':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradOrangeAmber)" />
            <rect x="12" y="9" width="24" height="30" rx="3" fill="#ffffff" />
            <rect x="14" y="11" width="20" height="4.5" rx="1.2" fill="#fecdd3" stroke="#e11d48" strokeWidth="1" strokeDasharray="2 1.5" />
            <rect x="14" y="32.5" width="20" height="4.5" rx="1.2" fill="#fecdd3" stroke="#e11d48" strokeWidth="1" strokeDasharray="2 1.5" />
            <line x1="16" y1="21" x2="32" y2="21" stroke="#0f172a" strokeWidth="2.2" strokeLinecap="round" />
            <line x1="16" y1="26" x2="28" y2="26" stroke="#64748b" strokeWidth="2" strokeLinecap="round" />
          </g>
        );

      // 83. Reading Time & Key-Line Analyzer
      case 'pdf-reading-analyzer':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradIndigoPurple)" />
            <rect x="10" y="10" width="21" height="27" rx="3" fill="#ffffff" />
            <rect x="13.5" y="15" width="13" height="2.6" rx="1.3" fill="#6366f1" />
            <rect x="13.5" y="20" width="10" height="2" rx="1" fill="#c7d2fe" />
            <rect x="13.5" y="24.5" width="14" height="2.6" rx="1.3" fill="#9333ea" />
            <rect x="13.5" y="29.5" width="9" height="2" rx="1" fill="#c7d2fe" />
            <circle cx="32" cy="30" r="8" fill="#4f46e5" stroke="#ffffff" strokeWidth="2" />
            <path d="M32 25.8 V30 L35 31.8" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </g>
        );

      // 84. Booklet & Duplex Print Simulator
      case 'booklet-duplex-simulator':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradSkyBlue)" />
            <rect x="9" y="13" width="14.5" height="22" rx="2.5" fill="#ffffff" />
            <rect x="24.5" y="13" width="14.5" height="22" rx="2.5" fill="#e0f2fe" />
            <line x1="24" y1="11" x2="24" y2="37" stroke="#0369a1" strokeWidth="1.6" strokeDasharray="2.5 2" />
            <line x1="12" y1="19" x2="20" y2="19" stroke="#0284c7" strokeWidth="2" strokeLinecap="round" />
            <line x1="12" y1="24" x2="18.5" y2="24" stroke="#94a3b8" strokeWidth="1.8" strokeLinecap="round" />
            <line x1="27.5" y1="19" x2="35.5" y2="19" stroke="#0284c7" strokeWidth="2" strokeLinecap="round" />
            <line x1="27.5" y1="24" x2="34" y2="24" stroke="#64748b" strokeWidth="1.8" strokeLinecap="round" />
            <text x="16" y="31.5" textAnchor="middle" fontSize="5" fontWeight="800" fill="#0369a1" fontFamily="system-ui">4</text>
            <text x="32" y="31.5" textAnchor="middle" fontSize="5" fontWeight="800" fill="#0369a1" fontFamily="system-ui">1</text>
          </g>
        );

      // 85. Zero-Trace Privacy Sanitizer
      case 'pdf-privacy-sanitizer':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradRoseRed)" />
            <path d="M24 9 L36 14 V24 C36 31.2 30.8 36.6 24 39 C17.2 36.6 12 31.2 12 24 V14 L24 9 Z" fill="#ffffff" />
            <path d="M19.5 24.5 L22.8 27.8 L29.2 20.5" stroke="#e11d48" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <circle cx="34.5" cy="13.5" r="2.2" fill="#fde047" />
          </g>
        );

      // 86. Spot the Difference PDF Comparator
      case 'spot-diff-pdf':
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradTealCyan)" />
            <rect x="9" y="12" width="13.5" height="24" rx="2.5" fill="#ffffff" />
            <rect x="25.5" y="12" width="13.5" height="24" rx="2.5" fill="#ffffff" />
            <line x1="12" y1="18" x2="19.5" y2="18" stroke="#0d9488" strokeWidth="2" strokeLinecap="round" />
            <line x1="12" y1="23" x2="18.5" y2="23" stroke="#94a3b8" strokeWidth="1.8" strokeLinecap="round" />
            <line x1="12" y1="28" x2="19.5" y2="28" stroke="#94a3b8" strokeWidth="1.8" strokeLinecap="round" />
            <line x1="28.5" y1="18" x2="36" y2="18" stroke="#0d9488" strokeWidth="2" strokeLinecap="round" />
            <rect x="27.5" y="21.2" width="9.5" height="4" rx="1.2" fill="#fecdd3" />
            <line x1="28.5" y1="23.2" x2="36" y2="23.2" stroke="#e11d48" strokeWidth="2" strokeLinecap="round" />
            <line x1="28.5" y1="28" x2="34.5" y2="28" stroke="#94a3b8" strokeWidth="1.8" strokeLinecap="round" />
          </g>
        );

      default:
        return (
          <g>
            <rect width="48" height="48" rx="12" fill="url(#gradCyanBlue)" />
            <rect x="12" y="9" width="24" height="30" rx="3" fill="#ffffff" />
            <line x1="16" y1="16" x2="32" y2="16" stroke="#0284c7" strokeWidth="2" strokeLinecap="round" />
            <line x1="16" y1="22" x2="28" y2="22" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
            <line x1="16" y1="28" x2="26" y2="28" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
          </g>
        );
    }
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`transition-transform duration-200 group-hover:scale-105 flex-shrink-0 ${className}`}
    >
      <g clipPath="url(#softSquircleClip)">
        {renderGlyph()}
      </g>
      {/* Top-left crystal specular gloss & soft-rounded 3D beveled glass rim */}
      <path
        d="M 0 15.5 A 15.5 15.5 0 0 1 15.5 0 L 40 0 C 29 14, 15 24, 0 31 Z"
        fill="url(#crystalIconGlare)"
        pointerEvents="none"
      />
      <rect
        x="0.75"
        y="0.75"
        width="46.5"
        height="46.5"
        rx="14.75"
        stroke="url(#crystalRimStroke)"
        strokeWidth="1.5"
        fill="none"
        pointerEvents="none"
      />
    </svg>
  );
});
