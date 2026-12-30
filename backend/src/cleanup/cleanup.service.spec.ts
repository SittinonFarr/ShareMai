import { ConfigService } from '@nestjs/config';
import { EnvConfig } from '../config/env.validation';
import { CleanupService } from './cleanup.service';

describe('CleanupService', () => {
  function makeService(enableLocalCron = false): CleanupService {
    const configService = {
      get: (key: keyof EnvConfig) =>
        key === 'ENABLE_LOCAL_CRON' ? enableLocalCron : undefined,
    } as unknown as ConfigService<EnvConfig, true>;

    return new CleanupService(configService);
  }

  it('returns zero counts since permanent workspaces do not expire by TTL', async () => {
    const result = await makeService().cleanupExpiredFolders();
    expect(result).toEqual({ deletedFolders: 0, deletedFiles: 0 });
  });

  it('skips running when ENABLE_LOCAL_CRON is false and runs safely when true', async () => {
    const disabled = makeService(false);
    const disabledSpy = jest.spyOn(disabled, 'cleanupExpiredFolders');
    await disabled.handleLocalCron();
    expect(disabledSpy).not.toHaveBeenCalled();

    const enabled = makeService(true);
    const enabledSpy = jest.spyOn(enabled, 'cleanupExpiredFolders');
    await enabled.handleLocalCron();
    expect(enabledSpy).toHaveBeenCalledTimes(1);
  });
});
