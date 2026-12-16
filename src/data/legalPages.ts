import { SitePageDocument } from '../types';

export const PRIVACY_POLICY_PAGE: SitePageDocument = {
  id: 'privacy-policy',
  slug: '/privacy-policy',
  navLabel: 'Privacy Policy',
  badge: 'India DPDP, Indonesia PDP, GDPR, CCPA & Google AdSense Compliant',
  title: 'Privacy Policy',
  subtitle:
    'Published by Smart PDF Studio Group (India). Clear, honest disclosure of our zero-upload client-side processing across all 11 languages (including Indonesian), local browser & OPFS storage, Google AdSense advertising cookies, and your privacy rights.',
  metaTitle: 'Privacy Policy – Smart PDF Studio | Smart PDF Studio Group',
  metaDescription:
    'Read the Smart PDF Studio Privacy Policy by Smart PDF Studio Group (India): zero-upload local PDF processing across 11 languages including Indonesian, browser/OPFS storage, Google AdSense cookies, and DPDP/PDP/GDPR/CCPA rights.',
  edition: 'December 2026',
  highlights: [
    'Publisher: Smart PDF Studio Group (India)',
    'Zero File Uploads — Local RAM & OPFS Sandbox Processing',
    'Complete Google AdSense & Third-Party Cookie Disclosures',
    'India DPDP, Indonesia UU PDP, GDPR & CCPA Rights',
  ],
  sections: [
    {
      id: 'privacy-scope',
      title: '1. Introduction and Publisher Identity',
      paragraphs: [
        'Welcome to Smart PDF Studio, operated and published by Smart PDF Studio Group, based in India ("Smart PDF Studio Group", "we", "us", or "our"). Protecting your privacy and document confidentiality is central to how this website is engineered.',
        'This Privacy Policy explains clearly what data stays strictly on your personal device, what minimal technical storage our web app uses in your browser, how third-party advertising networks such as Google AdSense may use cookies when enabled, and how you can exercise your rights under applicable privacy laws.',
        'By accessing or using Smart PDF Studio, you acknowledge the practices described in this Privacy Policy.',
      ],
      bullets: [
        'Data Controller / Publisher: Smart PDF Studio Group, India.',
        'Official Privacy Contact Email: smartpdfstudio2026@gmail.com.',
        'Applies to all 80 browser tools and informational pages on Smart PDF Studio across all 11 supported languages (including English, Hindi, and Indonesian / Bahasa Indonesia) on desktop, tablet, and mobile browsers.',
      ],
    },
    {
      id: 'privacy-zero-upload',
      title: '2. Zero-Upload Client-Side Processing Guarantee',
      paragraphs: [
        'Unlike server-based online PDF websites, Smart PDF Studio does not upload, transmit, mirror, or archive the files you open in any tool workspace to external processing servers. All 80 utilities—including Merge, Split, Compress, Repair, Privacy Sanitizer, Clutter Stripper, PDF-to-Office, Office-to-PDF, OCR, Sign, Redact, Protect, Unlock, and batch Image ZIP tools—execute locally inside your web browser.',
        'For routine files, data is processed inside your browser’s volatile memory (RAM). For large files (such as multi-hundred-megabyte or multi-gigabyte documents and large multi-photo ZIP archives), our heavy-file streaming engines temporarily write intermediate output chunks inside your browser’s private Origin Private File System (OPFS) sandbox on your own device and stream final downloads locally via a local zero-cache download Service Worker. At no point do your file contents leave your device.',
      ],
      callout: {
        title: 'Strict Local-Only Document Lifecycle',
        tone: 'emerald',
        lines: [
          'Input PDFs, Office files, images, OCR layers, and passwords stay strictly inside local browser memory (RAM) or your browser’s private local OPFS sandbox.',
          'Output downloads are generated locally on your device and saved straight to your device Downloads folder.',
          'Temporary RAM buffers and local OPFS scratch files are automatically cleared when you reset a tool, switch tools, or close the browser tab.',
          'Neither Smart PDF Studio Group nor third-party advertising partners can inspect filenames, text, metadata, or images inside your local documents.',
        ],
      },
      bullets: [
        'No remote file-processing server or cloud storage bucket receives your documents.',
        'Passwords entered in Protect PDF or Unlock PDF remain strictly in local browser memory and are never logged or transmitted.',
        'Optical Character Recognition (OCR) runs locally via browser WebAssembly models.',
      ],
    },
    {
      id: 'privacy-info-collected',
      title: '3. Local Browser Storage vs. Voluntary Contact Information',
      paragraphs: [
        'Smart PDF Studio does not require user account registration, login credentials, or payment profiles. Below is an exact breakdown of technical data stored locally in your browser versus information you voluntarily send if you email us.',
      ],
      table: {
        caption: 'Exact Summary of Local Storage, Server Logs, and Voluntary Contact Data',
        headers: ['Data Category', 'Where Stored', 'Purpose & Retention', 'Shared With Third Parties?'],
        rows: [
          ['User Document Files', 'Local Browser RAM & Temporary OPFS Sandbox', 'Local file processing & large-file download streaming; automatically cleared on reset/tab close', 'Never uploaded or shared'],
          ['Interface Preferences', 'Browser localStorage', 'Remembers selected language (smart_pdf_lang across 11 languages including Indonesian "id") and theme (smart_pdf_theme)', 'No; device-local only'],
          ['Tool Shortcuts', 'Browser localStorage', 'Remembers starred Favorites and up to 6 Recent Tools locally for quick access', 'No; device-local only'],
          ['Active Tab & Update Continuity', 'Browser sessionStorage', 'Preserves active tool view during tab switches and guards chunk reloads (cleared on tab close)', 'No; device-local only'],
          ['Voluntary Support Emails', 'Official Gmail Inbox (smartpdfstudio2026@gmail.com)', 'Used solely to reply to bug reports, privacy requests, or legal notices you choose to email us', 'Never sold; disclosed only if legally required'],
        ],
      },
      bullets: [
        'We do not collect government ID numbers, banking card numbers, passwords, or biometric data.',
        'The Contact page uses a client-side email draft composer—we do not store form inputs in any website database.',
        'Standard web hosting infrastructure may automatically record brief technical HTTP access logs (such as IP address, timestamp, requested page path, and browser user-agent) purely for security, DDoS protection, and uptime delivery.',
      ],
    },
    {
      id: 'privacy-adsense',
      title: '4. Google AdSense, Advertising Cookies & Third-Party Vendors',
      paragraphs: [
        'To keep all 80 PDF, Office, and image tools free for visitors without subscriptions or paywalls, Smart PDF Studio may display third-party advertisements served through Google AdSense when active.',
        'Third-party vendors, including Google, use cookies to serve ads based on a user’s prior visits to this website or other websites across the Internet.',
        'Google’s use of advertising cookies enables it and its partners to serve personalized or contextual advertisements to visitors based on their visit to this site and/or other sites on the Internet.',
      ],
      callout: {
        title: 'How to Control or Opt Out of Personalized Advertising',
        tone: 'info',
        lines: [
          'Users may opt out of personalized advertising by visiting Google Ads Settings: https://adssettings.google.com',
          'Users may also opt out of participating third-party vendor cookies for personalized advertising via: https://www.aboutads.info/choices/',
          'Visitors in the European Economic Area (EEA) and UK can manage ad preferences via: https://www.youronlinechoices.eu/',
          'Review how Google uses information from sites that use its services: https://policies.google.com/technologies/partner-sites',
        ],
      },
      bullets: [
        'Opting out of personalized advertising never restricts or locks any Smart PDF Studio tool; you may simply see non-personalized contextual ads instead.',
        'Smart PDF Studio Group does not control cookies placed directly by Google or certified Google ad-tech partners.',
        'Advertising scripts never gain access to files opened or generated inside our local tool workspaces.',
      ],
    },
    {
      id: 'privacy-external-assets',
      title: '5. Web Fonts, Standard Hosting Logs, and External Links',
      paragraphs: [
        'Smart PDF Studio loads typography stylesheets from Google Fonts (Inter, Plus Jakarta Sans, JetBrains Mono, Caveat) to display clear multilingual text across devices. Standard font requests are handled by Google’s CDN and do not read any local documents.',
        'Our informational and legal pages include helpful external links (such as Google Ads Settings and opt-out portals). Smart PDF Studio Group is not responsible for the privacy policies or practices of external websites once you navigate away from Smart PDF Studio.',
      ],
      bullets: [
        'We do not run hidden session-replay screen recorders or cross-site document trackers.',
        'Static hosting logs are strictly operational and are never linked to your local PDF edits.',
      ],
    },
    {
      id: 'privacy-dpdp-india',
      title: '6. Privacy Rights Under Indian Law (DPDP Act, 2023)',
      paragraphs: [
        'Because Smart PDF Studio Group operates from India, we align our minimal-data design with the principles of the Digital Personal Data Protection Act, 2023 (DPDP Act) and applicable Indian information technology rules.',
        'Because we do not create user accounts or upload user documents, the only personal data we may hold is voluntary email correspondence you directly send to smartpdfstudio2026@gmail.com.',
      ],
      bullets: [
        'Right to Access Information: Request confirmation of any voluntary correspondence associated with your email address.',
        'Right to Correction and Erasure: Request correction or permanent deletion of prior support emails you sent us.',
        'Right to Grievance Redressal: Contact our official grievance and privacy email at smartpdfstudio2026@gmail.com for prompt review.',
      ],
    },
    {
      id: 'privacy-gdpr',
      title: '7. Legal Bases and Rights Under GDPR (EEA & UK)',
      paragraphs: [
        'If you visit Smart PDF Studio from the European Economic Area (EEA) or the United Kingdom (UK), the General Data Protection Regulation (GDPR / UK GDPR) grants specific rights regarding personal data processed via consent choices, server logs, or voluntary support emails.',
        'Where applicable, legal bases include: (a) Consent for optional personalized advertising cookies where required by regional consent tools, (b) Legitimate Interests in securing website availability and preventing automated abuse, and (c) Responding to Your Request when you email us directly.',
      ],
      bullets: [
        'Right of Access, Rectification, and Erasure ("Right to Be Forgotten") for any voluntary emails sent to us.',
        'Right to Restrict or Object to Processing and Right to Withdraw Consent for optional ad cookies at any time.',
        'Right to Lodge a Complaint with your local Data Protection Authority.',
      ],
    },
    {
      id: 'privacy-ccpa',
      title: '8. California Privacy Rights Under CCPA / CPRA',
      paragraphs: [
        'Under the California Consumer Privacy Act (CCPA) as amended by the California Privacy Rights Act (CPRA), California residents have transparency and opt-out rights regarding personal information and cross-context behavioral advertising.',
        'Smart PDF Studio Group does not sell visitor email addresses, user profiles, or processed files for monetary consideration. Where third-party advertising cookies from Google AdSense are active, California residents may opt out of personalized cross-context advertising at any time.',
      ],
      bullets: [
        'Right to Know and Right to Delete voluntary support emails sent to smartpdfstudio2026@gmail.com.',
        'Right to Opt-Out of Personalized Advertising via https://adssettings.google.com or https://www.aboutads.info/choices/.',
        'Right to Non-Discrimination: Exercising privacy choices never limits access to any of our 80 free tools.',
      ],
    },
    {
      id: 'privacy-indonesia-pdp',
      title: '9. Indonesian Privacy Rights Under UU PDP (Law No. 27 of 2022)',
      paragraphs: [
        'With our newly introduced Indonesian (Bahasa Indonesia) language experience (/id), visitors accessing Smart PDF Studio from Indonesia are supported under the principles of Indonesia’s Personal Data Protection Law (Undang-Undang Pelindungan Data Pribadi / UU No. 27 Tahun 2022).',
        'Because document editing, conversion, compression, and batch image processing run strictly inside your own browser without remote file uploads, Smart PDF Studio Group never collects or transfers your personal PDFs or photos.',
      ],
      bullets: [
        'Language Preference Control: Language selection (smart_pdf_lang="id", including automatic mapping for legacy Android "in" tags) is stored purely in local browser storage.',
        'Access, Correction & Deletion: For any voluntary support or privacy emails sent to smartpdfstudio2026@gmail.com, you may request access, correction, or deletion under UU PDP at any time.',
      ],
    },
    {
      id: 'privacy-children',
      title: '10. Children’s Privacy (COPPA & Underage Protection)',
      paragraphs: [
        'Smart PDF Studio is a general-purpose browser utility suite and does not knowingly collect personal information from children under the age of 13 (or the applicable age of digital consent in India, Indonesia, the EEA, or other jurisdictions).',
        'Because no account sign-up is required, students can use document tools without sharing personal contact information. If a parent or guardian believes a minor has emailed personal details to us, please write to smartpdfstudio2026@gmail.com so we can delete that correspondence promptly.',
      ],
      bullets: [
        'No user profiles, public comment boards, or chat systems exist on Smart PDF Studio.',
      ],
    },
    {
      id: 'privacy-security-updates',
      title: '11. Security, Policy Updates, and Contact Information',
      paragraphs: [
        'Smart PDF Studio is served over encrypted HTTPS/TLS connections to protect application code integrity in transit. Because documents remain on your own device, protecting your device with a screen lock and up-to-date browser provides direct endpoint security.',
        'Smart PDF Studio Group may update this Privacy Policy periodically to reflect new tools, languages, regulatory changes, or Google AdSense requirements. The edition date displayed at the top of this page reflects the most recent revision.',
      ],
      bullets: [
        'Publisher: Smart PDF Studio Group (India)',
        'Official Privacy & Deletion Requests: smartpdfstudio2026@gmail.com',
        'Related Policies: Cookie Policy (/cookie-policy), Terms & Conditions (/terms-and-conditions), Disclaimer (/disclaimer).',
      ],
    },
  ],
  faqs: [
    {
      question: 'Can Smart PDF Studio Group read passwords I type into Protect PDF or Unlock PDF?',
      answer:
        'No. Password inputs remain exclusively inside your local browser memory during processing and are never logged, transmitted, or stored on any server.',
    },
    {
      question: 'What is OPFS and why is it mentioned for large files?',
      answer:
        'Origin Private File System (OPFS) is a built-in private browser storage sandbox on your own device. For very large files (hundreds of MB to 1 GB+), our tools stream chunks through OPFS locally so your browser does not run out of RAM, and delete temporary scratch data automatically afterward—nothing is ever uploaded.',
    },
    {
      question: 'Does clearing my browser site data delete files in my Downloads folder?',
      answer:
        'No. Clearing browser site data only resets your theme, language, Favorites/Recent Tools shortcuts, and any temporary browser cache. Files saved in your Downloads folder remain untouched.',
    },
    {
      question: 'Will opting out of personalized Google AdSense cookies lock any tools?',
      answer:
        'No. All 80 PDF, Office, and image tools remain completely free and functional even if you turn off personalized ads or block third-party cookies.',
    },
    {
      question: 'How do I request deletion of an email I previously sent to support?',
      answer:
        'Write to smartpdfstudio2026@gmail.com from the same email address with "[Privacy Request]" in the subject, and Smart PDF Studio Group will delete your prior email thread promptly.',
    },
  ],
};

