import React from 'react';
import { TranslationDictionary } from '../translations';
import { ShieldCheck, Monitor, Zap, Tag } from 'lucide-react';

interface WhyChooseUsProps {
  t: TranslationDictionary;
}

export const WhyChooseUs: React.FC<WhyChooseUsProps> = React.memo(({ t }) => {
  const benefits = [
    {
      icon: Monitor,
      title: t.badge1Title,
      subtitle: t.badge1Sub,
    },
    {
      icon: ShieldCheck,
      title: t.badge2Title,
      subtitle: t.badge2Sub,
    },
    {
      icon: Zap,
      title: t.badge3Title,
      subtitle: t.badge3Sub,
    },
    {
      icon: Tag,
      title: t.badge4Title,
      subtitle: t.badge4Sub,
    },
  ];

  return (
    <section className="py-8 lg:py-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="rounded-2xl bg-gradient-to-r from-[#eef5ff] via-[#f2f7ff] to-[#e9f2ff] dark:from-[#07162d] dark:via-[#081b38] dark:to-[#07162d] border border-blue-200/70 dark:border-slate-800 p-6 sm:p-8 shadow-xs">
          <h2 className="text-lg sm:text-xl font-extrabold text-[#172b4d] dark:text-white tracking-tight mb-6">
            {t.whyChooseTitle}
          </h2>

          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 flex-1">
              {benefits.map((benefit, idx) => {
                const IconComponent = benefit.icon;
                return (
                  <div key={idx} className="flex items-center gap-3.5">
                    <div className="w-11 h-11 rounded-full bg-white dark:bg-slate-800/90 border border-blue-200/80 dark:border-cyan-500/30 flex items-center justify-center text-[#1665d8] dark:text-cyan-400 shadow-2xs shrink-0">
                      <IconComponent className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[#172b4d] dark:text-white leading-snug">
                        {benefit.title}
                      </div>
                      <div className="text-xs text-[#64748b] dark:text-slate-400 leading-snug mt-0.5">
                        {benefit.subtitle}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Subtle tilted accent motto matching mockup */}
            <div className="hidden xl:flex flex-col items-end justify-center shrink-0 pl-6 border-l border-blue-200/60 dark:border-slate-700/60 -rotate-3 select-none">
              <span className="text-base font-bold text-[#123568] dark:text-cyan-300 leading-tight">
                {t.ws.workSmarter}
              </span>
              <span className="text-base font-bold text-[#1665d8] dark:text-blue-400 leading-tight">
                {t.ws.notHarder}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
});
