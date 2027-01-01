import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Observable } from 'rxjs';
import { googlePhotosThumbnailUrl } from '../models/google-photos';
import { immichThumbnailUrl } from '../models/immich';
import { SynologyAsset, synologyThumbnailUrl } from '../models/synology';
import { CollageApi } from './collage.api';
import { DesktopApi } from './desktop.api';
import { GooglePhotosApi } from './google-photos.api';
import { ImmichApi } from './immich.api';
import { PhotoApi } from './photo.api';
import { ProfileApi } from './profile.api';
import { SynologyApi } from './synology.api';

// Only API calls with own logic have a test: content types, encoding of foreign ids, keepalive.

beforeEach(() => {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting()],
  });
});

afterEach(() => TestBed.inject(HttpTestingController).verify());

/** The one request that `call` sends with the service `type`. */
function requestOf<T>(type: Type<T>, call: (api: T) => Observable<unknown>): TestRequest {
  call(TestBed.inject(type)).subscribe();
  return TestBed.inject(HttpTestingController).expectOne(() => true);
}

describe('ids of foreign systems in a URL', () => {
  // Each id must stay one part of the path, so it cannot change the route or the query.
  const ids = [
    'a/b',
    '../../admin/users',
    'a?x=1',
    'a#b',
    'a%2Fb',
    'a b',
    'ü',
    's:5:7',
    'a&page=9',
  ];

  const immich = (call: (api: ImmichApi, id: string) => Observable<unknown>) => (id: string) =>
    requestOf(ImmichApi, (api) => call(api, id)).request.urlWithParams;
  const synology = (call: (api: SynologyApi, id: string) => Observable<unknown>) => (id: string) =>
    requestOf(SynologyApi, (api) => call(api, id)).request.urlWithParams;
  const google =
    (call: (api: GooglePhotosApi, id: string) => Observable<unknown>) => (id: string) =>
      requestOf(GooglePhotosApi, (api) => call(api, id)).request.urlWithParams;

  /** Name, number of the path part with the id (the part before the first `/` has no. 0), URL. */
  const calls: [string, number, (id: string) => string][] = [
    ['Immich album', 6, immich((api, id) => api.assets(3, id, 2))],
    ['Synology album', 6, synology((api, id) => api.albumAssets(3, id, 2))],
    ['Synology shared album', 6, synology((api, id) => api.sharedAlbumAssets(3, id, 2))],
    ['Synology folder', 6, synology((api, id) => api.folder(3, id))],
    ['Synology folder photos', 6, synology((api, id) => api.folderAssets(3, id, 2))],
    ['Shared Space folder', 7, synology((api, id) => api.sharedSpaceFolder(3, id))],
    ['Shared Space photos', 7, synology((api, id) => api.sharedSpaceFolderAssets(3, id, 2))],
    ['Google pick', 6, google((api, id) => api.getPick(3, id))],
    ['Google pick to delete', 6, google((api, id) => api.deletePick(3, id))],
    ['Immich thumbnail', 6, (id) => immichThumbnailUrl(3, id)],
    [
      'Synology thumbnail',
      6,
      (id) => synologyThumbnailUrl(3, { id, thumbnailKey: 'k' } as SynologyAsset),
    ],
    ['Google pick of a thumbnail', 6, (id) => googlePhotosThumbnailUrl(3, id, 'item')],
    ['Google photo of a thumbnail', 8, (id) => googlePhotosThumbnailUrl(3, 'pick', id)],
  ];

  it.each(calls)('%s: the id is one part of the path', (_name, part, urlOf) => {
    const normal = new URL(urlOf('ID'), location.origin);
    for (const id of ids) {
      const url = new URL(urlOf(id), location.origin);
      const parts = url.pathname.split('/');

      expect(decodeURIComponent(parts[part])).toBe(id);
      expect(parts.map((text, i) => (i === part ? 'ID' : text)).join('/')).toBe(normal.pathname);
      expect(url.hash).toBe('');
      if (!urlOf('ID').includes('key=')) {
        expect(url.search).toBe(normal.search);
      }
    }
  });
});

