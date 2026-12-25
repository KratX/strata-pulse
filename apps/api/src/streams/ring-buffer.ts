/**
 * Bounded ring buffer for per-client SSE backpressure control.
 * Drops oldest items when full and tracks the exact dropped count
 * so slow consumers receive explicit `event: dropped` notices.
 */
export class BoundedLogBuffer<T> {
  private readonly items: T[] = [];
  private readonly capacity: number;
  private droppedSinceFlush = 0;

  constructor(capacity = 500) {
    this.capacity = capacity;
  }

  push(item: T): void {
    if (this.items.length >= this.capacity) {
      this.items.shift();
      this.droppedSinceFlush += 1;
    }
    this.items.push(item);
  }

  drain(): { items: T[]; dropped: number } {
    const items = this.items.splice(0, this.items.length);
    const dropped = this.droppedSinceFlush;
    this.droppedSinceFlush = 0;
    return { items, dropped };
  }

  get size(): number {
    return this.items.length;
  }
}
