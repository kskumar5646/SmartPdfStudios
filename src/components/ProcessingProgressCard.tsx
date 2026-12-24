import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Clock, DownloadCloud, Loader2, X } from 'lucide-react';
import { SupportedLanguage } from '../types';
import { formatBytes } from '../utilities/processors/shared';
import { translateUiPhrase } from '../translations/workspaceUiPhrases';
import { getLiveProgressSnapshot, subscribeLiveProgress } from './workspace/liveProgressBus';

export interface ProcessingProgressCardProps {
  progress: number;
  stageMessage: string;
  fileLabel?: string;
  totalBytes?: number;
  fileCount?: number;
  currentLang: SupportedLanguage;
  onCancel?: () => void;
  cancelLabel?: string;
  /** When false, card hides — unless transitioning from active -> completed, which plays a 2s victory celebration */
  active?: boolean;
  /** True when the tool finished successfully so the 2s 100% finish celebration plays */
  completed?: boolean;
  /** Subscribe to the zero-re-render live progress bus while active */
  useLiveBus?: boolean;
  className?: string;
}

function formatElapsed(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(rem)}`;
  }
  return `${pad(mins)}:${pad(rem)}`;
}

function formatEta(seconds: number, isHi: boolean): string {
  const s = Math.max(1, Math.round(seconds));
  if (s < 60) {
    return isHi ? `~${s} से बाकी` : `~${s}s left`;
  }
  const mins = Math.floor(s / 60);
  const remSec = s % 60;
  if (mins < 60) {
    if (remSec === 0 || mins >= 10) {
      return isHi ? `~${mins} मि बाकी` : `~${mins}m left`;
    }
    return isHi ? `~${mins} मि ${remSec} से बाकी` : `~${mins}m ${remSec}s left`;
  }
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  if (remMin === 0) {
    return isHi ? `~${hrs} घं बाकी` : `~${hrs}h left`;
  }
  return isHi ? `~${hrs} घं ${remMin} मि बाकी` : `~${hrs}h ${remMin}m left`;
}

function parseNumericToken(raw: string): number {
  return parseInt(raw.replace(/,/g, ''), 10);
}

interface ParsedPageProgress {
  partLabel?: string;
  rangeStart?: number;
  rangeEnd?: number;
  currentPage?: number;
  totalPages?: number;
}

function parsePageProgressDetails(stageMessage: string): ParsedPageProgress | null {
  if (!stageMessage) return null;
  let partLabel: string | undefined;
  let rangeStart: number | undefined;
  let rangeEnd: number | undefined;
  let currentPage: number | undefined;
  let totalPages: number | undefined;

  const partMatch = stageMessage.match(
    /(Parts?\s+\d+(?:(?:\s*[–-]\s*\d+)|(?:,\d+)+)?\s*\/\s*\d+(?:\s*\(\d+×\s*Parallel\))?)/i
  );
  if (partMatch) {
    partLabel = partMatch[1].trim();
  }

  const rangeMatch = stageMessage.match(/(?:Pages|pp\.)\s+([\d,]+)\s*[–-]\s*([\d,]+)/i);
  if (rangeMatch) {
    const s = parseNumericToken(rangeMatch[1]);
    const e = parseNumericToken(rangeMatch[2]);
    if (Number.isFinite(s) && Number.isFinite(e) && s >= 1 && e >= s) {
      rangeStart = s;
      rangeEnd = e;
    }
  }

  const pageCounterMatch = stageMessage.match(/(?:Compressing\s+)?Page\s+([\d,]+)\s*(?:of|\/)\s*([\d,]+)/i);
  if (pageCounterMatch) {
    const cur = parseNumericToken(pageCounterMatch[1]);
    const tot = parseNumericToken(pageCounterMatch[2]);
    if (Number.isFinite(cur) && Number.isFinite(tot) && tot >= 1 && cur >= 0 && cur <= tot) {
      currentPage = cur;
      totalPages = tot;
    }
  }

  if (rangeStart === undefined && currentPage === undefined) return null;
  return { partLabel, rangeStart, rangeEnd, currentPage, totalPages };
}

function parseItemProgress(stageMessage: string): { current: number; total: number } | null {
  // Prioritize explicit Page/Item counters (with commas like 1,234 / 5,000) before generic N/M like Parts 1-4/10!
  const ofMatch = stageMessage.match(
    /(?:page|pages|image|images|file|files|item|items|slide|slides)\s+([\d,]+)\s*(?:of|\/)\s*([\d,]+)/i
  );
  if (ofMatch) {
    const current = parseNumericToken(ofMatch[1]);
    const total = parseNumericToken(ofMatch[2]);
    if (Number.isFinite(current) && Number.isFinite(total) && total >= 3 && current >= 0 && current <= total) {
      return { current, total };
    }
  }
  const parenMatch = stageMessage.match(/\(?\s*([\d,]+)\s*\/\s*([\d,]+)\s*\)?/);
  if (parenMatch) {
    const current = parseNumericToken(parenMatch[1]);
    const total = parseNumericToken(parenMatch[2]);
    if (Number.isFinite(current) && Number.isFinite(total) && total >= 3 && current >= 0 && current <= total) {
      return { current, total };
    }
  }
  return null;
}

/** Realistic 3-tone faceted 2D road stone cluster gliding cleanly across the blue track */
const RoadStoneCluster: React.FC = React.memo(() => (
  <svg
    viewBox="0 0 26 14"
    className="w-[24px] h-[13px] sm:w-[26px] sm:h-[14px] overflow-visible"
    aria-hidden="true"
  >
    <ellipse cx="13" cy="12.7" rx="10.5" ry="1.5" className="fill-[#041b3c]/35 dark:fill-black/55" />
    <polygon
      points="15.8,12.4 17.5,7.4 20.6,6.8 22.8,9.2 23.6,12.4"
      className="fill-slate-400 dark:fill-slate-300"
    />
    <polygon
      points="19.6,7.0 20.6,6.8 22.8,9.2 23.6,12.4 19.8,12.4"
      className="fill-slate-600 dark:fill-slate-500"
    />
    <polygon
      points="2.8,12.4 4.8,6.2 8.4,2.6 13.6,2.2 17.2,6.0 18.6,12.4"
      className="fill-slate-500 dark:fill-slate-400"
    />
    <polygon
      points="4.8,6.2 8.4,2.6 13.6,2.2 11.4,6.4 6.6,7.6"
      className="fill-slate-200 dark:fill-slate-100"
    />
    <polygon
      points="2.8,12.4 4.8,6.2 6.6,7.6 11.4,6.4 10.2,12.4"
      className="fill-slate-400 dark:fill-slate-300"
    />
    <polygon
      points="13.6,2.2 17.2,6.0 18.6,12.4 10.2,12.4 11.4,6.4"
      className="fill-slate-600 dark:fill-slate-500"
    />
    <ellipse cx="2.2" cy="12" rx="1.3" ry="0.9" className="fill-slate-500 dark:fill-slate-400" />
  </svg>
));

/** Miniature checkered finish flag anchored cleanly at the right end (100%) of the road */
const FinishFlag: React.FC<{ celebrated: boolean }> = React.memo(({ celebrated }) => (
  <svg
    viewBox="0 0 22 28"
    className="w-[20px] h-[26px] sm:w-[22px] sm:h-[28px] overflow-visible"
    aria-hidden="true"
  >
    <ellipse cx="4.5" cy="26.8" rx="3" ry="1" className="fill-slate-900/20 dark:fill-black/45" />
    <line
      x1="4.5"
      y1="3.2"
      x2="4.5"
      y2="26.5"
      strokeWidth="2"
      strokeLinecap="round"
      className={celebrated ? 'stroke-emerald-600 dark:stroke-emerald-400' : 'stroke-slate-400 dark:stroke-slate-500'}
    />
    <circle
      cx="4.5"
      cy="2.6"
      r="1.7"
      className={celebrated ? 'fill-emerald-500 dark:fill-emerald-300' : 'fill-slate-400 dark:fill-slate-500'}
    />
    <g transform="translate(5.6, 3.8)">
      <g className={celebrated ? 'runner-flag-banner' : ''}>
        <rect
          x="0"
          y="0"
          width="14.2"
          height="9.6"
          rx="1.6"
          className={
            celebrated
              ? 'fill-emerald-600 dark:fill-emerald-500 stroke-emerald-700/40 dark:stroke-emerald-300/40'
              : 'fill-slate-100 dark:fill-slate-700 stroke-slate-300 dark:stroke-slate-600'
          }
          strokeWidth="0.7"
        />
        <rect x="0.9" y="0.9" width="4.1" height="3.9" className={celebrated ? 'fill-white/95' : 'fill-[#072a66]/80 dark:fill-sky-300/80'} />
        <rect x="9.1" y="0.9" width="4.1" height="3.9" className={celebrated ? 'fill-white/95' : 'fill-[#072a66]/80 dark:fill-sky-300/80'} />
        <rect x="5.0" y="4.8" width="4.1" height="3.9" className={celebrated ? 'fill-white/95' : 'fill-[#072a66]/80 dark:fill-sky-300/80'} />
      </g>
    </g>
  </svg>
));

/** Persistent continuous 2D Running Athlete SVG — stays mounted without remount/reset for buttery 60fps motion */
const RunningAthleteSvg: React.FC = React.memo(() => (
  <svg
    viewBox="0 0 56 56"
    className="w-[46px] h-[46px] sm:w-[52px] sm:h-[52px] overflow-visible"
    aria-hidden="true"
  >
    {/* Subtle trail dust puffs kicking behind heels */}
    <g className="runner-dust-a">
      <circle cx="15" cy="52" r="2.2" className="fill-sky-400/50 dark:fill-sky-300/40" />
    </g>
    <g className="runner-dust-b">
      <circle cx="18" cy="52.6" r="1.6" className="fill-blue-300/55 dark:fill-sky-200/35" />
    </g>

    {/* Back Articulated Leg (Hip pivot -> Knee pivot -> Sneaker) */}
    <g transform="translate(26.5, 34)">
      <g className="runner-leg-back">
        <path
          d="M0 0 L1.4 10.2"
          fill="none"
          strokeWidth="4.2"
          strokeLinecap="round"
          className="stroke-[#072a66] dark:stroke-sky-700"
        />
        <g transform="translate(1.4, 10.2)">
          <g className="runner-shin-back">
            <path
              d="M0 0 L-0.8 9.2"
              fill="none"
              strokeWidth="3.3"
              strokeLinecap="round"
              className="stroke-[#dfb088]"
            />
            <path
              d="M-2.6 8.8 L5.2 8.8 C6.2 8.8 6.4 10.6 5.2 10.9 L-2.8 10.9 Z"
              className="fill-[#072a66] dark:fill-sky-300"
            />
            <line x1="-2.4" y1="10.6" x2="5.2" y2="10.6" strokeWidth="1" className="stroke-white/90 dark:stroke-slate-900" />
          </g>
        </g>
      </g>
    </g>

    {/* Articulated Torso + Sculpted Side-Profile Head + Dual-Joint Arms */}
    <g transform="translate(27, 34)">
      <g className="runner-torso-run">
        {/* Back Arm */}
        <g transform="translate(-0.5, -13.2)">
          <g className="runner-arm-back">
            <path d="M0 0 L-1.6 4.4" fill="none" strokeWidth="3.9" strokeLinecap="round" className="stroke-[#083570] dark:stroke-sky-600" />
            <path d="M-1.5 4.2 L-2.4 7.0" fill="none" strokeWidth="3.0" strokeLinecap="round" className="stroke-[#dfb088]" />
            <g transform="translate(-2.4, 7.0)">
              <g className="runner-forearm-flex">
                <path d="M0 0 L6.0 1.4" fill="none" strokeWidth="2.9" strokeLinecap="round" className="stroke-[#dfb088]" />
                <circle cx="6.4" cy="1.5" r="1.75" className="fill-[#dfb088]" />
              </g>
            </g>
          </g>
        </g>

        {/* Athletic running shorts */}
        <path d="M-4.2 -2.4 L4.2 -2.4 L4.6 3.0 L-4.0 3.0 Z" className="fill-[#072a66] dark:fill-blue-950" />

        {/* Sculpted Athletic Jersey */}
        <path
          d="M-4.2 -14.8 C-3.9 -16.2 -1.7 -17 1.1 -17 C3.8 -17 5.0 -15.8 4.7 -14.2 L3.4 -1.2 L-3.6 -1.2 Z"
          className="fill-[#0b4da2] dark:fill-sky-400"
        />
        <path d="M-3.4 -10.2 L4.2 -12.4 L4.0 -9.8 L-3.4 -7.6 Z" className="fill-white/90 dark:fill-[#072a66]/80" />

        {/* Neck */}
        <rect x="-0.5" y="-19.4" width="2.6" height="3.2" rx="1.1" className="fill-[#e6b286]" />

        {/* Sculpted side-profile head */}
        <path
          d="M-3.1 -22.2 C-3.1 -25.4 -0.5 -27.4 2.3 -27.2 C4.7 -27.0 6.1 -25.2 6.1 -23.0 L6.7 -21.8 L5.9 -21.0 C5.7 -19.2 4.1 -18.0 1.7 -18.0 C-1.3 -18.0 -3.1 -19.8 -3.1 -22.2 Z"
          className="fill-[#f2c197]"
        />
        {/* Swept athletic hair */}
        <path
          d="M-3.5 -22.6 C-3.5 -26.4 -0.5 -28.0 2.5 -27.8 C5.1 -27.6 6.3 -25.8 6.3 -23.8 C4.1 -25.0 0.1 -24.8 -2.3 -22.4 L-3.9 -21.4 Z"
          className="fill-[#072a66] dark:fill-slate-900"
        />
        {/* Headband + fluttering twin tails */}
        <path
          d="M-3.1 -23.8 Q1.7 -25.2 5.9 -23.6"
          fill="none"
          strokeWidth="1.5"
          strokeLinecap="round"
          className="stroke-[#2463c5] dark:stroke-sky-300"
        />
        <g transform="translate(-3.1, -23.8)">
          <g className="runner-ribbon">
            <path d="M0 0 L-6.4 -1.6" fill="none" strokeWidth="1.6" strokeLinecap="round" className="stroke-[#2463c5] dark:stroke-sky-300" />
            <path d="M0 0.5 L-4.8 0.2" fill="none" strokeWidth="1.1" strokeLinecap="round" className="stroke-sky-400 dark:stroke-sky-200" />
          </g>
        </g>
        {/* Crisp determined eye */}
        <circle cx="4.2" cy="-22.4" r="0.72" className="fill-[#072a66]" />

        {/* Front Arm */}
        <g transform="translate(1.2, -13.2)">
          <g className="runner-arm-front">
            <path d="M0 0 L-1.3 4.4" fill="none" strokeWidth="4.1" strokeLinecap="round" className="stroke-[#1d4ed8] dark:stroke-sky-300" />
            <path d="M-1.2 4.2 L-2.0 7.2" fill="none" strokeWidth="3.1" strokeLinecap="round" className="stroke-[#f2c197]" />
            <g transform="translate(-2.0, 7.2)">
              <g className="runner-forearm-flex">
                <path d="M0 0 L6.5 1.0" fill="none" strokeWidth="3.0" strokeLinecap="round" className="stroke-[#f2c197]" />
                <circle cx="7.0" cy="1.0" r="1.85" className="fill-[#f2c197]" />
              </g>
            </g>
          </g>
        </g>
      </g>
    </g>

    {/* Front Articulated Leg */}
    <g transform="translate(27.8, 34)">
      <g className="runner-leg-front">
        <path
          d="M0 0 L1.4 10.2"
          fill="none"
          strokeWidth="4.4"
          strokeLinecap="round"
          className="stroke-[#0b4da2] dark:stroke-sky-400"
        />
        <g transform="translate(1.4, 10.2)">
          <g className="runner-shin-front">
            <path
              d="M0 0 L-0.8 9.2"
              fill="none"
              strokeWidth="3.4"
              strokeLinecap="round"
              className="stroke-[#f2c197]"
            />
            <path
              d="M-2.6 8.8 L5.6 8.8 C6.6 8.8 6.8 10.6 5.6 11.0 L-2.8 11.0 Z"
              className="fill-[#2463c5] dark:fill-sky-100"
            />
            <line x1="-2.4" y1="10.7" x2="5.6" y2="10.7" strokeWidth="1.05" className="stroke-white dark:stroke-sky-900" />
          </g>
        </g>
      </g>
    </g>
  </svg>
));

/** 100% Completion Celebration Athlete SVG (both hands raised high + sparkles & confetti) */
const CelebratingAthleteSvg: React.FC = React.memo(() => (
  <svg
    viewBox="0 0 56 56"
    className="w-[46px] h-[46px] sm:w-[52px] sm:h-[52px] overflow-visible"
    aria-hidden="true"
  >
    <g className="runner-sparkle-1">
      <path d="M11 4 L12.1 6.7 L14.8 7.8 L12.1 8.9 L11 11.6 L9.9 8.9 L7.2 7.8 L9.9 6.7 Z" className="fill-amber-400" />
    </g>
    <g className="runner-sparkle-2">
      <path d="M28 0.8 L29 3.4 L31.6 4.4 L29 5.4 L28 8 L27 5.4 L24.4 4.4 L27 3.4 Z" className="fill-emerald-500 dark:fill-emerald-400" />
    </g>
    <g className="runner-sparkle-3">
      <path d="M45 4 L46.1 6.7 L48.8 7.8 L46.1 8.9 L45 11.6 L43.9 8.9 L41.2 7.8 L43.9 6.7 Z" className="fill-sky-500 dark:fill-sky-300" />
    </g>
    <g className="runner-confetti-l">
      <rect x="17" y="9" width="4.2" height="2" rx="1" className="fill-rose-400" />
    </g>
    <g className="runner-confetti-r">
      <rect x="35" y="9" width="4.2" height="2" rx="1" className="fill-amber-400" />
    </g>

    {/* Left raised victory arm */}
    <g transform="translate(23.5, 24)">
      <g className="runner-victory-arm-l">
        <path d="M0 0 L-3.6 -3.8" fill="none" strokeWidth="4.3" strokeLinecap="round" className="stroke-[#0b4da2] dark:stroke-sky-400" />
        <path
          d="M-3.4 -3.6 L-6.8 -8.2 L-10.2 -15.2"
          fill="none"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="stroke-[#f2c197]"
        />
        <circle cx="-10.5" cy="-15.8" r="2.2" className="fill-[#f2c197]" />
      </g>
    </g>

    {/* Right raised victory arm */}
    <g transform="translate(32.5, 24)">
      <g className="runner-victory-arm-r">
        <path d="M0 0 L3.6 -3.8" fill="none" strokeWidth="4.3" strokeLinecap="round" className="stroke-[#0b4da2] dark:stroke-sky-400" />
        <path
          d="M3.4 -3.6 L6.8 -8.2 L10.2 -15.2"
          fill="none"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="stroke-[#f2c197]"
        />
        <circle cx="10.5" cy="-15.8" r="2.2" className="fill-[#f2c197]" />
      </g>
    </g>

    {/* Left planted leg + sneaker */}
    <path
      d="M25.2 37.5 L22.6 45.2 L21.8 52.2"
      fill="none"
      strokeWidth="3.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="stroke-[#e6b286]"
    />
    <path d="M17.8 53 C17.8 51.2 21.5 50.8 23.8 52 L23.8 54 L17.8 54 Z" className="fill-[#072a66] dark:fill-sky-200" />
    <line x1="17.8" y1="53.7" x2="23.8" y2="53.7" strokeWidth="1" className="stroke-white dark:stroke-slate-900" />

    {/* Right planted leg + sneaker */}
    <path
      d="M30.8 37.5 L33.4 45.2 L34.2 52.2"
      fill="none"
      strokeWidth="3.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="stroke-[#f2c197]"
    />
    <path d="M32.2 52 C34.5 50.8 38.2 51.2 38.2 53 L38.2 54 L32.2 54 Z" className="fill-[#0b5ed7] dark:fill-sky-100" />
    <line x1="32.2" y1="53.7" x2="38.2" y2="53.7" strokeWidth="1" className="stroke-white dark:stroke-slate-900" />

    {/* Athletic shorts */}
    <path d="M23.2 34.4 L32.8 34.4 L33.4 40.2 L29 40.2 L28 38.2 L27 40.2 L22.6 40.2 Z" className="fill-[#072a66] dark:fill-blue-950" />

    {/* Upright athletic jersey */}
    <path
      d="M22.8 23 C22.8 21.4 24.6 20.6 28 20.6 C31.4 20.6 33.2 21.4 33.2 23 L32.4 35.2 L23.6 35.2 Z"
      className="fill-[#0b4da2] dark:fill-sky-400"
    />
    <path d="M23.5 26.8 L32.7 24.5 L32.5 27.1 L23.6 29.4 Z" className="fill-white/90 dark:fill-[#072a66]/80" />

    {/* Neck */}
    <rect x="26.5" y="17.8" width="3" height="3.4" rx="1.2" className="fill-[#e6b286]" />

    {/* Head with joyful smile */}
    <circle cx="28" cy="13.6" r="4.9" className="fill-[#f2c197]" />
    <path
      d="M23.2 12.8 C23.3 9.2 25.8 8 28.4 8.2 C31.2 8.4 32.9 10.1 32.9 12.7 C30.8 11.3 25.8 11.1 23.2 12.8 Z"
      className="fill-[#072a66] dark:fill-slate-900"
    />
    <path d="M23.3 12.1 Q28 10.6 32.7 12.1" fill="none" strokeWidth="1.5" strokeLinecap="round" className="stroke-emerald-500 dark:stroke-emerald-300" />
    <circle cx="26.3" cy="13.8" r="0.7" className="fill-[#072a66]" />
    <circle cx="29.7" cy="13.8" r="0.7" className="fill-[#072a66]" />
    <path d="M25.8 15.6 Q28 17.6 30.2 15.6" fill="none" strokeWidth="1.25" strokeLinecap="round" className="stroke-[#072a66]" />
  </svg>
));

/**
 * Isolated memoized GPU Runner Track Stage.
 * NEVER re-renders on 1% progress ticks or 500ms timer ticks, and NEVER binds inline
 * `style.transform` so React reconciliation never fights the 60fps RAF loop!
 */
interface RunnerRoadStageProps {
  carrierRef: React.RefObject<HTMLDivElement | null>;
  fillRef: React.RefObject<HTMLDivElement | null>;
  progressBarRef: React.RefObject<HTMLDivElement | null>;
  ariaLabel: string;
  isComplete: boolean;
  isJumping: boolean;
  hurdleKey: number;
}

const RunnerRoadStage: React.FC<RunnerRoadStageProps> = React.memo(
  ({
    carrierRef,
    fillRef,
    progressBarRef,
    ariaLabel,
    isComplete,
    isJumping,
    hurdleKey,
  }) => (
    <div className="runner-stage-gpu relative w-full pt-[64px] sm:pt-[72px] pb-1 select-none overflow-x-clip">
      {/* Finish Flag anchored cleanly at the right end of the road (100%) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute right-1.5 bottom-[19px] sm:bottom-[21px] z-10"
      >
        <FinishFlag celebrated={isComplete} />
      </div>

      {/* Pure GPU-Composited Horizontal Runner Rail (direct 60fps RAF translate3d — zero layout reflow) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-[22px] right-[26px] sm:left-[24px] sm:right-[30px] bottom-[19px] sm:bottom-[21px] z-20"
      >
        <div
          ref={carrierRef}
          className="runner-carrier-gpu relative w-full"
        >
          <div className="relative w-0">
            <div className="relative -translate-x-1/2 w-[46px] sm:w-[52px]">
              {/* Gliding Milestone Stone — sibling of runner so runner NEVER remounts */}
              {isJumping && !isComplete && (
                <div
                  key={`stone-${hurdleKey}`}
                  className="runner-stone-glide absolute left-1/2 -ml-[12px] sm:-ml-[13px] bottom-0 z-10"
                >
                  <RoadStoneCluster />
                </div>
              )}

              {/* Soft landing dust puffs bursting on touchdown */}
              {isJumping && !isComplete && (
                <>
                  <span
                    key={`ldust-l-${hurdleKey}`}
                    className="runner-landing-dust-l absolute left-1/2 -ml-2 bottom-0.5 w-2 h-2 rounded-full bg-sky-300/80 dark:bg-sky-200/60"
                  />
                  <span
                    key={`ldust-r-${hurdleKey}`}
                    className="runner-landing-dust-r absolute left-1/2 ml-0.5 bottom-0.5 w-1.5 h-1.5 rounded-full bg-blue-300/75 dark:bg-sky-200/55"
                  />
                </>
              )}

              {/* Ground shadow pinned flush on top of the road surface (no per-frame blur rasterization during scroll) */}
              <div
                className={`absolute left-1/2 -ml-3.5 bottom-0 w-7 h-1.5 rounded-full bg-[#041b3c]/25 dark:bg-black/45 ${
                  isComplete
                    ? 'opacity-45'
                    : isJumping
                    ? 'runner-shadow-smooth-jump'
                    : 'runner-shadow-run'
                }`}
              />

              {/* Persistent Jump / Victory Wrapper — NO key swap during running so stride NEVER resets or stutters! */}
              <div
                className={`relative z-20 ${
                  isComplete
                    ? 'runner-victory-body'
                    : isJumping
                    ? 'runner-smooth-jump-arc'
                    : ''
                }`}
              >
                {isComplete ? <CelebratingAthleteSvg /> : <RunningAthleteSvg />}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Crisp Blue Highway Progress Bar — Pure GPU translate3d Fill (Zero width reflow) */}
      <div
        ref={progressBarRef}
        role="progressbar"
        aria-valuenow={4}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={ariaLabel}
        className="relative w-full h-4 sm:h-[18px] rounded-full bg-slate-100 dark:bg-slate-800/95 border border-slate-200/90 dark:border-slate-700/80 shadow-inner overflow-hidden"
      >
        {/* Quiet dashed center-line along the upcoming road */}
        <div
          aria-hidden="true"
          className="runner-road-stripes-idle absolute inset-x-2 top-1/2 -translate-y-1/2 h-[2px] pointer-events-none"
        />

        {/* Active Blue Road shifted purely on GPU via direct 60fps RAF translate3d */}
        <div
          ref={fillRef}
          className={`runner-fill-gpu relative w-full h-full rounded-full overflow-hidden shadow-[inset_0_-2px_4px_rgba(4,27,60,0.28)] ${
            isComplete
              ? 'bg-gradient-to-r from-[#072a66] via-[#0b5ed7] to-[#10b981] dark:from-[#0284c7] dark:via-[#0ea5e9] dark:to-[#34d399]'
              : 'bg-gradient-to-r from-[#072a66] via-[#0b4da2] to-[#2463c5] dark:from-[#0369a1] dark:via-[#0284c7] dark:to-[#38bdf8]'
          }`}
        >
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[1.5px] bg-white/35 pointer-events-none"
          />
          {!isComplete && (
            <div
              aria-hidden="true"
              className="runner-road-stripes absolute top-1/2 -translate-y-1/2 left-0 w-[calc(100%+26px)] h-[2px] pointer-events-none"
            />
          )}
          <div
            aria-hidden="true"
            className="progress-bar-shimmer absolute inset-y-0 left-0 w-1/2 pointer-events-none"
          />
        </div>
      </div>
    </div>
  )
);

/** Isolated timer & ETA display — ticks every 500ms WITHOUT re-rendering the runner animation stage */
interface ElapsedAndEtaProps {
  active: boolean;
  isComplete: boolean;
  runId: number;
  realProgress: number;
  displayProgress: number;
  stageMessage: string;
  isHi: boolean;
}

const ElapsedAndEta: React.FC<ElapsedAndEtaProps> = React.memo(
  ({ active, isComplete, runId, realProgress, displayProgress, stageMessage, isHi }) => {
    const startedAtRef = useRef<number>(Date.now());
    const frozenElapsedRef = useRef<number | null>(null);
    const pctBaselineRef = useRef<{ pct: number; ts: number } | null>(null);
    const itemBaselineRef = useRef<{ current: number; total: number; ts: number } | null>(null);
    const smoothedEtaRef = useRef<number | null>(null);
    const lastSampleTsRef = useRef<number>(Date.now());
    const [nowTs, setNowTs] = useState<number>(() => Date.now());

    useEffect(() => {
      if (!active) return;

      const start = Date.now();
      startedAtRef.current = start;
      frozenElapsedRef.current = null;
      pctBaselineRef.current = null;
      itemBaselineRef.current = null;
      smoothedEtaRef.current = null;
      lastSampleTsRef.current = start;
      setNowTs(start);

      const id = window.setInterval(() => {
        setNowTs(Date.now());
      }, 500);
      return () => window.clearInterval(id);
    }, [active, runId]);

    useEffect(() => {
      if (isComplete && frozenElapsedRef.current === null) {
        frozenElapsedRef.current = Math.max(0, (Date.now() - startedAtRef.current) / 1000);
      }
    }, [isComplete]);

    const parsedItems = useMemo(() => parseItemProgress(stageMessage || ''), [stageMessage]);

    useEffect(() => {
      if (!active) return;
      const ts = Date.now();

      if (parsedItems) {
        const prevBase = itemBaselineRef.current;
        if (!prevBase || prevBase.total !== parsedItems.total || parsedItems.current < prevBase.current) {
          itemBaselineRef.current = { current: parsedItems.current, total: parsedItems.total, ts };
          smoothedEtaRef.current = null;
        } else {
          const doneDelta = parsedItems.current - prevBase.current;
          const dtSec = (ts - prevBase.ts) / 1000;
          if (doneDelta >= 1 && dtSec >= 1.1) {
            const itemsPerSec = doneDelta / dtSec;
            const remainingItems = Math.max(0, parsedItems.total - parsedItems.current);
            if (itemsPerSec > 0) {
              const rawEta = remainingItems / itemsPerSec;
              smoothedEtaRef.current =
                smoothedEtaRef.current === null
                  ? rawEta
                  : smoothedEtaRef.current * 0.72 + rawEta * 0.28;
              lastSampleTsRef.current = ts;
            }
          }
        }
        return;
      }

      // Compute ETA strictly from real engine progress (never from smooth visual creep)
      const pctBase = pctBaselineRef.current;
      if (!pctBase || realProgress < pctBase.pct) {
        pctBaselineRef.current = { pct: realProgress, ts };
        return;
      }

      const pctDelta = realProgress - pctBase.pct;
      const dtSec = (ts - pctBase.ts) / 1000;
      if (pctDelta >= 4 && dtSec >= 1.4 && realProgress < 100) {
        const pctPerSec = pctDelta / dtSec;
        const remainingPct = Math.max(0, 100 - realProgress);
        if (pctPerSec > 0) {
          const rawEta = remainingPct / pctPerSec;
          smoothedEtaRef.current =
            smoothedEtaRef.current === null
              ? rawEta
              : smoothedEtaRef.current * 0.72 + rawEta * 0.28;
          lastSampleTsRef.current = ts;
        }
      }
    }, [active, realProgress, parsedItems]);

    const elapsedSec =
      isComplete && frozenElapsedRef.current !== null
        ? frozenElapsedRef.current
        : Math.max(0, (nowTs - startedAtRef.current) / 1000);

    const etaText = useMemo(() => {
      if (isComplete) {
        return isHi ? 'प्रोसेसिंग पूरी हुई!' : 'Processing complete!';
      }
      if (displayProgress >= 95 || realProgress >= 95) {
        return isHi ? 'लगभग पूरा...' : 'Almost done';
      }
      const baseEta = smoothedEtaRef.current;
      if (baseEta === null || !Number.isFinite(baseEta) || baseEta <= 0) {
        return isHi ? 'प्रोसेस हो रहा है...' : 'Working...';
      }
      const sinceLastSample = Math.max(0, (nowTs - lastSampleTsRef.current) / 1000);
      const liveEta = Math.max(1, baseEta - Math.min(sinceLastSample, baseEta * 0.45));
      return formatEta(liveEta, isHi);
    }, [displayProgress, realProgress, isComplete, isHi, nowTs]);

    return (
      <div className="flex items-center gap-2 text-[#64748b] dark:text-slate-400 font-mono tabular-nums whitespace-nowrap">
        <span className="inline-flex items-center gap-1 text-[#172b4d] dark:text-slate-200 font-semibold">
          <Clock className="w-3.5 h-3.5 text-[#0b5ed7] dark:text-sky-400 shrink-0" aria-hidden="true" />
          <span>{formatElapsed(elapsedSec)}</span>
        </span>
        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
        <span
          className={`font-medium ${
            isComplete ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-[#475569] dark:text-slate-300'
          }`}
        >
          {etaText}
        </span>
      </div>
    );
  }
);

type CardPhase = 'idle' | 'running' | 'finishing' | 'celebrating' | 'fading';

export const ProcessingProgressCard: React.FC<ProcessingProgressCardProps> = ({
  progress,
  stageMessage,
  fileLabel,
  totalBytes,
  fileCount,
  currentLang,
  onCancel,
  cancelLabel,
  active = true,
  completed = false,
  useLiveBus = false,
  className = '',
}) => {
  const isHi = currentLang === 'hi';
  const [livePayload, setLivePayload] = useState<{ progress: number; stageMessage: string } | null>(
    () => (useLiveBus && active ? getLiveProgressSnapshot() : null)
  );

  useEffect(() => {
    if (!useLiveBus || !active) {
      setLivePayload(null);
      return;
    }
    const snap = getLiveProgressSnapshot();
    if (snap.progress > 0 || snap.stageMessage) {
      setLivePayload(snap);
    }
    return subscribeLiveProgress((next) => {
      setLivePayload(next);
    });
  }, [useLiveBus, active]);

  const effectiveProgress = useLiveBus && active && livePayload ? livePayload.progress : progress;
  const effectiveStageMessage =
    useLiveBus && active && livePayload && livePayload.stageMessage
      ? livePayload.stageMessage
      : stageMessage;
  const rawClampedProgress = Math.max(0, Math.min(100, Math.round(effectiveProgress || 0)));

  const [phase, setPhase] = useState<CardPhase>(() => (active ? 'running' : 'idle'));
  const [runId, setRunId] = useState<number>(0);
  const [displayProgress, setDisplayProgress] = useState<number>(() =>
    active ? Math.max(4, Math.min(12, rawClampedProgress || 4)) : 0
  );
  const [hurdleState, setHurdleState] = useState<{ active: boolean; key: number }>({
    active: false,
    key: 0,
  });

  const phaseRef = useRef<CardPhase>(phase);
  phaseRef.current = phase;

  const wasActiveRef = useRef<boolean>(active);
  const targetPctRef = useRef<number>(rawClampedProgress);
  const hasLivePageCountRef = useRef<boolean>(false);
  const visualPctRef = useRef<number>(active ? Math.max(4, Math.min(12, rawClampedProgress || 4)) : 0);
  const lastIntPctRef = useRef<number>(Math.round(visualPctRef.current));
  const lastHurdleBucketRef = useRef<number>(0);
  const lastHurdleTsRef = useRef<number>(0);

  const carrierRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const celebrateTimerRef = useRef<number | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const hurdleEndTimerRef = useRef<number | null>(null);

  const applyGpuPosition = (pct: number) => {
    const safe = Math.max(0, Math.min(100, pct));
    // Keep the runner's feet planted right on the blue paved highway tip from 0% to 100%
    const fillPct = safe >= 99.9 ? 100 : 6 + safe * 0.94;
    if (carrierRef.current) {
      carrierRef.current.style.transform = `translate3d(${safe}%, 0, 0)`;
    }
    if (fillRef.current) {
      fillRef.current.style.transform = `translate3d(${fillPct - 100}%, 0, 0)`;
    }
    if (progressBarRef.current) {
      progressBarRef.current.setAttribute('aria-valuenow', String(Math.round(safe)));
    }
  };

  const clearAllTimers = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (celebrateTimerRef.current !== null) {
      window.clearTimeout(celebrateTimerRef.current);
      celebrateTimerRef.current = null;
    }
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    if (hurdleEndTimerRef.current !== null) {
      window.clearTimeout(hurdleEndTimerRef.current);
      hurdleEndTimerRef.current = null;
    }
  };

  // Sync incoming real target progress without causing teleportation
  useEffect(() => {
    targetPctRef.current = rawClampedProgress;
    const parsed = parsePageProgressDetails(effectiveStageMessage || '');
    hasLivePageCountRef.current = Boolean(
      parsed && typeof parsed.currentPage === 'number' && typeof parsed.totalPages === 'number' && parsed.totalPages >= 10
    );
  }, [rawClampedProgress, effectiveStageMessage]);

  // Lifecycle state transitions: idle -> running -> finishing (smooth sprint to 100%) -> celebrating -> fading -> idle
  useEffect(() => {
    if (active) {
      const isFreshStart = !wasActiveRef.current || phaseRef.current !== 'running';
      wasActiveRef.current = true;
      if (isFreshStart) {
        clearAllTimers();
        const startPct = Math.max(4, Math.min(12, rawClampedProgress || 4));
        visualPctRef.current = startPct;
        lastIntPctRef.current = Math.round(startPct);
        lastHurdleBucketRef.current = Math.floor(startPct / 12);
        lastHurdleTsRef.current = performance.now();
        setRunId((n) => n + 1);
        setDisplayProgress(Math.round(startPct));
        setHurdleState((prev) => (prev.active ? { active: false, key: prev.key } : prev));
        setPhase('running');
      }
      return;
    }

    if (wasActiveRef.current && completed) {
      wasActiveRef.current = false;
      setPhase('finishing');
      return;
    }

    // If cancelled or reset while idle/running/celebrating/fading, cleanly unmount immediately
    if (!completed || phaseRef.current === 'running') {
      wasActiveRef.current = false;
      clearAllTimers();
      setHurdleState((prev) => (prev.active ? { active: false, key: prev.key } : prev));
      setPhase('idle');
    }
  }, [active, completed]);

  // Paint exact initial GPU transform synchronously before browser paints first frame (zero 0% flash!)
  useLayoutEffect(() => {
    if (phase === 'idle') return;
    if (phase === 'celebrating' || phase === 'fading') {
      visualPctRef.current = 100;
      applyGpuPosition(100);
    } else {
      applyGpuPosition(visualPctRef.current);
    }
  }, [phase, runId]);

  // Unified 60fps RAF smooth runner engine (zero React style fight, realistic pacing, smooth finish sprint)
  useEffect(() => {
    if (phase !== 'running' && phase !== 'finishing') {
      if (phase === 'celebrating' || phase === 'fading') {
        visualPctRef.current = 100;
        applyGpuPosition(100);
        if (lastIntPctRef.current !== 100) {
          lastIntPctRef.current = 100;
          setDisplayProgress(100);
        }
        if (hurdleEndTimerRef.current !== null) {
          window.clearTimeout(hurdleEndTimerRef.current);
          hurdleEndTimerRef.current = null;
        }
        setHurdleState((prev) => (prev.active ? { active: false, key: prev.key } : prev));
      }
      return;
    }

    let lastTs = performance.now();
    let cancelled = false;

    applyGpuPosition(visualPctRef.current);

    const tick = (now: number) => {
      if (cancelled) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      let v = visualPctRef.current;

      if (phase === 'running') {
        const rawTarget = Math.max(4, Math.min(97, targetPctRef.current));
        const livePageCounting = hasLivePageCountRef.current;
        if (livePageCounting && v > rawTarget + 6) {
          // Cleanly re-sync if a multi-tier engine handed off (e.g. Tier 1 scan -> Tier 2 page render)
          v = Math.max(rawTarget, v - Math.max(18, (v - rawTarget) * 3.5) * dt);
        } else if (v < rawTarget) {
          // Responsive, velocity-capped glide toward genuine tool progress (never teleports 50% in 1 frame)
          const gap = rawTarget - v;
          const speed = Math.max(9, Math.min(46, gap * 2.5));
          v = Math.min(rawTarget, v + speed * dt);
        } else if (v < 94) {
          // When real Page X / Y counting is active, stay tightly locked (+1.5% max) to honest page progress;
          // otherwise use modest keep-alive anticipation glide for opaque single-step tools.
          const buffer = livePageCounting
            ? 1.5
            : Math.min(16, Math.max(8, (94 - rawTarget) * 0.22));
          const softCap = Math.min(94, rawTarget + buffer);
          if (v < softCap) {
            const creepSpeed = Math.max(0.22, Math.min(1.35, (softCap - v) * 0.12));
            v = Math.min(softCap, v + creepSpeed * dt);
          }
        }

        visualPctRef.current = v;
        applyGpuPosition(v);

        const intV = Math.min(99, Math.round(v));
        if (intV !== lastIntPctRef.current) {
          lastIntPctRef.current = intV;
          setDisplayProgress(intV);
        }

        // Cooldown-guarded hurdle jump every ~14% milestone (never overlaps or glitches)
        const bucket = Math.floor(v / 14);
        if (
          bucket > lastHurdleBucketRef.current &&
          v >= 14 &&
          v < 86 &&
          hurdleEndTimerRef.current === null &&
          now - lastHurdleTsRef.current >= 1950
        ) {
          lastHurdleBucketRef.current = bucket;
          lastHurdleTsRef.current = now;
          setHurdleState((prev) => ({ active: true, key: prev.key + 1 }));
          hurdleEndTimerRef.current = window.setTimeout(() => {
            hurdleEndTimerRef.current = null;
            setHurdleState((prev) => (prev.active ? { active: false, key: prev.key } : prev));
          }, 1360);
        }

        rafRef.current = window.requestAnimationFrame(tick);
      } else if (phase === 'finishing') {
        // Smooth sprint to the 100% checkered finish flag over ~0.35s-0.55s
        const gap = Math.max(0, 100 - v);
        const sprintSpeed = Math.max(68, gap * 4.4);
        v = Math.min(100, v + sprintSpeed * dt);
        visualPctRef.current = v;
        applyGpuPosition(v);

        const intV = Math.round(v);
        if (intV !== lastIntPctRef.current) {
          lastIntPctRef.current = intV;
          setDisplayProgress(intV);
        }

        if (v >= 99.6) {
          visualPctRef.current = 100;
          applyGpuPosition(100);
          lastIntPctRef.current = 100;
          setDisplayProgress(100);
          rafRef.current = null;
          setPhase('celebrating');
          return;
        }

        rafRef.current = window.requestAnimationFrame(tick);
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [phase]);

  // Separate celebration & fade-out timers so transitioning celebrating -> fading NEVER cancels fade-out unmount!
  useEffect(() => {
    if (phase === 'celebrating') {
      celebrateTimerRef.current = window.setTimeout(() => {
        celebrateTimerRef.current = null;
        setPhase('fading');
      }, 1650);

      return () => {
        if (celebrateTimerRef.current !== null) {
          window.clearTimeout(celebrateTimerRef.current);
          celebrateTimerRef.current = null;
        }
      };
    }

    if (phase === 'fading') {
      fadeTimerRef.current = window.setTimeout(() => {
        fadeTimerRef.current = null;
        setPhase('idle');
      }, 340);

      return () => {
        if (fadeTimerRef.current !== null) {
          window.clearTimeout(fadeTimerRef.current);
          fadeTimerRef.current = null;
        }
      };
    }
  }, [phase]);

  useEffect(() => {
    return () => {
      clearAllTimers();
    };
  }, []);

  const isVisible = phase !== 'idle';
  const isComplete = phase === 'celebrating' || phase === 'fading';
  const isFinishingOrActive = phase === 'running' || phase === 'finishing';

  const activeStageIndex = isComplete
    ? 3
    : displayProgress < 20
    ? 0
    : displayProgress < 90
    ? 1
    : 2;
  const steps = isHi
    ? ['1. लोड', '2. प्रोसेस', '3. तैयार']
    : currentLang === 'id'
    ? ['1. Muat', '2. Proses', '3. Selesai']
    : ['1. Load', '2. Process', '3. Finalize'];

  const fileSummary = useMemo(() => {
    const parts: string[] = [];
    if (fileLabel && fileLabel.trim()) {
      parts.push(fileLabel.trim());
    } else if (typeof fileCount === 'number' && fileCount > 0) {
      parts.push(
        fileCount === 1
          ? isHi ? '1 फ़ाइल' : '1 file'
          : isHi ? `${fileCount} फ़ाइलें` : `${fileCount} files`
      );
    }
    if (typeof totalBytes === 'number' && totalBytes > 0) {
      parts.push(formatBytes(totalBytes));
    }
    return parts.join(' · ');
  }, [fileLabel, fileCount, totalBytes, isHi]);

  const pageProgressInfo = useMemo(
    () => (isComplete ? null : parsePageProgressDetails(effectiveStageMessage || '')),
    [effectiveStageMessage, isComplete]
  );

  const localizedStageMessage = useMemo(() => {
    const raw = (effectiveStageMessage || '').trim();
    if (!raw || currentLang === 'en') return raw;
    return translateUiPhrase(raw, currentLang);
  }, [effectiveStageMessage, currentLang]);

  const isEngineDownloadStage = useMemo(() => {
    if (isComplete || phase !== 'running') return false;
    const raw = `${effectiveStageMessage || ''} ${localizedStageMessage}`;
    return /downloading.*(?:model|language pack|pack|cutout)|loading ocr engine core|initializing (?:neural|ocr|.*ocr) engine|कटआउट मॉडल|भाषा पैक|इंजन कोर|मॉडल डाउनलोड|model potongan|paket bahasa|mesin ocr|descargando|freistellungsmodell|sprachpaket|téléchargement|baixando|загрузка|تحميل|正在下载|モデル|言語/i.test(
      raw
    );
  }, [effectiveStageMessage, localizedStageMessage, isComplete, phase]);

  const engineDownloadHintText = useMemo(() => {
    const hints: Partial<Record<SupportedLanguage, string>> = {
      en: 'First-time AI/OCR engine setup — your browser saves it so future runs start right away.',
      hi: 'पहली बार AI/OCR इंजन डाउनलोड हो रहा है — आपका ब्राउज़र इसे सहेज लेगा ताकि अगली बार यह तुरंत चले।',
      id: 'Unduhan mesin AI/OCR pertama kali — browser menyimpannya agar penggunaan berikutnya langsung cepat.',
      es: 'Descarga inicial del motor IA/OCR — el navegador lo guarda para usos futuros.',
      pt: 'Download inicial do motor IA/OCR — o navegador salva para uso instantâneo depois.',
      de: 'Erstmaliges Laden der KI/OCR-Engine — der Browser speichert sie für spätere Starts.',
      fr: 'Téléchargement initial du moteur IA/OCR — votre navigateur le mémorise ensuite.',
      ru: 'Первая загрузка движка ИИ/OCR — браузер сохранит его для мгновенного запуска далее.',
      ar: 'التنزيل الأول لمحرك الذكاء الاصطناعي/OCR — سيحفظه متصفحك للاستخدام الفوري لاحقاً.',
      zh: '首次加载 AI/OCR 引擎 — 浏览器将自动缓存，后续使用可秒速启动。',
      ja: 'AI/OCRエンジンの初回ダウンロード中 — 次回からはブラウザに保存され高速に起動します。',
    };
    return hints[currentLang] || hints.en!;
  }, [currentLang]);

  if (!isVisible) {
    return null;
  }

  const displayStage = isComplete
    ? isHi
      ? 'प्रोसेसिंग पूरी हुई! फ़ाइल डाउनलोड के लिए तैयार है।'
      : currentLang === 'id'
      ? 'Proses selesai! File Anda siap diunduh.'
      : 'Processing complete! Your file is ready.'
    : phase === 'finishing'
    ? isHi
      ? 'आउटपुट तैयार हो रहा है...'
      : currentLang === 'id'
      ? 'Menyiapkan hasil akhir...'
      : 'Finalizing output...'
    : localizedStageMessage ||
      (isHi ? 'फ़ाइल प्रोसेस हो रही है...' : currentLang === 'id' ? 'Memproses dokumen...' : 'Processing document...');

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-2xl bg-white dark:bg-[#091830] border shadow-sm space-y-3.5 transition-[opacity,transform,border-color] duration-200 ease-out overflow-hidden [contain:layout_style_paint] ${
        isComplete
          ? 'border-emerald-200/90 dark:border-emerald-500/30'
          : 'border-slate-200/90 dark:border-sky-400/20'
      } ${
        phase === 'fading'
          ? 'h-0 !py-0 !my-0 !mt-0 !mb-0 border-transparent opacity-0 -translate-y-1 pointer-events-none'
          : `p-4 sm:p-5 opacity-100 translate-y-0 ${className}`
      }`}
    >
      {/* Top Row: Icon + Stage/File Context on left, Bold % + Cancel on right */}
      <div className="flex items-start sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
          <div
            aria-hidden="true"
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 sm:mt-0 transition-colors ${
              isComplete
                ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-[#eff5ff] dark:bg-sky-500/15 text-[#0b5ed7] dark:text-sky-300'
            }`}
          >
            {isComplete ? (
              <Check className="w-4.5 h-4.5 stroke-[2.5]" />
            ) : (
              <Loader2 className="w-4.5 h-4.5 animate-spin" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p
              title={displayStage}
              className="text-[13px] sm:text-[15px] font-bold text-[#172b4d] dark:text-white leading-snug line-clamp-2 sm:truncate"
            >
              {displayStage}
            </p>
            {fileSummary && (
              <p className="mt-0.5 text-xs text-[#64748b] dark:text-slate-400 truncate tabular-nums">
                {fileSummary}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
          <span
            className={`text-xl sm:text-2xl font-extrabold font-mono tabular-nums tracking-tight leading-none transition-colors ${
              isComplete
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-[#072a66] dark:text-sky-300'
            }`}
          >
            {displayProgress}%
          </span>

          {onCancel && phase === 'running' && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 active:scale-[0.98] dark:bg-rose-950/60 dark:hover:bg-rose-900/70 text-rose-700 dark:text-rose-300 border border-rose-200/90 dark:border-rose-500/35 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
            >
              <X className="w-3.5 h-3.5 shrink-0" />
              <span>{cancelLabel || (isHi ? 'रद्द करें' : translateUiPhrase('Cancel', currentLang))}</span>
            </button>
          )}
        </div>
      </div>

      {/* First-Time AI / OCR Engine Download Guidance Strip */}
      {isEngineDownloadStage && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-blue-50/85 dark:bg-sky-950/45 border border-blue-200/80 dark:border-sky-500/25 text-[11px] sm:text-xs text-[#0b4da2] dark:text-sky-200">
          <DownloadCloud className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="leading-snug">{engineDownloadHintText}</span>
        </div>
      )}

      {/* Live Page-Range & Page-Counting Strip (shows exact active range & real-time page counter) */}
      {pageProgressInfo && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/80 dark:border-sky-400/15 text-xs">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            {pageProgressInfo.rangeStart !== undefined && pageProgressInfo.rangeEnd !== undefined ? (
              <span className="font-semibold text-[#172b4d] dark:text-slate-100 tabular-nums">
                {isHi
                  ? `पेज ${pageProgressInfo.rangeStart.toLocaleString()}–${pageProgressInfo.rangeEnd.toLocaleString()} कंप्रेस हो रहे हैं`
                  : `Compressing Pages ${pageProgressInfo.rangeStart.toLocaleString()}–${pageProgressInfo.rangeEnd.toLocaleString()}`}
              </span>
            ) : (
              <span className="font-semibold text-[#172b4d] dark:text-slate-100">
                {isHi ? 'पेज कंप्रेस हो रहे हैं' : 'Compressing Pages'}
              </span>
            )}
            {pageProgressInfo.partLabel && (
              <span className="text-[11px] font-medium text-[#0b5ed7] dark:text-sky-300 tabular-nums">
                · {pageProgressInfo.partLabel}
              </span>
            )}
          </div>

          {pageProgressInfo.currentPage !== undefined && pageProgressInfo.totalPages !== undefined && (
            <div className="font-mono font-bold text-[#072a66] dark:text-sky-300 tabular-nums whitespace-nowrap">
              {isHi
                ? `पेज ${pageProgressInfo.currentPage.toLocaleString()} / ${pageProgressInfo.totalPages.toLocaleString()}`
                : `Page ${pageProgressInfo.currentPage.toLocaleString()} / ${pageProgressInfo.totalPages.toLocaleString()}`}
            </div>
          )}
        </div>
      )}

      {/* Isolated Pure-GPU Memoized Runner Road Track */}
      <RunnerRoadStage
        carrierRef={carrierRef}
        fillRef={fillRef}
        progressBarRef={progressBarRef}
        ariaLabel={isHi ? 'प्रोसेसिंग प्रगति' : 'Processing progress'}
        isComplete={isComplete}
        isJumping={hurdleState.active && !isComplete}
        hurdleKey={hurdleState.key}
      />

      {/* Bottom Row: 3 Editorial Milestones + Isolated Elapsed Timer & Smart ETA */}
      <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 flex-wrap">
          {steps.map((label, idx) => {
            const isDone = idx < activeStageIndex;
            const isCurrent = idx === activeStageIndex;
            return (
              <React.Fragment key={label}>
                <span
                  className={`inline-flex items-center gap-1 whitespace-nowrap ${
                    isDone
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : isCurrent
                      ? 'text-[#072a66] dark:text-sky-300 font-bold'
                      : 'text-slate-400 dark:text-slate-500 font-medium'
                  }`}
                >
                  {isDone && <Check className="w-3 h-3 shrink-0" />}
                  <span>{label}</span>
                </span>
                {idx < steps.length - 1 && (
                  <ChevronRight className="w-3 h-3 text-slate-300 dark:text-slate-600 shrink-0" aria-hidden="true" />
                )}
              </React.Fragment>
            );
          })}
        </div>

        <ElapsedAndEta
          active={isFinishingOrActive}
          isComplete={isComplete}
          runId={runId}
          realProgress={rawClampedProgress}
          displayProgress={displayProgress}
          stageMessage={effectiveStageMessage}
          isHi={isHi}
        />
      </div>
    </div>
  );
};
