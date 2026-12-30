import { restoreFrom, trashName } from '../../lib/platform.ts';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useCheckoutBranches } from '../../state/checkoutBranchesStore.ts';
import { isActiveHost, useHosts } from '../../state/hostsStore.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { usePaletteBus } from '../../state/paletteBus.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { clearBrowsingData, siteName } from '../../state/browserActions.ts';
import { useBrowserFavorites } from '../../state/browserFavoritesStore.ts';
import { useWebPreview } from '../../state/webPreviewStore.ts';
import { EditFavoriteDialog } from '../webPreview/EditFavoriteDialog.tsx';
import { RenameTabDialog } from '../webPreview/RenameTabDialog.tsx';
import { projectOfTab, useBrowserBookmarks } from '../../state/browserBookmarksStore.ts';
import { BookmarkDialog } from '../webPreview/BookmarkDialog.tsx';
import { DeleteProfileDialog, ResetProfileDialog } from '../webPreview/ResetProfileDialog.tsx';
import { browserProfileName, useBrowserProfiles } from '../../state/browserProfilesStore.ts';
import { bookmarkOf } from '../webPreview/bookmarks.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { CopyForAppDialog } from '../memory/CopyForAppDialog.tsx';
import { CopySectionDialog } from '../memory/CopySectionDialog.tsx';
import { ImportDialog } from '../memory/ImportDialog.tsx';
import { RememberDialog } from '../memory/RememberDialog.tsx';
import { PromptEditor } from '../savedPrompts/PromptEditor.tsx';
import { ShareDialog } from '../memory/ShareDialog.tsx';
import { CleanUpNowDialog } from '../worktrees/CleanUpNowDialog.tsx';
import { RenameProjectDialog } from '../projects/RenameProjectDialog.tsx';
import { GithubStartDialog } from '../github/GithubStartDialog.tsx';
import { RenameSessionDialog } from '../RenameSessionDialog.tsx';
import { TranscriptDiagnosisDialog } from '../transcript/TranscriptDiagnosisDialog.tsx';
import { LinkSessionDialog } from '../orchestrator/AgentLinks.tsx';

const shortTitle = (title: string) => (title.length > 60 ? `${title.slice(0, 59)}…` : title);

/**
 * The dialogs palette commands open (rename, delete, revert all, check transcript, share a memory, copy a section to
 * memory; the Memory tab opens the last two here too). The palette closes before they show,
 * so they live here, always mounted, and open from `usePaletteBus().dialog`.
 */
