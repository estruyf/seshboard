import { useEffect, useRef } from 'react';
import { useEngineConnection } from '../engine/useEngine.ts';
import { useHosts } from './hostsStore.ts';
import { secondaryWindow } from './popoutsStore.ts';
import { usePreferences } from './preferencesStore.ts';
import { restartForSync, useSync } from './syncStore.ts';
import { hostBusy, preferencesFromSync, sortedThemes, syncedPreferences, themesToApply } from './syncView.ts';
import { useThemes } from './themeStore.ts';

/** The imported themes' files (main keeps them; built-in ones come with every Seshboard). */
const importedThemes = () => useThemes.getState().themes.filter((t) => !t.builtIn).map((t) => t.file);

/**
 * Hands this window's preferences and imported themes to the engine, which syncs them. What to sync calls it before
 * it counts, so they show up even when the app opened a moment ago. Never fails.
 */
export function reportAppSettings(client: { call(method: 'sync.setAppSettings', params: { preferences: Record<string, unknown>; themes: ReturnType<typeof sortedThemes> }): Promise<unknown> } | null): Promise<void> {
  if (!client || secondaryWindow) return Promise.resolve();
  return client.call('sync.setAppSettings', { preferences: syncedPreferences({ ...usePreferences.getState().prefs }), themes: sortedThemes(importedThemes()) }).then(
    () => {},
    () => {},
  );
}

/**
 * Mirrors device sync into `useSync` (`sync.changed`, `sync.applied`), for Settings › Sync and backup, the sidebar footer, Home
 * and the restart banner. The main window also hands Seshboard's preferences and imported themes to the engine, which
 * syncs them, and applies the ones another device synced (`sync.appSettings`); a session told to restart after its
 * turn restarts once the turn ends.
 */
export function useSyncSync(): void {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const clientRef = useRef(client);
  clientRef.current = client;

  useEffect(() => {
    if (!client) return;
    const store = () => useSync.getState();
    const offs = [client.on('sync.changed', (status) => store().setStatus(status)), client.on('sync.applied', (summary) => store().applied(summary))];
    if (!secondaryWindow) {
      offs.push(
        client.on('sync.appSettings', ({ preferences, themes }) => {
          if (preferences) usePreferences.getState().update(preferencesFromSync(preferences, usePreferences.getState().prefs));
          if (themes) for (const theme of themesToApply(themes, importedThemes())) void window.seshboard?.addTheme(theme.raw, theme.how).catch(() => {});
        }),
      );
    }
    void client.call('sync.status', {}).then(
      (status) => store().setStatus(status),
      (error: Error) => store().setError(error.message),
    );
    return () => offs.forEach((off) => off());
  }, [client]);

  // Preferences and themes as they are here, a moment after a change (the engine passes on a change only). Also while
  // sync is off, so What to sync counts them before the first sync.
  useEffect(() => {
    if (!client || secondaryWindow) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const report = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void reportAppSettings(client);
      }, 1_000);
    };
    report();
    const offs = [usePreferences.subscribe((s, before) => s.prefs !== before.prefs && report()), useThemes.subscribe((s, before) => s.themes !== before.themes && report()), useSync.subscribe((s, before) => (s.status?.state === 'off') !== (before.status?.state === 'off') && report())];
    return () => {
      clearTimeout(timer);
      offs.forEach((off) => off());
    };
  }, [client]);

  // Restart after this turn: once the session's turn is over.
  useEffect(() => {
    if (secondaryWindow) return;
    return useHosts.subscribe((state) => {
      for (const sessionId of useSync.getState().afterTurn) {
        const host = state.hosts.get(sessionId);
        if (!host || hostBusy(host)) continue;
        useSync.getState().setAfterTurn(sessionId, false);
        void restartForSync(clientRef.current, sessionId);
      }
    });
  }, []);
}
