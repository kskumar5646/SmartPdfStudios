import { SupportedLanguage } from '../types';

export interface WorkspaceUIText {
  // General & Homepage UI
  viewAllTools: string;
  mostPopular: string;
  exploreAllToolsTitle: string;
  exploreAllToolsSub: string;
  completeCatalogue: string;
  filterToolsPlaceholder: string;
  showingTools: string;
  ofTools: string;
  toolsCountSuffix: string;
  clearSearchFilter: string;
  resetFilters: string;
  startTool: string;
  matchingTools: string;
  languageSettingTitle: string;
  defaultLabel: string;
  workSmarter: string;
  notHarder: string;
  footerToolsHeading: string;
  footerLegalHeading: string;
  footerStayUpdatedHeading: string;
  footerStayUpdatedDesc: string;
  footerEmailPlaceholder: string;
  footerSubscribedMsg: string;
  footerPrivacyPolicy: string;
  footerTermsConditions: string;
  footerDisclaimer: string;
  footerCookiePolicy: string;
  footerPrivacy: string;
  footerTerms: string;

  // Upload & Input Area
  clientSideBadge: string;
  demoSample: string;
  selectedFiles: string;
  clearAll: string;
  pageSingle: string;
  pagePlural: string;
  cameraScannerTitle: string;
  cameraScannerDesc: string;
  startDeviceCamera: string;
  capturePagePhoto: string;
  readyForProcessingMsg: string;

  // Dynamic Dropzone Headlines & Subtitles
  headlineWordToPdf: string;
  subWordToPdf: string;
  headlineExcelToPdf: string;
  subExcelToPdf: string;
  headlinePptToPdf: string;
  subPptToPdf: string;
  headlinePdfToPpt: string;
  subPdfToPpt: string;
  headlinePdfToExcel: string;
  subPdfToExcel: string;
  headlinePdfToWord: string;
  subPdfToWord: string;
  headlineComparePdfs: string;
  subComparePdfs: string;
  headlineTextOrHtml: string;
  subTextOrHtml: string;
  headlineMultiImages: string;
  headlineSingleImage: string;
  subImages: string;
  subPdf: string;
  headlineUniversalDoc: string;
  subUniversalDoc: string;
  headlineConvertToJpg: string;
  subConvertToJpg: string;
  headlineConvertFromJpg: string;
  subConvertFromJpg: string;
  headlineHtmlToImage: string;

  // Action & Output Buttons
  actionCompress: string;
  actionPdfToPpt: string;
  actionPptToPdf: string;
  actionPdfToExcel: string;
  actionExcelToPdf: string;
  actionPdfToWord: string;
  actionWordToPdf: string;
  actionMergePdf: string;
  actionSplitPdf: string;
  actionCompressPdf: string;
  actionProtectPdf: string;
  actionUnlockPdf: string;
  actionSignPdf: string;
  actionWatermarkPdf: string;
  actionRotatePdf: string;
  actionPdfToJpg: string;
  actionPdfToPng: string;
  actionImagesToPdf: string;
  actionOcrPdf: string;
  actionComparePdfs: string;
  actionUniversalConvert: string;
  actionOdtToPdf: string;
  actionOdsToPdf: string;
  actionOdpToPdf: string;
  actionRtfToPdf: string;
  actionHwpToPdf: string;
  actionEpubToPdf: string;
  actionZipToPdf: string;
  actionCsvToPdf: string;
  actionPagesToPdf: string;
  actionEditPdf: string;
  actionReadPdf: string;
  actionFillPdfForm: string;
  actionSharePdf: string;
  actionRequestSignatures: string;
  actionRepairPdf: string;
  actionUpscaleImage: string;
  actionRemoveBg: string;
  actionGenerateMeme: string;
  actionApplyPhotoEdit: string;
  actionRotateImage: string;
  actionConvertToJpg: string;
  actionConvertFromJpg: string;
  actionHtmlToImage: string;
  actionWatermarkImage: string;
  actionBlurFace: string;
  shareNowBtn: string;
  shareCopiedMsg: string;
  actionProcessWith: string;

