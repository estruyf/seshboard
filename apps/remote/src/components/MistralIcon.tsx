import type { SVGProps } from 'react';

/**
 * Mistral's mark, for Mistral Vibe's sessions, in the text colour (`currentColor`) so it follows the theme. The path is
 * LobeHub's `mistral` icon (lobe-icons, MIT).
 */
export function MistralIcon({ size = 14, ...rest }: { size?: number } & Omit<SVGProps<SVGSVGElement>, 'width' | 'height' | 'viewBox' | 'fill'>) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" fillRule="evenodd" {...rest}>
      <path clipRule="evenodd" d="M3.428 3.4h3.429v3.428h3.429v3.429h-.002 3.431V6.828h3.427V3.4h3.43v13.714H24v3.429H13.714v-3.428h-3.428v-3.429h-3.43v3.428h3.43v3.429H0v-3.429h3.428V3.4zm10.286 13.715h3.428v-3.429h-3.427v3.429z" />
    </svg>
  );
}
