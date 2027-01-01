import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  collageShape,
  collageText,
  photoProps,
  placedPhoto,
  shadow,
  stashPhoto,
} from '../../../testing/builders';
import { loadedStore } from '../../../testing/editor-store';
import {
  CollageSettings,
  defaultCollageSettings,
  defaultImageFill,
} from '../../core/models/collage';
import { Photo, PhotoProps } from '../../core/models/photo';

// The page is A4 landscape: 297 × 210 mm. Photos are 3:2.

const UNKNOWN = 99;

function settings(change: (settings: CollageSettings) => void): CollageSettings {
  const result = defaultCollageSettings();
  change(result);
  return result;
}

const settingsWithCentre = (id: number | null) => settings((s) => (s.center.centerPhotoId = id));

const fill = (photoId: number | null) => ({
  fillType: 'image' as const,
  imageFill: { ...defaultImageFill(), photoId },
});

/** All values that belong to the look of a photo. */
const look = (): Partial<PhotoProps> => ({
  border: { ...defaultCollageSettings().defaultBorder, type: 'color' },
  shadow: shadow(),
  adjust: { brightness: 10, contrast: 0, tintColor: '#808080', tintStrength: 0 },
  imageRotationDeg: 90,
  mirrored: true,
});

/** Position, size, rotation and z of a frame. */
const frame = ({ cxMm, cyMm, widthMm, heightMm, rotationDeg, z }: PhotoProps) => ({
  cxMm,
  cyMm,
  widthMm,
  heightMm,
  rotationDeg,
  z,
});

const byId = (photos: readonly Photo[], id: number) => photos.find((photo) => photo.id === id)!;

afterEach(() => TestBed.inject(HttpTestingController).verify());

describe('EditorStore: photos of an import or upload', () => {
  it('go to the stash only, without an undo step and without a save', async () => {
    const { store, expectNoSave } = await loadedStore({ photos: [placedPhoto(1)] });

    store.addToStash([stashPhoto(2), stashPhoto(3)]);

    expect(store.photos()).toEqual([placedPhoto(1), stashPhoto(2), stashPhoto(3)]);
    expect(store.canUndo()).toBe(false);
    await expectNoSave();
  });

  it('are taken off the canvas, but not out of the collage, by an undo', async () => {
    const { store } = await loadedStore({ photos: [placedPhoto(1)] });
    store.sendToBack(1);
    store.updatePhotoProps(1, photoProps({ cxMm: 1 }));
    store.addToStash([stashPhoto(2)]);
    store.addToCanvas(2);
    store.undo();
    store.undo();

    expect(store.photos()).toEqual([placedPhoto(1), stashPhoto(2)]);
  });
});

describe('EditorStore.addToCanvas', () => {
  it('puts the photo beside the page, in front, and selects it', async () => {
    const { store, expectOneUndoStep, propsOf } = await loadedStore({
      photos: [placedPhoto(1, { z: 4 }), stashPhoto(2), stashPhoto(3)],
      texts: [collageText('t1', { z: 9 })],
    });

    const { photos } = await expectOneUndoStep(() => {
      store.addToCanvas(2);
      expect(store.selection()).toEqual({ kind: 'photo', id: 2 });
    });

    // 10 mm beside the page, at the page top, 1/4 of the page width.
    expect(propsOf(2)).toMatchObject({
      cxMm: 307 + 74.25 / 2,
      cyMm: 49.5 / 2,
      widthMm: 74.25,
      heightMm: 49.5,
      rotationDeg: 0,
      z: 10,
      crop: { x: 0, y: 0, width: 1, height: 1 },
    });
    expect(byId(photos, 1)).toEqual(placedPhoto(1, { z: 4 }));
    expect(byId(photos, 3)).toEqual(stashPhoto(3));

    // The next one is 10 mm lower.
    store.addToCanvas(3);
    expect(propsOf(3)).toMatchObject({ cxMm: 307 + 74.25 / 2, cyMm: 10 + 49.5 / 2, z: 11 });
  });

  it('changes nothing for an unknown or placed photo', async () => {
    const { store, expectNoChange } = await loadedStore({ photos: [placedPhoto(1)] });

    await expectNoChange(() => store.addToCanvas(1));
    await expectNoChange(() => store.addToCanvas(UNKNOWN));
    expect(store.selection()).toBeNull();
  });
});

