import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  collageShape,
  collageText,
  photoProps,
  placedPhoto,
  shadow,
  shapeProps,
  stashPhoto,
  textProps,
} from '../../../testing/builders';
import { loadedStore } from '../../../testing/editor-store';
import { defaultCollageSettings, defaultImageFill } from '../../core/models/collage';
import { PhotoProps } from '../../core/models/photo';
import { EditorStore } from './editor.store';
import { defaultFrameRatio } from './geometry/frame-ratio';

// The page is A4 landscape: 297 × 210 mm.

/** All kinds with mixed z: photo 1 (z 1), text (z 2), shape (z 3), photo 2 (z 4). */
const mixed = () => ({
  photos: [placedPhoto(1, { z: 1 }), placedPhoto(2, { z: 4 }), stashPhoto(3)],
  texts: [collageText('t1', { z: 2 })],
  shapes: [collageShape('s1', { z: 3 })],
});

afterEach(() => TestBed.inject(HttpTestingController).verify());

describe('EditorStore: add, duplicate and delete texts and shapes', () => {
  it('adds a text in the middle of the page, in front, and selects it', async () => {
    const { store, expectOneUndoStep } = await loadedStore(mixed());

    let id = '';
    const after = await expectOneUndoStep(() => {
      id = store.addText();
      expect(store.selection()).toEqual({ kind: 'text', id });
    });

    expect(after.texts).toHaveLength(2);
    expect(after.texts[1]).toMatchObject({ id, props: { cxMm: 148.5, cyMm: 105, z: 5 } });
    expect(after.texts[1].props.text.trim()).not.toBe('');
    expect({ ...after, texts: after.texts.slice(0, 1) }).toMatchObject(mixed());
  });

  it('adds a shape in the middle of the page, in front, and selects it', async () => {
    const { store, expectOneUndoStep } = await loadedStore(mixed());

    let id = '';
    const after = await expectOneUndoStep(() => {
      id = store.addShape('star');
      expect(store.selection()).toEqual({ kind: 'shape', id });
    });

    expect(after.shapes).toHaveLength(2);
    expect(after.shapes[1]).toMatchObject({
      id,
      props: { form: { kind: 'star' }, cxMm: 148.5, cyMm: 105, z: 5 },
    });
    expect(after.photos).toEqual(mixed().photos);
  });

  it('duplicates a text with its props, moved and in front', async () => {
    const { store, expectOneUndoStep } = await loadedStore(mixed());

    const { texts } = await expectOneUndoStep(() => {
      store.duplicateText('t1', 4);
      expect(store.selectedText()?.id).not.toBe('t1');
    });

    expect(texts[0]).toEqual(collageText('t1', { z: 2 }));
    expect(texts[1].id).not.toBe('t1');
    expect(texts[1].props).toEqual(textProps({ cxMm: 54, cyMm: 34, z: 5 }));
  });

  it('duplicates a shape with its props, moved and in front', async () => {
    const { store, expectOneUndoStep } = await loadedStore(mixed());

    const { shapes } = await expectOneUndoStep(() => {
      store.duplicateShape('s1', 4);
      expect(store.selectedShape()?.id).not.toBe('s1');
    });

    expect(shapes[0]).toEqual(collageShape('s1', { z: 3 }));
    expect(shapes[1].id).not.toBe('s1');
    expect(shapes[1].props).toEqual(shapeProps({ cxMm: 64, cyMm: 74, z: 5 }));
  });

  it('deletes a text and its selection', async () => {
    const text = await loadedStore(mixed());
    text.store.select({ kind: 'text', id: 't1' });
    const afterText = await text.expectOneUndoStep(() => {
      text.store.deleteText('t1');
      expect(text.store.selection()).toBeNull();
    });
    expect(afterText).toMatchObject({ ...mixed(), texts: [] });
  });

  it('deletes a shape and keeps the selection of another element', async () => {
    const { store, expectOneUndoStep } = await loadedStore(mixed());
    store.select({ kind: 'text', id: 't1' });

    const after = await expectOneUndoStep(() => store.deleteShape('s1'));

    expect(after).toMatchObject({ ...mixed(), shapes: [] });
    expect(store.selection()).toEqual({ kind: 'text', id: 't1' });
  });

  it('removes the selection of an element that an undo removes', async () => {
    const { store } = await loadedStore(mixed());
    store.addShape('oval');

    store.undo();

    expect(store.selection()).toBeNull();
  });

  it('changes nothing for unknown ids', async () => {
    const { store, expectNoChange } = await loadedStore(mixed());

    await expectNoChange(() => {
      store.duplicateText('s1', 1);
      store.duplicateShape('t1', 1);
      store.deleteText('x');
      store.deleteShape('x');
      store.updateTextProps('x', textProps());
      store.updateTextProps('x', textProps({ text: '' }));
      store.updateShapeProps('x', shapeProps());
      store.setTextFillPhoto('x', 1);
      store.setShapeFillPhoto('x', 1);
      store.bringTextToFront('x');
      store.sendShapeToBack('x');
    });
  });
});

