import { HttpErrorResponse } from '@angular/common/http';
import { stashPhoto } from '../../../testing/builders';
import { ImportResult } from '../../core/models/photo';
import { ExportError } from './export/page-export';
import { exportErrorMessage, importResultMessage, uploadFailureMessage } from './messages';

describe('importResultMessage', () => {
  const message = (photos: number, skipped: number, previewFallbacks: number): string => {
    const result: ImportResult = {
      photos: Array.from({ length: photos }, (_, i) => stashPhoto(i + 1)),
      skipped,
      previewFallbacks,
    };
    return importResultMessage(result);
  };
  const numbers = (text: string) => (text.match(/\d+/g) ?? []).map(Number);

  it('has only the parts with a count', () => {
    expect(numbers(message(3, 0, 0))).toEqual([3]);
    expect(numbers(message(0, 0, 0))).toEqual([0]);
    expect(numbers(message(3, 4, 0))).toEqual([3, 4]);
    expect(numbers(message(3, 0, 5))).toEqual([3, 5]);
    expect(numbers(message(3, 4, 5))).toEqual([3, 4, 5]);
  });

  it('uses the singular for one photo', () => {
    expect(message(1, 0, 0)).toBe('1 photo imported');
    expect(message(2, 0, 0)).toBe('2 photos imported');
  });
});

describe('uploadFailureMessage', () => {
  const failures = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ fileName: `f${i + 1}.jpg`, reason: `r${i + 1}` }));

  it('names up to 3 files with the reason', () => {
    expect(uploadFailureMessage(failures(1))).toBe('1 file not uploaded: f1.jpg (r1)');
    expect(uploadFailureMessage(failures(3))).toBe(
      '3 files not uploaded: f1.jpg (r1); f2.jpg (r2); f3.jpg (r3)',
    );
  });

  it('counts the files after the third one', () => {
    expect(uploadFailureMessage(failures(4))).toBe(
      '4 files not uploaded: f1.jpg (r1); f2.jpg (r2); f3.jpg (r3); and 1 more',
    );
    expect(uploadFailureMessage(failures(7))).toBe(
      '7 files not uploaded: f1.jpg (r1); f2.jpg (r2); f3.jpg (r3); and 4 more',
    );
  });
});

describe('exportErrorMessage', () => {
  it('has an own text for each reason of the export', () => {
    const texts = (['tooLarge', 'browserLimit', 'imageLoad', 'unsaved'] as const).map((reason) =>
      exportErrorMessage(new ExportError(reason, 'internal detail')),
    );

    expect(new Set(texts).size).toBe(4);
    expect(texts.join()).not.toContain('internal detail');
    expect(texts).not.toContain(exportErrorMessage(new Error('internal detail')));
  });

  it('shows the text of a server error', () => {
    const error = new HttpErrorResponse({ status: 400, error: { msg: 'bad name' } });

    expect(exportErrorMessage(error)).toBe('bad name');
  });
});