describe('EditorStore.placeOnCanvas', () => {
  it('puts the photo at the point, in front, and selects it', async () => {
    const { store, expectOneUndoStep, propsOf } = await loadedStore({
      photos: [placedPhoto(1), stashPhoto(2)],
      shapes: [collageShape('s1', { z: 30 })],
    });

    await expectOneUndoStep(() => store.placeOnCanvas(2, { x: 12, y: 34 }));

    expect(frame(propsOf(2))).toEqual({
      cxMm: 12,
      cyMm: 34,
      widthMm: 74.25,
      heightMm: 49.5,
      rotationDeg: 0,
      z: 31,
    });
    expect(store.photos()[0]).toEqual(placedPhoto(1));
  });

  it('changes nothing for an unknown or placed photo', async () => {
    const { store, expectNoChange } = await loadedStore({ photos: [placedPhoto(1)] });

    await expectNoChange(() => store.placeOnCanvas(1, { x: 1, y: 1 }));
    await expectNoChange(() => store.placeOnCanvas(UNKNOWN, { x: 1, y: 1 }));
  });
});

describe('EditorStore.removeFromCanvas', () => {
  it('keeps the photo in the stash without its look; the other roles of the photo stay', async () => {
    const own = settings((s) => {
      s.center.centerPhotoId = 1;
      s.background = {
        ...s.background,
        type: 'image',
        image: { ...s.background.image, photoId: 1 },
      };
    });
    const { store, expectOneUndoStep } = await loadedStore({
      settings: own,
      photos: [placedPhoto(1, look()), placedPhoto(2)],
      texts: [collageText('t1', fill(1))],
    });
    store.select({ kind: 'photo', id: 1 });

    const after = await expectOneUndoStep(() => {
      store.removeFromCanvas(1);
      expect(store.selection()).toBeNull();
    });

    expect(after.photos).toEqual([stashPhoto(1), placedPhoto(2)]);
    expect(after.settings).toEqual(own);
    expect(after.texts).toEqual([collageText('t1', fill(1))]);
  });

  it('keeps the selection of another element', async () => {
    const { store } = await loadedStore({ photos: [placedPhoto(1), placedPhoto(2)] });
    store.select({ kind: 'photo', id: 2 });

    store.removeFromCanvas(1);

    expect(store.selection()).toEqual({ kind: 'photo', id: 2 });
  });

  it('changes nothing for a photo that is not on the canvas', async () => {
    const { store, expectNoChange } = await loadedStore({ photos: [stashPhoto(1)] });

    await expectNoChange(() => store.removeFromCanvas(1));
    await expectNoChange(() => store.removeFromCanvas(UNKNOWN));
  });
});

