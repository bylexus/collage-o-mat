import { deferred, Deferred } from '../../../testing/helpers';
import { ThumbnailUpdater } from './thumbnail-updater';

const INTERVAL_MS = 30_000;

describe('ThumbnailUpdater', () => {
  const blobOf = (bytes: number) => new Blob([new Uint8Array(bytes)]);
  let render: ReturnType<typeof vi.fn<() => Promise<Blob | null>>>;
  let uploads: { blob: Blob; keepalive: boolean; end: Deferred<void> }[];
  let warn: ReturnType<typeof vi.spyOn>;
  let updater: ThumbnailUpdater;

  beforeEach(() => {
    vi.useFakeTimers();
    uploads = [];
    render = vi.fn<() => Promise<Blob | null>>(async () => blobOf(10));
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    updater = new ThumbnailUpdater({
      render,
      upload: (blob, keepalive) => {
        const end = deferred();
        uploads.push({ blob, keepalive, end });
        return end.promise;
      },
    });
  });

  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  /** Ends the last upload. */
  async function endUpload(error?: Error): Promise<void> {
    const { end } = uploads[uploads.length - 1];
    if (error) {
      end.reject(error);
    } else {
      end.resolve();
    }
    await wait(0);
  }

  it('does nothing without a change', async () => {
    await updater.updateNow();
    await wait(INTERVAL_MS * 2);

    expect(render).not.toHaveBeenCalled();
    expect(updater.hasChanges()).toBe(false);
  });

  it('updates at once after the first change', async () => {
    const blob = blobOf(3);
    render.mockResolvedValue(blob);
    updater.markChanged();
    expect(updater.hasChanges()).toBe(true);

    await wait(0);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({ blob, keepalive: false });
    await endUpload();

    expect(updater.hasChanges()).toBe(false);
    await wait(INTERVAL_MS * 2);
    expect(uploads).toHaveLength(1);
  });

  it('starts the next update 30 s after the start of the last one, once for all changes', async () => {
    updater.markChanged();
    await wait(0);
    await endUpload();

    await wait(1000);
    updater.markChanged();
    await wait(10_000);
    updater.markChanged();
    await wait(INTERVAL_MS - 11_001);
    expect(uploads).toHaveLength(1);
    await wait(1);
    expect(uploads).toHaveLength(2);
    await endUpload();

    await wait(INTERVAL_MS * 2);
    expect(uploads).toHaveLength(2);
  });

  it('does not wait if the last update is long ago', async () => {
    updater.markChanged();
    await wait(0);
    await endUpload();
    await wait(INTERVAL_MS);

    updater.markChanged();
    await wait(0);

    expect(uploads).toHaveLength(2);
  });

  it('runs one update at a time; a change during it is for the next one', async () => {
    updater.markChanged();
    await wait(0);
    updater.markChanged();
    await wait(INTERVAL_MS * 3);
    expect(render).toHaveBeenCalledTimes(1);

    // The interval is over, so the next one starts at once.
    await endUpload();
    expect(uploads).toHaveLength(2);
    await endUpload();
    expect(updater.hasChanges()).toBe(false);
  });

  it('keeps the flag after an error, logs it and tries again after the interval', async () => {
    updater.markChanged();
    await wait(0);
    await endUpload(new Error('offline'));

    expect(updater.hasChanges()).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    await wait(INTERVAL_MS - 1);
    expect(uploads).toHaveLength(1);
    await wait(1);
    expect(uploads).toHaveLength(2);
    await endUpload();
    expect(updater.hasChanges()).toBe(false);
  });

  it('keeps the flag if the image cannot be made', async () => {
    render.mockRejectedValueOnce(new Error('no canvas')).mockResolvedValueOnce(null);
    updater.markChanged();

    await updater.updateNow();
    expect(updater.hasChanges()).toBe(true);
    await updater.updateNow();
    expect(updater.hasChanges()).toBe(true);

    expect(render).toHaveBeenCalledTimes(2);
    expect(uploads).toHaveLength(0);
  });

  describe('updateNow', () => {
    it('ignores the interval and resolves after the upload', async () => {
      updater.markChanged();
      await wait(0);
      await endUpload();
      updater.markChanged();

      const done = vi.fn();
      void updater.updateNow().then(done);
      await wait(0);
      expect(uploads).toHaveLength(2);
      expect(done).not.toHaveBeenCalled();
      await endUpload();

      expect(done).toHaveBeenCalled();
      // The planned update of the change is not necessary any more.
      await wait(INTERVAL_MS * 2);
      expect(uploads).toHaveLength(2);
    });

    it('waits for a running update, then shows the change that came during it', async () => {
      updater.markChanged();
      await wait(0);
      updater.markChanged();
      const done = vi.fn();
      void updater.updateNow().then(done);
      await wait(0);
      expect(uploads).toHaveLength(1);

      await endUpload();
      expect(uploads).toHaveLength(2);
      expect(done).not.toHaveBeenCalled();
      await endUpload();

      expect(done).toHaveBeenCalled();
      expect(uploads).toHaveLength(2);
    });

    it('resolves for each waiting caller only after the upload', async () => {
      updater.markChanged();
      await wait(0);
      updater.markChanged();
      const done = [vi.fn(), vi.fn()];
      done.forEach((callback) => void updater.updateNow().then(callback));

      await endUpload();
      expect(uploads).toHaveLength(2);
      expect(done.map(({ mock }) => mock.calls.length)).toEqual([0, 0]);
      await endUpload();

      expect(done.map(({ mock }) => mock.calls.length)).toEqual([1, 1]);
      expect(uploads).toHaveLength(2);
    });

    it('never rejects', async () => {
      updater.markChanged();
      const result = updater.updateNow();
      await wait(0);
      await endUpload(new Error('offline'));

      await expect(result).resolves.toBeUndefined();
    });

    it.each([
      [60_000, true, true],
      [60_001, true, false],
      [10, false, false],
    ])('sends %d bytes, keepalive wanted %s: keepalive %s', async (bytes, wanted, used) => {
      render.mockResolvedValue(blobOf(bytes));
      updater.markChanged();

      void updater.updateNow({ keepalive: wanted });
      await wait(0);

      expect(uploads).toHaveLength(1);
      expect(uploads[0].keepalive).toBe(used);
    });
  });

  it('starts no planned update after dispose', async () => {
    updater.markChanged();
    updater.dispose();
    await wait(INTERVAL_MS * 2);
    updater.markChanged();
    await wait(INTERVAL_MS * 2);

    expect(render).not.toHaveBeenCalled();
  });

  it('ends a running upload, but starts no further one, after dispose', async () => {
    updater.markChanged();
    await wait(0);
    updater.markChanged();
    updater.dispose();
    await endUpload();
    await wait(INTERVAL_MS * 2);

    expect(uploads).toHaveLength(1);
  });
});
