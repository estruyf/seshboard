import { useEffect, useState } from 'react';
import { isSearchUrl, SEARCH_ENGINES, SEARCH_URL_MAX, type BrowserSearchEngine } from '@seshboard/protocol/client';
import { usePreferences } from '../../state/preferencesStore.ts';
import { Select } from '../ui/Select.tsx';
import { FIELD } from '../ui/fieldStyles.ts';
import { BROWSER_SEARCH_DETAIL } from '../general/visualsCopy.ts';

const OPTIONS: { value: BrowserSearchEngine; label: string }[] = [
  { value: 'off', label: 'Off' },
  ...Object.entries(SEARCH_ENGINES).map(([value, engine]) => ({ value: value as BrowserSearchEngine, label: engine.name })),
  { value: 'custom', label: 'Custom…' },
];

/**
 * Settings › Browser › Search: the engine the address bar searches with, off by default. Custom takes an address with
 * `%s`, saved when it works (on blur or Enter).
 */
export function BrowserSearchSettings() {
  const engine = usePreferences((s) => s.prefs.browserSearch);
  const saved = usePreferences((s) => s.prefs.browserSearchUrl);
  const update = usePreferences((s) => s.update);
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);
  const problem = engine === 'custom' && draft.trim() && !isSearchUrl(draft) ? 'Use an http or https address with %s where the words go.' : null;
  const commit = () => {
    if (draft.trim() !== saved && (!draft.trim() || isSearchUrl(draft))) update({ browserSearchUrl: draft.trim() });
  };

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-4" data-setting-row>
        <span>
          <span className="block text-ui">Search from the address bar</span>
          <span className="block text-meta text-muted">{BROWSER_SEARCH_DETAIL}</span>
        </span>
        <Select<BrowserSearchEngine>
          label="Search engine"
          value={engine}
          onChange={(browserSearch) => update({ browserSearch })}
          options={OPTIONS}
          menuWidth={180}
          className="field h-7 shrink-0 px-2.5 text-ui outline-none"
          dataAttrs={{ 'data-browser-search-setting': true }}
        />
      </div>
      {engine === 'custom' && (
        <label className="grid gap-1">
          <span className="text-meta text-muted">Search address</span>
          <input
            type="url"
            value={draft}
            maxLength={SEARCH_URL_MAX}
            placeholder="https://example.com/search?q=%s"
            spellCheck={false}
            aria-invalid={problem ? true : undefined}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => event.key === 'Enter' && commit()}
            className={`${FIELD} h-7 px-2.5 font-mono text-ui`}
            data-browser-search-url=""
          />
          {problem && <span className="text-meta text-error">{problem}</span>}
          {!problem && !draft.trim() && <span className="text-meta text-muted">The address bar searches once you add an address.</span>}
        </label>
      )}
    </div>
  );
}
