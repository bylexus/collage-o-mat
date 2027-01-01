import {
  choosePopoverPlacement,
  PopoverPlacementInput,
  popoverPlacementAt,
} from './popover-placement';

const edges = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});

/**
 * Window 1000 × 800, popover 300 × 200. The element is at the top in the middle, the toolbar below it, the
 * button at the left end of the toolbar.
 */
function input(overrides: Partial<PopoverPlacementInput> = {}): PopoverPlacementInput {
  return {
    popover: { width: 300, height: 200 },
    window: { width: 1000, height: 800 },
    element: edges(400, 100, 600, 300),
    toolbar: edges(380, 310, 620, 350),
    button: edges(390, 315, 420, 345),
    ...overrides,
  };
}

/** The element goes down to 650 px: below the toolbar there is not enough height. */
const LOW = {
  element: edges(400, 100, 600, 650),
  toolbar: edges(380, 660, 620, 700),
  button: edges(390, 665, 420, 695),
};

describe('choosePopoverPlacement', () => {
  it('is below the toolbar, centred on the button', () => {
    expect(choosePopoverPlacement(input())).toEqual({ side: 'below', left: 255, top: 358 });
  });

  it('stays in the window on the left and on the right', () => {
    const left = input({ button: edges(20, 315, 50, 345) });
    const right = input({ button: edges(960, 315, 990, 345) });

    expect(choosePopoverPlacement(left)).toMatchObject({ side: 'below', left: 8 });
    expect(choosePopoverPlacement(right)).toMatchObject({ side: 'below', left: 692 });
  });

  it('is on the right if there is no space below; it ends at the bottom of the element', () => {
    expect(choosePopoverPlacement(input(LOW))).toEqual({ side: 'right', left: 608, top: 450 });
  });

  it('is on the left if there is also no space on the right', () => {
    const element = edges(500, 100, 900, 650);

    expect(choosePopoverPlacement(input({ ...LOW, element }))).toEqual({
      side: 'left',
      left: 192,
      top: 450,
    });
  });

  it('is also beside the toolbar if it is so high that it goes down to it', () => {
    const popover = { width: 300, height: 700 };

    expect(choosePopoverPlacement(input({ ...LOW, popover }))).toEqual({
      side: 'right',
      left: 628,
      top: 8,
    });
  });

  it('takes the first side where most of it is visible if it fits nowhere', () => {
    // Below, 92 of 200 px are visible; on the right 240 of 300 px, on the left 280 of 300 px.
    const element = edges(288, 100, 752, 650);

    expect(choosePopoverPlacement(input({ ...LOW, element }))).toMatchObject({
      side: 'right',
      left: 760,
    });
  });

  it('takes the side that shows the most if most of it is visible nowhere', () => {
    // On the right 92 of 300 px, on the left 212 of 300 px.
    const element = edges(220, 100, 900, 650);

    expect(choosePopoverPlacement(input({ ...LOW, element }))).toMatchObject({
      side: 'left',
      left: -88,
    });
  });

  it('can always be reached if the element fills the window', () => {
    const { left, top } = choosePopoverPlacement(
      input({
        element: edges(-50, -50, 1050, 850),
        toolbar: edges(380, 790, 620, 830),
        button: edges(390, 795, 420, 825),
      }),
    );

    // At least 200 × 120 px are in the window, with the grip bar at the top.
    expect(Math.min(left + 300, 1000) - Math.max(left, 0)).toBeGreaterThanOrEqual(200);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(800 - top).toBeGreaterThanOrEqual(120);
  });
});

describe('popoverPlacementAt', () => {
  it('keeps the side, also if another one is better now', () => {
    expect(popoverPlacementAt('right', input())).toEqual({ side: 'right', left: 608, top: 100 });
    expect(popoverPlacementAt('left', input())).toEqual({ side: 'left', left: 92, top: 100 });
  });

  it('is null if less than 75 % is visible there', () => {
    const below = (bottom: number) =>
      popoverPlacementAt('below', input({ toolbar: edges(380, bottom - 40, 620, bottom) }));

    // 150 and 149 of 200 px are visible.
    expect(below(642)).toMatchObject({ side: 'below', top: 650 });
    expect(below(643)).toBeNull();
  });
});
