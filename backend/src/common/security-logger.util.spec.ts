import { Logger } from '@nestjs/common';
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
    it('logs structured JSON with event ACCESS_DENIED via warn', () => {
      const warnSpy = jest.fn();
      const fakeLogger = { warn: warnSpy } as unknown as Logger;

      emitSecurityEvent(fakeLogger, {
        event: 'ACCESS_DENIED',
        reason: 'INVALID_GUEST_PASSWORD',
        folderId: 'f-1',
        folderName: 'team_room',
        userId: 'u-1',
        actorEmail: 'guest@sharemai.local',
        ipAddress: '203.0.113.10',
      });

      expect(warnSpy).toHaveBeenCalledTimes(1);
      const parsed = JSON.parse(warnSpy.mock.calls[0][0] as string) as Record<
        string,
        unknown
      >;
      expect(parsed).toMatchObject({
        event: 'ACCESS_DENIED',
        reason: 'INVALID_GUEST_PASSWORD',
        folderId: 'f-1',
        folderName: 'team_room',
        userId: 'u-1',
        actorEmail: 'guest@sharemai.local',
        ipAddress: '203.0.113.10',
      });
    });
  });
});