describe('EditorStore.deletePhoto', () => {
  const inUse = () => ({
    settings: settings((s) => {
      s.center.centerPhotoId = 1;
      s.background = {
        ...s.background,
        type: 'image',
        image: { ...s.background.image, photoId: 1 },
      };
    }),
    photos: [placedPhoto(1), placedPhoto(2)],
    texts: [collageText('t1', fill(1)), collageText('t2', fill(2))],
    shapes: [collageShape('s1', fill(1))],
  });
  const DELETE = { method: 'DELETE', url: '/api/collages/7/photos/1' };

  it('changes nothing and sends nothing without the confirmation', async () => {
    const { store, confirm, expectNoChange } = await loadedStore(inUse());
    confirm.mockResolvedValue(false);

    await expectNoChange(() => store.deletePhoto(1));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('deletes the photo and all references to it, without an undo step', async () => {
    const { store, backend, state, saved, notification, thumbnails } = await loadedStore(inUse());
    store.select({ kind: 'photo', id: 1 });

    const done = store.deletePhoto(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.photos()).toHaveLength(2);
    backend.expectOne(DELETE).flush(null);
    await done;

    expect(store.canUndo()).toBe(false);
    expect(store.selection()).toBeNull();
    expect(notification.success).toHaveBeenCalledTimes(1);
    expect(thumbnails.markChanged).toHaveBeenCalled();
    const expected = {
      settings: settings((s) => (s.background.type = 'image')),
      photos: [placedPhoto(2)],
      texts: [collageText('t1', fill(null)), collageText('t2', fill(2))],
      shapes: [collageShape('s1', fill(null))],
    };
    expect(state()).toEqual(expected);
    expect(await saved()).toEqual({
      ...expected,
      photos: [{ id: 2, props: placedPhoto(2).props }],
    });
  });

  it('saves nothing if no other data uses the photo', async () => {
    const { store, backend, expectNoSave } = await loadedStore({
      photos: [placedPhoto(1), placedPhoto(2)],
    });

    const done = store.deletePhoto(1);
    await vi.advanceTimersByTimeAsync(0);
    backend.expectOne(DELETE).flush(null);
    await done;

    expect(store.photos()).toEqual([placedPhoto(2)]);
    await expectNoSave();
  });

  it('first saves the waiting changes: the server refuses a layout with a deleted photo', async () => {
    const { store, backend, settle } = await loadedStore(inUse());
    store.updatePhotoProps(1, photoProps({ cxMm: 1 }));

    const done = store.deletePhoto(1);
    await settle();
    const save = backend.expectOne('/api/collages/7/layout');
    backend.expectNone(DELETE);
    save.flush(null);
    await settle();
    backend.expectOne(DELETE).flush(null);
    await done;

    expect(store.photos().map((photo) => photo.id)).toEqual([2]);
  });

  it('changes nothing if the request fails', async () => {
    const { store, backend, notification, settle, expectNoChange } = await loadedStore(inUse());

    await expectNoChange(async () => {
      const done = store.deletePhoto(1);
      await settle();
      backend.expectOne(DELETE).flush(null, { status: 500, statusText: 'Error' });
      await done;
    });
    expect(notification.error).toHaveBeenCalledTimes(1);
    expect(notification.success).not.toHaveBeenCalled();
  });

  it('is not undone; the undo steps of the other elements stay', async () => {
    const { store, backend, settle } = await loadedStore(inUse());
    store.updatePhotoProps(2, photoProps({ cxMm: 1 }));
    const done = store.deletePhoto(1);
    await settle();
    backend.expectOne('/api/collages/7/layout').flush(null);
    await settle();
    backend.expectOne(DELETE).flush(null);
    await done;

    store.undo();

    expect(store.photos()).toEqual([placedPhoto(2)]);
    expect(store.settings()!.center.centerPhotoId).toBeNull();
    expect(store.exportContent()!.texts[0]).toEqual(collageText('t1', fill(null)));
  });
});

describe('EditorStore: copies of a photo', () => {
  const COPY = { method: 'POST', url: '/api/collages/7/photos/1/copy' };

  it('copyPhoto adds the copy to the stash, without an undo step and without a save', async () => {
    const { store, backend, expectNoSave } = await loadedStore({
      photos: [placedPhoto(1, look())],
    });

    const result = store.copyPhoto(1);
    expect(store.copyingPhoto()).toBe(true);
    backend.expectOne(COPY).flush(stashPhoto(5));

    expect(await result).toEqual(stashPhoto(5));
    expect(store.copyingPhoto()).toBe(false);
    expect(store.photos()).toEqual([placedPhoto(1, look()), stashPhoto(5)]);
    expect(store.canUndo()).toBe(false);
    await expectNoSave();
  });

  it('a failed copy changes nothing, and the next copy is possible', async () => {
    const { store, backend, notification, expectNoChange } = await loadedStore({
      photos: [placedPhoto(1)],
    });

    for (const copy of [() => store.copyPhoto(1), () => store.duplicatePhoto(1, 5)]) {
      await expectNoChange(async () => {
        const result = copy();
        backend.expectOne(COPY).flush(null, { status: 409, statusText: 'Conflict' });
        await result;
      });
      expect(store.copyingPhoto()).toBe(false);
    }
    expect(notification.error).toHaveBeenCalledTimes(2);
    expect(store.selection()).toBeNull();
  });

  it('starts no second copy while one runs', async () => {
    const { store, backend } = await loadedStore({ photos: [placedPhoto(1), placedPhoto(2)] });

    const first = store.duplicatePhoto(1, 5);
    expect(await store.copyPhoto(2)).toBeNull();
    await store.duplicatePhoto(2, 5);
    backend.expectOne(COPY).flush(stashPhoto(5));
    await first;

    expect(store.photos()).toHaveLength(3);
  });

  it('duplicatePhoto places a moved copy with the same look in front and selects it', async () => {
    const original = placedPhoto(1, { ...look(), rotationDeg: 30, z: 2 });
    const { store, backend, propsOf } = await loadedStore({
      photos: [original],
      texts: [collageText('t1', { z: 8 })],
      settings: settingsWithCentre(1),
    });

    const result = store.duplicatePhoto(1, 5);
    backend.expectOne(COPY).flush(stashPhoto(5));
    await result;

    expect(propsOf(5)).toEqual({
      ...(original.props as PhotoProps),
      cxMm: 105,
      cyMm: 85,
      z: 9,
    });
    expect(store.photos()[0]).toEqual(original);
    expect(store.settings()!.center.centerPhotoId).toBe(1);
    expect(store.selection()).toEqual({ kind: 'photo', id: 5 });

    // One undo step; the copy stays in the stash, and redo places it again.
    const placed = propsOf(5);
    store.undo();
    expect(store.canUndo()).toBe(false);
    expect(store.photos()).toEqual([original, stashPhoto(5)]);
    store.redo();
    expect(propsOf(5)).toEqual(placed);
  });

  it('duplicatePhoto uses the props from the time of the command', async () => {
    const { store, backend, propsOf } = await loadedStore({ photos: [placedPhoto(1)] });

    const result = store.duplicatePhoto(1, 5);
    store.updatePhotoProps(1, photoProps({ cxMm: 200, z: 6 }));
    backend.expectOne(COPY).flush(stashPhoto(5));
    await result;

    expect(propsOf(5)).toMatchObject({ cxMm: 105, z: 7 });
  });

  it('duplicatePhoto does nothing for an unknown photo or one in the stash', async () => {
    const { store, expectNoChange } = await loadedStore({ photos: [stashPhoto(1)] });

    await expectNoChange(() => store.duplicatePhoto(1, 5));
    await expectNoChange(() => store.duplicatePhoto(UNKNOWN, 5));
  });
});

describe('EditorStore.swapPhotos', () => {
  const one = () => placedPhoto(1, { ...look(), cxMm: 10, widthMm: 30, heightMm: 30, z: 1 });
  const two = () => placedPhoto(2, { cxMm: 90, widthMm: 80, heightMm: 20, rotationDeg: 15, z: 5 });
  const other = () => placedPhoto(3, { z: 3 });

  it('swaps the frames of two placed photos; the look stays with the photo', async () => {
    const { store, expectOneUndoStep, propsOf } = await loadedStore({
      photos: [one(), two(), other()],
      settings: settingsWithCentre(3),
    });
    store.select({ kind: 'photo', id: 1 });

    const after = await expectOneUndoStep(() => store.swapPhotos(1, 2));

    expect(frame(propsOf(1))).toEqual(frame(two().props as PhotoProps));
    expect(frame(propsOf(2))).toEqual(frame(one().props as PhotoProps));
    expect(propsOf(1)).toMatchObject(look());
    expect(propsOf(2).border).toBeUndefined();
    expect(byId(after.photos, 3)).toEqual(other());
    expect(after.settings).toEqual(settingsWithCentre(3));
    expect(store.selection()).toEqual({ kind: 'photo', id: 1 });
  });

  it('puts a stash photo in the place of a placed one', async () => {
    const { store, expectOneUndoStep, propsOf } = await loadedStore({
      photos: [one(), stashPhoto(2), other()],
      settings: settingsWithCentre(3),
    });

    const after = await expectOneUndoStep(() => {
      store.swapPhotos(1, 2);
      expect(store.selection()).toEqual({ kind: 'photo', id: 2 });
    });

    expect(byId(after.photos, 1)).toEqual(stashPhoto(1));
    expect(frame(propsOf(2))).toEqual(frame(one().props as PhotoProps));
    // Border and shadow belong to the frame, the other values to the image of the old photo.
    expect(propsOf(2).border).toEqual(look().border);
    expect(propsOf(2).shadow).toEqual(look().shadow);
    expect(propsOf(2).adjust ?? null).toBeNull();
    expect(propsOf(2).imageRotationDeg ?? 0).toBe(0);
    expect(propsOf(2).mirrored ?? false).toBe(false);
  });

  it.each([
    ['the stored centre photo', 2, 1, 2, 1],
    ['the stored centre photo, other order', 2, 2, 1, 1],
    ['the first placed photo without a stored one', null, 1, 2, 2],
    ['a centre photo that is not on the canvas: the first placed one counts', 4, 1, 2, 2],
  ])('moves the centre role: %s', async (_name, centre, a, b, expected) => {
    const { store } = await loadedStore({
      photos: [one(), two(), stashPhoto(4)],
      settings: settingsWithCentre(centre),
    });

    store.swapPhotos(a, b);

    expect(store.settings()!.center.centerPhotoId).toBe(expected);
  });

  it('gives the stash photo the centre role of the photo that it replaces', async () => {
    const { store } = await loadedStore({
      photos: [one(), stashPhoto(2), other()],
      settings: settingsWithCentre(1),
    });

    store.swapPhotos(1, 2);

    expect(store.settings()!.center.centerPhotoId).toBe(2);
  });

  it('changes nothing for equal or unknown photos, or if the first one is not placed', async () => {
    const { store, expectNoChange } = await loadedStore({
      photos: [one(), stashPhoto(2), stashPhoto(4)],
    });

    await expectNoChange(() => store.swapPhotos(1, 1));
    await expectNoChange(() => store.swapPhotos(1, UNKNOWN));
    await expectNoChange(() => store.swapPhotos(UNKNOWN, 1));
    await expectNoChange(() => store.swapPhotos(2, 1));
    await expectNoChange(() => store.swapPhotos(2, 4));
    expect(store.selection()).toBeNull();
  });
});

describe('EditorStore.setCenterPhoto', () => {
  const photos = () => [
    placedPhoto(1, { cxMm: 10, widthMm: 30, heightMm: 20 }),
    placedPhoto(2, { cxMm: 90, widthMm: 90, heightMm: 60 }),
    placedPhoto(3, { cxMm: 200 }),
    stashPhoto(4),
  ];

  it('swaps the frame with the current centre photo', async () => {
    const { store, expectOneUndoStep, propsOf } = await loadedStore({
      photos: photos(),
      settings: settingsWithCentre(2),
    });

    const after = await expectOneUndoStep(() => store.setCenterPhoto(3));

    expect(after.settings).toEqual(settingsWithCentre(3));
    expect(frame(propsOf(3))).toEqual(frame(photos()[1].props as PhotoProps));
    expect(frame(propsOf(2))).toEqual(frame(photos()[2].props as PhotoProps));
    expect(after.photos[0]).toEqual(photos()[0]);
  });

  it('only changes the setting for a photo that is not placed', async () => {
    const { store, expectOneUndoStep } = await loadedStore({
      photos: photos(),
      settings: settingsWithCentre(2),
    });

    const after = await expectOneUndoStep(() => store.setCenterPhoto(4));

    expect(after.settings).toEqual(settingsWithCentre(4));
    expect(after.photos).toEqual(photos());
  });

  it('changes nothing if the photo is the centre photo already', async () => {
    const { store, expectNoChange } = await loadedStore({
      photos: photos(),
      settings: settingsWithCentre(2),
    });

    await expectNoChange(() => store.setCenterPhoto(2));
  });
});

describe('EditorStore.useAsBackground', () => {
  it('shows the photo as background; the photo stays where it is', async () => {
    const own = settings((s) => {
      s.background.image.overlayColor = '#123456';
      s.background.image.blurMm = 3;
    });
    const { store, expectOneUndoStep, expectNoSave, saved } = await loadedStore({
      settings: own,
      photos: [placedPhoto(1)],
    });

    const after = await expectOneUndoStep(() => store.useAsBackground(1));

    expect(after.photos).toEqual([placedPhoto(1)]);
    expect(after.settings).toEqual({
      ...own,
      background: {
        ...own.background,
        type: 'image',
        image: { ...own.background.image, photoId: 1 },
      },
    });
    await saved();
    store.useAsBackground(1);
    await expectNoSave();
  });
});
