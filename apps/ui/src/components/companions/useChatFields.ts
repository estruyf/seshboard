import { useState } from 'react';
import type { ChatStyle, CompanionCanvas, NamedCompanion } from '@seshboard/protocol/client';
import { canvasOptionValue } from './companionCanvasOptions.ts';

const key = (canvas: CompanionCanvas | null): string => (canvas ? canvasOptionValue(canvas) : '');

/**
 * A companion's chat style and canvas as a form holds them: their values, what saving sends, and whether they differ
 * from what is saved. Without a companion: a new one's, Detailed without a canvas. Picking a canvas turns Open it with
 * the chat on.
 */
export function useChatFields(companion: Pick<NamedCompanion, 'chatStyle' | 'canvas' | 'canvasOpen'> | null) {
  const saved = { chatStyle: companion?.chatStyle ?? ('detailed' as ChatStyle), canvas: companion?.canvas ?? null, canvasOpen: companion?.canvasOpen ?? true };
  const [chatStyle, setChatStyle] = useState<ChatStyle>(saved.chatStyle);
  const [canvas, setCanvasValue] = useState<CompanionCanvas | null>(saved.canvas);
  const [canvasOpen, setCanvasOpen] = useState(saved.canvasOpen);
  return {
    chatStyle,
    canvas,
    canvasOpen,
    setChatStyle,
    setCanvasOpen,
    setCanvas: (next: CompanionCanvas | null) => {
      setCanvasValue(next);
      if (next && key(next) !== key(canvas)) setCanvasOpen(true);
    },
    draft: { chatStyle, canvas, canvasOpen },
    changed: chatStyle !== saved.chatStyle || key(canvas) !== key(saved.canvas) || (canvas !== null && canvasOpen !== saved.canvasOpen),
    discard: () => {
      setChatStyle(saved.chatStyle);
      setCanvasValue(saved.canvas);
      setCanvasOpen(saved.canvasOpen);
    },
  };
}
