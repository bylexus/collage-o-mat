import { CanDeactivateFn } from '@angular/router';
import type { EditorPage } from './editor.page';

/**
 * Leave guard of the editor: lets the page save and update the collage thumbnail first (with a
 * loader, max. 5 s). Never blocks the navigation. Type-only import, so the editor stays lazy.
 */
export const editorLeaveGuard: CanDeactivateFn<EditorPage> = (page) => page.prepareLeave();
