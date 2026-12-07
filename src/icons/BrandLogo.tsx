import React from 'react';
import logo3dWebp from '../assets/images/smart_pdf_logo_3d_transparent.webp';

interface BrandLogoProps {
  size?: number;
  className?: string;
  showText?: boolean;
  subtitle?: string;
  compactHeader?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = React.memo(({
  size = 40,
  className = '',
  showText = false,
  subtitle = 'All PDF Tools in One Place',
  compactHeader = false,
}) => {
  return (
    <div className={`flex items-center gap-2 sm:gap-3 select-none min-w-0 ${className}`}>
      {/* Pure transparent 3D PDF emblem — zero box, zero border, zero outline */}
      <div
        style={{ width: size, height: size, perspective: '600px' }}
        className={`relative flex-shrink-0 flex items-center justify-center transition-transform duration-300 hover:scale-105 ${
          compactHeader ? 'scale-90 sm:scale-100 origin-left' : ''
        }`}
      >
        <img
          src={logo3dWebp}
          alt="Smart PDF Studio 3D Logo"
          width={size}
          height={size}
          decoding="async"
          referrerPolicy="no-referrer"
          style={{
            filter: 'drop-shadow(0 8px 16px rgba(4, 24, 58, 0.55)) drop-shadow(0 2px 6px rgba(56, 189, 248, 0.35))',
            transform: 'rotateY(-6deg) rotateX(4deg)',
          }}
          className="w-full h-full object-contain"
        />
      </div>

      {showText && (
        <div className="flex flex-col text-left min-w-0">
          <span
            className={`font-extrabold tracking-tight leading-none text-white drop-shadow-sm flex items-center gap-1 whitespace-nowrap truncate ${
              compactHeader ? 'text-[15px] sm:text-xl' : 'text-xl'
            }`}
          >
            Smart{' '}
            <span className="text-cyan-400 bg-gradient-to-r from-cyan-300 via-sky-400 to-blue-400 bg-clip-text text-transparent">
              PDF
            </span>{' '}
            Studio
          </span>
          {subtitle && (
            <span
              className={`text-[11px] font-medium text-blue-200/75 tracking-wide mt-1 truncate ${
                compactHeader ? 'hidden xl:block' : ''
              }`}
            >
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
});
