import {
  sanitizeOriginalName,
  toSafeStorageSlug,
} from './filename.sanitizer';

describe('sanitizeOriginalName', () => {
  it('strips Unix and Windows path traversal prefixes', () => {
    expect(sanitizeOriginalName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeOriginalName('C:\\Users\\alice\\secret.pdf')).toBe(
      'secret.pdf',
    );
    expect(sanitizeOriginalName('folder/sub\\report.txt')).toBe('report.txt');
  });

  it('strips control characters and header-unsafe quotes/semicolons', () => {
    expect(sanitizeOriginalName('hello\r\n"world";test\0.txt')).toBe(
      'helloworldtest.txt',
    );
  });

  it('trims whitespace and falls back to "file" when empty', () => {
    expect(sanitizeOriginalName('   notes.md   ')).toBe('notes.md');
    expect(sanitizeOriginalName('')).toBe('file');
    expect(sanitizeOriginalName('../../')).toBe('file');
    expect(sanitizeOriginalName('\r\n\0"";')).toBe('file');
  });

  it('truncates long names to <= 255 characters while preserving extension', () => {
    const longName = `${'a'.repeat(300)}.pdf`;
    const result = sanitizeOriginalName(longName);

    expect(result.length).toBeLessThanOrEqual(255);
    expect(result.endsWith('.pdf')).toBe(true);
  });
});

describe('toSafeStorageSlug', () => {
  it('produces a filesystem-safe slug limited to [a-zA-Z0-9._-]', () => {
    expect(toSafeStorageSlug('my report (final)!?.pdf')).toBe(
      'my_report_final.pdf',
    );
    expect(toSafeStorageSlug('../../evil name/file.txt')).toBe('file.txt');
  });

  it('truncates to <= 100 characters and falls back to "file"', () => {
    const longName = `${'x'.repeat(150)}.txt`;
    const result = toSafeStorageSlug(longName);

    expect(result.length).toBeLessThanOrEqual(100);
    expect(result.endsWith('.txt')).toBe(true);
    expect(toSafeStorageSlug('...')).toBe('file');
    expect(toSafeStorageSlug('')).toBe('file');
  });
});