export const TERMS_CONDITIONS_PAGE: SitePageDocument = {
  id: 'terms-and-conditions',
  slug: '/terms-and-conditions',
  navLabel: 'Terms & Conditions',
  badge: 'User Agreement · Smart PDF Studio Group (India)',
  title: 'Terms and Conditions',
  subtitle:
    'Legal agreement between you and Smart PDF Studio Group (India) governing access to Smart PDF Studio, acceptable use rules, ownership of your files, advertising disclosures, and liability limitations.',
  metaTitle: 'Terms and Conditions – Smart PDF Studio | Smart PDF Studio Group',
  metaDescription:
    'Review the Terms and Conditions of Smart PDF Studio by Smart PDF Studio Group (India), covering free usage rights, prohibited conduct, warranties, liability limits, and Indian governing law.',
  edition: 'December 2026',
  highlights: [
    'Published by Smart PDF Studio Group (India)',
    'Free Personal, Academic & Commercial Tool Access',
    '100% Ownership Retained Over Your Own Files',
    'Governed by the Laws of India',
  ],
  sections: [
    {
      id: 'terms-acceptance',
      title: '1. Acceptance of These Terms',
      paragraphs: [
        'These Terms and Conditions ("Terms") form a binding agreement between you ("User", "you") and Smart PDF Studio Group, based in India ("we", "us", "our"), governing your use of the Smart PDF Studio web application, all 80 browser utilities across all 11 supported interface languages (including Indonesian / Bahasa Indonesia), and informational pages (collectively, the "Service").',
        'By accessing any page or running any tool on Smart PDF Studio, you agree to comply with these Terms alongside our Privacy Policy, Disclaimer, and Cookie Policy. If you do not agree with these Terms, please do not use the Service.',
      ],
      bullets: [
        'Applies to individual visitors, students, freelancers, businesses, and organizations worldwide.',
        'If you access the Service on behalf of an employer or institution, you confirm authority to accept these Terms for that entity.',
        'For consistency across our 11 supported languages (including English, Hindi, and Bahasa Indonesia), the English version of these legal notices governs in the event of translation ambiguity.',
      ],
    },
    {
      id: 'terms-service-description',
      title: '2. Description of the Service and Client-Side Execution',
      paragraphs: [
        'Smart PDF Studio provides 80 browser-based utilities for organizing, converting, compressing, repairing, sanitizing, annotating, securing, and creating PDF, Office, and batch image ZIP files directly on your device.',
        'Because tools execute locally inside your web browser using your device’s CPU, RAM, and local browser OPFS sandbox (enabling multi-GB streaming on compatible browsers), processing speed and practical file limits depend on your browser engine and available hardware resources.',
      ],
      bullets: [
        'Smart PDF Studio Group may add, update, improve, or discontinue specific tools or options at any time.',
        'The Service is offered free of mandatory accounts without guaranteed uptime SLAs.',
        'Always review generated output files before official submission, printing, or deleting original source files.',
      ],
    },
    {
      id: 'terms-license-scope',
      title: '3. Permitted Usage License',
      paragraphs: [
        'Subject to these Terms, Smart PDF Studio Group grants you a limited, non-exclusive, revocable, royalty-free right to access and use Smart PDF Studio directly in a standard web browser for lawful personal, educational, non-profit, or commercial productivity work.',
        'This permission covers normal web browser usage only and does not transfer ownership of our brand name, visual interface code, or written documentation.',
      ],
      bullets: [
        'Students, teachers, freelancers, and businesses may use the tools freely without subscription or per-seat fees.',
        'You may not mirror, clone, or resell Smart PDF Studio behind a paid wrapper or deceptive clone website.',
      ],
    },
    {
      id: 'terms-acceptable-use',
      title: '4. Acceptable Use and Prohibited Conduct',
      paragraphs: [
        'You agree to use Smart PDF Studio strictly for lawful purposes and never in any manner that harms others, violates applicable laws, or interferes with website infrastructure.',
      ],
      callout: {
        title: 'Strict Prohibition Against Fraud and Unauthorized Document Manipulation',
        tone: 'amber',
        lines: [
          'Never use Edit PDF, Sign PDF, Certificate Maker, Invoice Maker, or Redact PDF to forge government IDs, bank statements, academic marksheets, legal deeds, or financial records.',
          'Use Unlock PDF strictly on files you legally own or have express permission to decrypt.',
          'You remain solely legally responsible for all documents you edit, generate, sign, or distribute.',
        ],
      },
      bullets: [
        'Do not attempt automated scraping floods, denial-of-service attacks, or security exploitation against website hosting.',
        'Do not engage in click fraud, incentivized clicks, or automated manipulation of Google AdSense placements.',
        'Do not use conversion or OCR utilities to infringe third-party copyrights or confidential trade secrets.',
      ],
    },
    {
      id: 'terms-ownership',
      title: '5. User Content Ownership and Intellectual Property',
      paragraphs: [
        'Smart PDF Studio Group claims zero ownership or rights over any PDF, Office file, image, resume, invoice, signature, or text you process inside Smart PDF Studio. Because files never leave your device, we never receive or store your content.',
        'The Smart PDF Studio interface design, original text, brand marks, and application code belong to Smart PDF Studio Group, while bundled open-source libraries remain governed by their respective permissive open-source licenses (such as MIT and Apache 2.0).',
      ],
      table: {
        caption: 'Ownership & Licensing Overview',
        headers: ['Asset Type', 'Owner', 'Rights & Handling'],
        rows: [
          ['Your Uploaded / Selected Files', 'You / Original Rights Holder', 'Processed locally on your device; zero claims by Smart PDF Studio Group'],
          ['Generated Output Files', 'You', 'Full personal or commercial ownership without forced watermarks'],
          ['Website UI, Brand & Original Copy', 'Smart PDF Studio Group', 'Protected under copyright law; no unauthorized copying or cloning'],
          ['Open-Source Browser Libraries', 'Respective Open-Source Authors', 'Used in compliance with MIT / Apache 2.0 licenses'],
        ],
      },
      bullets: [
        'All third-party trademarks referenced for format compatibility or user-initiated sharing (PDF, Word, Excel, PowerPoint, Chrome, Safari, WhatsApp) belong to their respective owners.',
        'Open-Source Credits (Permissive MIT / Apache-2.0 / ISC Licenses): PDF.js (Apache-2.0), pdf-lib (MIT), jsPDF (MIT), DOMPurify (Apache-2.0 option), pako (MIT / Zlib), rgbcolor (MIT), qpdf-run / QPDF (MIT / Apache-2.0), Tesseract.js & traineddata (Apache-2.0), ONNX Runtime Web (MIT), U²-Netp & IS-Net DIS (X. Qin et al., Apache-2.0), JSZip (MIT option), SheetJS xlsx (Apache-2.0), PptxGenJS (MIT), @jsquash/jpeg (Apache-2.0), QRCode (MIT), JsBarcode (MIT), Lucide Icons (ISC), React (MIT), and Tailwind CSS (MIT).',
      ],
    },
    {
      id: 'terms-ads-links',
      title: '6. Advertising and Third-Party Links',
      paragraphs: [
        'Smart PDF Studio may display third-party advertisements (such as Google AdSense) to fund free public access. Displayed ads are served programmatically by third-party networks and do not represent endorsement by Smart PDF Studio Group.',
        'Links to external websites (such as Google privacy portals or opt-out registries) are provided for user convenience; we are not responsible for external site content, policies, or transactions.',
      ],
      bullets: [
        'Any interaction with an advertiser or external website is solely between you and that third party.',
        'Report inappropriate or misleading ads to smartpdfstudio2026@gmail.com.',
      ],
    },
    {
      id: 'terms-warranties',
      title: '7. Disclaimer of Warranties ("AS IS" and "AS AVAILABLE")',
      paragraphs: [
        'To the fullest extent permitted by applicable law, Smart PDF Studio and all 80 utilities are provided strictly on an "AS IS" and "AS AVAILABLE" basis without express or implied warranties of merchantability, fitness for a particular purpose, non-infringement, or uninterrupted availability.',
        'We do not guarantee that browser-based conversions or OCR will be 100% error-free across every complex font, scan angle, or non-standard PDF structure.',
      ],
      bullets: [
        'Always maintain backup copies of original important documents before editing, compressing, or encrypting.',
        'Visually verify all pages and numeric data before official filing or distribution.',
      ],
    },
    {
      id: 'terms-liability',
      title: '8. Limitation of Liability and Indemnification',
      paragraphs: [
        'To the maximum extent permitted by applicable law, Smart PDF Studio Group and its contributors shall not be liable for any indirect, incidental, special, consequential, or punitive damages—including loss of data, lost profits, missed deadlines, or rejected portal submissions—arising from your use of or inability to use the Service.',
        'Because the Service is provided free of charge, our total cumulative liability for any claim relating to these Terms or the Service shall not exceed the minimum non-waivable statutory amount permitted under applicable law (or INR 1,000 where a cap is permitted).',
        'You agree to indemnify and hold harmless Smart PDF Studio Group against third-party claims or legal costs arising from unlawful documents you create, tamper with, or distribute, or from your violation of these Terms.',
      ],
      bullets: [
        'Some jurisdictions do not permit certain warranty exclusions or liability caps; in those jurisdictions, exclusions apply to the maximum extent permitted by law.',
      ],
    },
    {
      id: 'terms-governing-law',
      title: '9. Changes to Terms, Governing Law, and Contact',
      paragraphs: [
        'Smart PDF Studio Group may revise these Terms from time to time as tools or legal requirements evolve. Continued use of Smart PDF Studio after updated Terms are published indicates acceptance of the revised Terms.',
        'These Terms shall be governed by and construed in accordance with the laws of India, including applicable provisions of the Information Technology Act, 2000, without regard to conflict-of-law principles. Any disputes arising from these Terms shall be subject to the competent courts of India.',
        'If any provision of these Terms is held unenforceable, the remaining provisions continue in full force and effect.',
      ],
      bullets: [
        'Publisher: Smart PDF Studio Group (India)',
        'Official Legal & DMCA Contact: smartpdfstudio2026@gmail.com',
      ],
    },
  ],
  faqs: [
    {
      question: 'May I use Smart PDF Studio free for school, office, or client projects?',
      answer:
        'Yes. Students, teachers, freelancers, and businesses may use all 80 browser tools freely for lawful personal, academic, and commercial workflows.',
    },
    {
      question: 'Do output files carry Smart PDF Studio Group copyright restrictions or watermarks?',
      answer:
        'No. You retain 100% ownership of the files you process or create, with no forced branding watermarks or royalties.',
    },
    {
      question: 'Which country’s laws govern these Terms and Conditions?',
      answer:
        'These Terms are governed by the laws of India, as Smart PDF Studio Group operates from India.',
    },
    {
      question: 'Where should I send copyright or DMCA notices?',
      answer:
        'Send detailed notices to smartpdfstudio2026@gmail.com with "[Legal / DMCA]" in the subject line.',
    },
  ],
};

