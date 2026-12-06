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
import { EnvVars, STORAGE_MARKER_FILENAME } from '../config/env.validation';
import {
  MONTH_REGEX,
  STORED_FILENAME_REGEX,
  YEAR_REGEX,
} from '../media/media.utils';

export interface ResolvedMediaFile {
  /** Caminho absoluto do arquivo no disco. */
  absolutePath: string;
  /** Pasta (absoluta) que contém o arquivo. */
  directory: string;
  /** Nome do arquivo, já validado. */
  filename: string;
}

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

  constructor(config: ConfigService<EnvVars, true>) {
    this.rootPath = path.resolve(config.get('STORAGE_PATH', { infer: true }));
    this.requireMarker = config.get('REQUIRE_STORAGE_MARKER', { infer: true });
  }

  async onModuleInit(): Promise<void> {
    if (await this.isAvailable()) {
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

  /** Cria (se preciso) e retorna a pasta ANO/MÊS do upload atual. */
  async ensureUploadDir(date: Date = new Date()): Promise<string> {
    if (!(await this.isAvailable())) {
      throw new ServiceUnavailableException('Armazenamento indisponível.');
    }
    const year = String(date.getFullYear());
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const dir = path.join(this.rootPath, year, month);
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  /** Valida ANO/MÊS/arquivo e devolve o caminho seguro dentro da raiz. */
  resolveMediaFile(
    year: string,
    month: string,
    filename: string,
  ): ResolvedMediaFile {
    if (
      !YEAR_REGEX.test(year) ||
      !MONTH_REGEX.test(month) ||
      !STORED_FILENAME_REGEX.test(filename)
    ) {
      throw new BadRequestException('Caminho de mídia inválido.');
    }
    const directory = path.join(this.rootPath, year, month);
    const absolutePath = path.join(directory, filename);
    const relative = path.relative(this.rootPath, absolutePath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new BadRequestException('Caminho de mídia inválido.');
    }
    return { absolutePath, directory, filename };
  }
}
