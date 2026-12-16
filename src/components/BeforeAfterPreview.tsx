import React, { useState, useRef } from 'react';
import { ChevronLeft, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { SupportedLanguage } from '../types';
import { FEATURE_TRANSLATIONS } from '../translations/featureTranslations';

interface BeforeAfterPreviewProps {
  originalUrl: string;
  processedUrl: string;
  originalSize?: number;
  processedSize?: number;
  originalDims?: { width: number; height: number } | null;
  processedDims?: { width: number; height: number } | null;
  formatBytes: (n: number) => string;
  currentLang: SupportedLanguage;
  isTransparentOutput?: boolean;
}

type PreviewBackdropMode = 'checker' | 'white' | 'dark' | 'blue';

export const BeforeAfterPreview: React.FC<BeforeAfterPreviewProps> = ({
  originalUrl,
  processedUrl,
  originalSize,
  processedSize,
  originalDims,
  processedDims,
  formatBytes,
  currentLang,
  isTransparentOutput = false,
}) => {
  const [sliderPos, setSliderPos] = useState<number>(50);
  const [zoom2x, setZoom2x] = useState<boolean>(false);
  const [backdropMode, setBackdropMode] = useState<PreviewBackdropMode>('checker');
  const containerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<boolean>(false);

  const ft = FEATURE_TRANSLATIONS[currentLang] || FEATURE_TRANSLATIONS.en;

  const updateFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSliderPos(Math.max(4, Math.min(96, Math.round(pct))));
  };

  const handleSliderKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 3;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSliderPos((p) => Math.max(4, p - step));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSliderPos((p) => Math.min(96, p + step));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setSliderPos(4);
    } else if (e.key === 'End') {
      e.preventDefault();
      setSliderPos(96);
    }
  };

  const savedPercent =
    originalSize && processedSize && originalSize > processedSize
      ? Math.round(((originalSize - processedSize) / originalSize) * 100)
      : null;

  const processedBackdropClass = !isTransparentOutput
    ? 'bg-slate-100 dark:bg-slate-950'
    : backdropMode === 'white'
    ? 'bg-white'
    : backdropMode === 'dark'
    ? 'bg-slate-900'
    : backdropMode === 'blue'
    ? 'bg-[#0284c7]'
    : 'bg-white dark:bg-slate-900 bg-[length:18px_18px] bg-[repeating-conic-gradient(#e2e8f0_0%_25%,transparent_0%_50%)] dark:bg-[repeating-conic-gradient(#334155_0%_25%,transparent_0%_50%)]';

  const backdropLabels =
    currentLang === 'hi'
      ? { checker: 'ग्रिड', white: 'सफ़ेद', dark: 'डार्क', blue: 'नीला' }
      : currentLang === 'id'
      ? { checker: 'Kisi', white: 'Putih', dark: 'Gelap', blue: 'Biru' }
      : { checker: 'Grid', white: 'White', dark: 'Dark', blue: 'Blue' };

  return (
    <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 font-bold text-[#172b4d] dark:text-white">
          <SlidersHorizontal className="w-4 h-4 text-[#0b5ed7] dark:text-cyan-400" />
          <span>{ft.beforeAfterTitle}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#64748b] dark:text-slate-400 tabular-nums font-mono">
          {originalDims && processedDims ? (
            <>
              <span>
                {originalDims.width}×{originalDims.height} →{' '}
                <strong className="text-[#0b5ed7] dark:text-cyan-300">
                  {processedDims.width}×{processedDims.height} px
                </strong>
              </span>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          {originalSize ? (
            <span>
              {ft.originalLabel}:{' '}
              <strong className="text-[#172b4d] dark:text-slate-200">{formatBytes(originalSize)}</strong>
            </span>
          ) : null}
          {originalSize && processedSize ? <span aria-hidden="true">·</span> : null}
          {processedSize ? (
            <span>
              {ft.processedLabel}:{' '}
              <strong className="text-[#0b5ed7] dark:text-cyan-300">{formatBytes(processedSize)}</strong>
            </span>
          ) : null}
          {savedPercent !== null ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                -{savedPercent}% {ft.sizeSavedLabel}
              </span>
            </>
          ) : null}
          {isTransparentOutput && (
            <div
              role="group"
              aria-label="Transparency preview background"
              className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-sans"
            >
              {(['checker', 'white', 'dark', 'blue'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setBackdropMode(mode)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer whitespace-nowrap ${
                    backdropMode === mode
                      ? 'bg-[#072a66] text-white dark:bg-[#0c3b8c]'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#172b4d] dark:hover:text-white'
                  }`}
                >
                  {backdropLabels[mode]}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => setZoom2x((z) => !z)}
            className={`px-2 py-0.5 rounded-md border font-sans font-semibold text-[11px] transition cursor-pointer whitespace-nowrap ${
              zoom2x
                ? 'bg-[#072a66] text-white border-[#072a66] dark:bg-[#0c3b8c]'
                : 'bg-slate-50 dark:bg-slate-800 text-[#172b4d] dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#0b5ed7]'
            }`}
          >
            {zoom2x ? '2× Detail Zoom (On)' : '2× Detail Zoom'}
          </button>
        </div>
      </div>

      {/* Interactive Split Comparison Box — direct mouse & finger touch dragging anywhere on photo or divider */}
      <div
        ref={containerRef}
        onPointerDown={(e) => {
          draggingRef.current = true;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore on browsers without pointer capture
          }
          updateFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) {
            updateFromClientX(e.clientX);
          }
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        onTouchStart={(e) => {
          if (e.touches.length > 0) {
            draggingRef.current = true;
            updateFromClientX(e.touches[0].clientX);
          }
        }}
        onTouchMove={(e) => {
          if (draggingRef.current && e.touches.length > 0) {
            updateFromClientX(e.touches[0].clientX);
          }
        }}
        onTouchEnd={() => {
          draggingRef.current = false;
        }}
        className={`relative w-full h-64 sm:h-80 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 select-none touch-none cursor-ew-resize ${processedBackdropClass}`}
      >
        {/* Processed Layer (Full Background over active transparency/checkerboard backdrop) */}
        <img
          src={processedUrl}
          alt={ft.processedLabel}
          draggable={false}
          className="absolute inset-0 w-full h-full object-contain pointer-events-none transition-transform duration-150 z-0"
          style={zoom2x ? { transform: 'scale(2)', transformOrigin: 'center center' } : undefined}
        />

        {/* Original Layer (Clipped from Left) */}
        <div
          className="absolute inset-0 overflow-hidden pointer-events-none z-10"
          style={{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }}
        >
          <img
            src={originalUrl}
            alt={ft.originalLabel}
            draggable={false}
            className="w-full h-full object-contain bg-slate-100 dark:bg-slate-950 transition-transform duration-150"
            style={zoom2x ? { transform: 'scale(2)', transformOrigin: 'center center' } : undefined}
          />
        </div>

        {/* Labels */}
        <span className="pointer-events-none absolute top-2.5 left-2.5 z-20 px-2.5 py-1 rounded-md bg-slate-900/80 text-white text-[11px] font-bold">
          {ft.originalLabel}
          {originalDims ? ` (${originalDims.width}×${originalDims.height})` : ''}
        </span>
        <span className="pointer-events-none absolute top-2.5 right-2.5 z-20 px-2.5 py-1 rounded-md bg-[#072a66]/90 text-white text-[11px] font-bold">
          {ft.processedLabel}
          {processedDims ? ` (${processedDims.width}×${processedDims.height})` : ''}
        </span>

        {/* High-Contrast Dual-Edge Vertical Divider Line & 44px Interactive Touch/Mouse Drag Handle */}
        <div
          className="absolute top-0 bottom-0 -translate-x-1/2 z-30 flex items-center justify-center touch-none cursor-ew-resize"
          style={{ left: `${sliderPos}%` }}
        >
          {/* Outer white contrast border + inner crisp deep blue split line (visible on white & dark photos alike) */}
          <div className="pointer-events-none h-full w-[4px] bg-white/95 shadow-[0_0_10px_rgba(7,42,102,0.55)] flex justify-center">
            <div className="h-full w-[2px] bg-[#0b5ed7] dark:bg-cyan-400" />
          </div>

          <button
            type="button"
            role="slider"
            aria-label={ft.beforeAfterTitle}
            aria-valuemin={4}
            aria-valuemax={96}
            aria-valuenow={sliderPos}
            onKeyDown={handleSliderKeyDown}
            onPointerDown={(e) => {
              e.stopPropagation();
              draggingRef.current = true;
              try {
                containerRef.current?.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              updateFromClientX(e.clientX);
            }}
            onTouchStart={(e) => {
              e.stopPropagation();
              if (e.touches.length > 0) {
                draggingRef.current = true;
                updateFromClientX(e.touches[0].clientX);
              }
            }}
            className="absolute top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white dark:bg-slate-900 border-2 border-[#072a66] dark:border-cyan-400 shadow-[0_4px_14px_rgba(7,42,102,0.35)] flex items-center justify-center text-[#072a66] dark:text-cyan-300 hover:scale-105 active:scale-95 transition-transform cursor-ew-resize touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b5ed7]"
          >
            <ChevronLeft className="w-3.5 h-3.5 -mr-0.5 stroke-[2.6]" />
            <ChevronRight className="w-3.5 h-3.5 -ml-0.5 stroke-[2.6]" />
          </button>
        </div>
      </div>

      {/* Accessible range control + hint */}
      <div className="flex items-center justify-between gap-3 text-[11px] text-[#64748b] dark:text-slate-400">
        <span>{ft.dragSliderHint}</span>
        <input
          type="range"
          min={4}
          max={96}
          value={sliderPos}
          onChange={(e) => setSliderPos(Number(e.target.value))}
          aria-label={ft.beforeAfterTitle}
          className="w-32 sm:w-44 accent-[#0b5ed7] cursor-pointer"
        />
      </div>
    </div>
  );
};
