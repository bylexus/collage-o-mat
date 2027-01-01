import {
  duplicateShortcutLabel,
  isDeleteShortcut,
  isDuplicateShortcut,
  isEditable,
  isInControlArea,
  undoRedoCommand,
  undoRedoShortcutLabels,
} from './shortcuts';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';

const onPlatform = (userAgent: string) =>
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);

const ctrlKey = true;
const metaKey = true;
const shiftKey = true;
const altKey = true;

/** The key event as a listener gets it, pressed in `target`. */
function press(key: string, init: KeyboardEventInit = {}, target: Element = document.body) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

/** An element in the page; `html` has one element with the id `target`. */
function elementIn(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.querySelector<HTMLElement>('#target')!;
}

const EDITABLE = [
  '<input id="target">',
  '<textarea id="target"></textarea>',
  '<select id="target"></select>',
];
const CONTROL_AREAS = [
  '<div class="cdk-overlay-container"><button id="target"></button></div>',
  '<div class="editor-panel"><p><button id="target"></button></p></div>',
];

afterEach(() => {
  document.body.innerHTML = '';
});

describe('undoRedoCommand', () => {
  it.each([
    ['z', { ctrlKey }, 'undo'],
    ['z', { metaKey }, 'undo'],
    ['Z', { ctrlKey, shiftKey }, 'redo'],
    ['Z', { metaKey, shiftKey }, 'redo'],
    ['y', { ctrlKey }, 'redo'],
    // Cmd+Y opens the history of the browser on macOS.
    ['y', { metaKey }, null],
    ['y', { ctrlKey, shiftKey }, null],
    ['z', {}, null],
    ['z', { ctrlKey, altKey }, null],
    ['a', { ctrlKey }, null],
  ] as const)('%s with %o: %s', (key, init, command) => {
    expect(undoRedoCommand(press(key, init))).toBe(command);
  });

  it.each(EDITABLE)('leaves the keys to the field %s', (html) => {
    expect(undoRedoCommand(press('z', { ctrlKey }, elementIn(html)))).toBeNull();
  });
});

describe('isDeleteShortcut', () => {
  it.each(['Delete', 'Backspace'])('is %s without another key', (key) => {
    expect(isDeleteShortcut(press(key))).toBe(true);
    expect(isDeleteShortcut(press(key, { ctrlKey }))).toBe(false);
    expect(isDeleteShortcut(press(key, { metaKey }))).toBe(false);
    expect(isDeleteShortcut(press(key, { altKey }))).toBe(false);
  });

  it('is no other key', () => {
    expect(isDeleteShortcut(press('d'))).toBe(false);
  });

  it.each([...EDITABLE, ...CONTROL_AREAS])('is false in %s', (html) => {
    expect(isDeleteShortcut(press('Delete', {}, elementIn(html)))).toBe(false);
  });

  it('is false if another element has used the key', () => {
    const target = elementIn('<button id="target"></button>');
    target.addEventListener('keydown', (event) => event.preventDefault());

    expect(isDeleteShortcut(press('Delete', {}, target))).toBe(false);
  });
});

describe('isDuplicateShortcut', () => {
  it.each([MAC, IPAD])('is Cmd+D on %s', (userAgent) => {
    onPlatform(userAgent);

    expect(isDuplicateShortcut(press('d', { metaKey }))).toBe(true);
    expect(isDuplicateShortcut(press('d', { ctrlKey }))).toBe(false);
  });

  it.each([WINDOWS, LINUX])('is Ctrl+D on %s', (userAgent) => {
    onPlatform(userAgent);

    expect(isDuplicateShortcut(press('d', { ctrlKey }))).toBe(true);
    // With Caps Lock.
    expect(isDuplicateShortcut(press('D', { ctrlKey }))).toBe(true);
    expect(isDuplicateShortcut(press('d', { metaKey }))).toBe(false);
  });

  it('is nothing with more keys or another key', () => {
    onPlatform(WINDOWS);

    for (const init of [{ ctrlKey, metaKey }, { ctrlKey, shiftKey }, { ctrlKey, altKey }, {}]) {
      expect(isDuplicateShortcut(press('d', init))).toBe(false);
    }
    expect(isDuplicateShortcut(press('e', { ctrlKey }))).toBe(false);
  });

  it('is false in a field and for a used event', () => {
    onPlatform(WINDOWS);
    expect(isDuplicateShortcut(press('d', { ctrlKey }, elementIn(EDITABLE[0])))).toBe(false);

    const target = elementIn('<button id="target"></button>');
    target.addEventListener('keydown', (event) => event.preventDefault());
    expect(isDuplicateShortcut(press('d', { ctrlKey }, target))).toBe(false);
  });
});

describe('isEditable', () => {
  it('is true for a contenteditable element', () => {
    const target = elementIn('<div id="target"></div>');
    expect(isEditable(target)).toBe(false);

    // jsdom has no `isContentEditable`.
    Object.defineProperty(target, 'isContentEditable', { value: true });
    expect(isEditable(target)).toBe(true);
  });

  it('is false without an element', () => {
    expect(isEditable(null)).toBe(false);
    expect(isEditable(window)).toBe(false);
  });
});

describe('isInControlArea', () => {
  it('is true only in an overlay or the side panel', () => {
    for (const html of CONTROL_AREAS) {
      expect(isInControlArea(elementIn(html))).toBe(true);
    }
    expect(isInControlArea(elementIn('<div id="target"></div>'))).toBe(false);
    expect(isInControlArea(null)).toBe(false);
  });
});

describe('shortcut texts', () => {
  it('has the keys of the platform', () => {
    onPlatform(MAC);
    expect(undoRedoShortcutLabels()).toEqual({ undo: '⌘Z', redo: '⇧⌘Z' });
    expect(duplicateShortcutLabel()).toBe('⌘D');

    onPlatform(WINDOWS);
    expect(undoRedoShortcutLabels()).toEqual({ undo: 'Ctrl+Z', redo: 'Ctrl+Shift+Z' });
    expect(duplicateShortcutLabel()).toBe('Ctrl+D');
  });
});
