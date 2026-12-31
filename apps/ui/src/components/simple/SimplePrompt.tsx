import { parseCanvasMessage, simplePrompt, type SimpleRow } from '@seshboard/protocol/client';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { messageImageSlots } from '../transcript/imageLayout.ts';
import { Markdown } from '../transcript/Markdown.tsx';
import { promptParts } from '../transcript/promptParts.ts';
import { TranscriptImage } from '../transcript/TranscriptImage.tsx';
import { SimpleBubble } from './SimpleRows.tsx';

/** Your message in its bubble: its pictures and what you wrote, without what Seshboard put around it. */
export function SimplePrompt({ row, item, sessionId }: { row: Extract<SimpleRow<unknown>, { kind: 'bubble' }>; item: Extract<DisplayItem, { kind: 'user' | 'command' }>; sessionId: string }) {
  if (item.kind === 'command') {
    const text = item.args ? `${item.name} ${item.args}` : item.name;
    return (
      <SimpleBubble row={row} text={text}>
        <p className="whitespace-pre-wrap select-text">{text}</p>
      </SimpleBubble>
    );
  }
  // What you entered in a canvas is text, not Markdown (`SimpleBubble` names the canvas over it).
  const canvas = parseCanvasMessage(item.text);
  if (canvas) {
    return (
      <SimpleBubble row={row} text={canvas.text} sent={item.text}>
        <p className="whitespace-pre-wrap select-text">{canvas.text}</p>
      </SimpleBubble>
    );
  }
  const text = promptParts(simplePrompt(item.text) ?? item.text, false).text;
  return (
    <SimpleBubble row={row} text={text} sent={item.text} pictures={item.images.length}>
      {item.images.length > 0 && (
        <div className={`flex flex-wrap gap-1.5 ${text ? 'mb-2' : ''}`} data-prompt-images={item.images.length}>
          {messageImageSlots(item.images.length).map((slot) => {
            const image = item.images[slot.index]!;
            return <TranscriptImage key={image.imageId} sessionId={sessionId} image={image} variant={slot.variant} gallery={item.images} index={slot.index} more={slot.more} />;
          })}
        </div>
      )}
      {text && (
        <div className="[&_p]:whitespace-pre-wrap [&_p:first-child]:mt-0 [&_p:last-child]:mb-0">
          <Markdown text={text} />
        </div>
      )}
    </SimpleBubble>
  );
}
