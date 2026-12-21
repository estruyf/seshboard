import { resolveRelative } from '../filePreview/resolveRelative.ts';
import { isLocalImage, isRelativeImage } from './fileRefs.ts';

/**
 * Where an image in a reply (`![chart](…)`) is: on the web, in a file on this computer, or nowhere the app looks (a
 * share, any other protocol). A relative path is read from `folder`, the session's.
 */
export function replyImageAddress(src: string | undefined, folder: string | null): { web: string } | { path: string } | null {
  if (!src) return null;
  if (/^https?:\/\//i.test(src)) return { web: src };
  const path = isLocalImage(src) ? resolveRelative(src, '/') : folder && isRelativeImage(src) ? resolveRelative(src, folder) : null;
  return path ? { path } : null;
}
