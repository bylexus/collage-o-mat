// Background thumbnail job of the editor. Plain class without Angular.

/** Minimum time between the starts of two throttled thumbnail updates. */
export const THUMBNAIL_UPDATE_INTERVAL_MS = 30_000;

/**
 * Largest blob that is sent with `keepalive` (the browser limit is 64 KiB for all pending
 * keepalive requests together); larger blobs use a normal request.
 */
export const THUMBNAIL_KEEPALIVE_MAX_BYTES = 60_000;

/** Options of `ThumbnailUpdater.updateNow`. */
export interface ThumbnailUpdateOptions {
  /**
   * Upload with `keepalive` (the request survives a hidden or closed page) if the blob is not
   * larger than `THUMBNAIL_KEEPALIVE_MAX_BYTES`.
   */
  keepalive?: boolean;
}

/**
 * Functions of the thumbnail job. `render` returns `null` if there is nothing to render (e.g. the
 * collage is not loaded); then the flag stays set. `upload` sends the blob (`keepalive`: see
 * `ThumbnailUpdateOptions`).
 */
export interface ThumbnailUpdaterDeps {
  render: () => Promise<Blob | null>;
  upload: (blob: Blob, keepalive: boolean) => Promise<void>;
  intervalMs?: number;
  now?: () => number;
}

/**
 * Renders and uploads the collage thumbnail in the background. `markChanged()` (after each
 * successful layout save) sets the flag "changed since the last thumbnail"; an update starts when
 * the flag is set and the last update started at least `intervalMs` ago (also while the user keeps
 * editing). Only one update runs at a time; a change during an update is handled by the next
 * throttled update. The flag is cleared only by a successful upload. Errors are only logged
 * (`console.warn`).
 */
export class ThumbnailUpdater {
  private changed = false;
  /** Start time of the last update; `null`: no update in this session (no wait). */
  private lastStart: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private disposed = false;

  private readonly intervalMs: number;
  private readonly now: () => number;

  constructor(private readonly deps: ThumbnailUpdaterDeps) {
    this.intervalMs = deps.intervalMs ?? THUMBNAIL_UPDATE_INTERVAL_MS;
    this.now = deps.now ?? Date.now;
  }

  /** True if the stored thumbnail does not show the last saved change. */
  hasChanges(): boolean {
    return this.changed;
  }

  /** Sets the flag and plans a throttled update. */
  markChanged(): void {
    this.changed = true;
    this.scheduleThrottled();
  }

  /**
   * Updates at once if the flag is set (ignores the interval). Waits for a running update first.
   * Resolves when done; never rejects.
   */
  async updateNow(options: ThumbnailUpdateOptions = {}): Promise<void> {
    this.clearTimer();
    if (this.running) {
      await this.running;
    }
    if (!this.changed) {
      return;
    }
    // Another caller can have started an update while this one waited.
    await (this.running ?? this.start(options.keepalive ?? false));
  }

  /** Stops the timer; no new throttled update starts. A running upload is not cancelled. */
  dispose(): void {
    this.disposed = true;
    this.clearTimer();
  }

  private scheduleThrottled(): void {
    if (this.disposed || this.timer !== null || this.running !== null || !this.changed) {
      return;
    }
    const delay =
      this.lastStart === null ? 0 : Math.max(0, this.lastStart + this.intervalMs - this.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.running === null && this.changed) {
        void this.start(false);
      }
    }, delay);
  }

  private start(keepalive: boolean): Promise<void> {
    this.clearTimer();
    this.running = this.run(keepalive).finally(() => {
      this.running = null;
      this.scheduleThrottled();
    });
    return this.running;
  }

  private async run(keepalive: boolean): Promise<void> {
    this.changed = false;
    this.lastStart = this.now();
    try {
      const blob = await this.deps.render();
      if (blob === null) {
        this.changed = true;
        return;
      }
      await this.deps.upload(blob, keepalive && blob.size <= THUMBNAIL_KEEPALIVE_MAX_BYTES);
    } catch (err) {
      this.changed = true;
      console.warn('Collage thumbnail update failed', err);
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
