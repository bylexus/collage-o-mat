import source from './messages.json';
import german from './messages.de.json';

const english: Record<string, string> = source.translations;
const translated: Record<string, string> = german.translations;

/**
 * The placeholders of a text, sorted: `{$name}`, and for a plural text its variable and the placeholders in
 * its cases (a case can use a placeholder more than once, so each one counts once there).
 */
function placeholdersOf(text: string): string[] {
  const simple = text.match(/\{\$\w+\}/g) ?? [];
  const icu = text.match(/\{VAR_\w+, \w+,/g) ?? [];
  const inCases = new Set(text.match(/\{INTERPOLATION\w*\}/g) ?? []);
  return [...simple, ...icu, ...inCases].sort();
}

describe('translations', () => {
  it('has a German text for each English id, and no others', () => {
    expect(german.locale).toBe('de');
    const ids = Object.keys(english);
    const germanIds = Object.keys(translated);

    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !(id in translated))).toEqual([]);
    expect(germanIds.filter((id) => !(id in english))).toEqual([]);
    expect(germanIds.filter((id) => translated[id].trim() === '')).toEqual([]);
  });

  it('has the same placeholders in both languages', () => {
    const different = Object.keys(english).filter(
      (id) => placeholdersOf(english[id]).join() !== placeholdersOf(translated[id] ?? '').join(),
    );

    expect(different).toEqual([]);
  });

  it('uses "ss" instead of "ß"', () => {
    expect(Object.keys(translated).filter((id) => translated[id].includes('ß'))).toEqual([]);
  });
});

describe('placeholdersOf', () => {
  it('finds all kinds of placeholders', () => {
    expect(placeholdersOf('{$a} × {$b_1}, {$a}')).toEqual(['{$a}', '{$a}', '{$b_1}']);
    expect(
      placeholdersOf('{VAR_PLURAL, plural, =1 {1 photo} other {{INTERPOLATION} photos}}'),
    ).toEqual(['{INTERPOLATION}', '{VAR_PLURAL, plural,']);
  });
});
