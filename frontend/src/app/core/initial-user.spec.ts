import { user } from '../../testing/builders';
import { fetchInitialUser } from './initial-user';

/** Replaces `fetch` and the error output of the console. */
function stubFetch(answer: () => Promise<Response>) {
  const fetchMock = vi.fn(answer);
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, error: vi.spyOn(console, 'error').mockImplementation(() => undefined) };
}

describe('fetchInitialUser', () => {
  it('gives the user of the session', async () => {
    const { fetchMock } = stubFetch(async () => Response.json(user()));

    expect(await fetchInitialUser()).toEqual(user());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/me',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
  });

  it('gives null without a log for a visitor who is not signed in', async () => {
    const { error } = stubFetch(async () => new Response('{}', { status: 401 }));

    expect(await fetchInitialUser()).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it.each<[string, () => Promise<Response>]>([
    ['a server error', async () => new Response(JSON.stringify(user()), { status: 500 })],
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['broken JSON', async () => new Response('<html>', { status: 200 })],
    ['an empty body', async () => new Response('', { status: 200 })],
  ])('gives null and logs %s', async (_name, answer) => {
    const { error } = stubFetch(answer);

    expect(await fetchInitialUser()).toBeNull();
    expect(error).toHaveBeenCalled();
  });
});
