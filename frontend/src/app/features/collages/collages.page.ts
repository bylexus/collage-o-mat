import { DatePipe } from '@angular/common';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router, RouterLink } from '@angular/router';
import { finalize, firstValueFrom } from 'rxjs';
import { CollageApi } from '../../core/api/collage.api';
import {
  COLLAGE_PACKAGE_MAX_BYTES,
  CollageSummary,
  ImportCollageResponse,
  thumbnailUrl,
} from '../../core/models/collage';
import { ConfirmService } from '../../shared/confirm-dialog/confirm.service';
import { errorMessage } from '../../shared/error-message';
import { NotificationService } from '../../shared/notification.service';
import { formatStorageSize } from '../../shared/storage-size';
import { CollageDialogs } from './collage-dialogs.service';
import { CollagePackageExport } from '../../shared/collage-package-export.service';
import { importCollagePackage } from './collage-package-import';
import { CollageSort, readStoredSort, sortCollages, storeSort } from './collage-sort';

/** An entry of the sort menu. */
interface SortOption {
  sort: CollageSort;
  icon: string;
  label: string;
}

/** Start page: the user's collages as cards with create, import, rename, duplicate, export and delete. */
@Component({
  selector: 'app-collages-page',
  imports: [
    DatePipe,
    RouterLink,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
  ],
  templateUrl: './collages.page.html',
  styleUrl: './collages.page.scss',
})
export class CollagesPage {
  private readonly api = inject(CollageApi);
  private readonly dialogs = inject(CollageDialogs);
  private readonly confirm = inject(ConfirmService);
  private readonly notification = inject(NotificationService);
  private readonly router = inject(Router);
  private readonly packageExport = inject(CollagePackageExport);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly collages = signal<CollageSummary[]>([]);
  /** Sort order of the grid; the last choice is remembered in localStorage. */
  protected readonly sort = signal<CollageSort>(readStoredSort());
  /** The collages in the selected sort order (the grid shows this list). */
  protected readonly sortedCollages = computed(() => sortCollages(this.collages(), this.sort()));
  /** Entries of the sort menu. */
  protected readonly sortOptions: readonly SortOption[] = [
    {
      sort: { field: 'name', direction: 'asc' },
      icon: 'sort_by_alpha',
      label: $localize`:@@collages.sort.nameAsc:Title (A–Z)`,
    },
    {
      sort: { field: 'name', direction: 'desc' },
      icon: 'sort_by_alpha',
      label: $localize`:@@collages.sort.nameDesc:Title (Z–A)`,
    },
    {
      sort: { field: 'updatedAt', direction: 'desc' },
      icon: 'schedule',
      label: $localize`:@@collages.sort.updatedAtDesc:Last change (newest first)`,
    },
    {
      sort: { field: 'updatedAt', direction: 'asc' },
      icon: 'schedule',
      label: $localize`:@@collages.sort.updatedAtAsc:Last change (oldest first)`,
    },
  ];
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  /** Thumbnail versions (`thumbnailKey`) whose image failed to load; they show the placeholder. */
  protected readonly failedThumbnails = signal<ReadonlySet<string>>(new Set());
  /** Ids of the collages with a running duplicate request (their Duplicate button is disabled). */
  protected readonly duplicatingIds = signal<ReadonlySet<number>>(new Set());

