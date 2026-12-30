import { extractClientIp } from './request-ip.util';
import { emitSecurityEvent } from './security-logger.util';

describe('request-ip & security-logger utilities', () => {
  describe('extractClientIp', () => {
    it('extracts the first client IP from x-forwarded-for', () => {
      expect(
        extractClientIp({
          headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.2' },
          ip: '127.0.0.1',
        }),
      ).toBe('203.0.113.10');
    });

    it('normalizes IPv6-mapped IPv4 addresses and falls back to req.ip or socket', () => {
      expect(extractClientIp({ headers: {}, ip: '::ffff:192.168.1.42' })).toBe(
        '192.168.1.42',
      );
      expect(
        extractClientIp({
          headers: {},
          socket: { remoteAddress: '::1' },
        }),
      ).toBe('::1');
      expect(extractClientIp(undefined)).toBeNull();
    });
  });

  describe('emitSecurityEvent', () => {
    it('writes a pure single-line JSON payload with severity WARNING and event ACCESS_DENIED for Cloud Logging jsonPayload', () => {
      const warnSpy = jest
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);

      try {
        emitSecurityEvent('FoldersService', {
          event: 'ACCESS_DENIED',
          reason: 'INVALID_GUEST_PASSWORD',
          folderId: 'f-1',
          folderName: 'team_room',
          userId: 'u-1',
          actorEmail: 'guest@sharemai.local',
          ipAddress: '203.0.113.10',
        });

        expect(warnSpy).toHaveBeenCalledTimes(1);
        const raw = warnSpy.mock.calls[0][0] as string;
        expect(raw.startsWith('{')).toBe(true);
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        expect(parsed).toMatchObject({
          severity: 'WARNING',
          context: 'FoldersService',
          event: 'ACCESS_DENIED',
          reason: 'INVALID_GUEST_PASSWORD',
          folderId: 'f-1',
          folderName: 'team_room',
          userId: 'u-1',
          actorEmail: 'guest@sharemai.local',
          ipAddress: '203.0.113.10',
        });
        expect(typeof parsed.timestamp).toBe('string');
      } finally {
        warnSpy.mockRestore();
      }
    });
  });
});
