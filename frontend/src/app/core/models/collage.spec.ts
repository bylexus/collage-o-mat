import { deepFreeze } from '../../../testing/helpers';
import { shadow } from '../../../testing/builders';
import {
  CollageSettings,
  customPageSettings,
  defaultCollageSettings,
  findFixedPreset,
  FIXED_PAGE_PRESETS,
  fixedPageSettings,
  isSquarePreset,
  normalizeBorder,
  normalizeSettings,
  normalizeShadow,
  orientedSize,
  pageLabel,
  PageOrientation,
  PagePresetId,
  thumbnailUrl,
} from './collage';

/** Complete settings in which no value is the default. */
function ownSettings(): CollageSettings {
  return {
    page: { preset: 'Custom', orientation: 'portrait', widthMm: 123.4, heightMm: 234.5, dpi: 150 },
    background: {
      type: 'image',
      color: '#010203',
      gradient: {
        kind: 'radial',
        from: '#111111',
        to: '#222222',
        angleDeg: 45,
        startPercent: 10,
        endPercent: 90,
        xPercent: 20,
        yPercent: 30,
      },
      image: { photoId: 12, overlayColor: '#333333', overlayOpacityPercent: 40, blurMm: 2 },
    },
    defaultBorder: {
      type: 'polaroid',
      color: {
        widthMm: 4,
        fillType: 'gradient',
        color: '#444444',
        gradient: { kind: 'radial', from: '#555555', to: '#666666', angleDeg: 90 },
        backdropBlurMm: 1,
      },
      polaroid: {
        format: 'spectra',
        fillType: 'gradient',
        color: '#77777780',
        gradient: { kind: 'radial', from: '#888888', to: '#999999', angleDeg: 91 },
        backdropBlurMm: 2,
      },
      corners: { color: '#aaaaaa', sizeMode: 'fixed', sizeMm: 11, sizePercent: 13 },
      radius: { sizeMode: 'fixed', sizeMm: 5, sizePercent: 6 },
    },
    defaultShadow: shadow(),
    mode: 'heap',
    grid: { rows: 2, cols: 3, gapMm: 1, marginMm: 2, randomOrder: true },
    center: {
      centerPhotoId: 9,
      sizePercent: 33,
      gapMm: 1,
      marginMm: 2,
      topCount: 1,
      middleCount: 2,
      bottomCount: 0,
      layout: 'masonry',
      topLines: 2,
      middleLines: 3,
      middleRows: 4,
      bottomLines: 5,
      randomOrder: true,
    },
    heap: {
      aspect: '3:2',
      coveragePercent: 200,
      sizeVariationPercent: 5,
      maxRotationDeg: 0,
      marginMm: 0,
    },
    masonry: { direction: 'columns', count: 4, gapMm: 0, marginMm: 1, randomOrder: true },
    blocks: { count: 6, gapMm: 0, marginMm: 1, randomOrder: true },
    snapGrid: { enabled: true, sizeMm: 7, snapToObjects: true, objectsSnapToPhoto: true },
    helperLines: {
      enabled: true,
      lines: [
        { id: 'a', orientation: 'vertical', positionMm: 0 },
        { id: 'b', orientation: 'horizontal', positionMm: -3.5 },
      ],
      snapToPhoto: true,
    },
    displayUnit: 'px',
  };
}

type Data = Record<string, unknown>;

/** Paths of all single values in `data`; lists are left out. */
function leafPaths(data: object, prefix: string[] = []): string[][] {
  return Object.entries(data).flatMap(([key, value]) => {
    const path = [...prefix, key];
    if (Array.isArray(value)) {
      return [];
    }
    return typeof value === 'object' && value !== null ? leafPaths(value, path) : [path];
  });
}

function valueAt(data: object, path: string[]): unknown {
  return path.reduce<unknown>((part, key) => (part as Data)[key], data);
}

