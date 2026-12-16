import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderTree,
  Globe,
  Home,
  Search,
} from 'lucide-react';
import { SitePageId, SupportedLanguage, ToolCategory, ToolDefinition } from '../types';
import { CATEGORIES, TOOLS } from '../tools/toolRegistry';
import { ensureToolLocaleLoaded, getLocalizedCategoryName, getLocalizedTool } from '../translations';
import { SITE_PAGE_ORDER, getLocalizedSitePageMeta } from '../data/sitePageMeta';
import { generateSitemapXml, getSitemapEntries } from '../utilities/sitemapGenerator';
import { downloadBlob } from '../utilities/pdfProcessors';

interface SitemapViewProps {
  currentLang: SupportedLanguage;
  onSelectTool: (tool: ToolDefinition) => void;
  onOpenSitePage: (pageId: SitePageId) => void;
  onBackHome: () => void;
}

export const SitemapView: React.FC<SitemapViewProps> = ({
  currentLang,
  onSelectTool,
  onOpenSitePage,
  onBackHome,
}) => {
  const defaultOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://smartpdfstudio.app';

  const [baseUrl, setBaseUrl] = useState<string>(defaultOrigin);
  const [filterQuery, setFilterQuery] = useState<string>('');
  const [copiedXml, setCopiedXml] = useState<boolean>(false);
  const [showXmlPreview, setShowXmlPreview] = useState<boolean>(false);

  const [copyTick, setCopyTick] = useState<number>(0);

  useEffect(() => {
    if (currentLang === 'en') return;
    let cancelled = false;
    ensureToolLocaleLoaded(currentLang).then((loaded) => {
      if (!cancelled && loaded) setCopyTick((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [currentLang]);

  const localizedTools = useMemo(
    () => TOOLS.map((tool) => getLocalizedTool(tool, currentLang)),
    [currentLang, copyTick]
  );

  const filteredTools = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return localizedTools;
    return localizedTools.filter(
      (tool) =>
        tool.name.toLowerCase().includes(q) ||
        tool.id.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q) ||
        tool.shortDescription.toLowerCase().includes(q)
    );
  }, [localizedTools, filterQuery]);

  const groupedTools = useMemo(() => {
    const groups: { category: ToolCategory; items: ToolDefinition[] }[] = [];
    for (const cat of CATEGORIES) {
      if (cat === 'All') continue;
      const items = filteredTools.filter((t) => t.category === cat);
      if (items.length > 0) {
        groups.push({ category: cat, items });
      }
    }
    return groups;
  }, [filteredTools]);

  const sitemapEntries = useMemo(() => getSitemapEntries(baseUrl), [baseUrl]);
  const generatedXml = useMemo(() => generateSitemapXml(baseUrl), [baseUrl]);

  const handleCopyXml = async () => {
    try {
      await navigator.clipboard.writeText(generatedXml);
      setCopiedXml(true);
      setTimeout(() => setCopiedXml(false), 2500);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleDownloadXml = () => {
    const blob = new Blob([generatedXml], { type: 'application/xml;charset=utf-8' });
    downloadBlob(blob, 'sitemap.xml');
  };

  return (
    <section className="py-8 sm:py-10 bg-[#f6f8fc] dark:bg-[#040d1a] min-h-[75vh]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* Top Breadcrumb + Back Button */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400"
          >
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onBackHome();
              }}
              className="inline-flex items-center gap-1.5 hover:text-[#0b5ed7] dark:hover:text-cyan-300 transition"
            >
              <Home className="w-3.5 h-3.5" />
              <span>Home</span>
            </a>
            <ChevronRight className="w-3.5 h-3.5 opacity-60" />
            <span className="text-[#172b4d] dark:text-slate-100 font-semibold">Sitemap</span>
          </nav>

          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-800/60 text-xs font-semibold text-[#172b4d] dark:text-slate-100 hover:border-[#0b5ed7] dark:hover:border-cyan-400 shadow-xs transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to All Tools</span>
          </button>
        </div>

        {/* Sitemap Hero Header */}
        <header className="rounded-2xl bg-gradient-to-br from-[#04183a] via-[#082c66] to-[#0b3e8c] text-white p-6 sm:p-8 shadow-lg border border-blue-700/40">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-cyan-400/15 border border-cyan-300/30 text-cyan-200 text-xs font-semibold">
              <FolderTree className="w-3.5 h-3.5" />
              <span>HTML & XML Sitemap Index</span>
            </span>
            <span className="text-xs font-semibold text-cyan-200">
              {sitemapEntries.length} Indexed URLs
            </span>
          </div>
          <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight mb-2">
            Smart PDF Studio Sitemap
          </h1>
          <p className="text-sm sm:text-base text-blue-100/90 max-w-3xl leading-relaxed">
            Complete search-engine-friendly directory of every PDF, image, converter, security, and creator tool along with all Trust and Legal pages—plus live XML sitemap endpoints.
          </p>
        </header>

        {/* Live sitemap.xml API Endpoints & Generator Card */}
        <div className="bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-900/50 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-cyan-500/15 text-[#0b5ed7] dark:text-cyan-300 flex items-center justify-center shrink-0">
                <FileCode2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-bold text-[#172b4d] dark:text-white">
                  Dynamic sitemap.xml Endpoints & Export
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  Automatically reflects every tool in the registry and all site pages for Google Search Console submission.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href="/sitemap.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-slate-700 text-xs font-semibold text-[#172b4d] dark:text-slate-100 transition"
              >
                <Globe className="w-3.5 h-3.5 text-[#0b5ed7] dark:text-cyan-400" />
                <span>/sitemap.xml</span>
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-1">
            <div className="md:col-span-6">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Target Base Origin URL (for XML &lt;loc&gt; tags)
              </label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://smartpdfstudio.app"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#040d1a] text-xs sm:text-sm text-[#172b4d] dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[#0b5ed7]"
              />
            </div>
            <div className="md:col-span-6 flex flex-wrap items-center gap-2 md:justify-end">
              <button
                type="button"
                onClick={handleCopyXml}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#0b5ed7] text-xs font-semibold text-[#172b4d] dark:text-slate-100 transition cursor-pointer"
              >
                {copiedXml ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedXml ? 'Copied XML' : 'Copy XML'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadXml}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#072a66] hover:bg-[#0a3885] dark:bg-[#0c3b8c] dark:hover:bg-[#1049ad] text-white text-xs font-semibold transition cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download sitemap.xml</span>
              </button>
              <button
                type="button"
                onClick={() => setShowXmlPreview((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-[#172b4d] dark:text-slate-100 transition cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>{showXmlPreview ? 'Hide XML Preview' : 'Preview XML'}</span>
              </button>
            </div>
          </div>

          {showXmlPreview && (
            <pre className="mt-3 p-4 rounded-xl bg-[#040d1a] text-cyan-200 text-[11px] font-mono overflow-x-auto max-h-80 border border-blue-900/60 leading-relaxed">
              {generatedXml}
            </pre>
          )}
        </div>

        {/* Core & Legal Site Pages Section */}
        <div className="bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-900/50 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base sm:text-lg font-bold text-[#172b4d] dark:text-white">
              Core, Trust &amp; Legal Pages ({SITE_PAGE_ORDER.length + 1})
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onBackHome();
              }}
              className="group p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#0b5ed7] dark:hover:border-cyan-400 bg-slate-50/70 dark:bg-[#040d1a]/60 transition"
            >
              <div className="text-sm font-bold text-[#172b4d] dark:text-white group-hover:text-[#0b5ed7] dark:group-hover:text-cyan-300">
                Smart PDF Studio Home
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">/</div>
            </a>

            {SITE_PAGE_ORDER.map((pageId) => {
              const doc = getLocalizedSitePageMeta(pageId, currentLang);
              return (
                <a
                  key={pageId}
                  href={doc.slug}
                  onClick={(e) => {
                    e.preventDefault();
                    onOpenSitePage(pageId);
                  }}
                  className="group p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#0b5ed7] dark:hover:border-cyan-400 bg-slate-50/70 dark:bg-[#040d1a]/60 transition"
                >
                  <div className="text-sm font-bold text-[#172b4d] dark:text-white group-hover:text-[#0b5ed7] dark:group-hover:text-cyan-300">
                    {doc.navLabel}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                    {doc.slug}
                  </div>
                </a>
              );
            })}
          </div>
        </div>

        {/* All 80 Tools Directory Grouped by Category */}
        <div className="bg-white dark:bg-[#091830] border border-slate-200 dark:border-blue-900/50 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[#172b4d] dark:text-white">
                All Document &amp; Image Tools Directory ({TOOLS.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Direct crawlable tool URLs arranged across all functional categories.
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Filter tools in sitemap..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#040d1a] text-xs text-[#172b4d] dark:text-white focus:outline-hidden focus:ring-2 focus:ring-[#0b5ed7]"
              />
            </div>
          </div>

          <div className="space-y-6">
            {groupedTools.map(({ category, items }) => (
              <div key={category} className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#0b5ed7] dark:text-cyan-300 border-b border-slate-100 dark:border-slate-800 pb-1.5">
                  {getLocalizedCategoryName(category, currentLang)} ({items.length})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {items.map((tool) => (
                    <a
                      key={tool.id}
                      href={`/tool/${tool.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        onSelectTool(tool);
                      }}
                      className="group p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-[#0b5ed7] dark:hover:border-cyan-400 bg-slate-50/50 dark:bg-[#040d1a]/50 transition flex flex-col justify-between gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs sm:text-sm font-bold text-[#172b4d] dark:text-white group-hover:text-[#0b5ed7] dark:group-hover:text-cyan-300">
                          {tool.name}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          /tool/{tool.id}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                        {tool.shortDescription}
                      </p>
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