  // Output / Preview & Download Card
  previewAndDownload: string;
  readyBadge: string;
  smallerBadge: string;
  optimizedBadge: string;
  operationFailed: string;
  extractedContentReport: string;
  copyToClipboard: string;
  copied: string;
  techSpecsTitle: string;
  totalPagesLabel: string;
  dimensionsLabel: string;
  fileSizeLabel: string;
  titleLabel: string;
  authorLabel: string;
  producerLabel: string;
  comparisonFindings: string;
  contentMatch: string;

  // Common Tool Settings & Inputs
  compressionQuality: string;
  compressionMode: string;
  byQualityMode: string;
  byTargetSizeMode: string;
  targetFileSizeLabel: string;
  customSizeKbLabel: string;
  sizeRangeHint: string;
  quickTargetSizes: string;
  smallestSize: string;
  balanced: string;
  maxQuality: string;
  targetOutputFormat: string;
  outputFormat: string;
  presets: string;
  widthPx: string;
  heightPx: string;
  lockAspectRatio: string;
  borderCropMargin: string;
  rotationAngleDir: string;
  targetPages: string;
  allPages: string;
  oddPagesOnly: string;
  evenPagesOnly: string;
  customRange: string;
  watermarkStampText: string;
  opacity: string;
  fontSize: string;
  watermarkColor: string;
  watermarkRotation: string;
  watermarkPlacement: string;
  pageScope: string;
  headerTextLabel: string;
  footerTextLabel: string;
  numberPlacement: string;
  numberingStyle: string;
  startNumberFrom: string;
  skipCoverPage: string;
  pageSelectionRange: string;
  outputFilePrefix: string;
  pagesToDeleteLabel: string;
  reorderMethod: string;
  reverseOrder: string;
  customSequence: string;
  pageToClone: string;
  marginMode: string;
  uniformSides: string;
  customMargins: string;
  targetPageDimensions: string;
  pageOrientation: string;
  paperDimensions: string;
  pageMargins: string;
  renderResolution: string;
  pageExportScope: string;
  imageQuality: string;
  compressionPreset: string;
  convertGrayscale: string;
  documentTitle: string;
  authorCreator: string;
  subjectLine: string;
  searchKeywords: string;
  searchWordPhrase: string;
  caseSensitiveSearch: string;
  setPassword: string;
  confirmPassword: string;
  allowPrinting: string;
  allowCopying: string;
  allowAnnotations: string;
  redactKeywordsLabel: string;
  documentTextContent: string;
  htmlMarkupContent: string;
  qrUrlTextData: string;
  qrMatrixSize: string;
  barcodeTextSku: string;
  barcodeFormat: string;
  drawSignatureBelow: string;
  inkLabel: string;
  clearLabel: string;
  signerNameLabel: string;
  signerTitleLabel: string;
  placementOnPage: string;
  signPagesLabel: string;
  includeTimestamp: string;

  // Modals
  aboutTitle: string;
  aboutDesc: string;
  closeBtn: string;
  contactTitle: string;
  contactSubtitle: string;
  yourName: string;
  emailAddress: string;
  messageLabel: string;
  sendMessage: string;
  messageReceived: string;
  messageReceivedSub: string;

