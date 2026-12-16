import { SitePageDocument } from '../types';

export const ABOUT_PAGE: SitePageDocument = {
  id: 'about',
  slug: '/about',
  navLabel: 'About Us',
  badge: 'Published by Smart PDF Studio Group · India',
  title: 'About Smart PDF Studio',
  subtitle:
    'Published and operated by Smart PDF Studio Group from India, Smart PDF Studio delivers 80 fast, free, browser-based PDF, Office, and image utilities engineered so your files stay strictly on your own device.',
  metaTitle: 'About Smart PDF Studio – Smart PDF Studio Group (India)',
  metaDescription:
    'Learn about Smart PDF Studio by Smart PDF Studio Group (India): 80 free browser-based PDF, Office, and image tools with zero-upload local privacy across 11 languages including Indonesian.',
  edition: 'December 2026',
  highlights: [
    'Operated by Smart PDF Studio Group (India)',
    '80 Specialized PDF, Office & Image Tools',
    'Zero Server Uploads — Local Browser & OPFS Processing',
    'Free Access Across 11 Languages (Including Indonesian)',
  ],
  sections: [
    {
      id: 'about-publisher-mission',
      title: '1. Who We Are and Our Mission',
      paragraphs: [
        'Smart PDF Studio is an independent web utility platform developed, published, and maintained by Smart PDF Studio Group, based in India. Our goal is straightforward: give students, professionals, freelancers, and everyday users dependable PDF, Office, and image tools without forcing them to upload personal files to unknown remote servers.',
        'Many conventional online document converters require visitors to send contracts, exam forms, bank statements, or identity scans to third-party cloud servers, wait in remote queues, or hit sudden paywalls after one or two files.',
        'Smart PDF Studio Group built this platform around modern browser technologies—JavaScript, HTML5 Canvas, WebAssembly, and local browser Origin Private File System (OPFS) streaming—so document tasks execute directly on the device you already own.',
      ],
      bullets: [
        'Publisher & Operator: Smart PDF Studio Group (India).',
        'Official Contact Desk: smartpdfstudio2026@gmail.com.',
        'Eliminate mandatory server uploads for everyday PDF, image, and Office document tasks.',
        'Provide responsive desktop, tablet, and smartphone access without requiring software installation.',
        'Maintain clear, honest legal disclosures aligned with Indian cyber law, international privacy standards, and Google Publisher Policies.',
      ],
    },
    {
      id: 'about-privacy-architecture',
      title: '2. Zero-Upload Client-Side & Local Disk-Streaming Architecture',
      paragraphs: [
        'When you open or drop a document inside any Smart PDF Studio workspace, your browser reads the file locally through standard Web File APIs. Your document bytes, page previews, OCR text, signatures, and passwords are never transmitted to any Smart PDF Studio Group server.',
        'For small and medium files, processing executes directly inside local browser memory (RAM). For very large files—such as multi-hundred-megabyte or multi-gigabyte PDF merges, splits, compressions, repairs, privacy sanitizations, clutter cleanups, Office conversions, and multi-photo batch ZIP exports—our engine uses your browser’s private Origin Private File System (OPFS) sandbox and a local download Service Worker to stream chunks on your own device without overwhelming RAM.',
        'You can independently verify our zero-upload design anytime by opening your browser Developer Tools Network tab while running any tool.',
      ],
      callout: {
        title: 'How Local Execution Protects Your Documents',
        tone: 'emerald',
        lines: [
          'Your files remain strictly inside your browser’s volatile RAM or temporary local OPFS sandbox on your own device—never uploaded to external servers.',
          'Output downloads are generated locally on your device and saved directly to your Downloads folder.',
          'Temporary in-memory buffers and OPFS scratch segments are automatically released when you reset a tool, switch tools, or close the browser tab.',
          'Because files do not travel over the internet, processing starts immediately without upload bandwidth bottlenecks.',
        ],
      },
      bullets: [
        'No remote file-processing database or cloud storage buckets holding user PDFs or images.',
        'Zero risk of server-side file leaks, forgotten cloud copies, or unauthorized staff inspection.',
        'Works reliably on metered mobile data and restricted office or campus networks once loaded.',
        'Automatic workspace cleanup when switching tools or returning to the homepage.',
      ],
    },
    {
      id: 'about-tool-suite',
      title: '3. Complete 80-Tool Document, Image & Productivity Suite',
      paragraphs: [
        'Smart PDF Studio brings together 80 focused browser utilities grouped into clear categories so visitors can handle end-to-end document workflows in one place.',
        'Built-in Tool Chaining lets you pass the result of one tool—for instance, Merge PDF—straight into Compress PDF, Watermark PDF, Page Numbers, or Protect PDF with a single click, without re-uploading.',
      ],
      table: {
        caption: 'Core Tool Categories Available on Smart PDF Studio',
        headers: ['Category', 'Core Capabilities', 'Representative Tools'],
        rows: [
          ['Organize PDF', 'Merging, splitting, extracting, deleting, reordering, rotating, cropping', 'Merge PDF, Split PDF, Extract Pages, Delete Pages, Rotate PDF'],
          ['Convert Documents', 'Bidirectional conversion across PDF, Word, Excel, PowerPoint, HTML, Markdown', 'PDF to Word, Word to PDF, PDF to Excel, Excel to PDF, PDF to PowerPoint, PowerPoint to PDF'],
          ['Optimize & Repair', 'Lossless & DPI compression, target KB/MB sizing, repair, linearization', 'Compress PDF, Repair PDF, PDF/A Converter, Inspect PDF'],
          ['Edit & Annotate', 'Text overlays, signatures, watermarks, page numbers, headers, footers', 'Edit PDF, Sign PDF, Watermark PDF, Page Numbers, Compare PDF'],
          ['Security & Privacy', 'Local password encryption, authorized unlocking, redaction, metadata cleanup', 'Protect PDF, Unlock PDF, Redact PDF, Privacy Sanitizer'],
          ['Image & Creators', 'Batch photo ZIP compression/resizing/conversion, OCR, invoices, resumes, QR codes', 'Image Compressor, Resize & Crop Image, Image Format Converter, OCR PDF, Invoice Maker, Resume Builder'],
        ],
      },
      bullets: [
        'Before-and-After Comparison preview lets you check visual clarity before downloading compressed files.',
        'Quick Favorites and Recent Tools strip saves your preferred tools locally inside your own browser.',
        'Command Palette shortcut (Ctrl+K or Cmd+K) finds any of the 80 tools instantly by keyword.',
      ],
    },
    {
      id: 'about-technology',
      title: '4. Open Web Standards and Performance Engineering',
      paragraphs: [
        'Smart PDF Studio is built using audited open-source browser libraries and native Web APIs rather than closed desktop plugins or hidden remote APIs.',
        'Heavy tool engines are code-split and loaded only when you open the relevant utility, helping pages load quickly across budget Android phones, tablets, laptops, and desktop workstations.',
      ],
      bullets: [
        'Vector PDF assembly and page manipulation via client-side pdf-lib and binary disk-sliced streaming modules.',
        'Page rendering, thumbnails, and text extraction powered by Mozilla PDF.js workers.',
        'Client-side Optical Character Recognition (OCR) powered by Tesseract WebAssembly models.',
        'Office spreadsheet, document, and presentation processing via local browser OOXML and ZIP parsers.',
        'Responsive Light Mode and Dark Slate Mode calibrated for comfortable reading and editing.',
      ],
    },
    {
      id: 'about-languages',
      title: '5. Multilingual Accessibility Across 11 Languages (Now Including Indonesian)',
      paragraphs: [
        'Document workflows cross borders, schools, and international workplaces. Smart PDF Studio provides localized interface navigation, tool metadata, and step-by-step How-To guides across 11 languages—including newly introduced Indonesian (Bahasa Indonesia) alongside automatic Right-to-Left (RTL) layout adaptation for Arabic.',
        'With dedicated Indonesian support (/id and /id/tool/...), Indonesian students, freelancers, and office teams can read full Bahasa Indonesia tool titles, descriptions, workspace controls, and 4-step usage guides natively, with smart browser auto-detection for both standard (id) and legacy Android (in) language tags.',
      ],
      table: {
        caption: 'Supported Interface Languages and Script Directions',
        headers: ['Language', 'Native Label', 'Script Direction'],
        rows: [
          ['English', 'English', 'Left-to-Right (LTR)'],
          ['Hindi', 'हिन्दी', 'Left-to-Right (LTR)'],
          ['Spanish', 'Español', 'Left-to-Right (LTR)'],
          ['Portuguese', 'Português', 'Left-to-Right (LTR)'],
          ['Indonesian', 'Bahasa Indonesia', 'Left-to-Right (LTR)'],
          ['Russian', 'Русский', 'Left-to-Right (LTR)'],
          ['German', 'Deutsch', 'Left-to-Right (LTR)'],
          ['French', 'Français', 'Left-to-Right (LTR)'],
          ['Arabic', 'العربية', 'Right-to-Left (RTL)'],
          ['Chinese (Simplified)', '中文', 'Left-to-Right (LTR)'],
          ['Japanese', '日本語', 'Left-to-Right (LTR)'],
        ],
      },
      bullets: [
        'Tool names, descriptions, workspace controls, and 4-step How-To guides adapt automatically across all 11 languages.',
        'Dedicated SEO-friendly localized URLs (/id, /hi, /es, /pt, /ru, /de, /fr, /ar, /zh, /ja) make bookmarking and sharing easy.',
        'Your chosen language is saved locally in your browser so repeat visits open in your preferred language.',
      ],
    },
    {
      id: 'about-sustainability',
      title: '6. Free Access Model and Advertising Transparency',
      paragraphs: [
        'Smart PDF Studio Group keeps all 80 utilities accessible free of charge without mandatory account sign-up, artificial daily file limits, or forced brand watermarks on your downloaded documents.',
        'To support ongoing hosting, maintenance, and continued tool development without charging user subscriptions, Smart PDF Studio may display clearly labeled contextual or personalized advertisements through Google AdSense when enabled.',
        'Advertising partners never receive access to any file you open or process inside our tools, because your files stay strictly on your own device.',
      ],
      bullets: [
        'No account registration, credit card prompts, or surprise checkout paywalls.',
        'No deceptive download buttons or misleading interstitial barriers.',
        'Clear visual separation between utility workspaces, documentation content, and advertisements.',
        'Full commitment to Google AdSense Program Policies, Indian DPDP principles, GDPR, and CCPA transparency.',
      ],
    },
    {
      id: 'about-who-uses',
      title: '7. Everyday Workflows We Support',
      paragraphs: [
        'Because Smart PDF Studio launches rapidly in any modern browser and keeps files private locally, it helps a wide range of everyday users across India and worldwide.',
      ],
      bullets: [
        'Students and exam applicants resizing ID photos, compressing PDFs to exact KB targets, and merging study notes.',
        'Job seekers creating structured resumes and combining certificates into a single clean PDF.',
        'Small businesses and freelancers generating invoices, watermarking drafts, and signing agreements.',
        'Office teams converting between PDF, Word, Excel, and PowerPoint or organizing large scanned binders.',
      ],
    },
    {
      id: 'about-governance-contact',
      title: '8. Publisher Details, Policies, and How to Reach Us',
      paragraphs: [
        'Smart PDF Studio Group values honest communication and transparent website governance. All public policy documents—Privacy Policy, Terms and Conditions, Disclaimer, Cookie Policy, and Contact Us—remain accessible from the footer on every page.',
        'If you notice a bug, have a feature request, want to report an ad quality concern, or have a privacy or legal question, you can write directly to Smart PDF Studio Group.',
      ],
      bullets: [
        'Publisher / Operator: Smart PDF Studio Group',
        'Country of Operation: India',
        'Official Email (Support, Privacy, Legal & Feedback): smartpdfstudio2026@gmail.com',
        'Public Legal & Trust Pages: /about, /contact, /privacy-policy, /terms-and-conditions, /disclaimer, /cookie-policy',
      ],
    },
  ],
  faqs: [
    {
      question: 'Who owns and operates Smart PDF Studio?',
      answer:
        'Smart PDF Studio is published and operated by Smart PDF Studio Group, based in India. You can reach us directly at smartpdfstudio2026@gmail.com.',
    },
    {
      question: 'Are my PDFs or images ever uploaded to Smart PDF Studio Group servers?',
      answer:
        'No. All 80 utilities execute locally inside your web browser using local RAM and temporary private browser sandbox storage (OPFS) for large files. Your documents are never uploaded to our servers.',
    },
    {
      question: 'Why are all 80 tools available free of charge?',
      answer:
        'Because document processing runs on your own device rather than costly remote processing clusters, we keep operational costs lean and may support the site responsibly through Google AdSense advertisements.',
    },
    {
      question: 'Do I need to install desktop software or browser extensions?',
      answer:
        'No installation or browser extension is required. Smart PDF Studio runs directly inside modern Chrome, Edge, Firefox, Safari, and mobile browsers.',
    },
    {
      question: 'Can I chain multiple PDF edits together in one workflow?',
      answer:
        'Yes. After any tool generates an output file, you can send it straight to another utility—such as Compress, Watermark, Sign, or Protect—from the completion panel.',
    },
    {
      question: 'Is there an artificial daily limit on the number of files I can process?',
      answer:
        'We do not impose artificial daily quotas or mandatory sign-up gates. Practical file size capacity depends on your device memory, browser storage space, and processor speed.',
    },
    {
      question: 'Which languages are supported by the interface?',
      answer:
        'Smart PDF Studio supports 11 languages: English, Hindi, Spanish, Portuguese, Indonesian (Bahasa Indonesia), Russian, German, French, Arabic (full RTL layout), Simplified Chinese, and Japanese.',
    },
  ],
};

