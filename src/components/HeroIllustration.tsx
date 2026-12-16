import React, { useEffect, useRef } from 'react';
import silverLaptopPdfWebp from '../assets/images/hero_laptop_silver_transparent.webp';

// Keep a decoded bitmap reference warm in module scope so aggressive scroll GPU-tile eviction
// never forces a 1-1.5s blank re-decode when the user scrolls rapidly back to the top.
let pinnedLaptopImage: HTMLImageElement | null = null;
function warmAndPinLaptopBitmap(): void {
  if (typeof window === 'undefined' || pinnedLaptopImage) return;
  const img = new Image();
  img.decoding = 'sync';
  img.src = silverLaptopPdfWebp;
  pinnedLaptopImage = img;
  if (typeof img.decode === 'function') {
    img.decode().catch(() => {});
  }
}
warmAndPinLaptopBitmap();

interface OrbitIconItem {
  id: string;
  label: string;
  initialAngleDeg: number;
  faceGradient: string;
  sideColor: string;
  backEdgeColor: string;
  glowColor: string;
  renderGlyph: () => React.ReactNode;
}

const ORBIT_ICONS: OrbitIconItem[] = [
  {
    id: 'word',
    label: 'Word',
    initialAngleDeg: 225,
    faceGradient: 'linear-gradient(145deg, #60a5fa 0%, #2563eb 55%, #1d4ed8 100%)',
    sideColor: '#1e3a8a',
    backEdgeColor: '#172554',
    glowColor: 'rgba(59, 130, 246, 0.6)',
    renderGlyph: () => (
      <svg viewBox="0 0 36 36" className="w-5 h-5 sm:w-6 sm:h-6 xl:w-8 xl:h-8">
        <rect x="6" y="6" width="24" height="24" rx="5" fill="#ffffff" fillOpacity="0.18" />
        <path
          d="M9 12.5 L13.2 24.5 L18 15 L22.8 24.5 L27 12.5"
          fill="none"
          stroke="#ffffff"
          strokeWidth="3.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: 'excel',
    label: 'Excel',
    initialAngleDeg: 315,
    faceGradient: 'linear-gradient(145deg, #4ade80 0%, #16a34a 55%, #15803d 100%)',
    sideColor: '#14532d',
    backEdgeColor: '#052e16',
    glowColor: 'rgba(34, 197, 94, 0.6)',
    renderGlyph: () => (
      <svg viewBox="0 0 36 36" className="w-5 h-5 sm:w-6 sm:h-6 xl:w-8 xl:h-8">
        <rect x="19" y="8" width="11" height="20" rx="2.5" fill="#ffffff" fillOpacity="0.28" />
        <line x1="24.5" y1="9" x2="24.5" y2="27" stroke="#ffffff" strokeOpacity="0.5" strokeWidth="1.2" />
        <line x1="19.5" y1="15" x2="29.5" y2="15" stroke="#ffffff" strokeOpacity="0.5" strokeWidth="1.2" />
        <line x1="19.5" y1="21" x2="29.5" y2="21" stroke="#ffffff" strokeOpacity="0.5" strokeWidth="1.2" />
        <rect x="6" y="10" width="16" height="16" rx="3.5" fill="#166534" stroke="#bbf7d0" strokeWidth="1" />
        <path
          d="M10.5 14 L17.5 22 M17.5 14 L10.5 22"
          stroke="#ffffff"
          strokeWidth="2.9"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    id: 'slides',
    label: 'Slides',
    initialAngleDeg: 15,
    faceGradient: 'linear-gradient(145deg, #fb923c 0%, #ea580c 55%, #c2410c 100%)',
    sideColor: '#9a3412',
    backEdgeColor: '#431407',
    glowColor: 'rgba(249, 115, 22, 0.6)',
    renderGlyph: () => (
      <svg viewBox="0 0 36 36" className="w-5 h-5 sm:w-6 sm:h-6 xl:w-8 xl:h-8">
        <rect x="7" y="9" width="22" height="15" rx="3" fill="#ffffff" />
        <circle cx="18" cy="16.5" r="4.8" fill="#ea580c" />
        <path d="M18 16.5 L18 11.7 A4.8 4.8 0 0 1 22.8 16.5 Z" fill="#fdba74" />
        <path
          d="M13 24 L10.5 28.5 M23 24 L25.5 28.5 M18 24 V28"
          stroke="#ffffff"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    id: 'security',
    label: 'Protect',
    initialAngleDeg: 75,
    faceGradient: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 55%, #1e40af 100%)',
    sideColor: '#1e3a8a',
    backEdgeColor: '#172554',
    glowColor: 'rgba(56, 189, 248, 0.65)',
    renderGlyph: () => (
      <svg viewBox="0 0 36 36" className="w-5 h-5 sm:w-6 sm:h-6 xl:w-8 xl:h-8">
        <path
          d="M18 6 L28 10 V17.5 C28 24 18 29.5 18 29.5 C18 29.5 8 24 8 17.5 V10 Z"
          fill="#ffffff"
        />
        <path
          d="M13.8 18 L16.8 21 L22.5 15"
          fill="none"
          stroke="#1d4ed8"
          strokeWidth="2.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: 'edit',
    label: 'Edit PDF',
    initialAngleDeg: 135,
    faceGradient: 'linear-gradient(145deg, #f87171 0%, #dc2626 55%, #991b1b 100%)',
    sideColor: '#7f1d1d',
    backEdgeColor: '#450a0a',
    glowColor: 'rgba(239, 68, 68, 0.6)',
    renderGlyph: () => (
      <svg viewBox="0 0 36 36" className="w-5 h-5 sm:w-6 sm:h-6 xl:w-8 xl:h-8">
        <rect x="8" y="7" width="15" height="21" rx="3" fill="#ffffff" />
        <line x1="11.5" y1="12.5" x2="19.5" y2="12.5" stroke="#dc2626" strokeWidth="2.2" strokeLinecap="round" />
        <line x1="11.5" y1="17" x2="17.5" y2="17" stroke="#f87171" strokeWidth="2" strokeLinecap="round" />
        <line x1="11.5" y1="21.5" x2="16" y2="21.5" stroke="#fca5a5" strokeWidth="2" strokeLinecap="round" />
        <path d="M21 24 L27.5 17.5 L30 20 L23.5 26.5 L20 27.5 Z" fill="#fef08a" stroke="#7f1d1d" strokeWidth="1.2" />
      </svg>
    ),
  },
  {
    id: 'image',
    label: 'Image',
    initialAngleDeg: 185,
    faceGradient: 'linear-gradient(145deg, #67e8f9 0%, #0ea5e9 55%, #0284c7 100%)',
    sideColor: '#075985',
    backEdgeColor: '#082f49',
    glowColor: 'rgba(34, 211, 238, 0.65)',
    renderGlyph: () => (
      <svg viewBox="0 0 36 36" className="w-5 h-5 sm:w-6 sm:h-6 xl:w-8 xl:h-8">
        <rect x="6.5" y="8.5" width="23" height="19" rx="3.5" fill="#ffffff" />
        <circle cx="13" cy="14.5" r="2.3" fill="#0284c7" />
        <path d="M9.5 24.5 L15 17.5 L19.5 22 L22.8 18.5 L27 24.5 Z" fill="#0284c7" />
      </svg>
    ),
  },
];

// Orbital track geometry matching the SVG viewBox (500 x 420)
const SVG_W = 500;
const SVG_H = 420;
const CX = 250;
const CY = 216;
const RX = 212;
const RY = 112;
const TILT_DEG = -11;
const TILT_RAD = (TILT_DEG * Math.PI) / 180;

export const HeroIllustration: React.FC = React.memo(() => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const stageSizeRef = useRef<{ w: number; h: number }>({ w: SVG_W, h: SVG_H });
  const iconRefs = useRef<(HTMLDivElement | null)[]>([]);
  const prevFrontRef = useRef<boolean[]>([]);

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let isVisible = true;
    const startTime = performance.now();
    const angularSpeed = (Math.PI * 2) / 18000; // smooth 18s orbit cycle

    const syncStageSize = () => {
      const stageEl = stageRef.current;
      if (stageEl) {
        stageSizeRef.current.w = stageEl.clientWidth || SVG_W;
        stageSizeRef.current.h = stageEl.clientHeight || SVG_H;
      }
    };
    syncStageSize();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && stageRef.current
        ? new ResizeObserver(syncStageSize)
        : null;
    if (resizeObserver && stageRef.current) {
      resizeObserver.observe(stageRef.current);
    }

    warmAndPinLaptopBitmap();

    const applyOrbitPositions = (now: number) => {
      const stageW = stageSizeRef.current.w;
      const stageH = stageSizeRef.current.h;
      const elapsed = prefersReducedMotion ? 0 : now - startTime;

      ORBIT_ICONS.forEach((item, index) => {
        const el = iconRefs.current[index];
        if (!el) return;

        const theta = (item.initialAngleDeg * Math.PI) / 180 + elapsed * angularSpeed;
        const u = RX * Math.cos(theta);
        const v = RY * Math.sin(theta);

        const x = CX + u * Math.cos(TILT_RAD) - v * Math.sin(TILT_RAD);
        const y = CY + u * Math.sin(TILT_RAD) + v * Math.cos(TILT_RAD);

        const px = (x / SVG_W) * stageW;
        const py = (y / SVG_H) * stageH;

        // 3D depth sorting & dynamic perspective turning on the orbital axis
        const depthSin = Math.sin(theta);
        const depthCos = Math.cos(theta);
        const isFront = depthSin >= -0.05;
        const scale = 0.78 + ((depthSin + 1) / 2) * 0.34;
        const rotateY = -depthCos * 24;
        const rotateX = depthSin * 10 + 10;
        const opacity = 0.88 + ((depthSin + 1) / 2) * 0.12;

        el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -50%) perspective(650px) rotateX(${rotateX.toFixed(1)}deg) rotateY(${rotateY.toFixed(1)}deg) scale(${scale.toFixed(3)})`;
        if (prevFrontRef.current[index] !== isFront) {
          prevFrontRef.current[index] = isFront;
          el.style.zIndex = isFront ? '24' : '6';
        }
        el.style.opacity = opacity.toFixed(2);
      });
    };

    const updatePositions = (now: number) => {
      if (!isVisible || document.hidden) {
        rafId = 0;
        return;
      }

      applyOrbitPositions(now);

      if (!prefersReducedMotion) {
        rafId = requestAnimationFrame(updatePositions);
      }
    };

    // Place all 6 cubes synchronously on mount so frame 0 never flashes at (0, 0)
    applyOrbitPositions(startTime);

    const startLoop = () => {
      if (!rafId && isVisible && !document.hidden) {
        rafId = requestAnimationFrame(updatePositions);
      }
    };

    // Generous 650px rootMargin wakes the 3D orbit BEFORE the Hero scrolls back into view
    const observer =
      typeof IntersectionObserver !== 'undefined' && stageRef.current
        ? new IntersectionObserver(
            (entries) => {
              isVisible = entries[0]?.isIntersecting ?? true;
              if (isVisible) {
                applyOrbitPositions(performance.now());
                startLoop();
              } else if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = 0;
              }
            },
            { rootMargin: '650px 0px 650px 0px', threshold: 0 }
          )
        : null;

    if (observer && stageRef.current) {
      observer.observe(stageRef.current);
    }

    const handleVisibility = () => {
      if (!document.hidden && isVisible) {
        applyOrbitPositions(performance.now());
        startLoop();
      } else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    startLoop();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      observer?.disconnect();
      resizeObserver?.disconnect();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return (
    <div className="relative w-full max-w-[330px] sm:max-w-[440px] lg:max-w-[540px] mx-auto px-3 sm:px-4 select-none flex flex-col">
      {/* Side-placed realistic script callout — spaced safely above the orbiting cubes on mobile & tablet */}
      <div className="w-full flex justify-end pr-1 sm:pr-3 mb-1 sm:mb-0 lg:-mb-2 relative z-30">
        <div className="inline-flex flex-col items-end text-right -rotate-4 transform">
          <div
            style={{ fontFamily: "'Caveat', 'Brush Script MT', cursive" }}
            className="leading-[0.92] drop-shadow-[0_3px_12px_rgba(3,18,46,0.9)]"
          >
            <div className="text-lg sm:text-[24px] font-bold tracking-wide text-blue-50/95">
              One Platform,
            </div>
            <div className="text-xl sm:text-[28px] font-bold tracking-wide bg-gradient-to-r from-cyan-200 via-sky-300 to-cyan-400 bg-clip-text text-transparent">
              Many Possibilities
            </div>
          </div>

          <svg
            viewBox="0 0 170 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className="w-32 sm:w-40 h-5 -mt-0.5 text-cyan-300/80"
          >
            <path
              d="M 16 14 C 62 4, 118 5, 164 12"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <path
              d="M 16 14 L 22 9 M 16 14 L 24 17"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      </div>

      {/* 3D Orbital Stage: Pure Transparent 3D Silver Laptop/PDF + 3D Extruded Cubes on Invisible Orbital Path */}
      <div ref={stageRef} className="hero-stage-locked relative w-full aspect-[500/420]">
        {/* Lightweight GPU-free ambient floor shadow beneath the 3D laptop (replaces slow alpha drop-shadow filter) */}
        <div
          aria-hidden="true"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(2, 12, 34, 0.52) 0%, rgba(2, 12, 34, 0.18) 48%, transparent 74%)',
          }}
          className="pointer-events-none absolute left-1/2 bottom-[11%] -translate-x-1/2 w-[66%] h-[18%] rounded-full z-[10]"
        />

        {/* CENTERPIECE: Pure Transparent 3D Silver Laptop & Floating PDF (pinned GPU layer, sync decode -> zero blank flash) */}
        <div
          style={{ transform: 'translate3d(0, 0, 0)', backfaceVisibility: 'hidden' }}
          className="pointer-events-none relative z-[12] w-full h-full flex items-center justify-center"
        >
          <img
            src={silverLaptopPdfWebp}
            alt="3D Silver Laptop with Floating PDF Document"
            width={760}
            height={633}
            loading="eager"
            decoding="sync"
            fetchPriority="high"
            referrerPolicy="no-referrer"
            draggable={false}
            style={{ transform: 'translate3d(0, 0, 0)', backfaceVisibility: 'hidden' }}
            className="w-[74%] h-[74%] object-contain"
          />
        </div>

        {/* REVOLVING 3D EXTRUDED GLASSMORPHIC CUBE TILES sealed along the invisible orbital axis */}
        {ORBIT_ICONS.map((icon, idx) => (
          <div
            key={icon.id}
            ref={(el) => {
              iconRefs.current[idx] = el;
            }}
            title={icon.label}
            aria-label={icon.label}
            style={{ left: 0, top: 0 }}
            className="cube-3d-stage absolute w-10 h-10 sm:w-12 sm:h-12 xl:w-14 xl:h-14 will-change-transform pointer-events-auto cursor-default"
          >
            {/* Deep Back 3D Extrusion Wall */}
            <div
              aria-hidden="true"
              style={{
                background: icon.backEdgeColor,
                transform: 'translateZ(-10px) translateY(5px)',
                boxShadow: `0 10px 22px rgba(2, 10, 28, 0.55), 0 0 18px ${icon.glowColor}`,
              }}
              className="absolute inset-0 rounded-2xl"
            />

            {/* Mid 3D Beveled Side Thickness Layer */}
            <div
              aria-hidden="true"
              style={{
                background: icon.sideColor,
                transform: 'translateZ(-5px) translateY(2.5px)',
              }}
              className="absolute inset-0 rounded-2xl"
            />

            {/* Main Glossy 3D Front Dome Face */}
            <div
              style={{
                background: icon.faceGradient,
                boxShadow:
                  'inset 0 2px 4px rgba(255,255,255,0.75), inset 0 -4px 8px rgba(0,0,0,0.32)',
              }}
              className="cube-3d-body w-full h-full flex items-center justify-center transition-transform duration-200 hover:scale-110"
            >
              {/* Diagonal glossy crystal reflection */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-2xl bg-gradient-to-br from-white/50 via-white/10 to-transparent"
              />
              {/* Raised 3D Floating Glyph */}
              <div className="cube-3d-glyph relative z-10 flex items-center justify-center">
                {icon.renderGlyph()}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
});
