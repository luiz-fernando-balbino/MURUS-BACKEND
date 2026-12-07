import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { constants, promises as fs } from 'fs';
import * as path from 'path';
import { purgeTrash } from './trash';
import { EnvVars, STORAGE_MARKER_FILENAME } from '../config/env.validation';
import {
  MONTH_REGEX,
  STORED_FILENAME_REGEX,
  YEAR_REGEX,
} from '../media/media.utils';
import { Area, FAMILY_DIR } from '../media/area';

export interface ResolvedMediaFile {
  /** Caminho absoluto do arquivo no disco. */
  absolutePath: string;
  /** Pasta (absoluta) que contém o arquivo. */
  directory: string;
  /** Nome do arquivo, já validado. */
  filename: string;
}

const SETTINGS_FILENAME = '.murus-settings.json';
export const GIB = 1024 ** 3;

export interface StorageSpace {
  /** Capacidade do disco onde as mídias são gravadas. */
  totalBytes: number;
  /** Ocupado por qualquer arquivo do disco, não só pelas mídias. */
  usedBytes: number;
  /** Disponível para novos uploads. */
  freeBytes: number;
}

/**
 * Resolve e protege os caminhos do armazenamento de mídias (ANO/MÊS/arquivo).
 * Garante que nada seja lido ou gravado fora de STORAGE_PATH e, se
 * REQUIRE_STORAGE_MARKER=true, que o disco correto esteja montado.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  readonly rootPath: string;
  private readonly requireMarker: boolean;
  private readonly familyQuotaGb: number;
  private readonly defaultPersonalQuotaGb: number;

  constructor(config: ConfigService<EnvVars, true>) {
    this.rootPath = path.resolve(config.get('STORAGE_PATH', { infer: true }));
    this.requireMarker = config.get('REQUIRE_STORAGE_MARKER', { infer: true });
    this.familyQuotaGb = config.get('FAMILY_QUOTA_GB', { infer: true });
    this.defaultPersonalQuotaGb = config.get('PERSONAL_QUOTA_GB', {
      infer: true,
    });
  }

  async onModuleInit(): Promise<void> {
    const purge = () =>
      purgeTrash(this.rootPath).catch((error) =>
        this.logger.error(`Falha ao limpar a lixeira: ${String(error)}`),
      );
    setInterval(() => void purge(), 86_400_000).unref();
    if (await this.isAvailable()) {
      await purge();
      this.logger.log(`Armazenamento em ${this.rootPath}`);
    } else {
      this.logger.warn(
        `Armazenamento indisponível em ${this.rootPath}` +
          (this.requireMarker
            ? ` (verifique se o disco está montado e se existe ${STORAGE_MARKER_FILENAME})`
            : ''),
      );
    }
  }

  /** true se a raiz existe, é gravável e (se exigido) tem o marcador. */
  async isAvailable(): Promise<boolean> {
    try {
      if (!this.requireMarker) {
        await fs.mkdir(this.rootPath, { recursive: true });
      }
      const stat = await fs.stat(this.rootPath);
      if (!stat.isDirectory()) return false;
      await fs.access(this.rootPath, constants.R_OK | constants.W_OK);
      if (this.requireMarker) {
        await fs.access(path.join(this.rootPath, STORAGE_MARKER_FILENAME));
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Espaço do disco que contém STORAGE_PATH. `used + free` pode ser menor que
   * `total`: sistemas como o ext4 reservam blocos para o root.
   */
  async getSpace(): Promise<StorageSpace> {
    if (!(await this.isAvailable())) {
      throw new ServiceUnavailableException('Armazenamento indisponível.');
    }
    const { bsize, blocks, bfree, bavail } = await fs.statfs(this.rootPath);
    return {
      totalBytes: blocks * bsize,
      usedBytes: (blocks - bfree) * bsize,
      freeBytes: bavail * bsize,
    };
  }

  /** Pasta que contém os anos de uma área. */
  areaPath(area: Area): string {
    return area === 'familia'
      ? path.join(this.rootPath, FAMILY_DIR)
      : this.rootPath;
  }

  /** Reserva de cada área, em GiB. A pessoal pode ser mudada pelo dono. */
  async quotaGb(area: Area): Promise<number> {
    if (area === 'familia') return this.familyQuotaGb;
    try {
      const file = path.join(this.rootPath, SETTINGS_FILENAME);
      const saved = JSON.parse(await fs.readFile(file, 'utf8')) as {
        personalQuotaGb?: unknown;
      };
      const value = saved.personalQuotaGb;
      if (Number.isInteger(value) && (value as number) > 0) {
        return value as number;
      }
    } catch {
      // sem arquivo (ou ilegível): vale o padrão do .env
    }
    return this.defaultPersonalQuotaGb;
  }

  async setPersonalQuotaGb(value: unknown): Promise<void> {
    const { totalBytes } = await this.getSpace();
    const max = Math.floor(totalBytes / GIB) - this.familyQuotaGb;
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > max
    ) {
      throw new BadRequestException(
        `"personalGb" deve ser um inteiro entre 1 e ${Math.max(max, 0)}.`,
      );
    }
    await fs.writeFile(
      path.join(this.rootPath, SETTINGS_FILENAME),
      JSON.stringify({ personalQuotaGb: value }),
    );
  }

  /** Cria (se preciso) e retorna a pasta ANO/MÊS do upload atual. */
  async ensureUploadDir(
    date: Date = new Date(),
    area: Area = 'pessoal',
  ): Promise<string> {
    if (!(await this.isAvailable())) {
      throw new ServiceUnavailableException('Armazenamento indisponível.');
    }
    const year = String(date.getFullYear());
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const dir = path.join(this.areaPath(area), year, month);
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  /** Valida ANO/MÊS/arquivo e devolve o caminho seguro dentro da raiz. */
  resolveMediaFile(
    year: string,
    month: string,
    filename: string,
    area: Area = 'pessoal',
  ): ResolvedMediaFile {
    if (
      !YEAR_REGEX.test(year) ||
      !MONTH_REGEX.test(month) ||
      !STORED_FILENAME_REGEX.test(filename)
    ) {
      throw new BadRequestException('Caminho de mídia inválido.');
    }
    const directory = path.join(this.areaPath(area), year, month);
    const absolutePath = path.join(directory, filename);
    const relative = path.relative(this.rootPath, absolutePath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new BadRequestException('Caminho de mídia inválido.');
    }
    return { absolutePath, directory, filename };
  }
}