export function PaletteDialogs() {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const dialog = usePaletteBus((s) => s.dialog);
  const live = useSessions((s) => (dialog?.kind === 'delete-session' ? (s.live.get(dialog.sessionId) ?? null) : null));
  const host = useHosts((s) => (dialog?.kind === 'delete-session' ? s.hosts.get(dialog.sessionId) : undefined));
  const renaming = useWebPreview((s) => (dialog?.kind === 'rename-tab' ? (s.tabs.find((t) => t.id === dialog.tabId) ?? null) : null));
  const editing = useBrowserFavorites((s) => (dialog?.kind === 'edit-favorite' ? (s.favorites.find((f) => f.id === dialog.id) ?? null) : null));
  const bookmarking = useWebPreview((s) => (dialog?.kind === 'bookmark' ? (s.tabs.find((t) => t.id === dialog.tabId) ?? null) : null));
  const bookmarks = useBrowserBookmarks((s) => s.bookmarks);
  const bookmarkHere = bookmarking ? bookmarkOf(bookmarks, bookmarking.url, projectOfTab(bookmarking)) : undefined;
  if (!dialog) return null;
  const close = () => usePaletteBus.getState().closeDialog(dialog);

  switch (dialog.kind) {
    case 'rename-tab':
      return renaming ? <RenameTabDialog tab={renaming} onClose={close} /> : null;
    case 'edit-favorite':
      return editing ? <EditFavoriteDialog favorite={editing} onClose={close} /> : null;
    case 'bookmark':
      return bookmarking && bookmarkHere ? <BookmarkDialog key={bookmarkHere.id} tab={bookmarking} bookmark={bookmarkHere} bookmarks={bookmarks} onClose={close} /> : null;
    case 'clear-browser-data':
      return dialog.origin ? (
        <ConfirmDialog
          title={`Clear data for ${siteName(dialog.origin)}?`}
          danger
          confirmLabel="Clear data"
          body={`Signs you out of ${siteName(dialog.origin)} in Seshboard's browser${dialog.profileId ? `, in the ${browserProfileName(dialog.profileId)} profile` : ''}: its cookies and stored data go. Other sites stay as they are.`}
          data={{ 'data-clear-site-data-dialog': true }}
          onConfirm={() => clearBrowsingData(dialog.origin, dialog.profileId ?? null)}
          onClose={close}
        />
      ) : (
        <ConfirmDialog
          title="Clear all browsing data?"
          danger
          confirmLabel="Clear all data"
          body="Signs you out of every site in Seshboard's browser, in every browser profile: cookies, stored data and the cache go. Your tabs, pins and favourites stay."
          data={{ 'data-clear-browsing-data-dialog': true }}
          onConfirm={() => clearBrowsingData(null, null, useBrowserProfiles.getState().profiles.map((p) => p.id))}
          onClose={close}
        />
      );
    case 'reset-browser-profile':
      return <ResetProfileDialog profileId={dialog.profileId} onClose={close} />;
    case 'delete-browser-profile':
      return <DeleteProfileDialog profileId={dialog.profileId} onClose={close} />;
    case 'rename-session':
      return <RenameSessionDialog sessionId={dialog.sessionId} title={dialog.title} onClose={close} />;
    case 'rename-project':
      return <RenameProjectDialog root={dialog.root} onClose={close} />;
    case 'clean-up-worktrees':
      return <CleanUpNowDialog onClose={close} />;
    case 'github-start':
      return <GithubStartDialog type={dialog.type} root={dialog.root} onClose={close} />;
    case 'prompt-editor':
      return <PromptEditor editing={dialog.editing} text={dialog.text} fromMessage={dialog.fromMessage} root={dialog.root} scope={dialog.scope} onClose={close} />;
    case 'delete-session': {
      const runningHere = isActiveHost(host);
      return (
        <ConfirmDialog
          title={`Delete “${shortTitle(dialog.title)}”?`}
          danger
          confirmLabel={`Move to ${trashName()}`}
          blockedReason={live && !runningHere ? 'This session is open in another Claude Code window. Close it there first.' : null}
          body={
            <>
              The conversation and any subagent transcripts move to the {trashName()}, so you can restore them {restoreFrom()}. Files Claude changed in your project are not touched.
              {runningHere && ' It is running in Seshboard and will be stopped first.'}
            </>
          }
          onConfirm={async () => {
            if (!client) throw new Error('Not connected to the engine');
            await client.call('session.delete', { sessionId: dialog.sessionId });
            useDrafts.getState().removeDraft(dialog.sessionId);
            // Its pane closes and the others take the space; the last one goes back Home, rather than keep a trashed session on screen.
            useSessions.getState().closeSessions([dialog.sessionId]);
          }}
          onClose={close}
        />
      );
    }
    case 'link-session':
      return <LinkSessionDialog sessionId={dialog.sessionId} onClose={close} />;
    case 'transcript-diagnosis':
      return <TranscriptDiagnosisDialog sessionId={dialog.sessionId} title={dialog.title} onClose={close} />;
    case 'share-memory':
      return <ShareDialog key={dialog.memoryPath} root={dialog.root} memoryPath={dialog.memoryPath} name={dialog.name} onClose={close} />;
    case 'copy-section':
      return <CopySectionDialog key={dialog.file} root={dialog.root} file={dialog.file} onClose={close} />;
    case 'memory-import':
      return <ImportDialog source={dialog.source} onClose={close} />;
    case 'memory-copy-app':
      return <CopyForAppDialog onClose={close} />;
    case 'remember':
      return <RememberDialog text={dialog.text} from={dialog.from} sessionId={dialog.sessionId} root={dialog.root} onClose={close} />;
    case 'revert-all':
      return (
        <ConfirmDialog
          title={dialog.paths.length === 1 ? `Revert ${dialog.paths[0]}?` : `Revert ${dialog.paths.length} files?`}
          danger
          confirmLabel="Revert"
          body={<p>{dialog.paths.length === 1 ? 'Its' : 'Their'} uncommitted changes are lost. New files go to the {trashName()}, so you can get them back from there.</p>}
          onConfirm={async () => {
            if (!client) throw new Error('Not connected to the engine');
            await client.call('git.revert', { cwd: dialog.cwd, paths: dialog.paths });
            // The checkout changed under the session view: its Changes panel and git button read it again.
            useCheckoutBranches.getState().switched();
          }}
          onClose={close}
        />
      );
  }
}
