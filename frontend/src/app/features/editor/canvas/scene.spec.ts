import {
  collageShape,
  collageText,
  photoProps,
  placedPhoto,
  shadow,
  shapeProps,
  stashPhoto,
  textProps,
} from '../../../../testing/builders';
import { defaultCollageSettings, defaultImageFill } from '../../../core/models/collage';
import {
  applyShapeBox,
  applyTextBox,
  elementsByZ,
  sameGeometry,
  sameSceneStructure,
  Scene,
  sceneBackground,
  scenePhotos,
  sceneShapes,
  sceneTexts,
} from './scene';

const COLLAGE_ID = 7;
const fillWith = (photoId: number | null) => ({
  fillType: 'image' as const,
  imageFill: { ...defaultImageFill(), photoId },
});

function scene(overrides: Partial<Scene> = {}): Scene {
  const { page, background, defaultBorder, defaultShadow } = defaultCollageSettings();
  return {
    page,
    background,
    defaultBorder,
    defaultShadow,
    photos: scenePhotos([placedPhoto(1), placedPhoto(2)], COLLAGE_ID),
    texts: sceneTexts([collageText('t1')], [], COLLAGE_ID),
    shapes: sceneShapes([collageShape('s1')], [], COLLAGE_ID),
    selection: null,
    snapTargets: null,
    snapToObjects: false,
    objectsSnapToPhoto: false,
    snapToPhoto: false,
    helperLines: [],
    ...overrides,
  };
}

describe('scenePhotos', () => {
  it('has only the placed photos', () => {
    const photos = scenePhotos([stashPhoto(1), placedPhoto(2)], COLLAGE_ID);

    expect(photos).toEqual([
      {
        id: 2,
        url: '/api/collages/7/photos/2/file',
        image: { widthPx: 3000, heightPx: 2000 },
        props: photoProps({ z: 2 }),
      },
    ]);
  });
});

describe('image of a fill', () => {
  const photos = [stashPhoto(4)];

  it('is the photo, also if it is not placed', () => {
    const file = { photoId: 4, url: '/api/collages/7/photos/4/file' };

    expect(sceneTexts([collageText('t1', fillWith(4))], photos, COLLAGE_ID)[0].imageFile).toEqual(
      file,
    );
    expect(sceneShapes([collageShape('s1', fillWith(4))], photos, COLLAGE_ID)[0].imageFile).toEqual(
      file,
    );
  });

  it.each([
    ['the photo is gone', fillWith(99)],
    ['no photo is set', fillWith(null)],
    ['the type is another one', { ...fillWith(4), fillType: 'color' as const }],
  ])('is missing if %s', (_name, fill) => {
    const [text] = sceneTexts([collageText('t1', fill)], photos, COLLAGE_ID);
    const [shape] = sceneShapes([collageShape('s1', fill)], photos, COLLAGE_ID);

    expect(text).toEqual({ id: 't1', props: textProps(fill) });
    expect(shape).toEqual({ id: 's1', props: shapeProps(fill) });
  });
});

describe('sceneBackground', () => {
  const { background } = defaultCollageSettings();
  const withPhoto = (photoId: number | null, type: 'image' | 'color' = 'image') => ({
    ...background,
    type,
    image: { ...background.image, photoId },
  });

  it('has the file and size of the photo', () => {
    expect(sceneBackground(withPhoto(4), [stashPhoto(4)], COLLAGE_ID).imageFile).toEqual({
      url: '/api/collages/7/photos/4/file',
      image: { widthPx: 3000, heightPx: 2000 },
    });
  });

  it.each([withPhoto(99), withPhoto(null), withPhoto(4, 'color')])(
    'has no image without the photo or for another type',
    (settings) => {
      expect(sceneBackground(settings, [stashPhoto(4)], COLLAGE_ID)).toEqual(settings);
    },
  );
});