  /** Ids of the collages with a running delete request (their card shows a spinner and is blocked). */
  protected readonly deletingIds = signal<ReadonlySet<number>>(new Set());
  /** Ids of the collages with a running package export (their Export button is disabled). */
  protected readonly exportingIds = signal<ReadonlySet<number>>(new Set());
  /**
   * Running package import: upload progress in percent, then `processing` while the server reads the
   * package. `null` if no import runs.
   */
  protected readonly importState = signal<number | 'processing' | null>(null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.collages.set(await firstValueFrom(this.api.list()));
    } catch (err) {
      this.loadError.set(
        errorMessage(err, $localize`:@@collages.loadError:Could not load the collages.`),
      );
    } finally {
      this.loading.set(false);
    }
  }

  protected async create(): Promise<void> {
    const request = await this.dialogs.create();
    if (!request) {
      return;
    }
    try {
      const created = await firstValueFrom(this.api.create(request));
      this.notification.success($localize`:@@collages.created:Collage created`);
      this.open(created);
    } catch (err) {
      this.notification.error(errorMessage(err));
    }
  }

  protected async rename(collage: CollageSummary): Promise<void> {
    const name = await this.dialogs.rename(collage.name);
    if (name === undefined || name === collage.name) {
      return;
    }
    try {
      this.putFirst(await firstValueFrom(this.api.rename(collage.id, name)));
      this.notification.success($localize`:@@collages.renamed:Collage renamed`);
    } catch (err) {
      this.notification.error(errorMessage(err));
    }
  }

  protected async duplicate(collage: CollageSummary): Promise<void> {
    const name = await this.dialogs.duplicate(collage.name);
    if (name === undefined) {
      return;
    }
    this.duplicatingIds.update((ids) => withId(ids, collage.id, true));
    try {
      const { skippedPhotos, ...copy } = await firstValueFrom(this.api.duplicate(collage.id, name));
      this.putFirst(copy);
      this.notification.success(duplicatedMessage(skippedPhotos));
    } catch (err) {
      this.notification.error(errorMessage(err));
    } finally {
      this.duplicatingIds.update((ids) => withId(ids, collage.id, false));
    }
  }

  protected async exportPackage(collage: CollageSummary): Promise<void> {
    this.exportingIds.update((ids) => withId(ids, collage.id, true));
    try {
      await this.packageExport.export(collage);
    } catch (err) {
      this.notification.error(
        errorMessage(err, $localize`:@@collages.exportError:Could not export the collage package.`),
      );
    } finally {
      this.exportingIds.update((ids) => withId(ids, collage.id, false));
    }
  }

  /**
   * Imports the chosen package file as a new collage and reports the problems. Leaving the page
   * cancels the import.
   */
  protected importPackage(input: HTMLInputElement): void {
    const file = input.files?.[0];
    // Reset, so that choosing the same file again fires `change`.
    input.value = '';
    if (!file || this.importState() !== null) {
      return;
    }
    if (file.size > COLLAGE_PACKAGE_MAX_BYTES) {
      this.notification.error(
        $localize`:@@collages.import.tooLarge:The file is larger than 2 GiB and cannot be imported.`,
      );
      return;
    }
    this.importState.set(0);
    importCollagePackage(this.api, file)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.importState.set(null)),
      )
      .subscribe({
        next: (state) => {
          if (state.step === 'done') {
            void this.showImported(state.result);
          } else {
            this.importState.set(state.step === 'uploading' ? state.percent : 'processing');
          }
        },
        error: (err: unknown) => this.notification.error(errorMessage(err)),
      });
  }

  /** Adds the imported collage to the list; shows the success message or the report. */
  private async showImported({ warnings, ...collage }: ImportCollageResponse): Promise<void> {
    this.putFirst(collage);
    if (warnings.length === 0) {
      this.notification.success($localize`:@@collages.imported:Collage imported`);
    } else if (await this.dialogs.importReport(warnings)) {
      this.open(collage);
    }
  }

  protected async delete(collage: CollageSummary): Promise<void> {
    const confirmed = await this.confirm.confirm({
      title: $localize`:@@collages.delete.title:Delete collage?`,
      message: $localize`:@@collages.delete.message:"${collage.name}:name:" and all its photos will be deleted. This cannot be undone.`,
      confirmLabel: $localize`:@@collages.delete.confirm:Delete`,
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    this.deletingIds.update((ids) => withId(ids, collage.id, true));
    try {
      await firstValueFrom(this.api.delete(collage.id));
      this.collages.update((list) => list.filter((c) => c.id !== collage.id));
      this.notification.success($localize`:@@collages.deleted:Collage deleted`);
    } catch (err) {
      this.notification.error(errorMessage(err));
    } finally {
      this.deletingIds.update((ids) => withId(ids, collage.id, false));
    }
  }

  protected thumbnailSrc(collage: CollageSummary): string {
    return thumbnailUrl(collage.id, collage.thumbnailUpdatedAt ?? '');
  }

  protected isActiveSort(sort: CollageSort): boolean {
    const active = this.sort();
    return active.field === sort.field && active.direction === sort.direction;
  }

  protected setSort(sort: CollageSort): void {
    this.sort.set(sort);
    storeSort(sort);
  }

  /** The stored size of the collage's photos, e.g. "24.6 MB". */
  protected sizeLabel(collage: CollageSummary): string {
    return formatStorageSize(collage.sizeBytes);
  }

  protected thumbnailKey(collage: CollageSummary): string {
    return `${collage.id}:${collage.thumbnailUpdatedAt}`;
  }

  protected onThumbnailError(collage: CollageSummary): void {
    this.failedThumbnails.update((keys) => new Set(keys).add(this.thumbnailKey(collage)));
  }

  protected open(collage: CollageSummary): void {
    void this.router.navigate(['/collages', collage.id]);
  }

  /** Inserts or replaces a collage (the grid shows `sortedCollages`, so the position here does not matter). */
  private putFirst(collage: CollageSummary): void {
    this.collages.update((list) => [collage, ...list.filter((c) => c.id !== collage.id)]);
  }
}

/** A copy of `ids` with `id` added or removed. */
function withId(ids: ReadonlySet<number>, id: number, present: boolean): ReadonlySet<number> {
  const next = new Set(ids);
  if (present) {
    next.add(id);
  } else {
    next.delete(id);
  }
  return next;
}

/** Success text after a duplicate, with the number of skipped photos (missing file) if any. */
function duplicatedMessage(skipped: number): string {
  if (skipped === 0) {
    return $localize`:@@collages.duplicated:Collage duplicated`;
  }
  return skipped === 1
    ? $localize`:@@collages.duplicatedWithSkippedOne:Collage duplicated. 1 photo skipped (file missing).`
    : $localize`:@@collages.duplicatedWithSkipped:Collage duplicated. ${skipped}:count: photos skipped (file missing).`;
}