describe('EditorStore: edit texts and shapes', () => {
  it('replaces the props of a text as one undo step', async () => {
    const { store, expectOneUndoStep } = await loadedStore(mixed());
    const props = textProps({ text: 'New', z: 2, shadow: shadow() });

    const after = await expectOneUndoStep(() => store.updateTextProps('t1', props));

    expect(after).toMatchObject({ ...mixed(), texts: [{ id: 't1', props }] });
  });

  it('replaces the props of a shape as one undo step', async () => {
    const { store, expectOneUndoStep } = await loadedStore(mixed());
    const props = shapeProps({ form: { kind: 'oval' }, z: 3 });

    const after = await expectOneUndoStep(() => store.updateShapeProps('s1', props));

    expect(after).toMatchObject({ ...mixed(), shapes: [{ id: 's1', props }] });
  });

  it('makes no undo step for equal props; a missing shadow spread is 0', async () => {
    const { store, expectNoChange } = await loadedStore({
      texts: [collageText('t1', { shadow: { ...shadow(), spreadMm: undefined } })],
      shapes: [collageShape('s1')],
    });
    store.previewText('t1', textProps({ text: 'preview' }));
    store.previewShape('s1', shapeProps({ color: '#ff0000' }));

    await expectNoChange(() => {
      store.updateTextProps('t1', textProps({ shadow: shadow({ spreadMm: 0 }) }));
      store.updateShapeProps('s1', shapeProps());
    });
    // The previews are over.
    expect(store.displayedTexts()[0].props.text).toBe('Hello');
    expect(store.displayedShapes()[0].props.color).toBe(shapeProps().color);
  });

  it('deletes a text without visible characters as one undo step', async () => {
    const { store, expectOneUndoStep } = await loadedStore(mixed());
    store.select({ kind: 'text', id: 't1' });

    const after = await expectOneUndoStep(() => {
      store.updateTextProps('t1', textProps({ text: ' \n ' }));
      expect(store.selection()).toBeNull();
    });

    expect(after.texts).toEqual([]);
  });

  it('fills a text with a photo: default zoom and position, opacity and blur stay', async () => {
    const imageFill = {
      photoId: 1,
      zoom: 3,
      xPercent: 10,
      yPercent: 20,
      opacityPercent: 70,
      blurMm: 2,
    };
    const { store, expectOneUndoStep } = await loadedStore({
      photos: [placedPhoto(1), stashPhoto(2)],
      texts: [collageText('t1', { imageFill })],
    });

    const after = await expectOneUndoStep(() => store.setTextFillPhoto('t1', 2));

    expect(after.texts).toEqual([
      collageText('t1', {
        fillType: 'image',
        imageFill: { ...defaultImageFill(), photoId: 2, opacityPercent: 70, blurMm: 2 },
      }),
    ]);
    expect(after.photos).toEqual([placedPhoto(1), stashPhoto(2)]);
  });

  it('keeps zoom and position if the photo was selected before', async () => {
    const imageFill = { ...defaultImageFill(), photoId: 1, zoom: 3 };
    const { store, expectOneUndoStep, expectNoSave, saved } = await loadedStore({
      photos: [placedPhoto(1)],
      shapes: [collageShape('s1', { fillType: 'color', imageFill })],
    });

    const after = await expectOneUndoStep(() => store.setShapeFillPhoto('s1', 1));

    expect(after.shapes).toEqual([collageShape('s1', { fillType: 'image', imageFill })]);
    await saved();
    store.setShapeFillPhoto('s1', 1);
    await expectNoSave();
  });
});

describe('EditorStore: stacking order', () => {
  /** z of photo 1, the text, the shape and photo 2. */
  const order = (store: EditorStore) => {
    const { photos, texts, shapes } = store.exportContent()!;
    return [
      (photos[0].props as PhotoProps).z,
      texts[0].props.z,
      shapes[0].props.z,
      (photos[1].props as PhotoProps).z,
    ];
  };

  it.each<[string, (store: EditorStore) => void, number[]]>([
    ['a photo to the front', (store) => store.bringToFront(1), [5, 2, 3, 4]],
    ['a photo to the back', (store) => store.sendToBack(2), [1, 2, 3, 0]],
    ['a text to the front', (store) => store.bringTextToFront('t1'), [1, 5, 3, 4]],
    ['a text to the back', (store) => store.sendTextToBack('t1'), [1, 0, 3, 4]],
    ['a shape to the front', (store) => store.bringShapeToFront('s1'), [1, 2, 5, 4]],
    ['a shape to the back', (store) => store.sendShapeToBack('s1'), [1, 2, 0, 4]],
  ])('puts %s of all kinds', async (_name, action, expected) => {
    const { store, expectOneUndoStep } = await loadedStore(mixed());

    await expectOneUndoStep(() => action(store));

    expect(order(store)).toEqual(expected);
  });

  it('changes nothing if the element is there already, or not on the canvas', async () => {
    const { store, expectNoChange } = await loadedStore(mixed());

    await expectNoChange(() => {
      store.bringToFront(2);
      store.sendToBack(1);
      store.bringToFront(3);
      store.sendToBack(99);
    });
  });
});

