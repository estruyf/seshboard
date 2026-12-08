import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Simulator } from '@seshboard/protocol/client';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSimulatorChrome } from '../../state/simulatorFrameStore.ts';
import { frameLayout, turnedSize } from './deviceFrame.ts';
import type { Size } from './screenPoint.ts';

/**
 * The device's bezel around whatever shows its screen (picture or video). It fills the space it is given and puts
 * `children` over the screen's hole, which clips them to the screen's rounded corners. `turns` shows the device turned
 * as a whole, bezel and screen: the screen maps its pointer back with `uprightPoint`. `bare` (a picture on its side)
 * leaves the upright bezel out. With no bezel (Android, no SimDeck, still loading, a failure) or the setting off,
 * `children` fill the space. The same elements either way, so a change does not remount them. See docs/simulator.md.
 */
export function DeviceFrame({ simulator, turns, bare, children }: { simulator: Pick<Simulator, 'id' | 'platform'>; turns: number; bare: boolean; children: ReactNode }) {
  const on = usePreferences((s) => s.prefs.simulatorFrame);
  const found = useSimulatorChrome(simulator, on);
  const chrome = bare ? null : found;
  const hostRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const measure = () => setSize((s) => (s.width === host.clientWidth && s.height === host.clientHeight ? s : { width: host.clientWidth, height: host.clientHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  // The device is laid out upright in a box of the turned space, and that box is turned around its middle.
  const inner = turnedSize(size, turns);
  const layout = chrome ? frameLayout(inner, chrome) : null;
  const px = (n: number) => `${n}px`;
  return (
    <div ref={hostRef} className="relative size-full min-h-0 min-w-0" data-simulator-frame={layout ? 'on' : undefined} data-simulator-turns={turns}>
      <div
        className="absolute"
        style={{ left: px((size.width - inner.width) / 2), top: px((size.height - inner.height) / 2), width: px(inner.width), height: px(inner.height), transform: turns ? `rotate(${turns * 90}deg)` : undefined }}
      >
        {layout && chrome && (
          <img
            src={`data:image/png;base64,${chrome.png}`}
            alt=""
            draggable={false}
            className="pointer-events-none absolute max-w-none select-none"
            style={{ left: px(layout.bezel.x), top: px(layout.bezel.y), width: px(layout.bezel.width), height: px(layout.bezel.height) }}
            data-simulator-bezel
          />
        )}
        {/* The focus ring of the box inside is drawn inward, or the clipping below would cut it off. */}
        <div
          className={layout ? 'absolute overflow-hidden [&>*:focus-visible]:ring-inset' : 'size-full'}
          style={layout ? { left: px(layout.screen.x), top: px(layout.screen.y), width: px(layout.screen.width), height: px(layout.screen.height), borderRadius: px(layout.screen.radius) } : undefined}
          data-simulator-frame-screen={layout ? '' : undefined}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
