import { useCallback, useContext, useEffect, useRef, useState, type RefObject } from 'react';
import type { PermissionDecision, RemoteApproval } from '@seshboard/protocol/client';
import { ApprovalBody } from '../session/ApprovalCard.tsx';
import { approvalInput, initialChoices } from '../session/approvalChoices.ts';
import { CardDetails, DenyButton, FeedbackField, useCardShortcuts } from '../session/PermissionCard.tsx';
import { usePermissionDrafts, useRequestField } from '../../state/permissionDraftsStore.ts';
import { SimpleChatContext } from '../simple/SimpleChatContext.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { allTextHere, withLoadedText } from './computerApprovals.ts';
import { DECLINED } from './computerPrompts.ts';

/**
 * Seshboard's approval card of a session on another computer: the local card's body (`ApprovalBody`) and answers. Its
 * long texts come when it opens, and Allow stays off until all of them are here, so nothing is approved unseen. That
 * computer checks the same. Its editor and draft are there, so Open in editor is only said.
 */
export function ComputerApproval({ draftId, what, card, alwaysLabel, computerName, loadText, cardRef, busy, respond, agent }: { /** What its picks and words are kept by (`remoteDraftId`). */ draftId: string; /** The card's own heading, which Simple chat has under Details. */ what: string; card: RemoteApproval; /** What its Always allow covers; null: not offered. */ alwaysLabel: string | null; computerName: string; loadText(block: number): Promise<string>; cardRef: RefObject<HTMLElement | null>; busy: boolean; respond(decision: PermissionDecision): Promise<boolean>; agent: string }) {
  const [loaded, setLoaded] = useState<ReadonlyMap<number, string>>(new Map());
  const [failed, setFailed] = useState(false);
  const simple = useContext(SimpleChatContext) !== null;
  const [ticked, setTicked] = useRequestField<Record<string, boolean>>(draftId, 'ticked', () => Object.fromEntries(card.options.map((o) => [o.key, o.checked])));
  const [picked, setPicked] = useRequestField<Record<string, string>>(draftId, 'picked', () => initialChoices(card));
  const feedback = usePermissionDrafts((s) => s.feedback.get(draftId) ?? '');
  const setFeedback = (text: string) => usePermissionDrafts.getState().setFeedback(draftId, text);
  const latest = useRef(loadText);
  useEffect(() => void (latest.current = loadText));
  // The card of a request never changes: its texts are asked for once, and again with Try again.
  const missing = card.blocks.flatMap((b, i) => (b.text === null ? [i] : [])).join(' ');
  const load = useCallback(() => {
    setFailed(false);
    for (const block of missing.split(' ').filter(Boolean).map(Number)) latest.current(block).then((text) => setLoaded((all) => new Map(all).set(block, text)), () => setFailed(true));
  }, [missing]);
  useEffect(load, [load]);
  const blocks = withLoadedText(card.blocks, loaded);
  const ready = allTextHere(blocks);
  const allow = (always = false) => ready && void respond({ behavior: 'allow', always, updatedInput: approvalInput(ticked, picked) });
  const deny = () => void respond({ behavior: 'deny', message: feedback.trim() || DECLINED, interrupt: false });
  useCardShortcuts(cardRef, 'tool', 0, busy, { allow: () => allow(), deny });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5" data-approval-card={card.kind} data-approval-ready={ready}>
      <CardDetails what={what}>
      {card.description && <p className="text-ui text-muted [overflow-wrap:anywhere]">{card.description}</p>}
      <ApprovalBody card={{ ...card, blocks }} ticked={ticked} onTick={(key, on) => setTicked((t) => ({ ...t, [key]: on }))} picked={picked} onPick={(key, value) => setPicked((p) => ({ ...p, [key]: value }))} />
      </CardDetails>
      {!ready && (
        <Notice
          tone="caution"
          data-approval-incomplete
          actions={
            failed ? (
              <Button size="sm" onClick={load}>
                Try again
              </Button>
            ) : undefined
          }
        >
          {failed ? `Some of the text didn’t arrive from ${computerName}.` : `Loading the rest of the text from ${computerName}…`} {card.allowLabel} works once all of it is here.
        </Notice>
      )}
      {/* Simple chat has the description under Details: what Always allow covers stays in sight. */}
      {simple && alwaysLabel && <p className="text-meta text-muted [overflow-wrap:anywhere]">Always allow: {alwaysLabel}</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="primary" size="lg" shortcut="permission.allow" disabled={busy || !ready} onClick={() => allow()} data-computer-allow>
          {card.allowLabel}
        </Button>
        {alwaysLabel && (
          <Button size="lg" disabled={busy || !ready} onClick={() => allow(true)} data-tooltip={alwaysLabel} data-computer-always-allow>
            Always allow
          </Button>
        )}
        {card.editor && (
          <span className="text-meta text-muted" data-approval-editor-there>
            Open in editor on {computerName}
          </span>
        )}
        <DenyButton label="Deny" busy={busy} onClick={deny} />
      </div>
      <FeedbackField value={feedback} onChange={setFeedback} onSubmit={deny} busy={busy} agent={agent} />
    </div>
  );
}
