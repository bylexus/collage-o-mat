// Blocks arrangement: an area is cut again and again into two parts (slicing tree); a simulated annealing
// search finds cuts with little crop and similar photo sizes. Used by the blocks mode (full page) and by
// the blocks layout of the center mode (areas around the centre photo). Pure, no Angular.
import type { BlocksSettings, PageSize } from '../../../core/models/collage';
import { clamp, nonNegative, optionalCount, sum } from '../geometry/numbers';
import { contentRect, rectArea } from '../geometry/rect';
import type { Rect } from '../geometry/rect';
import { placeBesidePage } from './beside-page';
import { coverFrame, photoAspect } from './frame';
import type { LineDirection } from './justified-line';
import type { OrderRandom } from './masonry';
import type { ArrangePhoto, FrameMap } from './types';

/** Smallest number of photos on the page in the blocks mode. */
const MIN_PHOTO_COUNT = 1;

/** Number of search steps. */
const SEARCH_STEPS = 40_000;

/** Temperature at the start of the search; it goes down to 0 with the square of the remaining steps. */
const START_TEMPERATURE = 0.5;

/** Share of the search steps that rebuild a part of a tree; the other steps swap two photos. */
const REBUILD_SHARE = 0.5;

/**
 * Weight of the size difference in the score (higher = more similar sizes, but more crop). The 4th
 * power of the difference is used, so it acts mostly on the largest and the smallest photos.
 */
const SIZE_WEIGHT = 0.6;

/** Weight of the squared crop in the score (one large crop is worse than some small ones). */
const SQUARED_CROP_WEIGHT = 2;

/** Score of a photo whose frame has no valid size; finite, so that scores can be compared. */
const INVALID_FRAME_SCORE = 1000;

/** Probability that a random cut goes across the longer side of the rectangle. */
const LONG_SIDE_CUT_SHARE = 0.85;

/** A random cut puts this share of the photos into the first part, ± `CUT_SHARE_VARIATION`. */
const CUT_SHARE = 0.5;
const CUT_SHARE_VARIATION = 0.2;

/** Seed of the search without random order: the same photos always give the same result. */
const FIXED_SEED = 1;

/** A rectangle that is filled with blocks, with the photos it must hold (at least one). */
export interface BlockArea {
  rect: Rect;
  photos: readonly ArrangePhoto[];
}

/** One photo. */
interface Leaf {
  /** Index into the photos of all areas. */
  photo: number;
  aspect: number;
  count: 1;
}

/** Two parts side by side (`row`) or one above the other (`column`). */
interface Cut {
  direction: LineDirection;
  first: Tree;
  second: Tree;
  /** Combined aspect of the parts if no photo is cropped (without gaps). */
  aspect: number;
  /** Number of photos. */
  count: number;
}

/**
 * Slicing tree of a rectangle. Trees are never changed; a search step makes a new tree that shares
 * the unchanged parts.
 */
type Tree = Leaf | Cut;

/** The fixed input of the search. */
interface SearchInput {
  areas: readonly BlockArea[];
  /** One leaf per photo, in the order of the photos of all areas. */
  leaves: readonly Leaf[];
  gap: number;
  random: () => number;
}

/** One solution of the search (never changed): a tree and its score per area. */
interface SearchState {
  trees: readonly Tree[];
  scores: readonly number[];
}

/** Place of a photo: the area and the leaf number in its tree (0 = first). */
interface LeafPosition {
  area: number;
  leaf: number;
}

/**
 * Arranges the photos as blocks on the content area (page minus margin), see `blockFrames`.
 *
 * - `count` = number of photos on the page (rounded down, at least 1): the first ones in the given
 *   order. `null`, a non-finite value or more than the photo count = all photos.
 * - The other photos are placed beside the page (¼ page width) with z continuing.
 *
 * @param photos photos in arrangement order (the caller sorts by id, or shuffles if
 *   `blocks.randomOrder` is on)
 * @param random random source with values in [0, 1) (used only if `blocks.randomOrder` is on)
 */