  // Missing Action Buttons & Input/Output Controls
  actionPageNumbers: string;
  actionHeaderFooter: string;
  actionCropPdf: string;
  actionResizePdf: string;
  actionFlattenPdf: string;
  actionRedactPdf: string;
  actionAnnotatePdf: string;
  actionImageOcr: string;
  actionConvertImage: string;
  actionResizeImage: string;
  actionCropImage: string;
  actionSignImage: string;
  actionRemovePages: string;
  actionOrganizePdf: string;
  actionDuplicatePages: string;
  actionPdfToPdfA: string;
  actionPdfInfo: string;
  actionSearchPdf: string;
  actionTextToPdf: string;
  actionHtmlToPdf: string;
  actionScanToPdf: string;
  actionQrMaker: string;
  actionQrToPdf: string;
  actionBarcodeMaker: string;
  actionInvoiceMaker: string;
  actionResumeBuilder: string;
  actionCertificateMaker: string;
  actionLetterToPdf: string;
  actionPosterToPdf: string;
  actionColorPicker: string;
  addMoreFiles: string;
  backCamera: string;
  frontCamera: string;
  switchCamera: string;
  galleryPhotos: string;
  cameraPhoto: string;
  loadFile: string;
  supportedFormatPrefix: string;
  pageOutputPreview: string;
  renderedPagesGallery: string;
  clickPageToDownload: string;
  savePage: string;
  liveSpreadsheetPreview: string;
  firstRowsLabel: string;
  pagesProcessedLabel: string;
  wordsExtractedLabel: string;
  ocrConfidenceLabel: string;
  prevPage: string;
  nextPage: string;
  matchedPagesBreakdown: string;
  saveQrBadge: string;
  qrBadgeReady: string;
  encryptedLabel: string;
  unlockedStandardLabel: string;
  detectedFontsLabel: string;
  wordsCharsLabel: string;
  createdLabel: string;
  keywordsLabel: string;
  documentALabel: string;
  documentBLabel: string;
  removedFromDocALabel: string;
  addedInDocBLabel: string;
  howToUseTitle: string;
  howToUseSub: string;
  proTipLabel: string;
}

