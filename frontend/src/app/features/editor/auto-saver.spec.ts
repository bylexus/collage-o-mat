import { deferred, Deferred } from '../../../testing/helpers';
import { AutoSaver } from './auto-saver';

const DELAY_MS = 1000;

describe('AutoSaver', () => {
  /** The started saves; the test ends each of them. */
  let saves: Deferred<void>[];
  let onError: ReturnType<typeof vi.fn<(err: unknown) => void>>;
  let saver: AutoSaver;

  beforeEach(() => {
    vi.useFakeTimers();
    saves = [];
    onError = vi.fn<(err: unknown) => void>();
    saver = new AutoSaver(() => {
      const save = deferred();
      saves.push(save);
      return save.promise;
    }, onError);
  });

  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  /** Ends the save with this number (from 0) and lets the callbacks run. */
  async function finish(number: number, error?: unknown): Promise<void> {
    if (error === undefined) {
      saves[number].resolve();
    } else {
      saves[number].reject(error);
    }
    await wait(0);
  }

  it('saves nothing without a change', async () => {
    expect(saver.status()).toBe('saved');
    await saver.flush();
    await wait(DELAY_MS * 5);

    expect(saves).toHaveLength(0);
    expect(saver.status()).toBe('saved');
  });

  it('saves once after the delay that follows the last change', async () => {
    saver.schedule();
    expect(saver.status()).toBe('pending');
    await wait(DELAY_MS - 1);
    saver.schedule();
    await wait(DELAY_MS - 1);
    expect(saves).toHaveLength(0);

    await wait(1);
    expect(saves).toHaveLength(1);
    expect(saver.status()).toBe('saving');

    await finish(0);
    expect(saver.status()).toBe('saved');
    await wait(DELAY_MS * 5);
    expect(saves).toHaveLength(1);
  });

  it('saves changes that come during a save once more, after the running save', async () => {
    saver.schedule();
    await wait(DELAY_MS);
    saver.schedule();
    await wait(10);
    saver.schedule();
    await wait(DELAY_MS * 3);
    // Never two saves at once.
    expect(saves).toHaveLength(1);
    expect(saver.status()).toBe('saving');

    await finish(0);
    expect(saves).toHaveLength(2);
    expect(saver.status()).toBe('saving');

    await finish(1);
    expect(saver.status()).toBe('saved');
    await wait(DELAY_MS * 5);
    expect(saves).toHaveLength(2);
  });

  it('keeps the delay of a change that comes shortly before the end of a save', async () => {
    saver.schedule();
    await wait(DELAY_MS);
    saver.schedule();
    await finish(0);

    expect(saves).toHaveLength(1);
    expect(saver.status()).toBe('pending');
    await wait(DELAY_MS);
    expect(saves).toHaveLength(2);
  });

  describe('after an error', () => {
    const error = new Error('offline');

    beforeEach(async () => {
      saver.schedule();
      await wait(DELAY_MS);
      await finish(0, error);
    });

    it('reports it once and does not try again by itself', async () => {
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(error);
      expect(saver.status()).toBe('error');

      await wait(DELAY_MS * 10);
      expect(saves).toHaveLength(1);
    });

    it('tries again with flush', async () => {
      const flushed = saver.flush();
      expect(saves).toHaveLength(2);
      await finish(1);
      await flushed;

      expect(saver.status()).toBe('saved');
    });

    it('tries again with the next change', async () => {
      saver.schedule();
      expect(saver.status()).toBe('pending');
      await wait(DELAY_MS);
      await finish(1);

      expect(saves).toHaveLength(2);
      expect(saver.status()).toBe('saved');
    });

    it('reports each failed save', async () => {
      const flushed = saver.flush();
      await finish(1, error);
      await flushed;

      expect(onError).toHaveBeenCalledTimes(2);
      expect(saver.status()).toBe('error');
    });
  });

  it('saves a change that came during a failed save', async () => {
    saver.schedule();
    await wait(DELAY_MS);
    saver.schedule();
    await finish(0, new Error('offline'));
    await wait(DELAY_MS);

    expect(saves).toHaveLength(2);
    await finish(1);
    expect(saver.status()).toBe('saved');
  });

  describe('flush', () => {
    it('saves a waiting change at once, and only once', async () => {
      saver.schedule();
      const done = vi.fn();
      void saver.flush().then(done);
      expect(saves).toHaveLength(1);
      await wait(DELAY_MS * 2);
      expect(done).not.toHaveBeenCalled();

      await finish(0);
      expect(done).toHaveBeenCalled();
      expect(saves).toHaveLength(1);
    });

    it('does not shorten the delay of a later change', async () => {
      saver.schedule();
      await wait(DELAY_MS - 10);
      void saver.flush();
      await finish(0);
      saver.schedule();

      await wait(DELAY_MS - 1);
      expect(saves).toHaveLength(1);
      await wait(1);
      expect(saves).toHaveLength(2);
    });

    it('waits for a running save and does not save again without a new change', async () => {
      saver.schedule();
      await wait(DELAY_MS);
      const done = vi.fn();
      void saver.flush().then(done);
      await wait(0);
      expect(done).not.toHaveBeenCalled();

      await finish(0);
      expect(done).toHaveBeenCalled();
      expect(saves).toHaveLength(1);
    });

    it('also saves a change that came during the running save before it resolves', async () => {
      saver.schedule();
      await wait(DELAY_MS);
      saver.schedule();
      const done = vi.fn();
      void saver.flush().then(done);

      await finish(0);
      expect(saves).toHaveLength(2);
      expect(done).not.toHaveBeenCalled();
      await finish(1);
      expect(done).toHaveBeenCalled();
      expect(saver.status()).toBe('saved');
    });

    it('resolves also if the save fails', async () => {
      saver.schedule();
      const flushed = saver.flush();
      await finish(0, new Error('offline'));

      await expect(flushed).resolves.toBeUndefined();
      expect(saver.status()).toBe('error');
    });
  });
});
