import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StorageService } from '../storage/storage.service';
import { MediaService } from './media.service';

function createStorage(root: string, requireMarker = false): StorageService {
  const values: Record<string, unknown> = {
    STORAGE_PATH: root,
    REQUIRE_STORAGE_MARKER: requireMarker,
  };
  const config = {
    get: (key: string) => values[key],
  } as unknown as ConfigService<never, true>;
  return new StorageService(config);
}

describe('MediaService.delete', () => {
  let root: string;
  let service: MediaService;

  const store = async (name = `${randomUUID()}.jpg`) => {
    const dir = path.join(root, '2026', '05');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), 'conteudo');
    return name;
  };
  const exists = (name: string) =>
    fs
      .access(path.join(root, '2026', '05', name))
      .then(() => true)
      .catch(() => false);

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'murus-delete-'));
    service = new MediaService(createStorage(root));
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('apaga o arquivo pedido e só ele', async () => {
    const alvo = await store();
    const outro = await store();

    await service.delete('2026', '05', alvo);

    expect(await exists(alvo)).toBe(false);
    expect(await exists(outro)).toBe(true);
  });

  it('a listagem não mostra mais o arquivo apagado (cache invalidado)', async () => {
    const alvo = await store();
    const antes = await service.list({});
    expect(antes.items.map((i) => i.filename)).toContain(alvo);

    await service.delete('2026', '05', alvo);

    const depois = await service.list({});
    expect(depois.items.map((i) => i.filename)).not.toContain(alvo);
    expect(depois.total).toBe(antes.total - 1);
  });

  it('responde 404 para arquivo que não existe (inclusive apagar duas vezes)', async () => {
    const alvo = await store();
    await service.delete('2026', '05', alvo);
    await expect(service.delete('2026', '05', alvo)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.delete('2026', '05', `${randomUUID()}.mp4`),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('responde 404 e não apaga pastas, mesmo com nome válido', async () => {
    const nome = `${randomUUID()}.jpg`;
    await fs.mkdir(path.join(root, '2026', '05', nome), { recursive: true });
    await expect(service.delete('2026', '05', nome)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(await exists(nome)).toBe(true);
  });

  it.each([
    ['..', '05', `${randomUUID()}.jpg`],
    ['2026', '..', `${randomUUID()}.jpg`],
    ['2026', '05', '../../segredo.jpg'],
    ['2026', '05', '..%2F..%2Fsegredo.jpg'],
    ['2026', '05', 'foto-qualquer.jpg'],
    ['2026', '13', `${randomUUID()}.jpg`],
    ['26', '05', `${randomUUID()}.jpg`],
    ['2026', '05', `${randomUUID()}.exe`.replace('.exe', '.jpg/../x')],
  ])('recusa caminho inválido (%s, %s, %s)', async (year, month, file) => {
    await expect(service.delete(year, month, file)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('não apaga arquivos fora do padrão UUID mesmo dentro da pasta', async () => {
    const intruso = await store('importante.jpg');
    await expect(
      service.delete('2026', '05', 'importante.jpg'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await exists(intruso)).toBe(true);
  });

  it('responde 503 quando o armazenamento está indisponível', async () => {
    const semMarcador = new MediaService(createStorage(root, true));
    await expect(
      semMarcador.delete('2026', '05', `${randomUUID()}.jpg`),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
