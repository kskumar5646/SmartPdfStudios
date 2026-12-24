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
        case 'id': dict = (await import('./uiPhrases/id')).UI_PHRASES_ID; break;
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
    [/^Downloading cutout model \((\d+)%\)\.\.\.$/, (_, pct) => `पहली बार AI कटआउट मॉडल डाउनलोड हो रहा है (${pct}%)...`],
    [/^Initializing neural cutout engine\.\.\.$/, () => 'AI कटआउट इंजन तैयार किया जा रहा है...'],
    [/^Detecting subject, hair & fine edges\.\.\.$/, () => 'मुख्य विषय, बाल और बारीक किनारे पहचाने जा रहे हैं...'],
    [/^Loading OCR engine core \((\d+)%\)\.\.\.$/, (_, pct) => `OCR इंजन कोर लोड हो रहा है (${pct}%)...`],
    [/^Downloading (.+) (?:OCR )?language (?:pack|model) \((\d+)%\)\.\.\.$/, (_, l, pct) => `${l} OCR भाषा पैक डाउनलोड हो रहा है (${pct}%)...`],
    [/^Recognizing text \((\d+)%\)\.\.\.$/, (_, pct) => `टेक्स्ट पहचाना जा रहा है (${pct}%)...`],
  ],
  es: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `¡Muestra .${ext} cargada!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `¡${n} páginas cargadas en el lector!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `¡Comparación finalizada! Similitud: ${pct}%`],
    [/^OCR extracted (\d+) word\(s\) at (\d+)% confidence!$/, (_, w, c) => `¡OCR extrajo ${w} palabra(s) con ${c}% de precisión!`],
    [/^Downloading cutout model \((\d+)%\)\.\.\.$/, (_, pct) => `Descargando modelo de recorte IA (${pct}%)...`],
    [/^Downloading (.+) (?:OCR )?language (?:pack|model) \((\d+)%\)\.\.\.$/, (_, l, pct) => `Descargando paquete de idioma OCR ${l} (${pct}%)...`],
    [/^Recognizing text \((\d+)%\)\.\.\.$/, (_, pct) => `Reconociendo texto (${pct}%)...`],
  ],
  de: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `Demo-.${ext} geladen!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `${n} Seiten im Reader geladen!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `Vergleich abgeschlossen! Ähnlichkeit: ${pct}%`],
    [/^Downloading cutout model \((\d+)%\)\.\.\.$/, (_, pct) => `KI-Freistellungsmodell wird geladen (${pct}%)...`],
    [/^Downloading (.+) (?:OCR )?language (?:pack|model) \((\d+)%\)\.\.\.$/, (_, l, pct) => `${l}-OCR-Sprachpaket wird geladen (${pct}%)...`],
  ],
  fr: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `Démo .${ext} chargée !`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `${n} pages chargées dans le lecteur !`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `Comparaison terminée ! Similarité : ${pct}%`],
    [/^Downloading cutout model \((\d+)%\)\.\.\.$/, (_, pct) => `Téléchargement du modèle IA (${pct}%)...`],
    [/^Downloading (.+) (?:OCR )?language (?:pack|model) \((\d+)%\)\.\.\.$/, (_, l, pct) => `Téléchargement du pack OCR ${l} (${pct}%)...`],
  ],
  pt: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `Amostra .${ext} carregada!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `${n} páginas carregadas no leitor!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `Comparação concluída! Semelhança: ${pct}%`],
    [/^Downloading cutout model \((\d+)%\)\.\.\.$/, (_, pct) => `Baixando modelo de recorte IA (${pct}%)...`],
    [/^Downloading (.+) (?:OCR )?language (?:pack|model) \((\d+)%\)\.\.\.$/, (_, l, pct) => `Baixando pacote de idioma OCR ${l} (${pct}%)...`],
  ],
  ru: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `Демо .${ext} загружен!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `Загружено страниц в просмотрщике: ${n}!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `Сравнение завершено! Сходство: ${pct}%`],
    [/^Downloading cutout model \((\d+)%\)\.\.\.$/, (_, pct) => `Загрузка ИИ-модели (${pct}%)...`],
    [/^Downloading (.+) (?:OCR )?language (?:pack|model) \((\d+)%\)\.\.\.$/, (_, l, pct) => `Загрузка языкового пакета OCR ${l} (${pct}%)...`],
  ],
  ar: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `تم تحميل عينة .${ext}!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `تم تحميل ${n} صفحة في القارئ!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `انتهت المقارنة! نسبة التطابق: ${pct}%`],
    [/^OCR extracted (\d+) word\(s\) at (\d+)% confidence!$/, (_, w, c) => `استخرج OCR عدد ${w} كلمة بدقة ${c}%!`],
    [/^Downloading cutout model \((\d+)%\)\.\.\.$/, (_, pct) => `جارٍ تنزيل نموذج الذكاء الاصطناعي (${pct}%)...`],
    [/^Downloading (.+) (?:OCR )?language (?:pack|model) \((\d+)%\)\.\.\.$/, (_, l, pct) => `جارٍ تنزيل حزمة لغة OCR ${l} (${pct}%)...`],
  ],
  zh: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `示例 .${ext} 已加载！`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `已在阅读器中加载 ${n} 页！`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `对比完成！相似度：${pct}%`],
    [/^OCR extracted (\d+) word\(s\) at (\d+)% confidence!$/, (_, w, c) => `OCR 已提取 ${w} 个词（置信度 ${c}%）！`],
    [/^Downloading cutout model \((\d+)%\)\.\.\.$/, (_, pct) => `正在首次下载 AI 抠图模型 (${pct}%)...`],
    [/^Downloading (.+) (?:OCR )?language (?:pack|model) \((\d+)%\)\.\.\.$/, (_, l, pct) => `正在下载 ${l} OCR 语言包 (${pct}%)...`],
  ],
  ja: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `デモ .${ext} を読み込みました！`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `リーダーに ${n} ページを読み込みました！`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `比較が完了しました！一致率: ${pct}%`],
    [/^OCR extracted (\d+) word\(s\) at (\d+)% confidence!$/, (_, w, c) => `OCRで ${w} 語を抽出しました（精度 ${c}%）！`],
    [/^Downloading cutout model \((\d+)%\)\.\.\.$/, (_, pct) => `AI切り抜きモデルをダウンロード中 (${pct}%)...`],
    [/^Downloading (.+) (?:OCR )?language (?:pack|model) \((\d+)%\)\.\.\.$/, (_, l, pct) => `${l} OCR言語パックをダウンロード中 (${pct}%)...`],
  ],
  id: [
    [/^Demo \.(\S+) loaded!$/, (_, ext) => `Contoh .${ext} berhasil dimuat!`],
    [/^Optimizing crisp image within (.+) KB target\.\.\.$/, (_, kb) => `Mengoptimalkan gambar tajam dalam target ${kb} KB...`],
    [/^Converting image to (.+)\.\.\.$/, (_, ext) => `Mengonversi gambar ke ${ext}...`],
    [/^Converted to ([A-Z0-9]+) \((.+)\)!$/, (_, ext, info) => `Dikonversi ke ${ext} (${info})!`],
    [/^Compressed cleanly to (.+)!$/, (_, info) => `Berhasil dikompres menjadi ${info}!`],
    [/^Resized to (.+)!$/, (_, info) => `Ukuran diubah menjadi ${info}!`],
    [/^Cropped to (.+)!$/, (_, info) => `Dipotong menjadi ${info}!`],
    [/^Merged (\d+) PDFs into (\d+) total page\(s\) successfully!$/, (_, f, p) => `${f} PDF berhasil digabung menjadi total ${p} halaman!`],
    [/^PDF compressed cleanly \((.+)\)!$/, (_, info) => `PDF berhasil dikompres (${info})!`],
    [/^Loaded (\d+) pages in Reader!$/, (_, n) => `${n} halaman dimuat di Pembaca!`],
    [/^PDF packet prepared \((.+)\) and ready to share!$/, (_, sz) => `Paket PDF disiapkan (${sz}) dan siap dibagikan!`],
    [/^Signature request prepared for (.+)!$/, (_, name) => `Permintaan tanda tangan disiapkan untuk ${name}!`],
    [/^Upscaling resolution (\d+)x\.\.\.$/, (_, s) => `Meningkatkan resolusi ${s}x...`],
    [/^Upscaled (\d+)x \((.+)\)!$/, (_, s, dims) => `Resolusi dinaikkan ${s}x (${dims})!`],
    [/^Custom meme generated \((.+)\)!$/, (_, dims) => `Meme kustom selesai dibuat (${dims})!`],
    [/^Photo adjustments saved \((.+)\)!$/, (_, dims) => `Penyesuaian foto disimpan (${dims})!`],
    [/^Rotating image (-?\d+)°\.\.\.$/, (_, deg) => `Memutar gambar ${deg}°...`],
    [/^Rotated (-?\d+)° \((.+)\)!$/, (_, deg, dims) => `Diputar ${deg}° (${dims})!`],
    [/^Rendered HTML snapshot \((.+)\)!$/, (_, info) => `Cuplikan HTML dirender (${info})!`],
    [/^Watermark stamped onto image \((.+)\)!$/, (_, dims) => `Tanda air dibubuhkan ke gambar (${dims})!`],
    [/^OCR extracted (\d+) word\(s\) at (\d+)% confidence!$/, (_, w, c) => `OCR mengekstrak ${w} kata dengan akurasi ${c}%!`],
    [/^Extracted (\d+) words of plain text from PDF!$/, (_, w) => `Berhasil mengekstrak ${w} kata teks polos dari PDF!`],
    [/^Comparison finished! Similarity: (\d+)%$/, (_, pct) => `Perbandingan selesai! Kemiripan: ${pct}%`],
    [/^Found (\d+) match(?:es)? across (\d+) of (\d+) page\(s\)!$/, (_, m, p, t) => `Ditemukan ${m} kecocokan di ${p} dari ${t} halaman!`],
    [/^Converting (.+) to PDF\.\.\.$/, (_, name) => `Mengonversi ${name} ke PDF...`],
    [/^Converted PDF to (.+)\.\.\.$/, (_, fmt) => `Mengonversi PDF ke ${fmt}...`],
    [/^Converting PDF to (.+)\.\.\.$/, (_, fmt) => `Mengonversi PDF ke ${fmt}...`],
    [/^Privacy mask applied to (\d+) region\(s\)!$/, (_, n) => `Masker privasi diterapkan ke ${n} area!`],
    [/^Downloading cutout model \((\d+)%\)\.\.\.$/, (_, pct) => `Mengunduh model AI pertama kali (${pct}%)...`],
    [/^Initializing neural cutout engine\.\.\.$/, () => 'Menyiapkan mesin AI pemotong latar belakang...'],
    [/^Detecting subject, hair & fine edges\.\.\.$/, () => 'Mendeteksi subjek, rambut & tepi halus...'],
    [/^Loading OCR engine core \((\d+)%\)\.\.\.$/, (_, pct) => `Memuat inti mesin OCR (${pct}%)...`],
    [/^Downloading (.+) (?:OCR )?language (?:pack|model) \((\d+)%\)\.\.\.$/, (_, l, pct) => `Mengunduh paket bahasa OCR ${l} (${pct}%)...`],
    [/^Recognizing text \((\d+)%\)\.\.\.$/, (_, pct) => `Mengenali teks (${pct}%)...`],
  ],
};

const TRANSLATION_CACHE: Partial<Record<SupportedLanguage, Map<string, string>>> = {};
const MAX_CACHE_ENTRIES_PER_LANG = 1024;

export function translateUiPhrase(text: string, lang: SupportedLanguage): string {
  if (!text || lang === 'en') return text;
  const dict = LOADED_DICTIONARIES[lang];
  if (!dict) return text;

  let cache = TRANSLATION_CACHE[lang];
  if (!cache) {
    cache = new Map<string, string>();
    TRANSLATION_CACHE[lang] = cache;
  }
  const cached = cache.get(text);
  if (cached !== undefined) return cached;

  let result = text;
  if (text in dict) {
    result = dict[text];
  } else {
    const normalized = normalizePhrase(text);
    if (normalized in dict) {
      result = dict[normalized];
    } else {
      const rules = DYNAMIC_TEMPLATES[lang];
      if (rules) {
        for (const [regex, formatter] of rules) {
          const match = normalized.match(regex);
          if (match) {
            result = formatter(...match);
            break;
          }
        }
      }
    }
  }

  if (cache.size >= MAX_CACHE_ENTRIES_PER_LANG) {
    cache.clear();
  }
  cache.set(text, result);
  return result;
}

