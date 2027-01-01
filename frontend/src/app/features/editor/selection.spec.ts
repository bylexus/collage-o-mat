import {
  EditorSelection,
  sameSelection,
  selectedHelperLineIdOf,
  selectedPhotoIdOf,
  selectedShapeIdOf,
  selectedTextIdOf,
} from './selection';

describe('sameSelection', () => {
  it('compares kind and id', () => {
    expect(sameSelection({ kind: 'text', id: 'a' }, { kind: 'text', id: 'a' })).toBe(true);
    expect(sameSelection(null, null)).toBe(true);
    expect(sameSelection({ kind: 'text', id: 'a' }, { kind: 'text', id: 'b' })).toBe(false);
    expect(sameSelection({ kind: 'text', id: 'a' }, { kind: 'shape', id: 'a' })).toBe(false);
    expect(sameSelection({ kind: 'photo', id: 1 }, null)).toBe(false);
    expect(sameSelection(null, { kind: 'photo', id: 1 })).toBe(false);
  });
});

describe('id of the selected element', () => {
  it.each<[EditorSelection, unknown[]]>([
    [{ kind: 'photo', id: 0 }, [0, null, null, null]],
    [{ kind: 'text', id: 't' }, [null, 't', null, null]],
    [{ kind: 'shape', id: 's' }, [null, null, 's', null]],
    [{ kind: 'helperLine', id: 'h' }, [null, null, null, 'h']],
    [null, [null, null, null, null]],
  ])('is there only for its own kind: %j', (selection, expected) => {
    expect([
      selectedPhotoIdOf(selection),
      selectedTextIdOf(selection),
      selectedShapeIdOf(selection),
      selectedHelperLineIdOf(selection),
    ]).toEqual(expected);
  });
});
