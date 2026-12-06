import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EnvVars } from '../config/env.validation';
import { StorageService } from './storage.service';

function service(root: string, requireMarker: boolean): StorageService {
  const values = {
    STORAGE_PATH: root,
    REQUIRE_STORAGE_MARKER: requireMarker,
  };
  return new StorageService({
    get: (key: keyof typeof values) => values[key],
  } as unknown as ConfigService<EnvVars, true>);
}

describe('StorageService.getSpace', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'murus-space-'));
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it('retorna total, usado e livre coerentes', async () => {
    const space = await service(root, false).getSpace();
    expect(space.totalBytes).toBeGreaterThan(0);
    expect(space.freeBytes).toBeGreaterThanOrEqual(0);
    expect(space.usedBytes + space.freeBytes).toBeLessThanOrEqual(
      space.totalBytes,
    );
  });

  it('responde 503 sem o marcador (disco desmontado)', async () => {
    await expect(service(root, true).getSpace()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
