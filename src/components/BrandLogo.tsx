import React from 'react';
import brandLogoImg from '../assets/images/brand_gold_logo_1787306713059.jpg';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showText?: boolean;
  subtitle?: string;
  className?: string;
  themeContext?: 'auto' | 'dark' | 'light';
  spinning?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md',
  showText = true,
  subtitle = '🇨🇲 SMM Panel #1 au Cameroun & Leader Panafricain',
  className = '',
  themeContext = 'auto',
  spinning = false,
}) => {
  const sizeMap = {
    sm: { img: 'w-7 h-7 sm:w-8 sm:h-8', text: 'text-lg sm:text-lg', sub: 'text-[9px] sm:text-[10px]' },
    md: { img: 'w-8 h-8 sm:w-10 sm:h-10', text: 'text-xl sm:text-2xl', sub: 'text-[10px] sm:text-[11px]' },
    lg: { img: 'w-10 h-10 sm:w-12 sm:h-12', text: 'text-2xl sm:text-3xl', sub: 'text-[11px] sm:text-xs' },
    xl: { img: 'w-12 h-12 sm:w-16 sm:h-16', text: 'text-3xl sm:text-4xl', sub: 'text-xs sm:text-sm' },
  };

  const { img, text, sub } = sizeMap[size];

  const titleTextColor =
    themeContext === 'dark'
      ? 'text-white'
      : themeContext === 'light'
      ? 'text-slate-900'
      : 'text-slate-900 dark:text-white';

  const subtitleColor =
    themeContext === 'dark'
      ? 'text-slate-400'
      : themeContext === 'light'
      ? 'text-slate-500'
      : 'text-slate-500 dark:text-slate-400';

  return (
    <div className={`flex items-center gap-2.5 sm:gap-3 ${className}`}>
      {/* 3D Golden Monogram Emblem */}
      <div className={`relative shrink-0 group ${spinning ? 'animate-spin' : ''}`}>
        <div className={`absolute -inset-0.5 rounded-2xl bg-gradient-to-tr from-amber-400 via-yellow-500 to-amber-600 ${spinning ? 'opacity-100 blur-sm' : 'opacity-80 blur-xs group-hover:opacity-100'} transition-opacity`}></div>
        <div
          className={`${img} relative rounded-xl overflow-hidden border border-amber-300/80 shadow-md shadow-amber-500/25 bg-slate-950 flex items-center justify-center`}
        >
          <img
            src={brandLogoImg}
            alt="Thiboost NP Logo"
            className="w-full h-full object-cover rounded-xl transform hover:scale-105 transition-transform"
            referrerPolicy="no-referrer"
          />
        </div>
      </div>

      {showText && (
        <div className="leading-tight select-none min-w-0">
          <div className="flex items-center gap-1.5 sm:gap-2 flex-nowrap whitespace-nowrap">
            <span translate="no" className={`notranslate ${text} font-black tracking-tight ${titleTextColor} transition-colors`}>
              Thiboost
            </span>
            <span translate="no" className={`notranslate ${text} font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-amber-400 via-amber-500 to-yellow-400 drop-shadow-xs`}>
              NP
            </span>
            <span className="hidden sm:inline-flex text-[9px] sm:text-[10px] uppercase font-extrabold tracking-wider px-1.5 py-0.5 rounded-md bg-gradient-to-r from-amber-500/20 to-yellow-500/20 text-amber-600 dark:text-amber-300 border border-amber-400/40 shadow-2xs shrink-0">
              OFFICIEL 🇨🇲
            </span>
          </div>
          {subtitle && (
            <p className={`${sub} ${subtitleColor} hidden sm:block font-medium mt-0.5 transition-colors truncate`}>
              {subtitle}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

