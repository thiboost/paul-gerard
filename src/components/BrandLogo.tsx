import React from 'react';
export const BRAND_LOGO_SRC = '/assets/np-gold-logo.png';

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
  subtitle = 'SMM Panel #1 au Cameroun & Leader Panafricain',
  className = '',
  themeContext = 'auto',
  spinning = false,
}) => {
  const sizeMap = {
    sm: { img: 'w-8 h-8 sm:w-9 sm:h-9', text: 'text-base sm:text-lg', sub: 'text-[9px] sm:text-[10px]' },
    md: { img: 'w-9 h-9 sm:w-11 sm:h-11', text: 'text-lg sm:text-xl', sub: 'text-[10px] sm:text-[11px]' },
    lg: { img: 'w-11 h-11 sm:w-14 sm:h-14', text: 'text-xl sm:text-2xl', sub: 'text-[11px] sm:text-xs' },
    xl: { img: 'w-14 h-14 sm:w-20 sm:h-20', text: 'text-2xl sm:text-4xl', sub: 'text-xs sm:text-sm' },
  };

  const { img, text, sub } = sizeMap[size];

  const titleTextColor =
    themeContext === 'dark'
      ? 'text-slate-50'
      : themeContext === 'light'
      ? 'text-slate-900'
      : 'text-slate-900 dark:text-slate-50';

  const subtitleColor =
    themeContext === 'dark'
      ? 'text-slate-400'
      : themeContext === 'light'
      ? 'text-slate-500'
      : 'text-slate-500 dark:text-slate-400';

  return (
    <div className={`flex items-center gap-2.5 sm:gap-3 ${className}`}>
      <div
        className={`${img} relative shrink-0 rounded-full overflow-hidden bg-slate-950 ring-1 ring-amber-500/40 shadow-lg shadow-amber-900/20 ${spinning ? 'animate-spin' : ''}`}
      >
        <img
          src={BRAND_LOGO_SRC}
          alt="Thiboost NP"
          className="w-full h-full object-cover scale-[1.12]"
        />
      </div>

      {showText && (
        <div className="leading-tight select-none min-w-0">
          <div className="flex items-baseline gap-1.5 sm:gap-2 flex-nowrap whitespace-nowrap">
            <span translate="no" className={`notranslate font-display ${text} font-bold ${titleTextColor} transition-colors`}>
              Thiboost
            </span>
            <span translate="no" className={`notranslate font-display ${text} font-black text-gold-foil`}>
              NP
            </span>
            <span className="hidden sm:inline-flex self-center text-[9px] uppercase font-bold tracking-[0.18em] px-1.5 py-0.5 rounded-sm text-amber-700 dark:text-amber-300 border border-amber-500/40 shrink-0">
              Officiel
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