describe('EditorStore: look of photos', () => {
  const border = () => ({ ...defaultCollageSettings().defaultBorder, type: 'color' as const });
  const adjust = { brightness: 5, contrast: 0, tintColor: '#123456', tintStrength: 0 };

  it('sets the own border, shadow and adjustment of one photo', async () => {
    const actions: [Partial<PhotoProps>, (store: EditorStore) => void][] = [
      [{ border: border() }, (store) => store.setPhotoBorder(1, border())],
      [{ shadow: shadow() }, (store) => store.setPhotoShadow(1, shadow())],
      [{ adjust }, (store) => store.setPhotoAdjust(1, adjust)],
    ];
    const fixture = await loadedStore(mixed());
    for (const [change, action] of actions) {
      const before = fixture.state();
      action(fixture.store);
      expect(fixture.propsOf(1)).toEqual({ ...photoProps({ z: 1 }), ...change });
      expect(fixture.store.photos().slice(1)).toEqual(mixed().photos.slice(1));
      fixture.store.undo();
      expect(fixture.state()).toEqual(before);
      expect(fixture.store.canUndo()).toBe(false);
    }
  });

  it('makes no undo step for the same look', async () => {
    const { store, expectNoChange } = await loadedStore({
      photos: [
        placedPhoto(1, {
          border: border(),
          shadow: { ...shadow(), spreadMm: undefined },
          adjust,
        }),
        placedPhoto(2),
      ],
    });

    await expectNoChange(() => {
      store.setPhotoBorder(1, border());
      store.setPhotoShadow(1, shadow({ spreadMm: 0 }));
      store.setPhotoAdjust(1, { ...adjust });
      // Nothing set = the default of the collage, or no adjustment.
      store.setPhotoBorder(2, null);
      store.setPhotoShadow(2, null);
      store.setPhotoAdjust(2, null);
      store.setPhotoAdjust(2, { ...adjust, brightness: 0 });
    });
  });

  it('stores an adjustment without an effect as null', async () => {
    const { store, propsOf } = await loadedStore({ photos: [placedPhoto(1, { adjust })] });

    store.setPhotoAdjust(1, { ...adjust, brightness: 0 });

    expect(propsOf(1).adjust).toBeNull();
  });

  it('uses the default of the collage for all photos again', async () => {
    const own = { border: border(), shadow: shadow(), adjust };
    const photos = () => [placedPhoto(1, own), placedPhoto(2), stashPhoto(3)];

    const forBorder = await loadedStore({ photos: photos() });
    expect(forBorder.store.hasBorderOverrides()).toBe(true);
    const { photos: withoutBorder } = await forBorder.expectOneUndoStep(() =>
      forBorder.store.applyDefaultBorderToAll(),
    );
    expect(withoutBorder).toEqual([
      placedPhoto(1, { ...own, border: null }),
      placedPhoto(2),
      stashPhoto(3),
    ]);
    await forBorder.saved();
    expect(forBorder.store.hasBorderOverrides()).toBe(false);
    forBorder.store.applyDefaultBorderToAll();
    await forBorder.expectNoSave();
  });

  it('uses the default shadow of the collage for all photos again', async () => {
    const { store, expectOneUndoStep, saved, expectNoSave } = await loadedStore({
      photos: [placedPhoto(1, { shadow: shadow(), border: border() }), placedPhoto(2)],
    });

    const { photos } = await expectOneUndoStep(() => store.applyDefaultShadowToAll());

    expect(photos).toEqual([placedPhoto(1, { shadow: null, border: border() }), placedPhoto(2)]);
    await saved();
    store.applyDefaultShadowToAll();
    await expectNoSave();
  });

  it('gives one photo a frame ratio as one undo step', async () => {
    const square = { ...defaultFrameRatio(), kind: '1:1' as const };
    const one = await loadedStore(mixed());
    const after = await one.expectOneUndoStep(() => one.store.setPhotoFrameRatio(1, square));
    // The area of 60 × 40 mm stays.
    expect(one.propsOf(1).widthMm).toBeCloseTo(Math.sqrt(2400), 6);
    expect(one.propsOf(1).heightMm).toBeCloseTo(Math.sqrt(2400), 6);
    expect(after.photos.slice(1)).toEqual(mixed().photos.slice(1));
  });

  it('gives all placed photos a frame ratio; photos with the ratio stay', async () => {
    const square = { ...defaultFrameRatio(), kind: '1:1' as const };
    const squarePhoto = placedPhoto(4, { widthMm: 30, heightMm: 30 });
    const { store, expectOneUndoStep, propsOf, saved, expectNoSave } = await loadedStore({
      photos: [...mixed().photos, squarePhoto],
    });

    const { photos } = await expectOneUndoStep(() => store.applyFrameRatioToAll(square));

    for (const id of [1, 2]) {
      expect(propsOf(id).widthMm / propsOf(id).heightMm).toBeCloseTo(1, 9);
    }
    expect(photos.slice(2)).toEqual([stashPhoto(3), squarePhoto]);
    await saved();
    store.applyFrameRatioToAll(square);
    store.setPhotoFrameRatio(1, square);
    await expectNoSave();
  });

  it('changes nothing for a photo in the stash or an unknown one', async () => {
    const { store, expectNoChange } = await loadedStore(mixed());

    await expectNoChange(() => {
      for (const id of [3, 99]) {
        store.updatePhotoProps(id, photoProps());
        store.setPhotoBorder(id, border());
        store.setPhotoShadow(id, shadow());
        store.setPhotoAdjust(id, adjust);
        store.setPhotoFrameRatio(id, { ...defaultFrameRatio(), kind: '1:1' });
      }
    });
  });
});