export const DISCLAIMER_PAGE: SitePageDocument = {
  id: 'disclaimer',
  slug: '/disclaimer',
  navLabel: 'Disclaimer',
  badge: 'Utility Accuracy, Legal & Advertising Notice · India',
  title: 'Website & Tool Disclaimer',
  subtitle:
    'Published by Smart PDF Studio Group (India). Important technical, professional-advice, portal-compliance, security, and advertising disclaimers for users of Smart PDF Studio.',
  metaTitle: 'Disclaimer – Smart PDF Studio | Smart PDF Studio Group',
  metaDescription:
    'Read the Smart PDF Studio Disclaimer by Smart PDF Studio Group (India): no legal/tax/medical advice, browser OCR & conversion accuracy limits, portal acceptance, and AdSense disclosures.',
  edition: 'December 2026',
  highlights: [
    'General Productivity Software — Not Professional Advice',
    'Honest Browser Conversion, OCR & Large-File Caveats',
    'User Responsibility for Official Portal Acceptance',
    'Independent Platform — No Endorsement of Third-Party Ads',
  ],
  sections: [
    {
      id: 'disclaimer-general',
      title: '1. General Productivity Utility Disclaimer',
      paragraphs: [
        'All 80 browser tools, templates, multilingual how-to guides (across 11 languages including English, Hindi, and Indonesian / Bahasa Indonesia), and informational pages published by Smart PDF Studio Group on Smart PDF Studio are provided strictly for general productivity, educational, and informational purposes.',
        'While we strive to engineer reliable client-side PDF, Office, and image utilities, Smart PDF Studio Group makes no guarantee that every automated result will be error-free, pixel-identical to desktop authoring software, or accepted without review in regulated environments.',
      ],
      bullets: [
        'Always inspect every page of a downloaded PDF, Word, Excel, PowerPoint, or image file before sending or printing.',
        'Keep original backup copies of critical documents until you confirm the processed file meets your needs.',
      ],
    },
    {
      id: 'disclaimer-professional-advice',
      title: '2. No Legal, Tax, Financial, Accounting, or Medical Advice',
      paragraphs: [
        'Smart PDF Studio Group is a software utility publisher—not a law firm, chartered accountancy firm, tax consultant, accreditation body, or healthcare provider. Nothing produced by our tools or written on this site constitutes legal, financial, tax, or medical advice.',
      ],
      table: {
        caption: 'Important Scope Clarification for Creator and Security Tools',
        headers: ['Tool Area', 'What It Provides', 'Verification Needed'],
        rows: [
          ['Invoice Maker', 'Clean formatted PDF invoice template with basic totals', 'Confirm GST/VAT/tax compliance with a qualified accountant'],
          ['Resume Builder', 'Structured visual resume layout', 'Ensure all career claims and dates are truthful and accurate'],
          ['Certificate Maker', 'Visual event or completion certificate layout', 'Does not imply government, university, or institutional accreditation'],
          ['Sign PDF', 'Visual drawn/typed/image signature overlay', 'Confirm statutory digital signature rules (e.g., Indian IT Act, Indonesian UU ITE, eIDAS, ESIGN) for legal deeds'],
          ['Protect / Redact PDF', 'Local password encryption and visual redaction', 'Audit confidential legal disclosures independently before filing'],
        ],
      },
      bullets: [
        'Visual signatures added via Sign PDF are not government-issued PKI / Aadhaar eSign / Digital Signature Certificate (DSC) cryptographic tokens.',
      ],
    },
    {
      id: 'disclaimer-technical-accuracy',
      title: '3. Client-Side Conversion, Compression, and OCR Accuracy',
      paragraphs: [
        'Documents come from hundreds of different authoring programs and scanners. Reconstructing editable Word, Excel, or PowerPoint files from PDFs—or extracting text via client-side OCR—relies on best-effort browser heuristics.',
        'Non-standard embedded fonts, skewed scans, low lighting, complex multi-column tables, or aggressive size compression can affect visual alignment or character recognition.',
      ],
      callout: {
        title: 'Practical Quality Checkpoints',
        tone: 'info',
        lines: [
          'Always double-check numbers, currency figures, dates, and formulas after running PDF to Excel or OCR.',
          'Review Before/After quality when using aggressive compression or strict KB target sizing.',
          'For multi-hundred-megabyte or multi-GB conversions, repairs, clutter cleanups, and batch ZIP exports, keep the browser tab open and ensure adequate local storage space for smooth OPFS streaming.',
        ],
      },
      bullets: [
        'PDF/A formatting uses best-effort client-side structure; institutional archival compliance should be validated with the target organization’s validator.',
      ],
    },
    {
      id: 'disclaimer-portals',
      title: '4. No Guarantee of Government, Exam, or University Portal Acceptance',
      paragraphs: [
        'Many users rely on Compress PDF, Photo ID Maker, Merge PDF, or Image Compressor before uploading documents to Indian, Indonesian, or international government portals, job exam forms, visa applications, or university admissions.',
        'Because external portals change exact KB limits, pixel dimensions, DPI rules, and PDF version policies independently without notice, Smart PDF Studio Group cannot guarantee acceptance by any third-party portal.',
      ],
      bullets: [
        'Verify the target portal’s latest KB, pixel, DPI, and color-mode requirements before final submission.',
        'Ensure PDFs remain unlocked if a portal prohibits password-protected uploads.',
      ],
    },
    {
      id: 'disclaimer-security-copyright',
      title: '5. Security, Password Recovery, and Copyright Responsibility',
      paragraphs: [
        'Because Smart PDF Studio never uploads your files or passwords to any server, Smart PDF Studio Group cannot reset or recover forgotten passwords added through Protect PDF.',
        'You are solely responsible for ensuring you own or hold legal authorization to edit, decrypt, OCR, watermark, or convert any document you process.',
      ],
      bullets: [
        'Always delete downloaded personal files from shared or public computers after finishing your task.',
        'Use Unlock PDF strictly with files you own or are authorized to unlock.',
      ],
    },
    {
      id: 'disclaimer-advertising-trademarks',
      title: '6. Advertising, External Links, and Third-Party Trademarks',
      paragraphs: [
        'Smart PDF Studio may display third-party advertisements via Google AdSense to keep our 80 tools free. Displaying an advertisement does not mean Smart PDF Studio Group endorses, audits, or guarantees any advertised product, service, or external website.',
        'References to Adobe PDF, Microsoft Word, Excel, PowerPoint, Google Chrome, Apple Safari, Mozilla Firefox, and WhatsApp are used solely for descriptive file-compatibility or browser-sharing clarity. Smart PDF Studio Group is an independent publisher and is not affiliated with, sponsored by, or endorsed by Adobe Inc., Microsoft Corporation, Google LLC, Apple Inc., or Meta Platforms, Inc.',
      ],
      bullets: [
        'Exercise caution before downloading software or entering personal details on any external advertised site.',
        'Questions, accuracy feedback, or ad reports: smartpdfstudio2026@gmail.com.',
      ],
    },
  ],
  faqs: [
    {
      question: 'Is a signature created in Sign PDF equivalent to an Aadhaar eSign or DSC?',
      answer:
        'No. Sign PDF places a visual electronic signature onto your PDF locally. Statutory filings requiring PKI Digital Signature Certificates (DSC) or Aadhaar eSign must use authorized certifying authorities.',
    },
    {
      question: 'Can Smart PDF Studio Group unlock a PDF if I forget the password?',
      answer:
        'No. Your files and passwords never leave your device, so we have no access to them and cannot recover lost passwords.',
    },
    {
      question: 'Does Smart PDF Studio Group endorse products shown in Google AdSense banners?',
      answer:
        'No. Third-party ads are delivered programmatically by Google AdSense when active and are not endorsements by Smart PDF Studio Group.',
    },
    {
      question: 'Why should I verify Excel or Word output after converting from PDF?',
      answer:
        'PDFs store visual page coordinates rather than native spreadsheet cells or editable paragraphs, so browser conversion uses layout estimation that benefits from quick manual proofreading.',
    },
  ],
};

