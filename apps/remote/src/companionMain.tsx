import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { parseRemoteLink } from '@seshboard/protocol/remote-client';
import { CompanionApp } from './components/app/CompanionApp.tsx';
import { AppMessage } from './components/app/parts.tsx';
import { APPS_PATH, slotOf } from './lib/appSite.ts';
import { listenForInstall } from './lib/installPrompt.ts';
import './lib/noTopBlur.ts';
import { registerWorker } from './lib/push.ts';
import { keepPageStill } from './lib/stillPage.ts';
import { takePlace } from './lib/appPlaces.ts';
import { showTextSize } from './lib/themeApply.ts';
import './styles.css';

/*
 * A companion's own app (docs/remote-access.md, A companion as its own app). `/apps/` gives the app in the link a place
 * and goes there; `/apps/<n>/` is that app: its chat, and nothing else of Seshboard.
 */
keepPageStill();
const slot = slotOf(location.pathname);
const root = createRoot(document.getElementById('root')!);

if (slot === null) {
  const link = parseRemoteLink(location.hash);
  const place = link?.kind === 'app' ? takePlace(link.app.id) : null;
  if (place !== null) location.replace(`${APPS_PATH}${place}/${location.hash}`);
  else
    root.render(
      <StrictMode>
        {link?.kind === 'app' ? (
          <AppMessage title="This browser is full">It holds as many apps as it can. Open the link in another browser on this phone.</AppMessage>
        ) : (
          <AppMessage title="This link does not open an app">In Seshboard, choose Use as an app on your phone on a companion, and open the new link.</AppMessage>
        )}
      </StrictMode>,
    );
} else {
  registerWorker();
  listenForInstall();
  showTextSize();
  root.render(
    <StrictMode>
      <CompanionApp slot={slot} />
    </StrictMode>,
  );
}