describe('EditorStore: helper lines', () => {
  const line = (id: string, positionMm: number) => ({
    id,
    orientation: 'vertical' as const,
    positionMm,
  });
  const withLines = (enabled: boolean) => ({
    settings: {
      ...defaultCollageSettings(),
      helperLines: { enabled, lines: [line('a', 10), line('b', 20)], snapToPhoto: false },
    },
  });

  it('adds a line in the middle of the view, switches the lines on and selects it', async () => {
    const { store, expectOneUndoStep } = await loadedStore(withLines(false));

    let id = '';
    const after = await expectOneUndoStep(() => {
      id = store.addHelperLine('horizontal', { x: 50, y: 60 });
      expect(store.selectedHelperLine()?.id).toBe(id);
    });

    expect(after.settings).toEqual({
      ...withLines(false).settings,
      helperLines: {
        enabled: true,
        lines: [line('a', 10), line('b', 20), { id, orientation: 'horizontal', positionMm: 60 }],
        snapToPhoto: false,
      },
    });
  });

  it('moves and deletes one line', async () => {
    const moved = await loadedStore(withLines(true));
    const afterMove = await moved.expectOneUndoStep(() => moved.store.updateHelperLine('a', 15));
    expect(afterMove.settings.helperLines.lines).toEqual([line('a', 15), line('b', 20)]);

    moved.store.select({ kind: 'helperLine', id: 'a' });
    moved.store.deleteHelperLine('a');
    expect(moved.store.settings()!.helperLines.lines).toEqual([line('b', 20)]);
    expect(moved.store.selection()).toBeNull();
    moved.store.undo();
    expect(moved.store.settings()!.helperLines.lines).toEqual([line('a', 15), line('b', 20)]);
  });

  it('keeps the lines, but not the selection, when they are switched off', async () => {
    const { store, expectOneUndoStep } = await loadedStore(withLines(true));
    store.select({ kind: 'helperLine', id: 'a' });

    const after = await expectOneUndoStep(() => {
      store.setHelperLinesEnabled(false);
      expect(store.selection()).toBeNull();
    });

    expect(after.settings).toEqual(withLines(false).settings);
  });

  it('sets the snapping to the photo edge', async () => {
    const { store, expectOneUndoStep } = await loadedStore(withLines(false));

    const after = await expectOneUndoStep(() => store.setHelperLinesSnapToPhoto(true));

    expect(after.settings.helperLines).toEqual({
      ...withLines(false).settings.helperLines,
      snapToPhoto: true,
    });
  });

  it('makes no undo step without a change', async () => {
    const { store, expectNoChange } = await loadedStore(withLines(true));

    await expectNoChange(() => {
      store.updateHelperLine('a', 10);
      store.updateHelperLine('a', NaN);
      store.updateHelperLine('x', 5);
      store.deleteHelperLine('x');
      store.setHelperLinesEnabled(true);
      store.setHelperLinesSnapToPhoto(false);
    });
  });
});