describe('elementsByZ', () => {
  const order = (value: Scene) => elementsByZ(value).map(({ element }) => element.id);

  it('has all kinds from back to front', () => {
    expect(
      order(
        scene({
          photos: scenePhotos([placedPhoto(1, { z: 5 }), placedPhoto(2, { z: -1 })], COLLAGE_ID),
          texts: sceneTexts([collageText('t1', { z: 0 })], [], COLLAGE_ID),
          shapes: sceneShapes([collageShape('s1', { z: 3 })], [], COLLAGE_ID),
        }),
      ),
    ).toEqual([2, 't1', 's1', 1]);
  });

  it('has photos, then shapes, then texts for the same z', () => {
    expect(
      order(
        scene({
          photos: scenePhotos([placedPhoto(2, { z: 1 }), placedPhoto(1, { z: 1 })], COLLAGE_ID),
          texts: sceneTexts([collageText('t1', { z: 1 })], [], COLLAGE_ID),
          shapes: sceneShapes([collageShape('s1', { z: 1 })], [], COLLAGE_ID),
        }),
      ),
    ).toEqual([2, 1, 's1', 't1']);
  });
});

describe('sameGeometry', () => {
  const props = photoProps();

  it('ignores z, border and shadow, and missing default values', () => {
    const border = defaultCollageSettings().defaultBorder;

    expect(sameGeometry(props, { ...props, z: 99, border, shadow: shadow() })).toBe(true);
    expect(sameGeometry(props, { ...props, imageRotationDeg: 0, mirrored: false })).toBe(true);
  });

  it.each([
    { cxMm: 1 },
    { cyMm: 1 },
    { widthMm: 1 },
    { heightMm: 1 },
    { rotationDeg: 1 },
    { crop: { x: 0, y: 0, width: 1, height: 0.5 } },
    { imageRotationDeg: 1 },
    { mirrored: true },
  ])('sees the change %o', (change) => {
    expect(sameGeometry(props, { ...props, ...change })).toBe(false);
  });
});

describe('sameSceneStructure', () => {
  it('is true if only single props, the selection or the snap settings are different', () => {
    const moved = scene({
      photos: scenePhotos([placedPhoto(1, { cxMm: 1 }), placedPhoto(2)], COLLAGE_ID),
      selection: { kind: 'photo', id: 1 },
      snapToObjects: true,
      helperLines: [{ id: 'h1', orientation: 'vertical', positionMm: 5 }],
    });

    expect(sameSceneStructure(scene(), moved)).toBe(true);
  });

  const { page, background, defaultBorder, defaultShadow } = defaultCollageSettings();
  it.each<[string, Partial<Scene>]>([
    ['page', { page: { ...page, widthMm: 5 } }],
    ['background', { background: { ...background, color: '#123456' } }],
    ['default border', { defaultBorder: { ...defaultBorder, type: 'color' } }],
    ['default shadow', { defaultShadow: { ...defaultShadow, enabled: true } }],
    ['elements', { texts: [] }],
    [
      'stacking order',
      { photos: scenePhotos([placedPhoto(1, { z: 3 }), placedPhoto(2)], COLLAGE_ID) },
    ],
    [
      'image file',
      { texts: [{ id: 't1', props: textProps(), imageFile: { photoId: 4, url: '/x' } }] },
    ],
  ])('is false for another %s', (_name, change) => {
    expect(sameSceneStructure(scene(), scene(change))).toBe(false);
  });
});

describe('applyTextBox and applyShapeBox', () => {
  const box = { cxMm: 1, cyMm: 2, widthMm: 30, heightMm: 40, rotationDeg: 270 };
  const invalid = { cxMm: NaN, cyMm: NaN, widthMm: NaN, heightMm: NaN, rotationDeg: NaN };

  it('takes over the box with a normalized rotation', () => {
    const { heightMm, ...textBox } = box;

    expect(applyTextBox(textProps(), textBox)).toEqual(
      textProps({ cxMm: 1, cyMm: 2, widthMm: 30, rotationDeg: -90 }),
    );
    expect(applyShapeBox(shapeProps(), box)).toEqual(
      shapeProps({ cxMm: 1, cyMm: 2, widthMm: 30, heightMm, rotationDeg: -90 }),
    );
  });

  it('has sides of at least 5 mm', () => {
    const tiny = { ...box, widthMm: 1, heightMm: -3 };

    expect(applyTextBox(textProps(), tiny).widthMm).toBe(5);
    expect(applyShapeBox(shapeProps(), tiny)).toMatchObject({ widthMm: 5, heightMm: 5 });
  });

  it('keeps the old values for invalid ones', () => {
    expect(applyTextBox(textProps(), invalid)).toEqual(textProps());
    expect(applyShapeBox(shapeProps(), invalid)).toEqual(shapeProps());
  });
});