export const CONTACT_PAGE: SitePageDocument = {
  id: 'contact',
  slug: '/contact',
  navLabel: 'Contact Us',
  badge: 'Smart PDF Studio Group · Official Support & Inquiries',
  title: 'Contact Smart PDF Studio Group',
  subtitle:
    'Get in touch with Smart PDF Studio Group (India) for technical support, bug reports, feature suggestions, privacy requests, copyright notices, or advertising feedback.',
  metaTitle: 'Contact Us – Smart PDF Studio Group (India)',
  metaDescription:
    'Contact Smart PDF Studio Group in India via smartpdfstudio2026@gmail.com for technical help, bug reports, feature requests, privacy rights, or DMCA inquiries.',
  edition: 'December 2026',
  highlights: [
    'Publisher: Smart PDF Studio Group (India)',
    'Direct Official Email: smartpdfstudio2026@gmail.com',
    'Built-In Email Draft Composer Below',
    'Typical Response Target: 24–72 Hours',
  ],
  sections: [
    {
      id: 'contact-overview',
      title: '1. How to Reach Smart PDF Studio Group',
      paragraphs: [
        'We welcome questions, bug reports, tool suggestions, privacy inquiries, and legal notices from every visitor using Smart PDF Studio. All messages are received and reviewed directly by Smart PDF Studio Group in India.',
        'You can use the email draft composer above to pre-fill your message in your email app or Gmail web, or write directly to our official email address: smartpdfstudio2026@gmail.com.',
        'Including a clear subject line and non-sensitive technical details helps us understand and answer your request accurately on the first reply.',
      ],
      bullets: [
        'Publisher Name: Smart PDF Studio Group',
        'Country: India',
        'Official Email Address: smartpdfstudio2026@gmail.com',
        'Website Interface Languages: 11 Languages (including English, Hindi, and Indonesian / Bahasa Indonesia).',
        'Support Desk Languages: English and Hindi (messages written in Bahasa Indonesia or other supported languages are translated and reviewed carefully).',
      ],
    },
    {
      id: 'contact-topics',
      title: '2. Inquiry Categories and Target Response Times',
      paragraphs: [
        'All inquiries are handled through our unified official mailbox (smartpdfstudio2026@gmail.com). Using the suggested subject prefix below helps us prioritize urgent security, privacy, and legal requests.',
      ],
      table: {
        caption: 'Official Contact Guide — Smart PDF Studio Group (India)',
        headers: ['Inquiry Type', 'Official Email', 'Recommended Subject Prefix', 'Target Response'],
        rows: [
          ['Technical Support & Bug Reports', 'smartpdfstudio2026@gmail.com', '[Bug Report] / [Support]', '24–48 hours'],
          ['Privacy, India DPDP, Indonesia PDP, GDPR & CCPA', 'smartpdfstudio2026@gmail.com', '[Privacy Request]', 'Within 72 hours'],
          ['Legal, Copyright & DMCA Notices', 'smartpdfstudio2026@gmail.com', '[Legal / DMCA]', '2–3 business days'],
          ['Security Vulnerability Reports', 'smartpdfstudio2026@gmail.com', '[Security Report]', 'Within 24–48 hours'],
          ['Ad Quality, Accessibility & Feedback', 'smartpdfstudio2026@gmail.com', '[Feedback / Ad Quality]', '2–4 business days'],
        ],
      },
      bullets: [
        'Response windows may vary slightly on weekends and Indian public holidays, though urgent security and legal notices are prioritized.',
        'Please do not send confidential personal documents when requesting support.',
      ],
    },
    {
      id: 'contact-bug-checklist',
      title: '3. Helpful Checklist for Technical Bug Reports',
      paragraphs: [
        'Because Smart PDF Studio processes your files locally inside your own browser without remote upload logs, we cannot view your files or errors unless you describe them clearly.',
      ],
      callout: {
        title: 'Please Protect Your Privacy: Do Not Attach Confidential Files',
        tone: 'amber',
        lines: [
          'Never attach bank statements, Aadhaar/PAN cards, passports, medical reports, or confidential contracts to support emails.',
          'If an issue happens on a specific PDF, describe the file size, page count, and how it was created (e.g., scanned photo, Word export, browser print) rather than sending private data.',
          'Exact tool names, browser versions, and visible error messages are usually enough for us to reproduce and fix the bug.',
        ],
      },
      numbered: [
        'Mention the exact Tool Name (for example: "Compress PDF", "PDF to Excel", or "Image Format Converter") and selected language (e.g., English, Hindi, or Bahasa Indonesia).',
        'Share your device type (Android, iOS, Windows, macOS) and browser name (Chrome, Edge, Safari, Firefox).',
        'Note the approximate file size and page count involved.',
        'Include any error message displayed on screen and explain what you expected to happen.',
      ],
    },
    {
      id: 'contact-troubleshooting',
      title: '4. Quick Self-Checks Before Writing Support',
      paragraphs: [
        'Many occasional browser hiccups come from outdated browsers, blocked JavaScript workers, password-locked PDFs, or low free device storage for large files.',
      ],
      bullets: [
        'Ensure your browser is updated to a current stable version supporting WebAssembly and HTML5 Canvas.',
        'If a PDF fails to open, verify whether it requires a password; unlock authorized files first using Unlock PDF.',
        'For very large documents (hundreds of megabytes to multi-GB), ensure your device has sufficient free storage for local browser OPFS streaming and keep the browser tab open until download completes.',
        'Temporarily check if strict script blockers are blocking local PDF worker scripts.',
      ],
    },
    {
      id: 'contact-privacy-legal',
      title: '5. Privacy Rights, Copyright/DMCA, and Ad Quality Reports',
      paragraphs: [
        'Because Smart PDF Studio does not maintain user accounts or store user documents on servers, we hold no copies of files you process. If you have questions about browser storage, Google AdSense cookies, Indian DPDP Act rights, Indonesian PDP Law (UU PDP), GDPR, or CCPA/CPRA, email smartpdfstudio2026@gmail.com with "[Privacy Request]" in the subject.',
        'If you believe any static text, graphic, or website asset on Smart PDF Studio infringes a valid copyright or trademark, send a complete notice to smartpdfstudio2026@gmail.com identifying the exact material, page URL, your legal contact details, and a good-faith ownership statement.',
        'If you ever see an inappropriate or misleading advertisement displayed through Google AdSense, report the ad description to smartpdfstudio2026@gmail.com so we can review and filter undesirable ad categories.',
      ],
      bullets: [
        'Official Publisher Contact: smartpdfstudio2026@gmail.com',
        'Related Policy Pages: Privacy Policy (/privacy-policy), Terms & Conditions (/terms-and-conditions), Disclaimer (/disclaimer), and Cookie Policy (/cookie-policy).',
      ],
    },
  ],
  faqs: [
    {
      question: 'Does the Contact Form on this page upload my PDF files anywhere?',
      answer:
        'No. The form above is a client-side email draft composer that only formats text fields (name, email, category, and message) for your own email app or Gmail web. It has no file upload field.',
    },
    {
      question: 'Can Smart PDF Studio Group recover a PDF I edited or compressed yesterday?',
      answer:
        'No. Because all processing happens locally on your own device without server uploads, we never receive or keep copies of your documents.',
    },
    {
      question: 'How fast will I get a reply from Smart PDF Studio Group?',
      answer:
        'We aim to answer general support and bug reports within 24 to 48 hours, and privacy or legal inquiries within 72 hours.',
    },
    {
      question: 'Can I request a new tool or language improvement?',
      answer:
        'Yes. Email smartpdfstudio2026@gmail.com or use the form above with "Feature / New Tool Request" selected if you would like a new format, workflow, or translation refinement (including Bahasa Indonesia, Hindi, or any of our 11 supported languages).',
    },
    {
      question: 'Where should I report broken or inappropriate advertisements?',
      answer:
        'Write to smartpdfstudio2026@gmail.com with "[Ad Quality]" in the subject and describe the advertisement so we can review our ad category controls.',
    },
  ],
};