export const COOKIE_POLICY_PAGE: SitePageDocument = {
  id: 'cookie-policy',
  slug: '/cookie-policy',
  navLabel: 'Cookie Policy',
  badge: 'Browser Storage, OPFS & AdSense Cookie Transparency',
  title: 'Cookie Policy',
  subtitle:
    'Published by Smart PDF Studio Group (India). Transparent explanation of browser cookies, localStorage, sessionStorage, temporary local OPFS scratch storage, and Google AdSense cookies—plus clear opt-out steps.',
  metaTitle: 'Cookie Policy – Smart PDF Studio | Smart PDF Studio Group',
  metaDescription:
    'Learn how Smart PDF Studio (Smart PDF Studio Group, India) uses localStorage, sessionStorage, temporary local OPFS storage, and Google AdSense cookies, and how to manage them.',
  edition: 'December 2026',
  highlights: [
    'Clear Distinction: Local Storage vs. Ad Cookies',
    'Honest Disclosure of Local OPFS Large-File Streaming',
    'Complete Google AdSense Cookie Reference & Opt-Out Links',
    'Step-by-Step Browser Control Instructions',
  ],
  sections: [
    {
      id: 'cookie-what-are',
      title: '1. What Are Cookies and Local Browser Storage?',
      paragraphs: [
        'Modern web applications rely on small browser storage mechanisms to remember user interface preferences, process large files safely on your device, and support third-party advertising networks. This Cookie Policy explains how Smart PDF Studio (operated by Smart PDF Studio Group, India) uses these technologies.',
        'HTTP cookies are small text files saved by websites or third-party networks and sent with web requests. In contrast, HTML5 localStorage, sessionStorage, and the Origin Private File System (OPFS) remain strictly local on your device and are never automatically transmitted to remote servers.',
      ],
      bullets: [
        'First-Party Functional Storage: Used locally by Smart PDF Studio for language, theme, Favorites/Recents, tab continuity, and temporary large-file streaming.',
        'Third-Party Advertising Cookies: May be set by Google AdSense and certified ad partners when advertisements are active.',
        'Zero First-Party Document Tracking: Smart PDF Studio never places tracking cookies tied to your PDF or image contents.',
      ],
    },
    {
      id: 'cookie-first-party',
      title: '2. First-Party Browser Storage Used by Smart PDF Studio',
      paragraphs: [
        'Smart PDF Studio does not set first-party behavioral tracking cookies or login tokens. Instead, the application uses a small, strictly functional set of local browser storage keys and temporary local OPFS scratch space purely for usability and memory safety.',
      ],
      table: {
        caption: 'First-Party Browser Storage Used Locally on Your Device',
        headers: ['Storage Key / Mechanism', 'Storage Type', 'Purpose', 'Duration'],
        rows: [
          ['smart_pdf_lang', 'localStorage', 'Remembers your selected interface language (11 languages, including Indonesian / Bahasa Indonesia)', 'Until cleared by user'],
          ['smart_pdf_theme', 'localStorage', 'Remembers Light or Dark Slate theme choice', 'Until cleared by user'],
          ['smart_pdf_favorites', 'localStorage', 'Stores IDs of tools you starred in Favorites quick access', 'Until cleared by user'],
          ['smart_pdf_recents', 'localStorage', 'Stores up to 6 recently opened tool IDs locally', 'Until cleared by user'],
          ['smart_pdf_tab_tool_id', 'sessionStorage', 'Preserves active tool view during browser tab switching', 'Current tab session'],
          ['smart_pdf_tab_hidden', 'sessionStorage', 'Distinguishes background tab suspension from manual refresh', 'Current tab session'],
          ['smart_pdf_chunk_reload_at', 'sessionStorage', 'Prevents repeated reload loops after application updates', 'Current tab session'],
          ['Temporary OPFS Scratch Files', 'Browser OPFS Sandbox', 'Streams large-file (75 MB – multi-GB) chunks & batch ZIPs locally without crashing RAM', 'Automatically deleted on reset/close'],
        ],
      },
      bullets: [
        'None of these local storage keys store your passwords or upload your files to any server.',
        'Blocking or clearing localStorage never locks tools; it only resets display preferences to defaults.',
      ],
    },
    {
      id: 'cookie-adsense',
      title: '3. Third-Party Advertising Cookies (Google AdSense)',
      paragraphs: [
        'To help keep all 80 tools free without subscriptions, Smart PDF Studio may display advertisements provided by Google AdSense. When Google AdSense ads are active, Google and its certified third-party ad partners may place or read cookies in your browser.',
        'These advertising cookies help limit repetitive ads, detect invalid traffic, measure ad performance, and display contextual or interest-based advertisements according to your regional consent and Google settings.',
      ],
      table: {
        caption: 'Common Google AdSense & Consent Cookies (When Advertising Is Active)',
        headers: ['Cookie / Identifier', 'Provider', 'Category', 'Typical Purpose'],
        rows: [
          ['IDE / DSID', 'Google DoubleClick', 'Advertising', 'Serves relevant ads, caps frequency, and measures ad effectiveness'],
          ['__gads / __gpi', 'Google AdSense', 'Advertising', 'Measures ad interactions and prevents repetitive ad bursts'],
          ['NID', 'Google', 'Preferences / Ads', 'Remembers ad customization preferences and Google service settings'],
          ['CONSENT / SOCS', 'Google', 'Compliance', 'Stores regional cookie consent choices where required (such as EEA/UK)'],
        ],
      },
      callout: {
        title: 'Direct Personalized Ad Opt-Out Portals',
        tone: 'info',
        lines: [
          'Manage or disable personalized Google ads: https://adssettings.google.com',
          'Opt out of participating Digital Advertising Alliance networks: https://www.aboutads.info/choices/',
          'Manage Network Advertising Initiative opt-outs (US): https://optout.networkadvertising.org/',
          'Manage European Interactive Digital Advertising Alliance preferences (EEA/UK): https://www.youronlinechoices.eu/',
        ],
      },
    },
    {
      id: 'cookie-external-resources',
      title: '4. External Assets and Zero Surveillance Scripts',
      paragraphs: [
        'Smart PDF Studio loads web fonts from Google Fonts to render clear multilingual scripts across all 11 supported languages—including English, Hindi, Indonesian (Bahasa Indonesia), Spanish, Portuguese, German, French, Russian, Arabic, Chinese, and Japanese. We do not embed invasive social-media tracking pixels, keyloggers, or session-replay recorders.',
      ],
      bullets: [
        'All 80 document and image utilities execute strictly as local browser JavaScript/WebAssembly modules.',
        'Blocking third-party cookies never breaks PDF merging, splitting, compressing, or converting.',
      ],
    },
    {
      id: 'cookie-manage-browsers',
      title: '5. How to Manage, Block, or Delete Cookies in Your Browser',
      paragraphs: [
        'You can control, restrict, or delete cookies and site storage anytime through your browser’s privacy settings:',
      ],
      numbered: [
        'Google Chrome (Desktop & Android): Open Settings > Privacy and security > Third-party cookies (or Site settings > Cookies and site data) to block third-party cookies or clear stored data.',
        'Apple Safari (macOS & iOS): Open Settings / Preferences > Privacy, enable "Prevent cross-site tracking", or go to Advanced > Website Data to remove site storage.',
        'Mozilla Firefox: Open Settings > Privacy & Security > Enhanced Tracking Protection and select Strict or Custom to restrict third-party cookies.',
        'Microsoft Edge: Open Settings > Cookies and site permissions > Manage and delete cookies and site data to block third-party cookies or clear data on exit.',
        'Private / Incognito Mode: Opening Smart PDF Studio in an Incognito or Private window automatically discards session data and temporary cookies when closed.',
      ],
      bullets: [
        'All 80 PDF, Office, and image tools continue functioning normally even when third-party cookies are disabled.',
      ],
    },
    {
      id: 'cookie-regional-dnt',
      title: '6. Regional Consent (India DPDP, Indonesia PDP, EEA/UK GDPR, California CCPA) & Signals',
      paragraphs: [
        'Smart PDF Studio Group respects regional privacy and consent frameworks across India (DPDP Act, 2023), Indonesia (UU PDP No. 27 of 2022), the European Economic Area and UK (GDPR / ePrivacy), and California (CCPA/CPRA). Where required by law or certified consent mechanisms, optional personalized ad cookies are subject to your consent choice or opt-out signal.',
        'Our own first-party application collects zero cross-site behavioral profiles and operates cleanly alongside browser-level Do Not Track (DNT) and Global Privacy Control (GPC) protections.',
      ],
      bullets: [
        'Official Cookie & Privacy Contact: smartpdfstudio2026@gmail.com (Smart PDF Studio Group, India).',
        'Related Policies: Privacy Policy (/privacy-policy) and Terms & Conditions (/terms-and-conditions).',
      ],
    },
  ],
  faqs: [
    {
      question: 'Do all 80 tools still work if I block third-party cookies?',
      answer:
        'Yes. Every PDF, Office, and image tool runs locally in your browser and does not depend on third-party advertising cookies.',
    },
    {
      question: 'Can Google AdSense cookies read files I open inside Smart PDF Studio?',
      answer:
        'No. Third-party ad scripts have zero access to local files opened in browser RAM or temporary OPFS sandbox storage.',
    },
    {
      question: 'How do I clear all Smart PDF Studio browser storage on a shared computer?',
      answer:
        'Clear site data for Smart PDF Studio in your browser settings, delete downloaded files from your OS Downloads folder, or use an Incognito window.',
    },
    {
      question: 'Where can I ask questions about cookies or local browser storage?',
      answer:
        'Write to Smart PDF Studio Group at smartpdfstudio2026@gmail.com with "[Privacy Request]" in the subject.',
    },
  ],
};
