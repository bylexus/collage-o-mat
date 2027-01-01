import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  collage,
  collageShape,
  collageText,
  photoProps,
  placedPhoto,
  shadow,
  shapeProps,
  stashPhoto,
  textProps,
} from '../../../testing/builders';
import { createStore, loadedStore } from '../../../testing/editor-store';
import {
  CollageDetail,
  defaultCollageSettings,
  normalizeSettings,
} from '../../core/models/collage';
import { PhotoProps } from '../../core/models/photo';

const LAYOUT_URL = '/api/collages/7/layout';
const serverError = { status: 500, statusText: 'Error' };

/** One of each element. */
const mixed = (): Partial<CollageDetail> => ({
  photos: [placedPhoto(1), stashPhoto(2)],
  texts: [collageText('t1')],
  shapes: [collageShape('s1')],
});

describe('EditorStore: load', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('has the loaded collage, without an undo step and without a save', async () => {
    const { store, state, expectNoSave } = await loadedStore(mixed());

    expect(store.collage()).toEqual({ id: 7, name: 'Holidays' });
    expect(state()).toEqual({ settings: defaultCollageSettings(), ...mixed() });
    expect(store.selection()).toBeNull();
    expect(store.loadError()).toBeNull();
    expect([store.canUndo(), store.canRedo()]).toEqual([false, false]);
    await expectNoSave();
  });

  it('completes an old collage', async () => {
    const { text, widthMm } = textProps();
    const { state } = await loadedStore({
      settings: { mode: 'heap' },
      photos: [placedPhoto(1, { border: { widthMm: 3, color: '#fff' } } as never)],
      texts: [{ id: 't1', props: { text, widthMm } }],
      shapes: null,
    } as unknown as Partial<CollageDetail>);

    expect(state().settings).toEqual(normalizeSettings({ mode: 'heap' }));
    expect(state().photos).toEqual([placedPhoto(1, { border: null })]);
    expect(state().texts[0].props).toMatchObject({ text, backdropBlurMm: 0, fillType: 'color' });
    expect(state().shapes).toEqual([]);
  });

  it('completes an incomplete shape', async () => {
    const { form, cxMm, cyMm, widthMm, heightMm, color } = shapeProps();
    const props = { form, cxMm, cyMm, widthMm, heightMm, color };
    const { state } = await loadedStore({
      shapes: [{ id: 's1', props }],
    } as unknown as Partial<CollageDetail>);

    expect(state().shapes[0].props).toMatchObject({
      ...props,
      rotationDeg: 0,
      fillType: 'color',
      backdropBlurMm: 0,
      border: { enabled: false },
      shadow: { enabled: false },
    });
  });

  it.each([0, -1, 1.5, NaN, Infinity])(
    'gives "not found" for the id %s, no request',
    async (id) => {
      const { store } = createStore();

      expect(await store.load(id)).toBe('notFound');
      expect(store.collage()).toBeNull();
    },
  );

  it('gives "not found" for an unknown collage', async () => {
    const { store, backend } = createStore();
    const result = store.load(7);
    backend.expectOne('/api/collages/7').flush(null, { status: 404, statusText: 'Not Found' });

    expect(await result).toBe('notFound');
    expect(store.loadError()).toBeNull();
    expect(store.settings()).toBeNull();
  });

  it('has an error text after another error', async () => {
    const { store, backend } = createStore();
    const result = store.load(7);
    backend.expectOne('/api/collages/7').flush(null, serverError);

    expect(await result).toBe('failed');
    expect(store.loadError()).toBeTruthy();
    expect(store.exportContent()).toBeNull();
  });
});