/** A copy of `data` with another value at `path`; `undefined` removes the key. */
function withValue<T extends object>(data: T, path: string[], value: unknown): T {
  const copy = structuredClone(data);
  const parent = valueAt(copy, path.slice(0, -1)) as Data;
  const key = path[path.length - 1];
  if (value === undefined) {
    delete parent[key];
  } else {
    parent[key] = value;
  }
  return copy;
}

/** Fields that can be `null` (see `CollageSettings`). */
const NULLABLE = [
  'background.image.photoId',
  'grid.rows',
  'grid.cols',
  'center.centerPhotoId',
  'center.topCount',
  'center.middleCount',
  'center.bottomCount',
  'center.middleRows',
  'masonry.count',
  'blocks.count',
];

/** Fields with a fixed list of allowed texts. */
const CHOICES = [
  'page.preset',
  'page.orientation',
  'background.type',
  'background.gradient.kind',
  'defaultBorder.color.fillType',
  'defaultBorder.color.gradient.kind',
  'defaultBorder.polaroid.format',
  'defaultBorder.polaroid.fillType',
  'defaultBorder.polaroid.gradient.kind',
  'defaultBorder.corners.sizeMode',
  'defaultBorder.radius.sizeMode',
  'mode',
  'center.layout',
  'heap.aspect',
  'masonry.direction',
  'displayUnit',
];

/** Values that are not valid for the field at `path`; `undefined` = the field is missing. */
function wrongValues(path: string[]): unknown[] {
  const name = path.join('.');
  const own = valueAt(ownSettings(), path);
  const common = [undefined, {}, [], [1], ...(NULLABLE.includes(name) ? [] : [null])];
  switch (typeof own) {
    case 'number':
      return [...common, NaN, Infinity, -Infinity, '5', '', true];
    case 'boolean':
      return [...common, 0, 1, 'true'];
    default:
      return [...common, 5, true, ...(CHOICES.includes(name) ? ['', 'unknown', 'toString'] : [])];
  }
}