describe('synologyThumbnailUrl', () => {
  function keyOf(id: string, thumbnailKey: string): string | null {
    const url = synologyThumbnailUrl(3, { id, thumbnailKey } as SynologyAsset);
    return new URL(url, location.origin).searchParams.get('key');
  }

  it('sends the key of the NAS unchanged', () => {
    expect(keyOf('5', '5_169&x=1#')).toBe('5_169&x=1#');
  });

  it.each(['42', 's:7:42', 't:42'])('uses the item id of %s without a key', (id) => {
    expect(keyOf(id, '')).toBe('42_0');
  });
});

describe('content types', () => {
  it('uploads a photo and an avatar as raw file with its type', () => {
    const file = new File(['x'], 'a.webp', { type: 'image/webp' });
    for (const { request } of [
      requestOf(PhotoApi, (api) => api.upload(7, file)),
      requestOf(ProfileApi, (api) => api.uploadAvatar(file)),
    ]) {
      expect(request.body).toBe(file);
      expect(request.headers.get('Content-Type')).toBe('image/webp');
    }
  });

  it('copies a photo with a JSON body, which the server requires', () => {
    const { request } = requestOf(PhotoApi, (api) => api.copyPhoto(7, 5));

    expect(request.method).toBe('POST');
    expect(request.url).toBe('/api/collages/7/photos/5/copy');
    expect(request.detectContentTypeHeader()).toBe('application/json');
  });

  it('sends a chunk of a package as raw bytes', () => {
    const chunk = new Blob(['abc'], { type: 'image/png' });

    const { request } = requestOf(CollageApi, (api) => api.uploadImportChunk('u1', 0, chunk));

    expect(request.method).toBe('PUT');
    expect(request.url).toBe('/api/collage-imports/u1/chunks/0');
    expect(request.body).toBe(chunk);
    expect(request.headers.get('Content-Type')).toBe('application/octet-stream');
  });

  it('sends the thumbnail as JPEG', () => {
    const blob = new Blob(['x']);

    const { request } = requestOf(CollageApi, (api) => api.uploadThumbnail(7, blob));

    expect(request.method).toBe('PUT');
    expect(request.headers.get('Content-Type')).toBe('image/jpeg');
  });
});

describe('CollageApi.uploadThumbnailKeepalive', () => {
  it('uses fetch with keepalive and the session cookie', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const blob = new Blob(['x']);

    await TestBed.inject(CollageApi).uploadThumbnailKeepalive(7, blob);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/collages/7/thumbnail', {
      method: 'PUT',
      body: blob,
      headers: { 'Content-Type': 'image/jpeg' },
      keepalive: true,
      credentials: 'same-origin',
    });
  });

  it.each([401, 413, 500])('rejects for the status %d', async (status) => {
    vi.stubGlobal('fetch', async () => new Response(null, { status }));

    await expect(
      TestBed.inject(CollageApi).uploadThumbnailKeepalive(7, new Blob(['x'])),
    ).rejects.toThrow(String(status));
  });
});

describe('DesktopApi.saveFile', () => {
  it.each([
    ['My Photo.PNG', 'image/png'],
    ['a&b=c.jpg', 'image/jpeg'],
  ])('sends %s with the type %s', (name, type) => {
    const blob = new Blob(['x']);

    const { request } = requestOf(DesktopApi, (api) => api.saveFile(blob, name));

    expect(request.body).toBe(blob);
    expect(request.headers.get('Content-Type')).toBe(type);
    expect(new URL(request.urlWithParams, location.origin).searchParams.get('name')).toBe(name);
  });

  it.each(['a.gif', 'a.jpeg', 'a', 'a.png.exe', ''])('refuses %j without a request', (name) => {
    const error = vi.fn();

    TestBed.inject(DesktopApi)
      .saveFile(new Blob(['x']), name)
      .subscribe({ error });

    expect(error).toHaveBeenCalledTimes(1);
  });

  it('tells if the user saved the file or cancelled', () => {
    for (const saved of [true, false]) {
      let result: boolean | undefined;
      TestBed.inject(DesktopApi)
        .saveFile(new Blob(['x']), 'a.png')
        .subscribe((value) => (result = value));
      TestBed.inject(HttpTestingController)
        .expectOne(() => true)
        .flush({ saved });

      expect(result).toBe(saved);
    }
  });
});
