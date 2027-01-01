import { collageShape, shadow, shapeProps } from '../../../testing/builders';
import { deepFreeze } from '../../../testing/helpers';
import { CollageShape, ShapeForm } from '../../core/models/shape';
import { newShapeProps, normalizeShape, withShapeForm } from './shape-props';

/** A shape as the server sends it: the stored JSON, whatever it contains. */
function stored(props: unknown): CollageShape {
  return deepFreeze({ id: 's1', props } as CollageShape);
}

/** Loaded form of a stored form. */
function loadedForm(form: unknown): ShapeForm {
  return normalizeShape(stored({ ...shapeProps(), form })).props.form;
}

const star = (spikes: number, depthPercent: number): ShapeForm => ({
  kind: 'star',
  spikes,
  depthPercent,
});

describe('normalizeShape', () => {
  it('keeps every valid value', () => {
    const shape = deepFreeze(
      collageShape('s1', {
        form: star(7, 20.5),
        radius: { sizeMode: 'fixed', sizeMm: 3, sizePercent: 4 },
        cxMm: -5,
        cyMm: 0,
        widthMm: 0.5,
        heightMm: 900,
        rotationDeg: -170,
        z: -3,
        fillType: 'image',
        color: '#01020304',
        gradient: { ...shapeProps().gradient, kind: 'radial', xPercent: 0, endPercent: 50 },
        imageFill: { ...shapeProps().imageFill, photoId: 8, zoom: 3 },
        border: {
          enabled: true,
          widthMm: 2,
          fillType: 'gradient',
          color: '#abcdef',
          gradient: { kind: 'radial', from: '#111111', to: '#222222', angleDeg: 5 },
        },
        shadow: shadow(),
        backdropBlurMm: 4,
      }),
    );

    expect(normalizeShape(shape)).toEqual(shape);
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['an empty object', {}],
    ['a list', [1]],
    [
      'only wrong types',
      {
        form: 'star',
        radius: 5,
        cxMm: '1',
        widthMm: null,
        heightMm: NaN,
        z: Infinity,
        border: [],
        shadow: 'dark',
        imageFill: null,
        gradient: 1,
        backdropBlurMm: {},
      },
    ],
  ])('gives a complete oval for %s', (_name, props) => {
    const shape = normalizeShape(stored(props));

    expect(shape.id).toBe('s1');
    expect(shape.props).toEqual({
      ...newShapeProps('oval', { widthMm: 0, heightMm: 0 }, 0),
      widthMm: 50,
      heightMm: 50,
    });
  });

  it('limits corners, spikes and depth and rounds the counts', () => {
    expect(loadedForm({ kind: 'polygon', corners: 2 })).toEqual({ kind: 'polygon', corners: 3 });
    expect(loadedForm({ kind: 'polygon', corners: 3 })).toEqual({ kind: 'polygon', corners: 3 });
    expect(loadedForm({ kind: 'polygon', corners: 24 })).toEqual({ kind: 'polygon', corners: 24 });
    expect(loadedForm({ kind: 'polygon', corners: 1e9 })).toEqual({ kind: 'polygon', corners: 24 });
    expect(loadedForm({ kind: 'polygon', corners: 5.4 })).toEqual({ kind: 'polygon', corners: 5 });
    expect(loadedForm({ kind: 'polygon' })).toEqual({ kind: 'polygon', corners: 4 });
    expect(loadedForm({ kind: 'star', spikes: 51, depthPercent: 96 })).toEqual(star(50, 95));
    expect(loadedForm({ kind: 'star', spikes: -1, depthPercent: 0 })).toEqual(star(3, 5));
    expect(loadedForm({ kind: 'star', spikes: 7.6, depthPercent: 20.5 })).toEqual(star(8, 20.5));
    expect(loadedForm({ kind: 'star', spikes: '9', depthPercent: NaN })).toEqual(star(5, 38));
  });

  it('gives an oval for an unknown form and drops values of other forms', () => {
    expect(loadedForm({ kind: 'cloud', corners: 5 })).toEqual({ kind: 'oval' });
    expect(loadedForm({ kind: 'heart', corners: 5 })).toEqual({ kind: 'heart' });
  });

  it('changes nothing in a second run', () => {
    const once = normalizeShape(stored({ form: { kind: 'star', spikes: 99 }, widthMm: 'x' }));

    expect(normalizeShape(once)).toEqual(once);
  });
});

describe('newShapeProps', () => {
  const page = { widthMm: 200, heightMm: 100 };

  it.each(['oval', 'polygon', 'star', 'heart'] as const)(
    'puts a new %s in the middle of the page, 30 %% of the shorter side wide',
    (kind) => {
      const props = newShapeProps(kind, page, 5);

      expect(props).toMatchObject({ form: { kind }, cxMm: 100, cyMm: 50, z: 5, rotationDeg: 0 });
      expect(props.widthMm).toBeCloseTo(30, 9);
      expect(props.border.enabled).toBe(false);
      expect(props.shadow.enabled).toBe(false);
    },
  );

  it('gives a circle, a square and a heart of the ratio 1.1', () => {
    expect(newShapeProps('oval', page, 0).heightMm).toBeCloseTo(30, 9);
    expect(newShapeProps('polygon', page, 0).heightMm).toBeCloseTo(30, 9);
    expect(newShapeProps('heart', page, 0).heightMm).toBeCloseTo(30 / 1.1, 9);
  });

  it('gives a regular five-pointed star', () => {
    const props = newShapeProps('star', page, 0);

    expect(props.form).toEqual(star(5, 38));
    // Bounding box of a regular pentagram with the radius 1: 2·sin 72° wide, 1 + cos 36° high.
    const ratio = (2 * Math.sin((72 * Math.PI) / 180)) / (1 + Math.cos((36 * Math.PI) / 180));
    expect(props.widthMm / props.heightMm).toBeCloseTo(ratio, 6);
  });
});

describe('withShapeForm', () => {
  const square = deepFreeze(shapeProps({ widthMm: 40, heightMm: 40, rotationDeg: 20 }));

  it('gives a regular shape the regular ratio of the new form', () => {
    const triangle = withShapeForm(square, { kind: 'polygon', corners: 3 });

    // An equilateral triangle: height = width · √3 / 2.
    expect(triangle).toEqual({
      ...square,
      form: { kind: 'polygon', corners: 3 },
      heightMm: expect.closeTo((40 * Math.sqrt(3)) / 2, 5),
    });
  });

  it('keeps the box of a stretched shape', () => {
    const stretched = deepFreeze(shapeProps({ widthMm: 40, heightMm: 30 }));

    expect(withShapeForm(stretched, { kind: 'polygon', corners: 3 })).toEqual({
      ...stretched,
      form: { kind: 'polygon', corners: 3 },
    });
  });

  it('gives the same props for the same form', () => {
    expect(withShapeForm(square, { kind: 'polygon', corners: 4 })).toBe(square);
  });
});
