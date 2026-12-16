export type ToolCategory =
  | 'All'
  | 'PDF'
  | 'Convert'
  | 'Edit'
  | 'Organize'
  | 'Security'
  | 'Create'
  | 'Image'
  | 'Utilities';

export type InputFileType =
  | 'pdf'
  | 'image'
  | 'multiple-pdf'
  | 'multiple-images'
  | 'text'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'form'
  | 'none';

export type OutputFileType = 'pdf' | 'image' | 'docx' | 'xlsx' | 'pptx' | 'txt' | 'zip' | 'svg' | 'info';

export interface ToolDefinition {
  id: string;
  name: string;
  category: ToolCategory;
  description: string;
  shortDescription: string;
  iconName: string;
  popular?: boolean;
  inputType: InputFileType;
  outputType: OutputFileType;
  keywords: string[];
  allowedExtensions?: string[];
  outputExtension?: string;
}

export type SupportedLanguage =
  | 'en'
  | 'hi'
  | 'de'
  | 'es'
  | 'fr'
  | 'pt'
  | 'id'
  | 'ru'
  | 'ar'
  | 'zh'
  | 'ja';

export interface LanguageOption {
  code: SupportedLanguage;
  name: string;
  nativeName: string;
  dir: 'ltr' | 'rtl';
}

export interface ProcessingState {
  status: 'idle' | 'uploading' | 'processing' | 'success' | 'error';
  progress: number;
  stageMessage: string;
  errorMessage?: string;
  errorTitle?: string;
  errorSolutions?: string[];
  isMemoryLimitError?: boolean;
  resultUrl?: string;
  resultFileName?: string;
  resultSize?: number;
  originalSize?: number;
  extractedText?: string;
  previewUrl?: string;
  savedDirectlyToDisk?: boolean;
  savedDirectlyToFolder?: boolean;
}

export type SitePageId =
  | 'about'
  | 'contact'
  | 'privacy-policy'
  | 'terms-and-conditions'
  | 'disclaimer'
  | 'cookie-policy';

export interface SitePageTable {
  caption?: string;
  headers: string[];
  rows: string[][];
}

export interface SitePageSection {
  id: string;
  title: string;
  paragraphs?: string[];
  bullets?: string[];
  numbered?: string[];
  callout?: {
    title: string;
    tone: 'info' | 'emerald' | 'amber';
    lines: string[];
  };
  table?: SitePageTable;
}

export interface SitePageFaq {
  question: string;
  answer: string;
}

export interface SitePageDocument {
  id: SitePageId;
  slug: string;
  navLabel: string;
  badge: string;
  title: string;
  subtitle: string;
  metaTitle: string;
  metaDescription: string;
  edition: string;
  highlights: string[];
  sections: SitePageSection[];
  faqs: SitePageFaq[];
}

