import { photoProps, shadow } from '../../../testing/builders';
import { cropAspect, expectCovered, expectCrop } from '../../../testing/crops';
import { defaultCollageSettings } from '../../core/models/collage';
import { swapFrames, takeOverFrame } from './swap-frames';

const LANDSCAPE = { widthPx: 3000, heightPx: 2000 };
const PORTRAIT = { widthPx: 2000, heightPx: 3000 };
const border = { ...defaultCollageSettings().defaultBorder, type: 'color' as const };
const adjust = { brightness: 5, contrast: 0, tintColor: '#808080', tintStrength: 0 };

const frameA = { cxMm: 10, cyMm: 20, widthMm: 60, heightMm: 40, rotationDeg: 15, z: 3 };
const frameB = { cxMm: 90, cyMm: 70, widthMm: 20, heightMm: 30, rotationDeg: -5, z: 8 };
const look = { border, shadow: shadow(), adjust, imageRotationDeg: 20, mirrored: true };

describe('swapFrames', () => {
  it('exchanges centre, size, rotation and z; the look stays with the photo', () => {
    const a = { props: photoProps({ ...frameA, ...look }), image: LANDSCAPE };
    const b = { props: photoProps(frameB), image: PORTRAIT };

    const [newA, newB] = swapFrames(a, b);

    expect(newA).toEqual({ ...a.props, ...frameB, crop: newA.crop });
    expect(newB).toEqual({ ...b.props, ...frameA, crop: newB.crop });
  });

  it('covers the new frame without a distortion, also with a rotated image', () => {
    const a = { props: photoProps({ ...frameA, ...look }), image: LANDSCAPE };
    const b = { props: photoProps(frameB), image: PORTRAIT };

    const [newA, newB] = swapFrames(a, b);

    expect(cropAspect(newA.crop, LANDSCAPE)).toBeCloseTo(20 / 30, 9);
    expectCovered(newA.crop, LANDSCAPE, { rotationDeg: 20, mirrored: true });
    expect(cropAspect(newB.crop, PORTRAIT)).toBeCloseTo(60 / 40, 9);
    expectCovered(newB.crop, PORTRAIT);
  });

  it('keeps the crop centre of each photo if possible', () => {
    const crop = { x: 0.5, y: 0.5, width: 0.3, height: 0.3 };
    const a = { props: photoProps({ ...frameA, crop }), image: LANDSCAPE };
    const b = { props: photoProps(frameB), image: PORTRAIT };

    // A frame of 2:3 shows 4/9 of the width of the landscape image, around 0.65.
    expectCrop(swapFrames(a, b)[0].crop, 0.65 - 2 / 9, 0, 4 / 9, 1);
  });

  it('gives the first state after a second swap', () => {
    const a = { props: photoProps(frameA), image: LANDSCAPE };
    const b = { props: photoProps(frameB), image: PORTRAIT };

    const [newA, newB] = swapFrames(a, b);
    const [oldA, oldB] = swapFrames({ ...a, props: newA }, { ...b, props: newB });

    expect(oldA).toEqual({ ...a.props, crop: oldA.crop });
    expect(oldB).toEqual({ ...b.props, crop: oldB.crop });
    expectCrop(oldA.crop, 0, 0, 1, 1);
    expectCrop(oldB.crop, 0, 0, 1, 1);
  });
});

describe('takeOverFrame', () => {
  it('takes the frame, border and shadow, but not the values of the old image', () => {
    const placed = photoProps({ ...frameA, ...look });

    const result = takeOverFrame(placed, PORTRAIT);

    // A frame of 3:2 shows 4/9 of the height of the portrait image.
    expect(result).toEqual({ ...frameA, border, shadow: shadow(), crop: result.crop });
    expectCrop(result.crop, 0, 5 / 18, 1, 4 / 9);
  });

  it('keeps a missing border and shadow: the collage default applies', () => {
    const result = takeOverFrame(photoProps({ ...frameA, border: null }), LANDSCAPE);

    expect(result.border).toBeNull();
    expect(result).not.toHaveProperty('shadow');
  });
});