describe('normalizeSettings', () => {
  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a list', [1, 2]],
    ['a text', '{"mode":"heap"}'],
    ['a number', 5],
    ['an empty document', {}],
  ])('gives complete default settings for %s', (_name, raw) => {
    const defaults = defaultCollageSettings();

    // The only exception: old collages without `center.layout` had the grid layout.
    expect(normalizeSettings(raw)).toEqual({
      ...defaults,
      center: { ...defaults.center, layout: 'grid' },
    });
  });

  it('keeps every valid value', () => {
    const own = deepFreeze(ownSettings());

    expect(normalizeSettings(own)).toEqual(own);
  });

  it('has no default value in the test data, so a lost value is always visible', () => {
    const same = leafPaths(ownSettings()).filter((path) =>
      Object.is(valueAt(ownSettings(), path), valueAt(defaultCollageSettings(), path)),
    );

    expect(same).toEqual([]);
  });

  it.each(
    leafPaths(defaultCollageSettings())
      .map((path) => path.join('.'))
      // Selects if the border is valid: see the tests of `normalizeBorder`.
      .filter((name) => name !== 'defaultBorder.type'),
  )('replaces only %s if it is missing or wrong', (name) => {
    const path = name.split('.');
    const fallback = name === 'center.layout' ? 'grid' : valueAt(defaultCollageSettings(), path);

    for (const wrong of wrongValues(path)) {
      const raw = deepFreeze(withValue(ownSettings(), path, wrong));

      expect(normalizeSettings(raw), `value ${String(wrong)}`).toEqual(
        withValue(ownSettings(), path, fallback),
      );
    }
  });

  it.each(NULLABLE)('keeps null in %s', (name) => {
    const raw = withValue(ownSettings(), name.split('.'), null);

    expect(normalizeSettings(raw)).toEqual(raw);
  });

  it.each(Object.keys(defaultCollageSettings()) as (keyof CollageSettings)[])(
    'replaces only the section %s if it has the wrong type',
    (section) => {
      const expected = {
        ...ownSettings(),
        [section]: normalizeSettings({})[section],
      };

      for (const wrong of [undefined, null, 5, 'text', [1]]) {
        expect(normalizeSettings(withValue(ownSettings(), [section], wrong))).toEqual(expected);
      }
    },
  );

  it('drops unknown fields', () => {
    const raw = { ...ownSettings(), extra: 1, grid: { ...ownSettings().grid, extra: 2 } };

    expect(normalizeSettings(raw)).toEqual(ownSettings());
  });

  it('takes no values from the prototype of the document', () => {
    const raw: unknown = JSON.parse('{"__proto__": {"mode": "heap"}, "mode": "constructor"}');

    const settings = normalizeSettings(raw);

    expect(settings.mode).toBe('grid');
    expect(({} as Data)['mode']).toBeUndefined();
  });

  it('changes nothing in a second run', () => {
    const damaged = {
      page: { preset: 'A3', widthMm: 'x' },
      background: { gradient: { startPercent: 80, endPercent: 20, xPercent: -5 } },
      defaultBorder: { widthMm: 3, color: '#fff' },
      helperLines: { lines: [{ id: 'a' }, { id: 'b', orientation: 'vertical', positionMm: 1 }] },
    };
    const once = normalizeSettings(damaged);

    expect(normalizeSettings(once)).toEqual(once);
  });

  it('gives each call its own objects', () => {
    const first = normalizeSettings({});
    const second = normalizeSettings({});
    first.background.gradient.from = '#123456';
    first.defaultBorder.color.gradient.to = '#123456';
    first.helperLines.lines.push({ id: 'a', orientation: 'vertical', positionMm: 1 });
    first.grid.rows = 9;

    expect(second).toEqual(normalizeSettings({}));
    expect(defaultCollageSettings().helperLines.lines).toEqual([]);
    expect(defaultCollageSettings().defaultBorder.color.gradient.to).toBe('#000000');
  });

  it('limits the position of the background gradient to 0..100 %, with the end behind the start', () => {
    const position = (gradient: object) => {
      const { startPercent, endPercent, xPercent, yPercent } = normalizeSettings({
        background: { gradient },
      }).background.gradient;
      return [startPercent, endPercent, xPercent, yPercent];
    };

    expect(position({ startPercent: -1, endPercent: 101, xPercent: -9, yPercent: 1e9 })).toEqual([
      0, 100, 0, 100,
    ]);
    expect(position({ startPercent: 70, endPercent: 30 })).toEqual([70, 70, 50, 50]);
    expect(position({ startPercent: 40, endPercent: 40 })).toEqual([40, 40, 50, 50]);
  });

  it('drops only the invalid helper lines', () => {
    const line = { id: 'a', orientation: 'vertical', positionMm: 10 };
    const settings = normalizeSettings({
      helperLines: {
        lines: [
          line,
          null,
          'text',
          [line],
          { ...line, id: '' },
          { ...line, id: 5 },
          { ...line, id: 'b', orientation: 'diagonal' },
          { ...line, id: 'c', positionMm: '10' },
          { ...line, id: 'd', positionMm: NaN },
          // Same id as the first line.
          { ...line, positionMm: 20 },
          // The id of a dropped line is free.
          { id: 'b', orientation: 'horizontal', positionMm: 30, extra: 1 },
        ],
      },
    });

    expect(settings.helperLines.lines).toEqual([
      line,
      { id: 'b', orientation: 'horizontal', positionMm: 30 },
    ]);
  });
});

describe('normalizeBorder', () => {
  const defaults = ownSettings().defaultBorder;

  it.each([
    ['the old format', { widthMm: 3, color: '#ffffff' }],
    ['an unknown type', { ...defaultCollageSettings().defaultBorder, type: 'wood' }],
    ['no border', null],
  ])('uses the default border for %s', (_name, raw) => {
    expect(normalizeBorder(raw, defaults)).toEqual(defaults);
  });

  it('completes a border from before the gradient, blur and radius existed', () => {
    const raw = { type: 'color', color: { widthMm: 8, color: '#abcdef' } };

    expect(normalizeBorder(raw, defaults)).toEqual({
      ...defaults,
      type: 'color',
      color: { ...defaults.color, widthMm: 8, color: '#abcdef' },
    });
  });
});

