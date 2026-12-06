// Image loading for the collage renderer. Plain class without Angular.

/** True if the image element has finished loading and has pixels. */
export function isLoaded(image: HTMLImageElement): boolean {
  return image.complete && image.naturalWidth > 0;
}

/**
 * Loads each photo image once (keyed by photo id) and reports when an image has loaded. Removing
 * an entry (or clearing the cache) stops the load callback of that image.
 */
export class ImageCache {
  private readonly images = new Map<number, HTMLImageElement>();

  /**
   * `onLoad`: an image has loaded. `onSettled` (optional): after a load or a failed load, no image
   * of the cache is loading any more (not called when the cache has no loads at all).
   */
  constructor(
    private readonly onLoad: (photoId: number, image: HTMLImageElement) => void,
    private readonly onSettled?: () => void,
  ) {}

  /** The image element of a photo; starts loading `url` on first use. */
  get(photoId: number, url: string): HTMLImageElement {
    let image = this.images.get(photoId);
    if (!image) {
      const loading = new Image();
      loading.onload = () => {
        this.onLoad(photoId, loading);
        this.notifySettled();
      };
      loading.onerror = () => this.notifySettled();
      loading.src = url;
      this.images.set(photoId, loading);
      image = loading;
    }
    return image;
  }

  /** The images that have finished loading (photo id → element); read-only snapshot. */
  loaded(): Map<number, HTMLImageElement> {
    const result = new Map<number, HTMLImageElement>();
    for (const [photoId, image] of this.images) {
      if (isLoaded(image)) {
        result.set(photoId, image);
      }
    }
    return result;
  }

  /** True if no image is loading. Images that failed to load count as done. */
  allSettled(): boolean {
    for (const image of this.images.values()) {
      if (!image.complete) {
        return false;
      }
    }
    return true;
  }

  private notifySettled(): void {
    if (this.allSettled()) {
      this.onSettled?.();
    }
  }

  /** Forgets the image of a photo. */
  delete(photoId: number): void {
    const image = this.images.get(photoId);
    if (image) {
      image.onload = image.onerror = null;
      this.images.delete(photoId);
    }
  }

  /** Forgets all images. */
  clear(): void {
    for (const photoId of [...this.images.keys()]) {
      this.delete(photoId);
    }
  }
}

/**
 * Loads an image and resolves with the element once it has pixels; rejects if the image cannot be
 * loaded or decoded (one-shot load, e.g. for the export). Drop the element to release it.
 */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      image.onload = image.onerror = null;
      if (isLoaded(image)) {
        resolve(image);
      } else {
        reject(new Error(`image ${url} has no pixels`));
      }
    };
    image.onerror = () => {
      image.onload = image.onerror = null;
      reject(new Error(`image ${url} could not be loaded`));
    };
    image.src = url;
  });
}