export const WORKSPACE_TRANSLATIONS: Partial<Record<SupportedLanguage, WorkspaceUIText>> & { en: WorkspaceUIText } = {
  en: {
    viewAllTools: 'View All Tools',
    mostPopular: 'Most Popular',
    exploreAllToolsTitle: 'Explore All Tools',
    exploreAllToolsSub: 'Choose from 60+ powerful PDF and image tools',
    completeCatalogue: 'Complete Catalogue',
    filterToolsPlaceholder: 'Filter 60+ tools...',
    showingTools: 'Showing',
    ofTools: 'of',
    toolsCountSuffix: 'tools',
    clearSearchFilter: 'Clear search filter',
    resetFilters: 'Reset Filters',
    startTool: 'Start tool',
    matchingTools: 'Matching Tools',
    languageSettingTitle: 'Language Setting (Default: English)',
    defaultLabel: '(Default)',
    workSmarter: 'Work Smarter',
    notHarder: 'Not Harder',
    footerToolsHeading: 'Tools',
    footerLegalHeading: 'Legal',
    footerStayUpdatedHeading: 'Stay Updated',
    footerStayUpdatedDesc: 'Get the latest updates and new tools.',
    footerEmailPlaceholder: 'Enter your email address',
    footerSubscribedMsg: 'Subscribed! You will receive latest tool updates.',
    footerPrivacyPolicy: 'Privacy Policy',
    footerTermsConditions: 'Terms & Conditions',
    footerDisclaimer: 'Disclaimer',
    footerCookiePolicy: 'Cookie Policy',
    footerPrivacy: 'Privacy',
    footerTerms: 'Terms',

    clientSideBadge: '100% Client-Side',
    demoSample: 'Demo Sample',
    selectedFiles: 'Selected Files',
    clearAll: 'Clear all',
    pageSingle: 'Page',
    pagePlural: 'Pages',
    cameraScannerTitle: 'Camera Document Scanner',
    cameraScannerDesc: 'Scan receipts, physical documents, or business cards directly into a clean PDF.',
    startDeviceCamera: 'Start Device Camera',
    capturePagePhoto: 'Capture Page Photo',
    readyForProcessingMsg: 'Ready for processing. Upload your file(s) and click the action button to process locally in your browser.',

    headlineWordToPdf: 'Select Word Document to Convert into PDF',
    subWordToPdf: 'Supported formats: Microsoft Word (.docx, .doc), RTF, TXT',
    headlineExcelToPdf: 'Select Excel Spreadsheet to Convert into PDF',
    subExcelToPdf: 'Supported formats: Microsoft Excel (.xlsx, .xls), CSV, TSV',
    headlinePptToPdf: 'Select PowerPoint Presentation to Convert into PDF',
    subPptToPdf: 'Supported formats: Microsoft PowerPoint (.pptx, .ppt), ODP, Outline TXT',
    headlinePdfToPpt: 'Select PDF Document to Convert into PowerPoint (.pptx)',
    subPdfToPpt: 'Converts headings & sections into genuine Microsoft PowerPoint slides',
    headlinePdfToExcel: 'Select PDF Document to Extract into Excel (.xlsx)',
    subPdfToExcel: 'Extracts data tables directly into a structured Excel workbook',
    headlinePdfToWord: 'Select PDF Document to Convert into Word (.doc / .docx)',
    subPdfToWord: 'Converts text and formatting into editable Word document',
    headlineComparePdfs: 'Upload 2 PDF Files to Compare Side-by-Side',
    subComparePdfs: 'Inspect word discrepancies, structure differences, and similarity percentage',
    headlineTextOrHtml: 'Upload or Edit Content',
    subTextOrHtml: 'Supported formats: Plain Text (.txt), Markdown (.md), HTML',
    headlineMultiImages: 'Select Multiple Photos to Combine into PDF',
    headlineSingleImage: 'Select Image File',
    subImages: 'Supported formats: JPG, JPEG, PNG, WEBP',
    subPdf: 'Supported format: Standard PDF Document',
    headlineUniversalDoc: 'Select Document or Archive to Convert into PDF',
    subUniversalDoc: 'Supported formats: ODT, ODS, ODP, RTF, HWP, EPUB, Pages, CSV, ZIP',
    headlineConvertToJpg: 'Select Image to Convert into JPG Format',
    subConvertToJpg: 'Supported formats: PNG, WEBP, GIF, BMP, SVG, JPG',
    headlineConvertFromJpg: 'Select JPG Photo to Export as PNG or WEBP',
    subConvertFromJpg: 'Supported formats: JPG, JPEG (High-clarity conversion)',
    headlineHtmlToImage: 'Write HTML Snippet or Upload HTML File',

    actionCompress: 'Compress',
    actionPdfToPpt: 'Convert to PowerPoint (.pptx)',
    actionPptToPdf: 'Convert to PDF (.pdf)',
    actionPdfToExcel: 'Extract to Excel (.xlsx)',
    actionExcelToPdf: 'Convert Excel to PDF',
    actionPdfToWord: 'Convert to Word (.doc / .docx)',
    actionWordToPdf: 'Convert Word to PDF',
    actionMergePdf: 'Merge PDF Files',
    actionSplitPdf: 'Split & Extract Pages',
    actionCompressPdf: 'Compress PDF File',
    actionProtectPdf: 'Protect PDF with Password',
    actionUnlockPdf: 'Unlock PDF Restrictions',
    actionSignPdf: 'Sign & Stamp PDF',
    actionWatermarkPdf: 'Apply Watermark',
    actionRotatePdf: 'Rotate Pages',
    actionPdfToJpg: 'Convert to JPG Images',
    actionPdfToPng: 'Convert to PNG Images',
    actionImagesToPdf: 'Convert Images to PDF',
    actionOcrPdf: 'Run OCR Recognition',
    actionComparePdfs: 'Compare Both Documents',
    actionUniversalConvert: 'Convert PDF to Selected Format',
    actionOdtToPdf: 'Convert ODT to PDF',
    actionOdsToPdf: 'Convert ODS to PDF',
    actionOdpToPdf: 'Convert ODP Slides to PDF',
    actionRtfToPdf: 'Convert RTF to PDF',
    actionHwpToPdf: 'Convert HWP to PDF',
    actionEpubToPdf: 'Convert EPUB to PDF',
    actionZipToPdf: 'Convert ZIP Archive to PDF',
    actionCsvToPdf: 'Convert CSV Table to PDF',
    actionPagesToPdf: 'Convert Apple Pages to PDF',
    actionEditPdf: 'Apply Edits & Save PDF',
    actionReadPdf: 'Open & Inspect PDF Pages',
    actionFillPdfForm: 'Fill & Save PDF Form',
    actionSharePdf: 'Prepare PDF & Share QR',
    actionRequestSignatures: 'Prepare Signature Request PDF',
    actionRepairPdf: 'Repair & Recover PDF',
    actionUpscaleImage: 'Upscale Image Now',
    actionRemoveBg: 'Remove Background (PNG)',
    actionGenerateMeme: 'Generate Meme Image',
    actionApplyPhotoEdit: 'Apply Filters & Save Photo',
    actionRotateImage: 'Rotate & Flip Image',
    actionConvertToJpg: 'Convert Image to JPG',
    actionConvertFromJpg: 'Export from JPG',
    actionHtmlToImage: 'Render HTML to Image',
    actionWatermarkImage: 'Watermark Photo',
    actionBlurFace: 'Apply Privacy Blur',
    shareNowBtn: 'Share Now',
    shareCopiedMsg: 'Document summary copied for sharing!',
    actionProcessWith: 'Process with',

    previewAndDownload: 'Preview & Download',
    readyBadge: 'Ready',
    smallerBadge: 'smaller',
    optimizedBadge: 'Optimized',
    operationFailed: 'Operation failed:',
    extractedContentReport: 'EXTRACTED CONTENT / REPORT',
    copyToClipboard: 'Copy to Clipboard',
    copied: 'Copied!',
    techSpecsTitle: 'Technical Document Specifications',
    totalPagesLabel: 'Total Pages:',
    dimensionsLabel: 'Dimensions:',
    fileSizeLabel: 'File Size:',
    titleLabel: 'Title:',
    authorLabel: 'Author:',
    producerLabel: 'Producer:',
    comparisonFindings: 'Comparison Findings',
    contentMatch: 'Content Match',

    compressionQuality: 'Compression Quality',
    compressionMode: 'Compression Mode',
    byQualityMode: 'By Quality (%)',
    byTargetSizeMode: 'By Target Size (KB)',
    targetFileSizeLabel: 'Target Size Range (KB)',
    customSizeKbLabel: 'Enter Size (KB)',
    sizeRangeHint: 'Range: 20 KB up to max',
    quickTargetSizes: 'Quick Sizes:',
    smallestSize: 'Smallest Size (10%)',
    balanced: 'Balanced (75%)',
    maxQuality: 'Maximum Quality (100%)',
    targetOutputFormat: 'Target Output Format',
    outputFormat: 'Output Format',
    presets: 'Presets:',
    widthPx: 'Width (px)',
    heightPx: 'Height (px)',
    lockAspectRatio: 'Lock Aspect Ratio',
    borderCropMargin: 'Border Crop Margin:',
    rotationAngleDir: 'Rotation Angle & Direction',
    targetPages: 'Target Pages to Rotate',
    allPages: 'All Pages',
    oddPagesOnly: 'Odd Pages Only (1, 3, 5)',
    evenPagesOnly: 'Even Pages Only (2, 4, 6)',
    customRange: 'Custom Range',
    watermarkStampText: 'Watermark Stamp Text',
    opacity: 'Opacity',
    fontSize: 'Font Size',
    watermarkColor: 'Watermark Color',
    watermarkRotation: 'Watermark Rotation Angle',
    watermarkPlacement: 'Watermark Placement',
    pageScope: 'Page Scope',
    headerTextLabel: 'Header Text (Top of page)',
    footerTextLabel: 'Footer Text (Bottom of page)',
    numberPlacement: 'Number Placement',
    numberingStyle: 'Numbering Style',
    startNumberFrom: 'Start Numbering From',
    skipCoverPage: 'Skip Cover Page (No number on Page 1)',
    pageSelectionRange: 'Page Selection or Extraction Range',
    outputFilePrefix: 'Output File Prefix',
    pagesToDeleteLabel: 'Page Numbers to Delete (Comma-separated)',
    reorderMethod: 'Reorder Method',
    reverseOrder: 'Reverse Order (Last to First)',
    customSequence: 'Custom Page Sequence',
    pageToClone: 'Page Number to Clone',
    marginMode: 'Margin Mode',
    uniformSides: 'Uniform All Sides',
    customMargins: 'Custom Margins',
    targetPageDimensions: 'Target Page Dimensions',
    pageOrientation: 'Page Orientation',
    paperDimensions: 'Paper Dimensions',
    pageMargins: 'Page Margins',
    renderResolution: 'Render Resolution',
    pageExportScope: 'Page Export Scope',
    imageQuality: 'Image Quality',
    compressionPreset: 'Compression Preset',
    convertGrayscale: 'Convert color pages to Grayscale / Black & White',
    documentTitle: 'Document Title',
    authorCreator: 'Author / Creator',
    subjectLine: 'Subject Line',
    searchKeywords: 'Search Keywords (comma-separated)',
    searchWordPhrase: 'Search Word or Phrase',
    caseSensitiveSearch: 'Case Sensitive Search',
    setPassword: 'Set Password',
    confirmPassword: 'Confirm Password',
    allowPrinting: 'Allow Printing',
    allowCopying: 'Allow Content Copying',
    allowAnnotations: 'Allow Annotations',
    redactKeywordsLabel: 'Keywords or Patterns to Blackout',
    documentTextContent: 'Document Text Content',
    htmlMarkupContent: 'HTML Markup & Content',
    qrUrlTextData: 'URL, Contact or Text Data',
    qrMatrixSize: 'QR Matrix Size',
    barcodeTextSku: 'Barcode Text / SKU / Number',
    barcodeFormat: 'Barcode Format',
    drawSignatureBelow: 'Draw Signature Below:',
    inkLabel: 'Ink:',
    clearLabel: 'Clear',
    signerNameLabel: 'Signer Name',
    signerTitleLabel: 'Signer Title / Designation',
    placementOnPage: 'Placement on Page',
    signPagesLabel: 'Sign Pages:',
    includeTimestamp: 'Include Timestamp Date Stamp',

    aboutTitle: 'About Smart PDF Studio',
    aboutDesc: 'Smart PDF Studio is a browser-first suite of 60+ document and image utilities created for individuals, businesses, educators, and privacy-conscious users around the world.',
    closeBtn: 'Close',
    contactTitle: 'Contact Smart PDF Studio Team',
    contactSubtitle: 'Have a feature suggestion, tool request, or feedback? Send us a message.',
    yourName: 'Your Name',
    emailAddress: 'Email Address',
    messageLabel: 'Message or Tool Feedback',
    sendMessage: 'Send Message',
    messageReceived: 'Message Received!',
    messageReceivedSub: 'Thank you for reaching out. We will get back to you shortly.',
    actionPageNumbers: 'Add Page Numbers',
    actionHeaderFooter: 'Apply Header & Footer',
    actionCropPdf: 'Crop PDF Pages',
    actionResizePdf: 'Resize PDF to',
    actionFlattenPdf: 'Flatten PDF Layers',
    actionRedactPdf: 'Redact Sensitive Content',
    actionAnnotatePdf: 'Apply PDF Annotation',
    actionImageOcr: 'Extract Text from Image',
    actionConvertImage: 'Convert to',
    actionResizeImage: 'Resize to',
    actionCropImage: 'Crop & Save Image',
    actionSignImage: 'Sign & Save Image',
    actionRemovePages: 'Remove Selected Pages',
    actionOrganizePdf: 'Save Reordered PDF',
    actionDuplicatePages: 'Duplicate PDF Pages',
    actionPdfToPdfA: 'Convert to Archival PDF/A',
    actionPdfInfo: 'Inspect PDF Metadata',
    actionSearchPdf: 'Search PDF Content',
    actionTextToPdf: 'Create PDF from Text',
    actionHtmlToPdf: 'Convert HTML to PDF',
    actionScanToPdf: 'Create Scanned PDF',
    actionQrMaker: 'Generate QR Code',
    actionQrToPdf: 'Create QR Code PDF',
    actionBarcodeMaker: 'Generate Barcode',
    actionInvoiceMaker: 'Generate Invoice PDF',
    actionResumeBuilder: 'Build Resume PDF',
    actionCertificateMaker: 'Create Certificate PDF',
    actionLetterToPdf: 'Generate Letter PDF',
    actionPosterToPdf: 'Create Poster PDF',
    actionColorPicker: 'Extract Color Palette',
    addMoreFiles: 'Add More Files',
    backCamera: 'Back Camera',
    frontCamera: 'Front Camera',
    switchCamera: 'Switch Camera',
    galleryPhotos: 'Gallery / Photos',
    cameraPhoto: 'Camera Photo',
    loadFile: 'Load',
    supportedFormatPrefix: 'Supported:',
    pageOutputPreview: 'Page 1 Output Preview',
    renderedPagesGallery: 'Rendered Pages Gallery',
    clickPageToDownload: 'Click any page to download individually',
    savePage: 'Save Pg',
    liveSpreadsheetPreview: 'Live Spreadsheet Table Preview',
    firstRowsLabel: 'First',
    pagesProcessedLabel: 'Pages Processed',
    wordsExtractedLabel: 'Words Extracted',
    ocrConfidenceLabel: 'OCR Confidence',
    prevPage: 'Prev',
    nextPage: 'Next',
    matchedPagesBreakdown: 'Matched Pages Breakdown',
    saveQrBadge: 'Save QR Badge',
    qrBadgeReady: 'Scannable document summary QR badge ready',
    encryptedLabel: 'Encrypted',
    unlockedStandardLabel: 'Unlocked / Standard',
    detectedFontsLabel: 'Detected Fonts',
    wordsCharsLabel: 'Words / Chars:',
    createdLabel: 'Created:',
    keywordsLabel: 'Keywords:',
    documentALabel: 'Document A',
    documentBLabel: 'Document B',
    removedFromDocALabel: 'Removed from Doc A',
    addedInDocBLabel: 'Added in Doc B',
    howToUseTitle: 'How to use this tool',
    howToUseSub: 'Quick Step-by-Step Guide',
    proTipLabel: 'Pro Tip: ',
  },
};