export function arrangeBlocks(
  photos: readonly ArrangePhoto[],
  page: PageSize,
  blocks: BlocksSettings,
  random: () => number,
): FrameMap {
  if (photos.length === 0) {
    return new Map();
  }
  const count = optionalCount(blocks.count, MIN_PHOTO_COUNT) ?? photos.length;
  const area: BlockArea = {
    rect: contentRect(page, blocks.marginMm),
    photos: photos.slice(0, count),
  };
  const frames = blockFrames([area], nonNegative(blocks.gapMm), blocks.randomOrder ? random : null);
  placeBesidePage(photos.slice(count), page, frames.size).forEach((props, id) =>
    frames.set(id, props),
  );
  return frames;
}

/**
 * Fills each area with blocks of photos: an area is one photo, or two parts side by side or one above
 * the other, and each part again. A cut divides the space (without the gap) by the combined image
 * aspects of its parts, so most photos need little crop.
 *
 * - Search: starts with random trees and the photos in their order, then changes parts of the trees
 *   and swaps photos, also between areas (see `search`). The photo count of each area stays the same.
 * - z counts up from 0 over the areas, in an area from left to right / top to bottom through the tree.
 * - If an area is too small for its gaps, frames get the minimal frame size and can overlap.
 *
 * @param gap valid gap in mm (at least 0)
 * @param random random source with values in [0, 1), or `null` = a generator with a fixed seed, so the
 *   result for the same photos is always the same
 */
export function blockFrames(
  areas: readonly BlockArea[],
  gap: number,
  random: OrderRandom,
): FrameMap {
  const photos = areas.flatMap((area) => area.photos);
  const input: SearchInput = {
    areas,
    leaves: photos.map((photo, index) => ({ photo: index, aspect: photoAspect(photo), count: 1 })),
    gap,
    random: random ?? seededRandom(FIXED_SEED),
  };
  const trees = search(input);
  const frames: FrameMap = new Map();
  areas.forEach((area, index) => {
    visitLeaves(trees[index], area.rect, gap, (leaf, rect) => {
      const photo = photos[leaf.photo];
      frames.set(photo.id, coverFrame(photo, rect, frames.size));
    });
  });
  return frames;
}

/**
 * Simulated annealing over all areas together: a better solution is always accepted, a worse one with
 * a probability that falls with the score difference and the temperature. Returns the trees of
 * the best solution that was found.
 */
function search(input: SearchInput): readonly Tree[] {
  let current = startState(input);
  if (input.leaves.length < 2) {
    return current.trees;
  }
  let currentScore = sum(current.scores);
  let best = current;
  let bestScore = currentScore;
  for (let step = 0; step < SEARCH_STEPS; step++) {
    const temperature = START_TEMPERATURE * (1 - step / SEARCH_STEPS) ** 2;
    const next =
      input.random() < REBUILD_SHARE ? withRebuiltPart(current, input) : withSwap(current, input);
    const nextScore = sum(next.scores);
    if (input.random() < Math.exp((currentScore - nextScore) / temperature)) {
      current = next;
      currentScore = nextScore;
      if (currentScore < bestScore) {
        best = current;
        bestScore = currentScore;
      }
    }
  }
  return best.trees;
}

/** Random trees with the photos in input order. */
function startState(input: SearchInput): SearchState {
  let start = 0;
  const trees = input.areas.map(({ rect, photos }) => {
    const leaves = input.leaves.slice(start, start + photos.length);
    start += photos.length;
    return randomTree(leaves, rect, input.random);
  });
  return { trees, scores: trees.map((tree, area) => areaScore(area, tree, input)) };
}

