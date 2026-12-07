import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StorageService } from '../storage/storage.service';
import { resolveArea } from './area';
import { MediaService } from './media.service';

describe('resolveArea', () => {
  it('o padrão do dono é a área pessoal e o da família, a dela', () => {
    expect(resolveArea('owner')).toBe('pessoal');
    expect(resolveArea('family')).toBe('familia');
    expect(resolveArea('owner', 'familia')).toBe('familia');
  });

  it('a família nunca entra na área pessoal', () => {
    expect(() => resolveArea('family', 'pessoal')).toThrow(ForbiddenException);
  });

  it('recusa valores desconhecidos', () => {
    expect(() => resolveArea('owner', '..')).toThrow(BadRequestException);
    expect(() => resolveArea('owner', ['familia'])).toThrow(
      BadRequestException,
    );
  });
});

describe('áreas separadas', () => {
  let root: string;
  let service: MediaService;
  // Reserva da família: 0 GiB, para qualquer upload estourar.
  const values: Record<string, unknown> = {
    REQUIRE_STORAGE_MARKER: false,
    FAMILY_QUOTA_GB: 0,
    PERSONAL_QUOTA_GB: 50,
  };

  const store = async (...dir: string[]) => {
    const folder = path.join(root, ...dir, '2026', '05');
    await fs.mkdir(folder, { recursive: true });
    const filename = `${randomUUID()}.jpg`;
    const file = path.join(folder, filename);
    await fs.writeFile(file, Buffer.from([0xff, 0xd8, 0xff, 0x00]));
    return { filename, path: file };
  };

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'murus-area-'));
    values.STORAGE_PATH = root;
    service = new MediaService(
      new StorageService({
        get: (key: string) => values[key],
      } as unknown as ConfigService<never, true>),
    );
  });
  afterEach(() => fs.rm(root, { recursive: true, force: true }));

  it('cada listagem mostra só a própria área', async () => {
    const mine = await store();
    const family = await store('familia');

    const personal = await service.list({});
    const shared = await service.list({ area: 'familia' });

    expect(personal.items.map((i) => i.filename)).toEqual([mine.filename]);
    expect(shared.items.map((i) => i.url)).toEqual([
      `/media/file/familia/2026/05/${family.filename}`,
    ]);
  });

  it('upload acima da reserva é apagado e recusado com 507', async () => {
    const file = await store('familia');
    await expect(
      service.handleUpload(file as Express.Multer.File, 'familia'),
    ).rejects.toMatchObject({ status: 507 });
    await expect(fs.access(file.path)).rejects.toThrow();
  });
});
