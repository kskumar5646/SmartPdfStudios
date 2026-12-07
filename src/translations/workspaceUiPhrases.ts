import { SupportedLanguage } from '../types';

const LOADED_DICTIONARIES: Partial<Record<SupportedLanguage, Record<string, string>>> = {};
const LOADING_PROMISES: Partial<Record<SupportedLanguage, Promise<boolean>>> = {};

export async function ensureUiPhrasesLoaded(lang: SupportedLanguage): Promise<boolean> {
  if (lang === 'en' || LOADED_DICTIONARIES[lang]) return false;
  if (LOADING_PROMISES[lang]) return LOADING_PROMISES[lang]!;

  const loader = (async () => {
    try {
      let dict: Record<string, string> | undefined;
      switch (lang) {
        case 'hi': dict = (await import('./uiPhrases/hi')).UI_PHRASES_HI; break;
        case 'es': dict = (await import('./uiPhrases/es')).UI_PHRASES_ES; break;
        case 'de': dict = (await import('./uiPhrases/de')).UI_PHRASES_DE; break;
        case 'fr': dict = (await import('./uiPhrases/fr')).UI_PHRASES_FR; break;
        case 'pt': dict = (await import('./uiPhrases/pt')).UI_PHRASES_PT; break;
        case 'ru': dict = (await import('./uiPhrases/ru')).UI_PHRASES_RU; break;
        case 'ar': dict = (await import('./uiPhrases/ar')).UI_PHRASES_AR; break;
        case 'zh': dict = (await import('./uiPhrases/zh')).UI_PHRASES_ZH; break;
        case 'ja': dict = (await import('./uiPhrases/ja')).UI_PHRASES_JA; break;
      }
      if (dict) {
        LOADED_DICTIONARIES[lang] = dict;
        return true;
      }
    } catch {
      // Ignore dynamic load errors cleanly
    }
    return false;
  })();

  LOADING_PROMISES[lang] = loader;
  return loader;
}

