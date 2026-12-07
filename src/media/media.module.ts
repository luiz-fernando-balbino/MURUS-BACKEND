import {
  BadRequestException,
  Module,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { randomUUID } from 'crypto';
import { diskStorage } from 'multer';
import * as path from 'path';
import { EnvVars } from '../config/env.validation';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import { AuthRequest } from '../common/api-token.guard';
import { resolveArea } from './area';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { getMediaKind, isPlausibleMimeType } from './media.utils';

/** Uma única instância do serviço (e do cache) para o upload e as rotas. */
@Module({
  imports: [StorageModule],
  providers: [MediaService],
  exports: [MediaService],
})
class MediaCoreModule {}

@Module({
  imports: [
    StorageModule,
    MulterModule.registerAsync({
      imports: [ConfigModule, StorageModule, MediaCoreModule],
      inject: [ConfigService, StorageService, MediaService],
      useFactory: (
        config: ConfigService<EnvVars, true>,
        storage: StorageService,
        media: MediaService,
      ) => ({
        storage: diskStorage({
          destination: (req: AuthRequest, _file, cb) => {
            // Uma recusa (área proibida) vira rejeição antes de gravar.
            Promise.resolve()
              .then(async () => {
                const role = req.murusRole ?? 'family';
                const area = resolveArea(role, req.query.area);
                const bytes = Number(req.headers['content-length'] ?? 0);
                await media.assertFits(area, bytes);
                return storage.ensureUploadDir(new Date(), area);
              })
              .then((dir) => cb(null, dir))
              .catch((error: Error) => cb(error, ''));
          },
          filename: (_req, file, cb) => {
            // Nome 100% gerado pelo servidor. A extensão já foi validada
            // pelo fileFilter (nunca confiamos no nome original).
            const extension = path.extname(file.originalname).toLowerCase();
            cb(null, `${randomUUID()}${extension}`);
          },
        }),
        fileFilter: (_req, file, cb) => {
          const extension = path.extname(file.originalname);
          if (!getMediaKind(extension)) {
            return cb(
              new UnsupportedMediaTypeException(
                'Extensão não suportada. Use jpg, jpeg, png, webp, gif, heic, heif, mp4, m4v, mov ou webm.',
              ),
              false,
            );
          }
          if (!isPlausibleMimeType(file.mimetype)) {
            return cb(
              new BadRequestException('Content-Type inválido para mídia.'),
              false,
            );
          }
          cb(null, true);
        },
        limits: {
          fileSize:
            config.get('MAX_FILE_SIZE_MB', { infer: true }) * 1024 * 1024,
          files: 1,
        },
      }),
    }),
    MediaCoreModule,
  ],
  controllers: [MediaController],
})
export class MediaModule {}
