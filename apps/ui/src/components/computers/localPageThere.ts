import { localPreviewUrl } from '@seshboard/protocol/client';
import { toast } from '../../state/toastStore.ts';

/** Says that a localhost link from another computer is a page there, so it won't load here. Other links: nothing. */
export function tellLocalPage(url: string, computerName: string): void {
  if (localPreviewUrl(url) !== null) toast(`This page is on ${computerName}`, { body: 'localhost there isn’t reachable from this computer, so the page won’t load here.' });
}