function normalizePhrase(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const DYNAMIC_TEMPLATES: Partial<
  Record<SupportedLanguage, Array<[RegExp, (...args: string[]) => string]>>
> = {
  hi: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `डेमो .${ext} लोड हो गई!`],
    [/^Optimizing crisp image within (.+) KB target\.\.\.$/, (_, kb) => `${kb} KB लक्ष्य के अंदर स्पष्ट इमेज अनुकूलित हो रही है...`],
    [/^Converting image to (.+)\.\.\.$/, (_, ext) => `इमेज को ${ext} में बदला जा रहा है...`],
    [/^Converted to ([A-Z0-9]+) \((.+)\)!$/, (_, ext, info) => `${ext} (${info}) में रूपांतरित!`],
    [/^Compressed cleanly to (.+)!$/, (_, info) => `${info} में सफलतापूर्वक कंप्रेस हुआ!`],
    [/^Resized to (.+)!$/, (_, info) => `${info} आकार में बदला गया!`],
    [/^Cropped to (.+)!$/, (_, info) => `${info} में क्रॉप किया गया!`],
    [/^Merged (\d+) PDFs into (\d+) total page\(s\) successfully!$/, (_, f, p) => `${f} PDF सफलतापूर्वक कुल ${p} पेज में मर्ज हुईं!`],
    [/^PDF compressed cleanly \((.+)\)!$/, (_, info) => `PDF सफलतापूर्वक कंप्रेस हुई (${info})!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `रीडर में ${n} पेज लोड हो गए!`],
    [/^PDF packet prepared \((.+)\) and ready to share!$/, (_, sz) => `PDF पैकेट (${sz}) शेयर करने के लिए तैयार है!`],
    [/^Signature request prepared for (.+)!$/, (_, name) => `${name} के लिए हस्ताक्षर अनुरोध तैयार हो गया!`],
    [/^Upscaling resolution (\d+)x\.\.\.$/, (_, s) => `रेजोल्यूशन ${s}x बढ़ाया जा रहा है...`],
    [/^Upscaled (\d+)x \((.+)\)!$/, (_, s, dims) => `${s}x (${dims}) तक अपस्केल हो गया!`],
    [/^Custom meme generated \((.+)\)!$/, (_, dims) => `कस्टम मीम तैयार हो गया (${dims})!`],
    [/^Photo adjustments saved \((.+)\)!$/, (_, dims) => `फोटो समायोजन सहेजे गए (${dims})!`],
    [/^Rotating image (-?\d+)°\.\.\.$/, (_, deg) => `इमेज ${deg}° घुमाई जा रही है...`],
    [/^Rotated (-?\d+)° \((.+)\)!$/, (_, deg, dims) => `${deg}° घुमाई गई (${dims})!`],
    [/^Rendered HTML snapshot \((.+)\)!$/, (_, info) => `HTML स्नैपशॉट रेंडर हुआ (${info})!`],
    [/^Watermark stamped onto image \((.+)\)!$/, (_, dims) => `इमेज पर वॉटरमार्क लगाया गया (${dims})!`],
    [/^OCR extracted (\d+) word\(s\) at (\d+)% confidence!$/, (_, w, c) => `OCR ने ${c}% सटीकता से ${w} शब्द निकाले!`],
    [/^Extracted (\d+) words of plain text from PDF!$/, (_, w) => `PDF से ${w} शब्द सादा टेक्स्ट निकाला गया!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `तुलना पूर्ण! समानता: ${pct}%`],
    [/^Found (\d+) match(?:es)? across (\d+) of (\d+) page\(s\)!$/, (_, m, p, t) => `${t} में से ${p} पेजों पर ${m} मिलान मिले!`],
    [/^Converting (.+) to PDF\.\.\.$/, (_, name) => `${name} को PDF में बदला जा रहा है...`],
    [/^Converted PDF to (.+)\.\.\.$/, (_, fmt) => `PDF को ${fmt} में बदला जा रहा है...`],
    [/^Converting PDF to (.+)\.\.\.$/, (_, fmt) => `PDF को ${fmt} में बदला जा रहा है...`],
    [/^Privacy mask applied to (\d+) region\(s\)!$/, (_, n) => `${n} क्षेत्रों पर गोपनीयता मास्क लागू किया गया!`],
  ],
  es: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `¡Muestra .${ext} cargada!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `¡${n} páginas cargadas en el lector!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `¡Comparación finalizada! Similitud: ${pct}%`],
    [/^OCR extracted (\d+) word\(s\) at (\d+)% confidence!$/, (_, w, c) => `¡OCR extrajo ${w} palabra(s) con ${c}% de precisión!`],
  ],
  de: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `Demo-.${ext} geladen!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `${n} Seiten im Reader geladen!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `Vergleich abgeschlossen! Ähnlichkeit: ${pct}%`],
  ],
  fr: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `Démo .${ext} chargée !`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `${n} pages chargées dans le lecteur !`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `Comparaison terminée ! Similarité : ${pct}%`],
  ],
  pt: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `Amostra .${ext} carregada!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `${n} páginas carregadas no leitor!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `Comparação concluída! Semelhança: ${pct}%`],
  ],
  ru: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `Демо .${ext} загружен!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `Загружено страниц в просмотрщике: ${n}!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `Сравнение завершено! Сходство: ${pct}%`],
  ],
  ar: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `تم تحميل عينة .${ext}!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `تم تحميل ${n} صفحة في القارئ!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `انتهت المقارنة! نسبة التطابق: ${pct}%`],
    [/^OCR extracted (\d+) word\(s\) at (\d+)% confidence!$/, (_, w, c) => `استخرج OCR عدد ${w} كلمة بدقة ${c}%!`],
  ],
  zh: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `示例 .${ext} 已加载！`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `已在阅读器中加载 ${n} 页！`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `对比完成！相似度：${pct}%`],
    [/^OCR extracted (\d+) word\(s\) at (\d+)% confidence!$/, (_, w, c) => `OCR 已提取 ${w} 个词（置信度 ${c}%）！`],
  ],
  ja: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `デモ .${ext} を読み込みました！`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `リーダーに ${n} ページを読み込みました！`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `比較が完了しました！一致率: ${pct}%`],
    [/^OCR extracted (\d+) word\(s\) at (\d+)% confidence!$/, (_, w, c) => `OCRで ${w} 語を抽出しました（精度 ${c}%）！`],
  ],
};

export function translateUiPhrase(text: string, lang: SupportedLanguage): string {
  if (!text || lang === 'en') return text;
  const dict = LOADED_DICTIONARIES[lang];
  if (!dict) return text;

  if (text in dict) return dict[text];
  const normalized = normalizePhrase(text);
  if (normalized in dict) return dict[normalized];

  const rules = DYNAMIC_TEMPLATES[lang];
  if (rules) {
    for (const [regex, formatter] of rules) {
      const match = normalized.match(regex);
      if (match) return formatter(...match);
    }
  }

  return text;
}
