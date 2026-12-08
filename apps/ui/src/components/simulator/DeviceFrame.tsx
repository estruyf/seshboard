import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Simulator } from '@seshboard/protocol/client';
import { usePreferences } from '../../state/preferencesStore.ts';
import { useSimulatorChrome, useSimulatorFrame } from '../../state/simulatorFrameStore.ts';
import { frameLayout, orientationOf } from './deviceFrame.ts';
import type { Size } from './screenPoint.ts';

/**
 * The device's bezel around whatever shows its screen (the picture now, the video later). It fills the space it is
 * given and puts `children` over the screen's hole, which clips them to the screen's rounded corners. The children
 * stay upright in an ordinary box, so pointer maths on them needs nothing from the frame; only the bezel picture is
 * turned. With no bezel (Android, no SimDeck, still loading, a failure) or the setting off, `children` fill the space
 * as they would without this component. The same elements either way, so a change does not remount them.
 * See docs/simulator.md.
 */
export function DeviceFrame({ simulator, picture, children }: { simulator: Pick<Simulator, 'id' | 'platform'>; picture: Size | null; children: ReactNode }) {
  const on = usePreferences((s) => s.prefs.simulatorFrame);
  const chrome = useSimulatorChrome(simulator, on);
  const turns = useSimulatorFrame((s) => s.turns.get(simulator.id));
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

  const layout = chrome ? frameLayout(size, chrome, orientationOf(picture, turns)) : null;
  const px = (n: number) => `${n}px`;
  return (
    <div
      ref={hostRef}
      className="relative size-full min-h-0 min-w-0"
      data-simulator-frame={layout ? 'on' : undefined}
      data-simulator-orientation={layout?.orientation}
    >
      {layout && chrome && (
        <img
          src={`data:image/png;base64,${chrome.png}`}
          alt=""
          draggable={false}
          className="pointer-events-none absolute max-w-none select-none"
          style={{ left: px(layout.bezel.x), top: px(layout.bezel.y), width: px(layout.bezel.width), height: px(layout.bezel.height), transform: layout.rotation ? `rotate(${layout.rotation}deg)` : undefined }}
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
  );
}
