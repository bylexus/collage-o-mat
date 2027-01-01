/** Editor store with a loaded collage and replaced services, for spec files. Not part of the app build. */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { expect, vi } from 'vitest';
import { CollageDetail, CollageSettings, SaveLayoutRequest } from '../app/core/models/collage';
import { Photo, PhotoProps } from '../app/core/models/photo';
import { CollageShape } from '../app/core/models/shape';
import { CollageText } from '../app/core/models/text';
import { EditorStore } from '../app/features/editor/editor.store';
import { ThumbnailUpdater } from '../app/features/editor/thumbnail-updater';
import { ConfirmService } from '../app/shared/confirm-dialog/confirm.service';
import { NotificationService } from '../app/shared/notification.service';
import { collage } from './builders';
import { deepFreeze } from './helpers';

/** The committed data of the editor. */
export interface EditorState {
  settings: CollageSettings;
  photos: readonly Photo[];
  texts: readonly CollageText[];
  shapes: readonly CollageShape[];
}

/** Longer than the delay of the auto-save. */
const AUTO_SAVE_MS = 1000;

/**
 * The editor store without a loaded collage. Starts fake timers. The HTTP backend, the confirm dialog
 * (answer: yes) and the notifications are replaced. The thumbnail job does nothing: jsdom cannot draw.
 */
export function createStore() {
  vi.useFakeTimers();
  const markChanged = vi
    .spyOn(ThumbnailUpdater.prototype, 'markChanged')
    .mockImplementation(() => undefined);
  const updateNow = vi.spyOn(ThumbnailUpdater.prototype, 'updateNow').mockResolvedValue(undefined);
  const confirm = vi.fn<ConfirmService['confirm']>(async () => true);
  const notification = { success: vi.fn(), error: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ConfirmService, useValue: { confirm } },
      { provide: NotificationService, useValue: notification },
    ],
  });
  // An own injector, as in the app: the store lives as long as the editor page.
  const pageInjector = createEnvironmentInjector(
    [EditorStore],
    TestBed.inject(EnvironmentInjector),
  );
  const store = pageInjector.get(EditorStore);
  const backend = TestBed.inject(HttpTestingController);

  /** Lets pending promise callbacks run. */
  const settle = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(0);
  };

  /** The committed data (no previews), frozen: a later change in place throws an error. */
  const state = (): EditorState => {
    const { settings, photos, texts, shapes } = store.exportContent()!;
    return deepFreeze({ settings, photos, texts, shapes });
  };

  /** The frame and look of a photo on the canvas. */
  const propsOf = (id: number): PhotoProps =>
    store.photos().find((photo) => photo.id === id)!.props as PhotoProps;

  /** Waits for the auto-save, answers its request and gives the sent body. */
  const saved = async (): Promise<SaveLayoutRequest> => {
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS);
    const request = backend.expectOne({ method: 'PUT', url: '/api/collages/7/layout' });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    return request.request.body as SaveLayoutRequest;
  };

  /** Checks that nothing is saved, also later. */
  const expectNoSave = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(AUTO_SAVE_MS * 2);
    backend.expectNone(() => true);
    expect(store.saveStatus()).toBe('saved');
  };

  /**
   * Checks that `action` is exactly one undo step: undo gives the data from before, redo the data from
   * after it. Only for a store without an undo step. Gives the data after the action.
   */
  const expectOneUndoStep = async (action: () => unknown): Promise<EditorState> => {
    const before = state();
    expect(store.canUndo()).toBe(false);
    await action();
    const after = state();
    expect(after).not.toEqual(before);
    expect(store.canUndo()).toBe(true);
    store.undo();
    expect(state()).toEqual(before);
    expect(store.canUndo()).toBe(false);
    store.redo();
    expect(state()).toEqual(after);
    return after;
  };

  /** Checks that `action` changes no data, makes no undo step and saves nothing. */
  const expectNoChange = async (action: () => unknown): Promise<void> => {
    const before = state();
    const couldUndo = store.canUndo();
    await action();
    expect(state()).toEqual(before);
    expect(store.canUndo()).toBe(couldUndo);
    await expectNoSave();
  };

  return {
    store,
    /** Closes the editor page. */
    close: () => pageInjector.destroy(),
    backend,
    confirm,
    notification,
    thumbnails: { markChanged, updateNow },
    settle,
    state,
    propsOf,
    saved,
    expectNoSave,
    expectOneUndoStep,
    expectNoChange,
  };
}

/** `createStore` with a loaded collage (id 7); `overrides` as for `collage()`. */
export async function loadedStore(overrides: Partial<CollageDetail> = {}) {
  const fixture = createStore();
  const result = fixture.store.load(7);
  fixture.backend.expectOne('/api/collages/7').flush(deepFreeze(collage(overrides)));
  expect(await result).toBe('loaded');
  return fixture;
}
