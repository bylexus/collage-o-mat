// The elements of one kind on the canvas. Plain class without Angular; owned by `CollageRenderer`.
import type { FrameBox } from '../geometry/transform';
import type { ElementView } from './element-view';
import type { SelectionTransformer } from './selection-transformer';

/** A photo, text or shape of the scene. The height of a text follows from its wrapped lines. */
interface SceneItem {
  id: number | string;
  props: Omit<FrameBox, 'heightMm'>;
}

/** How a gesture changes the elements of one kind. */
interface ElementRules<E extends SceneItem> {
  /**
   * The props of the element with another box. `keepAspect`: the box has the aspect from before the
   * gesture (move, rotation, resize with a fixed aspect).
   */
  applyBox(element: E, box: FrameBox, keepAspect: boolean): E['props'];
  /** A committed gesture has changed the props of an element. */
  onChange(id: E['id'], props: E['props']): void;
}

/** The scene elements of one kind with their views, their selection handles and their rules. */
export class ElementSet<V extends ElementView, E extends SceneItem> {
  /** The elements of the last scene. */
  private items: readonly E[] = [];
  private readonly viewsById = new Map<E['id'], V>();

  constructor(
    readonly transformer: SelectionTransformer<V>,
    readonly rules: ElementRules<E>,
  ) {}

  get elements(): readonly E[] {
    return this.items;
  }

  get views(): readonly V[] {
    return [...this.viewsById.values()];
  }

  element(id: E['id']): E | undefined {
    return this.items.find((item) => item.id === id);
  }

  view(id: E['id']): V | undefined {
    return this.viewsById.get(id);
  }

  /** Takes the elements of a new scene and removes the views of those that are gone. */
  setElements(elements: readonly E[]): void {
    this.items = elements;
    const ids = new Set<E['id']>(elements.map(({ id }) => id));
    for (const [id, view] of this.viewsById) {
      if (!ids.has(id)) {
        view.destroy();
        this.viewsById.delete(id);
      }
    }
  }

  addView(view: V): void {
    this.viewsById.set(view.selection.id, view);
  }

  destroy(): void {
    this.transformer.destroy();
    this.viewsById.clear();
  }
}
