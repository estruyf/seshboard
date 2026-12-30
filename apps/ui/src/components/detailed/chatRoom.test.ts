import { describe, expect, it } from 'vitest';
import { CANVAS_MIN, CHAT_MIN, chatRoom, THREAD_MIN } from './chatRoom.ts';

describe('the room for the chat, a thread and its canvas', () => {
  it('shows all three at the widths you gave them when they fit', () => {
    expect(chatRoom({ room: 1500, thread: 480, canvas: 500 })).toEqual({ beside: true, canvas: true, thread: 480, canvasWidth: 500 });
  });

  it('takes the canvas’s extra width first, then the thread’s', () => {
    expect(chatRoom({ room: 1400, thread: 480, canvas: 600 })).toEqual({ beside: true, canvas: true, thread: 480, canvasWidth: 440 });
    expect(chatRoom({ room: CHAT_MIN + THREAD_MIN + CANVAS_MIN, thread: 480, canvas: 600 })).toEqual({ beside: true, canvas: true, thread: THREAD_MIN, canvasWidth: CANVAS_MIN });
  });

  it('gives up the canvas before the thread', () => {
    expect(chatRoom({ room: 1200, thread: 480, canvas: 500 })).toMatchObject({ beside: true, canvas: false, thread: 480 });
    expect(chatRoom({ room: CHAT_MIN + THREAD_MIN, thread: 480, canvas: 500 })).toMatchObject({ beside: true, canvas: false, thread: THREAD_MIN });
  });

  it('puts the thread over the chat when even the two don’t fit', () => {
    expect(chatRoom({ room: CHAT_MIN + THREAD_MIN - 1, thread: 480, canvas: null })).toMatchObject({ beside: false, canvas: false });
  });

  it('keeps the canvas when you asked for it, with the thread in the chat’s place', () => {
    expect(chatRoom({ room: 1000, thread: 480, canvas: 500, wantsCanvas: true })).toMatchObject({ beside: false, canvas: true, canvasWidth: 500 });
    expect(chatRoom({ room: 800, thread: 480, canvas: 500, wantsCanvas: true })).toMatchObject({ beside: false, canvas: false });
  });

  it('shows the canvas beside the chat alone only while the chat keeps its minimum', () => {
    expect(chatRoom({ room: CHAT_MIN + CANVAS_MIN, thread: null, canvas: 500 })).toMatchObject({ canvas: true, canvasWidth: CANVAS_MIN });
    expect(chatRoom({ room: CHAT_MIN + CANVAS_MIN - 1, thread: null, canvas: 500 })).toMatchObject({ canvas: false });
  });

  it('never leaves the chat under its minimum, at any width', () => {
    for (let room = 300; room <= 2000; room += 7) {
      for (const canvas of [null, 300, 420, 900]) {
        for (const thread of [null, THREAD_MIN, 480, 800]) {
          for (const half of [false, true]) {
            const fit = chatRoom({ room, thread, canvas, half });
            const beside = (thread !== null && fit.beside ? fit.thread : 0) + (fit.canvas ? fit.canvasWidth : 0);
            if (beside > 0) expect(room - beside).toBeGreaterThanOrEqual(CHAT_MIN);
            if (thread !== null && fit.beside) expect(fit.thread).toBeGreaterThanOrEqual(THREAD_MIN);
          }
        }
      }
    }
  });

  it('at Half gives the chat and the thread the same width, beside a canvas too', () => {
    expect(chatRoom({ room: 1400, thread: 480, canvas: null, half: true })).toMatchObject({ beside: true, thread: 700 });
    expect(chatRoom({ room: 1600, thread: 480, canvas: 500, half: true })).toEqual({ beside: true, canvas: true, thread: 550, canvasWidth: 500 });
  });

  it('at Half without room for it keeps the chat at its minimum, then puts the thread over it', () => {
    expect(chatRoom({ room: 940, thread: 800, canvas: null, half: true })).toMatchObject({ beside: true, thread: 940 - CHAT_MIN });
    expect(chatRoom({ room: CHAT_MIN + THREAD_MIN - 1, thread: 480, canvas: null, half: true })).toMatchObject({ beside: false });
    expect(chatRoom({ room: 1300, thread: 480, canvas: 600, half: true })).toEqual({ beside: true, canvas: true, thread: THREAD_MIN, canvasWidth: 1300 - CHAT_MIN - THREAD_MIN });
    // The canvas gives way for the thread at its minimum, not for half of what is left.
    expect(chatRoom({ room: 1200, thread: 480, canvas: 500, half: true })).toMatchObject({ canvas: false, thread: 600 });
  });

  it('fits everything until the body is measured', () => {
    expect(chatRoom({ room: null, thread: 480, canvas: 500 })).toEqual({ beside: true, canvas: true, thread: 480, canvasWidth: 500 });
  });
});
