/** DevTools' `Input.setInterceptDrags` stays on this long after the button came up: what the page starts late is still caught. */
const LATE_MS = 500;

interface Point {
  x: number;
  y: number;
}

/**
 * Dragging a link, a picture or selected text in a page someone took over from another computer. A page asks the system
 * for such a drag, and here nobody holds the mouse: it would hang, and the page takes no clicks until it ends. So the
 * drag is kept from the system while the button is down, and handed to the page itself.
 */
export class PageDrag {
  private pressed = false;
  /** Counts the presses, so one that is called off doesn't let go of the next. */
  presses = 0;
  /** What the page drags now. */
  private data: object | null = null;
  private at: Point = { x: 0, y: 0 };
  private late?: ReturnType<typeof setTimeout>;

  /** `send` runs a DevTools command on the page, and never rejects. */
  constructor(private readonly send: (method: string, params: object) => Promise<unknown>) {}

  /** The button goes down: before the page hears it. */
  async press(at: Point): Promise<void> {
    clearTimeout(this.late);
    this.pressed = true;
    this.presses++;
    this.at = at;
    await this.send('Input.setInterceptDrags', { enabled: true });
  }

  /** The page starts one (`Input.dragIntercepted`). One it starts after the button came up ends at once. */
  started(data: object): void {
    if (this.pressed) this.data = data;
    void this.event(this.pressed ? 'dragEnter' : 'dragCancel', data);
  }

  /** The pointer moves with the button down. True when the page hears it as part of its drag, and not as a mouse. */
  move(at: Point): boolean {
    this.at = at;
    if (this.data) void this.event('dragOver', this.data);
    return this.data !== null;
  }

  /** The button comes up, which drops what is dragged (without `drop` its drag just ends): before the page hears it. */
  async release(at: Point, drop = true): Promise<void> {
    const { data } = this;
    this.pressed = false;
    this.data = null;
    this.at = at;
    clearTimeout(this.late);
    // On, whoever sits there could not drag anything in the page.
    this.late = setTimeout(() => void this.send('Input.setInterceptDrags', { enabled: false }), LATE_MS);
    if (!data) return;
    if (!drop) return void (await this.event('dragCancel', data));
    await this.event('dragOver', data);
    await this.event('drop', data);
  }

  /** Nobody watches the page any more. */
  end(): void {
    clearTimeout(this.late);
    if (this.data) void this.event('dragCancel', this.data);
    if (this.pressed || this.late) void this.send('Input.setInterceptDrags', { enabled: false });
    this.pressed = false;
    this.data = null;
  }

  private event(type: 'dragEnter' | 'dragOver' | 'drop' | 'dragCancel', data: object): Promise<unknown> {
    return this.send('Input.dispatchDragEvent', { type, ...this.at, data });
  }
}
