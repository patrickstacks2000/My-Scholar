import React, { useState } from 'react';
import { MY_SCHOLAR_LOGO_URL } from '../utils/legalDocs';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  variant?: 'light' | 'dark';
  showText?: boolean;
  subtitle?: string;
}

export function BrandLogo({
  size = 'md',
  variant = 'light',
  showText = true,
  subtitle,
}: BrandLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const imgDimensions =
    size === 'lg' ? 'h-12 w-12' : size === 'sm' ? 'h-8 w-8' : 'h-10 w-10';
  const textSize =
    size === 'lg' ? 'text-xl' : size === 'sm' ? 'text-base' : 'text-lg';

  return (
    <div className="inline-flex items-center gap-2.5 min-w-0">
      <div
        className={`${imgDimensions} shrink-0 rounded-lg overflow-hidden border ${
          variant === 'dark'
            ? 'border-white/25 bg-white shadow-xs'
            : 'border-slate-200 bg-white'
        } flex items-center justify-center p-0.5`}
      >
        {!imgFailed ? (
          <img
            src={MY_SCHOLAR_LOGO_URL}
            alt="My Scholar Logo"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-contain"
          />
        ) : (
          <span className="font-display text-xs font-bold tracking-tight text-[#1E3A5F]">
            MS
          </span>
        )}
      </div>

      {showText && (
        <div className="min-w-0">
          <span
            className={`block font-display ${textSize} font-bold tracking-tight whitespace-nowrap ${
              variant === 'dark' ? 'text-white' : 'text-slate-900'
            }`}
          >
            My Scholar
          </span>
          {subtitle && (
            <span
              className={`block text-[11px] truncate ${
                variant === 'dark' ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
