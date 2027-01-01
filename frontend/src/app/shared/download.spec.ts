import { downloadBlob, exportFileName } from './download';

describe('exportFileName', () => {
  // The same cases as TestPackageFileName in backend/internal/collage/package_test.go: the rules
  // must be equal. The backend also shortens long names.
  it.each([
    ['Ferien 2026 – Öland', 'ferien_2026_–_öland'],
    ['Demo: Fun', 'demo_fun'],
    [' _?Demo\u00a0\ufeffFun!: ', 'demo_fun!'],
    ['a__b _ c', 'a__b___c'],
    ['?_/', 'collage'],
    ['../../etc/passwd', '.._.._etc_passwd'],
    ['a/b\\c:d*e?f"g<h>i|j', 'a_b_c_d_e_f_g_h_i_j'],
    ['a\r\nSet-Cookie: x\x00\x7f', 'a_set-cookie_x'],
    ['', 'collage'],
    ['  ', 'collage'],
  ])('gives %j the same name as the backend', (name, base) => {
    expect(exportFileName(name, 'collageomat')).toBe(`${base}.collageomat`);
  });

  it('has the extension of the format', () => {
    expect(exportFileName('My Page', 'png')).toBe('my_page.png');
    expect(exportFileName('My Page', 'jpg')).toBe('my_page.jpg');
  });
});

describe('downloadBlob', () => {
  it('starts one download and releases the blob after it', () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => 'blob:app/1');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const clicked: [string, string][] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push([this.getAttribute('href')!, this.download]);
      expect(revokeObjectURL).not.toHaveBeenCalled();
    });

    downloadBlob(new Blob(['x']), 'a.png');

    expect(clicked).toEqual([['blob:app/1', 'a.png']]);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:app/1');
    expect(document.querySelector('a')).toBeNull();
  });
});
