import React, { useEffect, useState } from 'react';
import { BookOpen, HelpCircle, Info } from 'lucide-react';
import { SupportedLanguage, ToolDefinition } from '../../types';
import { TranslationDictionary } from '../../translations';
import { ensureGuideLocaleLoaded, getToolHowToGuide } from '../../tools/toolGuides';
import { getToolEditorialContent } from '../../tools/popularToolFaqs';

interface ToolHowToGuideCardProps {
  tool: ToolDefinition;
  currentLang: SupportedLanguage;
  t: TranslationDictionary;
  tx?: (phrase: string) => string;
}

export const ToolHowToGuideCard: React.FC<ToolHowToGuideCardProps> = ({
  tool,
  currentLang,
  t,
  tx = (phrase: string) => phrase,
}) => {
  const [, setGuideVersion] = useState(0);

  useEffect(() => {
    let active = true;
    void ensureGuideLocaleLoaded(currentLang).then((loaded) => {
      if (loaded && active) setGuideVersion((v) => v + 1);
    });
    return () => {
      active = false;
    };
  }, [currentLang]);

  const howTo = getToolHowToGuide(tool, currentLang);
  const editorial = getToolEditorialContent(tool, currentLang);
  const isHi = currentLang === 'hi';
  const faqHeading = isHi ? 'अक्सर पूछे जाने वाले प्रश्न (FAQ)' : tx('Frequently Asked Questions');

  return (
    <section
      aria-label={`${tool.name} guide and frequently asked questions`}
      className="mt-8 p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#091830] border border-slate-200/90 dark:border-slate-800 shadow-xs space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#072a66]/10 dark:bg-cyan-500/15 text-[#072a66] dark:text-cyan-400 flex items-center justify-center shrink-0">
            <BookOpen className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-extrabold text-[#172b4d] dark:text-white">
              {t.ws.howToUseTitle}
            </h2>
            <p className="text-[11px] text-[#64748b] dark:text-slate-400">
              {tool.name} — {t.ws.howToUseSub}
            </p>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-[#072a66] dark:text-cyan-300">
          {tool.name}
        </span>
      </div>

      {editorial.summary && (
        <p className="text-xs sm:text-[13.5px] text-[#475569] dark:text-slate-300 leading-relaxed">
          {editorial.summary}
        </p>
      )}

      <ol className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {howTo.steps.map((stepText, idx) => (
          <li
            key={idx}
            className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-50/90 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800"
          >
            <span className="w-6 h-6 rounded-full bg-[#072a66] dark:bg-[#0c3b8c] text-white text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5">
              {idx + 1}
            </span>
            <span className="text-xs sm:text-[13px] text-[#172b4d] dark:text-slate-200 leading-relaxed">
              {stepText}
            </span>
          </li>
        ))}
      </ol>

      <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-blue-50/70 dark:bg-cyan-950/30 border border-blue-200/70 dark:border-cyan-500/25 text-xs text-[#072a66] dark:text-cyan-200">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#0b5ed7] dark:text-cyan-400" />
        <div className="leading-relaxed">
          <strong className="font-bold">{t.ws.proTipLabel}</strong>
          <span>{howTo.tip}</span>
        </div>
      </div>

      {/* Tool-Specific Frequently Asked Questions */}
      <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3.5">
        <div className="flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-[#072a66] dark:text-cyan-400 shrink-0" />
          <h3 className="text-xs sm:text-[13px] font-extrabold uppercase tracking-wider text-[#072a66] dark:text-cyan-300">
            {tool.name} — {faqHeading}
          </h3>
        </div>
        <div
          className={`grid grid-cols-1 gap-3 text-xs ${
            editorial.faqs.length >= 4 ? 'md:grid-cols-2' : 'md:grid-cols-3'
          }`}
        >
          {editorial.faqs.map((faq, idx) => (
            <article
              key={idx}
              className="p-3.5 rounded-xl bg-slate-50/90 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 space-y-1.5"
            >
              <h4 className="font-bold text-[#172b4d] dark:text-white leading-snug">
                {faq.question}
              </h4>
              <p className="text-[#475569] dark:text-slate-300 leading-relaxed">
                {faq.answer}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
};