describe('EditorStore: save', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('sends the complete layout after a change', async () => {
    const { store, state, saved, expectNoSave, thumbnails } = await loadedStore(mixed());
    store.updatePhotoProps(1, photoProps({ cxMm: 33 }));
    expect(store.hasUnsavedChanges()).toBe(true);

    const body = await saved();

    expect(body).toEqual({
      settings: state().settings,
      photos: [
        { id: 1, props: photoProps({ cxMm: 33 }) },
        { id: 2, props: {} },
      ],
      texts: [collageText('t1')],
      shapes: [collageShape('s1')],
    });
    expect(store.hasUnsavedChanges()).toBe(false);
    expect(thumbnails.markChanged).toHaveBeenCalledTimes(1);
    await expectNoSave();
  });

  it('does not save previews and does not put them in the history', async () => {
    const { store, state, saved } = await loadedStore(mixed());
    const before = state();
    const settings = { ...defaultCollageSettings(), mode: 'heap' as const };
    const border = { ...defaultCollageSettings().defaultBorder, type: 'color' as const };
    const adjust = { brightness: 5, contrast: 0, tintColor: '#808080', tintStrength: 0 };
    store.select({ kind: 'photo', id: 1 });
    store.previewSettings(settings);
    store.previewPhotoBorder(1, border);
    store.previewPhotoShadow(1, shadow());
    store.previewPhotoAdjust(1, adjust);
    store.previewText('t1', textProps({ text: 'preview' }));
    store.previewShape('s1', shapeProps({ color: '#ff0000' }));

    // The canvas shows them.
    expect(store.displayedSettings()).toEqual(settings);
    expect(store.displayedPhotos()[0].props).toEqual({
      ...photoProps(),
      border,
      shadow: shadow(),
      adjust,
    });
    expect(store.displayedTexts()[0].props.text).toBe('preview');
    expect(store.displayedShapes()[0].props.color).toBe('#ff0000');
    // The data does not have them.
    expect(state()).toEqual(before);
    expect(store.canUndo()).toBe(false);
    expect(store.saveStatus()).toBe('saved');

    // A commit of something else: only this change is saved, and the previews are gone.
    store.bringTextToFront('t1');
    const body = await saved();
    expect(body.settings).toEqual(before.settings);
    expect(body.photos).toEqual(before.photos.map(({ id, props }) => ({ id, props })));
    expect(body.texts[0].props.text).toBe('Hello');
    expect(body.shapes).toEqual(before.shapes);
    expect(store.displayedSettings()).toEqual(before.settings);
    expect(store.displayedPhotos()).toEqual(before.photos);
    store.undo();
    expect(state()).toEqual(before);
    await saved();
  });

  it('does not save previews that start after the change', async () => {
    const { store, state, saved } = await loadedStore(mixed());
    store.select({ kind: 'photo', id: 1 });
    store.updatePhotoProps(1, photoProps({ cxMm: 33 }));
    const committed = state();
    const settings = { ...defaultCollageSettings(), mode: 'heap' as const };
    const border = { ...defaultCollageSettings().defaultBorder, type: 'color' as const };
    const adjust = { brightness: 5, contrast: 0, tintColor: '#808080', tintStrength: 0 };
    store.previewSettings(settings);
    store.previewPhotoBorder(1, border);
    store.previewPhotoShadow(1, shadow());
    store.previewPhotoAdjust(1, adjust);
    store.previewText('t1', textProps({ text: 'preview' }));
    store.previewShape('s1', shapeProps({ color: '#ff0000' }));

    const body = await saved();

    expect(body).toEqual({
      settings: committed.settings,
      photos: committed.photos.map(({ id, props }) => ({ id, props })),
      texts: committed.texts,
      shapes: committed.shapes,
    });
    // The user still sees the previews.
    expect(store.displayedSettings()).toEqual(settings);
    expect(store.displayedPhotos()[0].props).toMatchObject({ border, shadow: shadow(), adjust });
    expect(store.displayedTexts()[0].props.text).toBe('preview');
    expect(store.displayedShapes()[0].props.color).toBe('#ff0000');
  });

  it('removes the previews with another selection', async () => {
    const { store, state } = await loadedStore(mixed());
    store.select({ kind: 'text', id: 't1' });
    store.previewText('t1', textProps({ text: 'preview' }));
    store.select({ kind: 'text', id: 't1' });
    expect(store.displayedTexts()[0].props.text).toBe('preview');

    store.select(null);

    expect(store.displayedTexts()).toEqual(state().texts);
  });

  it('keeps the changes after an error and sends them with the next change', async () => {
    const { store, backend, notification, saved, settle } = await loadedStore(mixed());
    store.updatePhotoProps(1, photoProps({ cxMm: 33 }));
    await vi.advanceTimersByTimeAsync(1000);
    backend.expectOne(LAYOUT_URL).flush(null, serverError);
    await settle();

    expect(store.saveStatus()).toBe('error');
    expect(store.hasUnsavedChanges()).toBe(true);
    expect(notification.error).toHaveBeenCalledTimes(1);
    expect(store.photos()[0].props).toEqual(photoProps({ cxMm: 33 }));
    expect(store.canUndo()).toBe(true);

    store.deleteText('t1');
    const body = await saved();
    expect((body.photos[0].props as PhotoProps).cxMm).toBe(33);
    expect(body.texts).toEqual([]);
    expect(store.hasUnsavedChanges()).toBe(false);
  });

  it('saves the layout that undo and redo show', async () => {
    const { store, saved } = await loadedStore(mixed());
    store.deleteText('t1');
    expect((await saved()).texts).toEqual([]);

    store.undo();
    expect((await saved()).texts).toEqual([collageText('t1')]);
    store.redo();
    expect((await saved()).texts).toEqual([]);
  });

  it('saves a waiting change when the editor is closed', async () => {
    const { store, backend, close } = await loadedStore(mixed());
    store.deleteText('t1');

    close();

    const { body } = backend.expectOne({ method: 'PUT', url: LAYOUT_URL }).request;
    expect(body).toMatchObject({ texts: [] });
  });

  it('tells before an export if all changes are saved', async () => {
    const { store, backend, thumbnails } = await loadedStore(mixed());
    store.deleteText('t1');

    const failed = store.saveChanges();
    backend.expectOne(LAYOUT_URL).flush(null, serverError);
    expect(await failed).toBe(false);

    const ok = store.saveChanges();
    expect(thumbnails.updateNow).toHaveBeenCalledTimes(1);
    backend.expectOne(LAYOUT_URL).flush(null);
    expect(await ok).toBe(true);
    expect(thumbnails.updateNow).toHaveBeenCalledTimes(2);

    expect(await store.saveChanges()).toBe(true);
  });

  it('saves the display unit, but not as an undo step; undo keeps it', async () => {
    const { store, saved, expectNoChange } = await loadedStore(mixed());
    store.deleteText('t1');
    await saved();

    store.setDisplayUnit('px');
    expect((await saved()).settings.displayUnit).toBe('px');
    store.undo();

    expect(store.canUndo()).toBe(false);
    expect(store.settings()!.displayUnit).toBe('px');
    const body = await saved();
    expect(body.settings.displayUnit).toBe('px');
    expect(body.texts).toEqual([collageText('t1')]);
    await expectNoChange(() => store.setDisplayUnit('px'));
  });
});

describe('EditorStore: thumbnail of a loaded collage', () => {
  it.each([
    ['missing', null, true],
    ['older than the last change', '2026-05-01T09:59:59Z', true],
    ['newer than the last change', '2026-05-01T10:00:05Z', false],
  ])('a thumbnail that is %s: %s, update: %s', async (_name, thumbnailUpdatedAt, update) => {
    expect(collage().updatedAt).toBe('2026-05-01T10:00:00Z');
    const { store, thumbnails } = await loadedStore({ thumbnailUpdatedAt });

    store.updateThumbnailIfStale();
    store.updateThumbnailIfStale();

    expect(thumbnails.markChanged).toHaveBeenCalledTimes(update ? 1 : 0);
  });
});