/** The state with two photos swapped (in one area or between two areas). */
function withSwap(state: SearchState, input: SearchInput): SearchState {
  const photoCount = input.leaves.length;
  const firstIndex = randomIndex(photoCount, input.random);
  const secondIndex = (firstIndex + 1 + randomIndex(photoCount - 1, input.random)) % photoCount;
  const first = leafPosition(state.trees, firstIndex);
  const second = leafPosition(state.trees, secondIndex);
  const firstLeaf = leafAt(state.trees[first.area], first.leaf);
  const secondLeaf = leafAt(state.trees[second.area], second.leaf);
  const trees = [...state.trees];
  trees[first.area] = replaceLeaf(trees[first.area], first.leaf, secondLeaf);
  trees[second.area] = replaceLeaf(trees[second.area], second.leaf, firstLeaf);
  return withTrees(state, trees, input);
}

/** The state with a random part (a cut with all its photos) of one tree built again. */
function withRebuiltPart(state: SearchState, input: SearchInput): SearchState {
  const { area } = leafPosition(state.trees, randomIndex(input.leaves.length, input.random));
  const tree = state.trees[area];
  if (!isCut(tree)) {
    return state;
  }
  const cutNumber = randomIndex(tree.count - 1, input.random);
  const trees = [...state.trees];
  trees[area] = rebuildCut(tree, cutNumber, input.areas[area].rect, input);
  return withTrees(state, trees, input);
}

/** The state with new trees; only the scores of changed trees are computed again. */
function withTrees(state: SearchState, trees: readonly Tree[], input: SearchInput): SearchState {
  const scores = trees.map((tree, area) =>
    tree === state.trees[area] ? state.scores[area] : areaScore(area, tree, input),
  );
  return { trees, scores };
}

/** The area and the leaf number for a photo place counted over all trees. */
function leafPosition(trees: readonly Tree[], index: number): LeafPosition {
  let area = 0;
  let leaf = index;
  while (leaf >= trees[area].count) {
    leaf -= trees[area].count;
    area++;
  }
  return { area, leaf };
}

/** Leaf number `index` of the tree. */
function leafAt(tree: Tree, index: number): Leaf {
  if (!isCut(tree)) {
    return tree;
  }
  const { first, second } = tree;
  return index < first.count ? leafAt(first, index) : leafAt(second, index - first.count);
}

/** The tree with leaf number `index` replaced. */
function replaceLeaf(tree: Tree, index: number, leaf: Leaf): Tree {
  if (!isCut(tree)) {
    return leaf;
  }
  const { direction, first, second } = tree;
  return index < first.count
    ? createCut(direction, replaceLeaf(first, index, leaf), second)
    : createCut(direction, first, replaceLeaf(second, index - first.count, leaf));
}

/** The tree with one cut built again; cut 0 is the tree itself, then the cuts of `first`, of `second`. */
function rebuildCut(tree: Tree, cutNumber: number, rect: Rect, input: SearchInput): Tree {
  if (!isCut(tree) || cutNumber === 0) {
    return randomTree(leavesOf(tree), rect, input.random);
  }
  const { direction, first, second } = tree;
  const [firstRect, secondRect] = cutRects(tree, rect, input.gap);
  return cutNumber < first.count
    ? createCut(direction, rebuildCut(first, cutNumber - 1, firstRect, input), second)
    : createCut(direction, first, rebuildCut(second, cutNumber - first.count, secondRect, input));
}

/**
 * A random tree with the leaves in the given order: the leaves are divided near the middle and the
 * rectangle in proportion to them, mostly across its longer side. `leaves` must not be empty.
 */
function randomTree(leaves: readonly Leaf[], rect: Rect, random: () => number): Tree {
  const count = leaves.length;
  if (count === 1) {
    return leaves[0];
  }
  const share = CUT_SHARE + (random() * 2 - 1) * CUT_SHARE_VARIATION;
  const firstCount = clamp(Math.round(count * share), 1, count - 1);
  const cutLongSide = random() < LONG_SIDE_CUT_SHARE;
  const direction: LineDirection = rect.width > rect.height === cutLongSide ? 'row' : 'column';
  const [firstRect, secondRect] = divideRect(rect, direction, firstCount / count, 0);
  return createCut(
    direction,
    randomTree(leaves.slice(0, firstCount), firstRect, random),
    randomTree(leaves.slice(firstCount), secondRect, random),
  );
}

