import {
  buildAttachmentContentDisposition,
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

describe('buildAttachmentContentDisposition', () => {
  it('formats plain ASCII filenames with RFC 5987 encoding', () => {
    expect(buildAttachmentContentDisposition('report.pdf')).toBe(
      `attachment; filename="report.pdf"; filename*=UTF-8''report.pdf`,
    );
  });

  it('neutralizes header-injection, path traversal, quotes, and semicolons', () => {
    const header = buildAttachmentContentDisposition(
      '../../evil"\r\nX-Injected: 1;a.html',
    );
    expect(header.startsWith('attachment; filename="')).toBe(true);
    expect(header).not.toMatch(/[\r\n]/);
    expect(header).not.toContain('..');
    expect(header).not.toContain('/');
    expect(header).not.toContain('\\');
    expect(header).toBe(
      `attachment; filename="evilX-Injected: 1a.html"; filename*=UTF-8''evilX-Injected%3A%201a.html`,
    );
  });

  it('provides an ASCII fallback and UTF-8 filename* for Unicode names', () => {
    const header = buildAttachmentContentDisposition('รายงาน 2026.pdf');
    expect(header).toBe(
      `attachment; filename="______ 2026.pdf"; filename*=UTF-8''${encodeURIComponent('รายงาน 2026.pdf')}`,
    );
  });

  it("percent-encodes RFC 5987 reserved characters (', (, ), *) in filename*", () => {
    expect(buildAttachmentContentDisposition("a(b)'c*.txt")).toBe(
      `attachment; filename="a(b)'c*.txt"; filename*=UTF-8''a%28b%29%27c%2A.txt`,
    );
  });
});
