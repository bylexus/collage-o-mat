import { clampSidebarWidth, readStoredSidebarWidth, storeSidebarWidth } from './sidebar-layout';

const KEY = 'collageomat.sidebarWidth';

describe('clampSidebarWidth', () => {
  it.each([
    [500.4, 500],
    [319, 320],
    [-5, 320],
    [641, 640],
  ])('%d px gives %d px', (width, expected) => {
    expect(clampSidebarWidth(width)).toBe(expected);
  });
});

describe('stored side panel width', () => {
  it('reads what was stored', () => {
    storeSidebarWidth(555);

    expect(readStoredSidebarWidth()).toBe(555);
  });

  it('is 400 px without a stored value', () => {
    expect(readStoredSidebarWidth()).toBe(400);
  });

  it.each([
    ['', 400],
    ['wide', 400],
    ['Infinity', 400],
    ['99999', 640],
    ['0', 320],
  ])('reads the stored value "%s" as %d px', (stored, expected) => {
    localStorage.setItem(KEY, stored);

    expect(readStoredSidebarWidth()).toBe(expected);
  });
});
