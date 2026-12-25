// Layout and measurement of the glyphs of an overlay text. Plain module without Angular.
import { Text as KonvaText } from 'konva/lib/shapes/Text';
import { TextProps } from '../../../core/models/text';
import { ptToMm } from '../../../core/models/units';
import type { Rect } from '../geometry/rect';

/** Font size of the glyph measurement (`inkExtent`): large, so rounding to whole px has no effect. */
const INK_MEASURE_SIZE_PX = 200;
/** Margin (in font sizes) left and right of the image area for the antialiased glyph edges. */
const IMAGE_EDGE_MARGIN_EM = 0.02;

/** Konva `fontStyle` for the bold/italic flags. */
export function konvaFontStyle(props: Pick<TextProps, 'bold' | 'italic'>): string {
  if (props.bold && props.italic) {
    return 'italic bold';
  }
  return props.bold ? 'bold' : props.italic ? 'italic' : 'normal';
}

/** The Konva attributes that set where the glyphs are (same for the text and its ring texts). */
export function textLayoutAttrs(props: TextProps) {
  return {
    text: props.text,
    fontFamily: props.fontFamily,
    fontSize: ptToMm(props.fontSizePt),
    fontStyle: konvaFontStyle(props),
    align: props.align,
    width: props.widthMm,
  };
}

/**
 * The area of the drawn lines in the coordinates of `text` (origin = top-left of the box, no
 * padding): from the leftmost line start to the rightmost line end, and from the highest to the
 * lowest point of the drawn glyphs (`inkExtent`). A line wider than the box starts at a negative x
 * (align center or right). Empty without lines.
 */
export function visibleTextRect(text: KonvaText): Rect {
  const lines = text.textArr;
  if (lines.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const starts = lineStarts(text);
  const left = Math.min(...starts);
  const right = Math.max(...lines.map((line, index) => starts[index] + line.width));
  const { top, bottom } = inkExtent(text);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * The area an image fill covers: `visibleTextRect`, made wider where glyphs reach out of their line
 * (side overhang of italic and script fonts). The image is not repeated, so letter parts outside
 * this area would stay empty. Empty without visible width.
 */
export function imageFillArea(text: KonvaText): Rect {
  const area = visibleTextRect(text);
  if (!(area.width > 0 && area.height > 0)) {
    return area;
  }
  const { left, right } = inkExtent(text);
  const margin = text.fontSize() * IMAGE_EDGE_MARGIN_EM;
  const x = Math.min(area.x, left) - margin;
  return { ...area, x, width: Math.max(area.x + area.width, right) + margin - x };
}

/**
 * Width / height of the area an image fill of this text covers (`imageFillArea`); 1 if the area is
 * empty. Measures with the currently loaded font.
 */
export function textFillAspect(props: TextProps): number {
  const text = new KonvaText({ wrap: 'word', ...textLayoutAttrs(props) });
  const { width, height } = imageFillArea(text);
  text.destroy();
  return width > 0 && height > 0 ? width / height : 1;
}

/** Start x of each line, as `Konva.Text` places it. */
function lineStarts(text: KonvaText): number[] {
  const boxWidth = text.width();
  const align = text.align();
  // Part of the free width left of a line.
  const shift = align === 'right' ? 1 : align === 'center' ? 0.5 : 0;
  return text.textArr.map((line) => (boxWidth - line.width) * shift);
}

/**
 * Outermost points of the drawn glyphs of all lines in the coordinates of `text`. Without visible
 * glyphs: top and bottom are those of the full text, left and right are empty (infinite).
 *
 * The line height has free space above and below most letters (e.g. below capitals), so a gradient
 * across it would not reach its end colours on the letters.
 */
function inkExtent(text: KonvaText): {
  top: number;
  bottom: number;
  left: number;
  right: number;
} {
  const fontSize = text.fontSize();
  const lineHeight = text.lineHeight() * fontSize;
  // Baseline of the first line, as `Konva.Text` places it (`_sceneFunc`).
  const font = text.measureSize('M');
  const baseline = (font.fontBoundingBoxAscent - font.fontBoundingBoxDescent + lineHeight) / 2;
  const scale = fontSize / INK_MEASURE_SIZE_PX;
  const probe = new KonvaText({
    fontFamily: text.fontFamily(),
    fontStyle: text.fontStyle(),
    fontSize: INK_MEASURE_SIZE_PX,
  });
  const starts = lineStarts(text);
  let top = Infinity;
  let bottom = -Infinity;
  let left = Infinity;
  let right = -Infinity;
  text.textArr.forEach((line, index) => {
    if (line.text.trim() === '') {
      return;
    }
    const ink = probe.measureSize(line.text);
    const y = baseline + index * lineHeight;
    top = Math.min(top, y - ink.actualBoundingBoxAscent * scale);
    bottom = Math.max(bottom, y + ink.actualBoundingBoxDescent * scale);
    left = Math.min(left, starts[index] - ink.actualBoundingBoxLeft * scale);
    right = Math.max(right, starts[index] + ink.actualBoundingBoxRight * scale);
  });
  probe.destroy();
  return bottom > top
    ? { top, bottom, left, right }
    : { top: 0, bottom: text.height(), left, right };
}