/** A cut with the combined aspect and photo count of its parts. */
function createCut(direction: LineDirection, first: Tree, second: Tree): Cut {
  const length = lengthAlong(direction, first.aspect) + lengthAlong(direction, second.aspect);
  return {
    direction,
    first,
    second,
    aspect: lengthAlong(direction, length),
    count: first.count + second.count,
  };
}

/** Score of an area (lower is better): the sum of the photo scores. */
function areaScore(area: number, tree: Tree, { areas, gap }: SearchInput): number {
  const { rect } = areas[area];
  const meanArea = rectArea(rect) / tree.count;
  let score = 0;
  visitLeaves(tree, rect, gap, (leaf, frame) => {
    score += photoScore(leaf.aspect, frame, meanArea);
  });
  return score;
}

/**
 * Score of one photo: `c + SQUARED_CROP_WEIGHT × c² + SIZE_WEIGHT × ln(frame area / mean area)⁴` with
 * the cropped fraction `c` of the image.
 */
function photoScore(aspect: number, frame: Rect, meanArea: number): number {
  if (!(frame.width > 0) || !(frame.height > 0)) {
    return INVALID_FRAME_SCORE;
  }
  const stretch = frame.width / frame.height / aspect;
  const crop = 1 - Math.min(stretch, 1 / stretch);
  const squaredSizeDifference = Math.log(rectArea(frame) / meanArea) ** 2;
  return crop + SQUARED_CROP_WEIGHT * crop ** 2 + SIZE_WEIGHT * squaredSizeDifference ** 2;
}

/** Calls `visit` with each leaf and its rectangle, from left to right / top to bottom. */
function visitLeaves(
  tree: Tree,
  rect: Rect,
  gap: number,
  visit: (leaf: Leaf, rect: Rect) => void,
): void {
  if (!isCut(tree)) {
    visit(tree, rect);
    return;
  }
  const [firstRect, secondRect] = cutRects(tree, rect, gap);
  visitLeaves(tree.first, firstRect, gap, visit);
  visitLeaves(tree.second, secondRect, gap, visit);
}

/** All leaves of the tree in their order. */
function leavesOf(tree: Tree): Leaf[] {
  return isCut(tree) ? [...leavesOf(tree.first), ...leavesOf(tree.second)] : [tree];
}

/** The rectangles of the two parts of a cut: divided by the natural lengths of the parts. */
function cutRects({ direction, first, second }: Cut, rect: Rect, gap: number): [Rect, Rect] {
  const firstLength = lengthAlong(direction, first.aspect);
  const secondLength = lengthAlong(direction, second.aspect);
  return divideRect(rect, direction, firstLength / (firstLength + secondLength), gap);
}

/** Relative length along the direction for an aspect (row: aspect, column: 1 / aspect), and back. */
function lengthAlong(direction: LineDirection, aspect: number): number {
  return direction === 'row' ? aspect : 1 / aspect;
}

/** Divides the rectangle minus the gap; the first part gets `share`. No side is smaller than 0. */
function divideRect(
  rect: Rect,
  direction: LineDirection,
  share: number,
  gap: number,
): [Rect, Rect] {
  const { x, y, width, height } = rect;
  if (direction === 'row') {
    const available = Math.max(0, width - gap);
    const first = available * share;
    return [
      { x, y, width: first, height },
      { x: x + first + gap, y, width: available - first, height },
    ];
  }
  const available = Math.max(0, height - gap);
  const first = available * share;
  return [
    { x, y, width, height: first },
    { x, y: y + first + gap, width, height: available - first },
  ];
}

/** True for an inner node. */
function isCut(tree: Tree): tree is Cut {
  return 'direction' in tree;
}

/** Random whole number in `0..count - 1`. */
function randomIndex(count: number, random: () => number): number {
  return Math.floor(random() * count);
}

/** Random source with values in [0, 1) that always gives the same values for a seed (mulberry32). */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
  };
}