describe('normalizeShadow', () => {
  it('gives a shadow from before the spread existed the spread 0', () => {
    const { spreadMm: _spread, ...old } = shadow();

    expect(normalizeShadow(old, { ...old, spreadMm: undefined })).toEqual({ ...old, spreadMm: 0 });
  });
});

describe('page sizes', () => {
  it.each<[PagePresetId, PageOrientation, number, number]>([
    ['A5', 'portrait', 148, 210],
    ['A4', 'portrait', 210, 297],
    ['A4', 'landscape', 297, 210],
    ['A3', 'landscape', 420, 297],
    ['Letter', 'portrait', 215.9, 279.4],
    ['30x30', 'portrait', 300, 300],
    ['30x30', 'landscape', 300, 300],
  ])('%s %s is %d × %d mm', (preset, orientation, widthMm, heightMm) => {
    expect(fixedPageSettings(preset as Exclude<PagePresetId, 'Custom'>, orientation)).toEqual({
      preset,
      orientation,
      widthMm,
      heightMm,
      dpi: 300,
    });
  });

  it('keeps the given DPI', () => {
    expect(fixedPageSettings('A4', 'portrait', 72).dpi).toBe(72);
    expect(customPageSettings({ widthMm: 10, heightMm: 20 }, 600).dpi).toBe(600);
  });

  it('throws for an unknown preset', () => {
    expect(() => fixedPageSettings('B5' as never, 'portrait')).toThrow();
  });

  it('turns a size independent of the order of its sides', () => {
    const portrait = { widthMm: 10, heightMm: 20 };
    const landscape = { widthMm: 20, heightMm: 10 };

    for (const size of [portrait, landscape]) {
      expect(orientedSize(size, 'portrait')).toEqual(portrait);
      expect(orientedSize(size, 'landscape')).toEqual(landscape);
    }
  });

  it.each<[number, number, PageOrientation]>([
    [200, 100, 'landscape'],
    [100, 200, 'portrait'],
    [100, 100, 'portrait'],
  ])('a custom page of %d × %d mm is %s', (widthMm, heightMm, orientation) => {
    expect(customPageSettings({ widthMm, heightMm })).toEqual({
      preset: 'Custom',
      orientation,
      widthMm,
      heightMm,
      dpi: 300,
    });
  });

  it('knows the square preset and has no fixed preset for Custom', () => {
    expect(FIXED_PAGE_PRESETS.filter(isSquarePreset).map((preset) => preset.id)).toEqual(['30x30']);
    expect(findFixedPreset('Custom')).toBeUndefined();
    expect(findFixedPreset('A3')?.portrait).toEqual({ widthMm: 297, heightMm: 420 });
  });
});

describe('pageLabel', () => {
  it('shows a preset with its orientation, a square preset without', () => {
    expect(pageLabel(fixedPageSettings('A4', 'landscape'))).toBe('A4 landscape');
    expect(pageLabel(fixedPageSettings('A5', 'portrait'), 'px')).toBe('A5 portrait');
    expect(pageLabel(fixedPageSettings('30x30', 'landscape'))).toBe('30 × 30 cm');
  });

  it('shows a custom size in the display unit', () => {
    // 1 inch × 2 inches.
    const page = customPageSettings({ widthMm: 25.4, heightMm: 50.8 }, 300);

    expect(pageLabel(page)).toBe('25.4 × 50.8 mm');
    expect(pageLabel(page, 'px')).toBe('300 × 600 px');
  });
});

describe('thumbnailUrl', () => {
  it('has the time of the thumbnail in milliseconds as version', () => {
    expect(thumbnailUrl(7, '1970-01-01T00:00:01.500Z')).toBe('/api/collages/7/thumbnail?v=1500');
  });
});
