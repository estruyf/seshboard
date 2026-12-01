import type { SVGProps } from 'react';

/**
 * Mistral Vibe's mark: a "V" letterform, drawn for Seshboard (not Mistral's own artwork), in the text colour
 * (`currentColor`) so it follows the theme.
 */
export function VibeIcon({ size = 14, ...rest }: { size?: number } & Omit<SVGProps<SVGSVGElement>, 'width' | 'height' | 'viewBox' | 'fill'>) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" {...rest}>
      <path d="M3.6 3.5h3.6L12 15.1 16.8 3.5h3.6l-6.6 15.6c-.6 1.4-2.4 1.4-3 0L3.6 3.5z" />
      <circle cx="12" cy="21.2" r="1.4" />
    </svg>
  );
}
