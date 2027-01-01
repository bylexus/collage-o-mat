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
  ArrangementMode,
  CollageSettings,
  defaultCollageSettings,
} from '../../core/models/collage';
import { isPlaced, Photo, PhotoProps } from '../../core/models/photo';
import { EditorStore } from './editor.store';

const withMode = (mode: ArrangementMode): CollageSettings => ({
  ...defaultCollageSettings(),
  mode,
});

/** Ids of the photos on the canvas. */
const placedIds = (photos: readonly Photo[]) =>
  photos.filter((photo) => isPlaced(photo.props)).map((photo) => photo.id);

afterEach(() => TestBed.inject(HttpTestingController).verify());

describe('EditorStore.rearrange: question', () => {
  it('asks after loading, and changes nothing after "no"', async () => {
    const { store, confirm, expectNoChange } = await loadedStore({
      photos: [placedPhoto(1), stashPhoto(2)],
      texts: [collageText('t1')],
    });
    confirm.mockResolvedValue(false);

    await expectNoChange(() => store.rearrange());
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('does not ask again directly after an arrangement', async () => {
    const { store, confirm } = await loadedStore({ photos: [placedPhoto(1), placedPhoto(2)] });
    await store.rearrange();
    expect(confirm).toHaveBeenCalledTimes(1);

    await store.rearrange();
    await store.rearrange();

    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it.each<[string, boolean, (store: EditorStore) => void]>([
    ['a moved photo', true, (store) => store.updatePhotoProps(1, photoProps({ cxMm: 5 }))],
    ['another z', true, (store) => store.sendToBack(2)],
    ['an own border', true, (store) => store.setPhotoBorder(1, store.settings()!.defaultBorder)],
    ['a photo from the stash', true, (store) => store.addToCanvas(3)],
    ['a dropped photo', true, (store) => store.placeOnCanvas(3, { x: 1, y: 1 })],
    ['a swap', true, (store) => store.swapPhotos(1, 2)],
    ['an undo', true, (store) => store.undo()],
    // No work on the frames.
    ['a removed photo', false, (store) => store.removeFromCanvas(2)],
    ['a text', false, (store) => store.addText()],
    ['a shape', false, (store) => store.addShape('oval')],
    ['a new photo in the stash', false, (store) => store.addToStash([stashPhoto(9)])],
  ])('after an arrangement and %s: asks = %s', async (_name, asks, change) => {
    const { store, confirm } = await loadedStore({
      photos: [placedPhoto(1), placedPhoto(2), stashPhoto(3)],
    });
    await store.rearrange();
    confirm.mockClear();

    change(store);
    await store.rearrange();

    expect(confirm).toHaveBeenCalledTimes(asks ? 1 : 0);
  });

  it('does not ask and arranges all photos if the canvas is empty', async () => {
    const { store, confirm, expectOneUndoStep } = await loadedStore({
      photos: [stashPhoto(1), stashPhoto(2)],
    });

    const { photos } = await expectOneUndoStep(() => store.rearrange());

    expect(confirm).not.toHaveBeenCalled();
    expect(placedIds(photos)).toEqual([1, 2]);
  });

  it('does nothing without photos', async () => {
    const { store, confirm, expectNoChange } = await loadedStore({ texts: [collageText('t1')] });

    await expectNoChange(() => store.rearrange());
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('EditorStore.rearrange: result', () => {
  it.each<ArrangementMode>(['grid', 'center', 'heap', 'masonry', 'blocks'])(
    'arranges only the placed photos, as one undo step (mode %s)',
    async (mode) => {
      const { store, expectOneUndoStep } = await loadedStore({
        settings: withMode(mode),
        photos: [placedPhoto(1), stashPhoto(2), placedPhoto(3)],
      });

      const after = await expectOneUndoStep(() => store.rearrange());

      expect(placedIds(after.photos)).toEqual([1, 3]);
      expect(after.photos[1]).toEqual(stashPhoto(2));
      expect(after.settings).toEqual(withMode(mode));
    },
  );

  it('keeps the place of texts and shapes; texts come in front of the photos', async () => {
    const texts = [collageText('back', { z: -5 }), collageText('front', { z: 1, rotationDeg: 9 })];
    const shapes = [collageShape('s1', { z: -7 })];
    const { store, expectOneUndoStep } = await loadedStore({
      photos: [placedPhoto(1), placedPhoto(2), placedPhoto(3)],
      texts,
      shapes,
    });

    const after = await expectOneUndoStep(() => store.rearrange());

    const photoZs = after.photos.map((photo) => (photo.props as PhotoProps).z);
    const [back, front] = after.texts.map((text) => text.props.z);
    expect(back).toBeGreaterThan(Math.max(...photoZs));
    expect(front).toBeGreaterThan(back);
    expect(after.texts.map(({ id, props }) => ({ id, props: { ...props, z: 0 } }))).toEqual(
      texts.map(({ id, props }) => ({ id, props: { ...props, z: 0 } })),
    );
    expect(after.shapes).toEqual(shapes);
  });

  it('keeps the look of each photo', async () => {
    const look: Partial<PhotoProps> = {
      border: { ...defaultCollageSettings().defaultBorder, type: 'polaroid' },
      shadow: shadow(),
      adjust: { brightness: 10, contrast: -5, tintColor: '#123456', tintStrength: 20 },
      imageRotationDeg: 10,
      mirrored: true,
    };
    const { store, propsOf } = await loadedStore({
      photos: [placedPhoto(1, look), placedPhoto(2)],
    });

    await store.rearrange();

    expect(propsOf(1)).toMatchObject(look);
    expect(propsOf(2).border ?? null).toBeNull();
    expect(propsOf(2).shadow ?? null).toBeNull();
    expect(propsOf(2).adjust ?? null).toBeNull();
    expect(propsOf(2).imageRotationDeg ?? 0).toBe(0);
  });

  it('arranges a photo with a quarter turn with its turned size', async () => {
    const { store, propsOf } = await loadedStore({
      settings: withMode('center'),
      photos: [placedPhoto(1, { imageRotationDeg: 90 })],
    });

    await store.rearrange();

    // 3000 × 2000 px looks like 2000 × 3000 px in the frame, and is shown completely.
    const { widthMm, heightMm, crop } = propsOf(1);
    expect(widthMm / heightMm).toBeCloseTo(2 / 3, 6);
    expect(crop.width * 3000).toBeCloseTo(2000, 6);
    expect(crop.height * 2000).toBeCloseTo(3000, 6);
    expect(crop.x + crop.width / 2).toBeCloseTo(0.5, 9);
    expect(crop.y + crop.height / 2).toBeCloseTo(0.5, 9);
  });

  it('fills the frame of a turned photo without a distortion', async () => {
    const { store, propsOf } = await loadedStore({
      photos: [placedPhoto(1, { imageRotationDeg: 30 }), placedPhoto(2), placedPhoto(3)],
    });

    await store.rearrange();

    const { widthMm, heightMm, crop } = propsOf(1);
    expect((crop.width * 3000) / (crop.height * 2000)).toBeCloseTo(widthMm / heightMm, 6);
  });
});

describe('EditorStore.rearrangeWith', () => {
  const photos = () => [placedPhoto(1), stashPhoto(2), placedPhoto(3)];

  it('sets the settings and arranges the placed photos, without a question', async () => {
    const { store, confirm, expectOneUndoStep } = await loadedStore({ photos: photos() });

    const after = await expectOneUndoStep(() => store.rearrangeWith(withMode('masonry'), false));

    expect(confirm).not.toHaveBeenCalled();
    expect(after.settings).toEqual(withMode('masonry'));
    expect(placedIds(after.photos)).toEqual([1, 3]);
  });

  it('also arranges the photos of the stash on request', async () => {
    const { store, expectOneUndoStep } = await loadedStore({ photos: photos() });

    const after = await expectOneUndoStep(() => store.rearrangeWith(withMode('grid'), true));

    expect(placedIds(after.photos)).toEqual([1, 2, 3]);
  });

  it('arranges all photos if the canvas is empty', async () => {
    const { store } = await loadedStore({ photos: [stashPhoto(1), stashPhoto(2)] });

    store.rearrangeWith(withMode('grid'), false);

    expect(placedIds(store.photos())).toEqual([1, 2]);
  });
});