const WORKSPACE_LOCALE_PROMISES: Partial<Record<SupportedLanguage, Promise<boolean>>> = {};

export async function ensureWorkspaceLocaleLoaded(lang: SupportedLanguage): Promise<boolean> {
  if (lang === 'en' || WORKSPACE_TRANSLATIONS[lang]) return false;
  if (WORKSPACE_LOCALE_PROMISES[lang]) return WORKSPACE_LOCALE_PROMISES[lang]!;

  const loader = (async () => {
    try {
      let ws: WorkspaceUIText | undefined;
      switch (lang) {
        case 'hi': ws = (await import('./workspaceLocales/hi')).WORKSPACE_LOCALE_HI; break;
        case 'es': ws = (await import('./workspaceLocales/es')).WORKSPACE_LOCALE_ES; break;
        case 'de': ws = (await import('./workspaceLocales/de')).WORKSPACE_LOCALE_DE; break;
        case 'fr': ws = (await import('./workspaceLocales/fr')).WORKSPACE_LOCALE_FR; break;
        case 'pt': ws = (await import('./workspaceLocales/pt')).WORKSPACE_LOCALE_PT; break;
        case 'id': ws = (await import('./workspaceLocales/id')).WORKSPACE_LOCALE_ID; break;
        case 'ru': ws = (await import('./workspaceLocales/ru')).WORKSPACE_LOCALE_RU; break;
        case 'ar': ws = (await import('./workspaceLocales/ar')).WORKSPACE_LOCALE_AR; break;
        case 'zh': ws = (await import('./workspaceLocales/zh')).WORKSPACE_LOCALE_ZH; break;
        case 'ja': ws = (await import('./workspaceLocales/ja')).WORKSPACE_LOCALE_JA; break;
      }
      if (ws) {
        WORKSPACE_TRANSLATIONS[lang] = ws;
        return true;
      }
    } catch {
      // Fall back to English cleanly
    }
    return false;
  })();

  WORKSPACE_LOCALE_PROMISES[lang] = loader;
  return loader;
}
