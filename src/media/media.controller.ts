import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Body,
  ForbiddenException,
  Param,
  Post,
  Put,
  Req,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { AuthRequest } from '../common/api-token.guard';
import { Area, Role, resolveArea } from './area';
import { MediaService } from './media.service';
import { MediaKind } from './media.utils';

function parseOptionalInt(
  value: string | undefined,
  name: string,
): number | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new BadRequestException(
      `Parâmetro "${name}" deve ser um inteiro não negativo.`,
    );
  }
  return parsed;
}

/** Sem papel definido, o acesso é o mais restrito. */
const roleOf = (req: AuthRequest): Role => req.murusRole ?? 'family';

@Controller('media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  /**
   * Upload de uma foto ou vídeo (multipart/form-data, campo "file").
   * Limites, nomes e destino são definidos em MediaModule (MulterModule).
   */
  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  uploadFile(
    @UploadedFile() file: Express.Multer.File,
    @Req() req: AuthRequest,
  ) {
    return this.mediaService.handleUpload(
      file,
      resolveArea(roleOf(req), req.query.area),
    );
  }

  /** Lista mídias (mais recentes primeiro). Query: limit, offset, type. */
  @Get('list')
  list(
    @Req() req: AuthRequest,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('type') type?: string,
  ) {
    if (type !== undefined && type !== 'image' && type !== 'video') {
      throw new BadRequestException(
        'Parâmetro "type" deve ser image ou video.',
      );
    }
    return this.mediaService.list({
      area: resolveArea(roleOf(req), req.query.area),
      limit: parseOptionalInt(limit, 'limit'),
      offset: parseOptionalInt(offset, 'offset'),
      type: type as MediaKind | undefined,
    });
  }

  /** Capacidade, uso e espaço livre do disco da galeria, em bytes. */
  @Get('storage')
  storageSpace(@Req() req: AuthRequest) {
    return this.mediaService.storageSpace(
      resolveArea(roleOf(req), req.query.area),
    );
  }

  /** Quem sou eu: o app usa para mostrar só as áreas permitidas. */
  @Get('me')
  me(@Req() req: AuthRequest) {
    const role = roleOf(req);
    const areas: Area[] =
      role === 'owner' ? ['pessoal', 'familia'] : ['familia'];
    return { role, areas };
  }

  /** O dono escolhe quanto reservar para a área pessoal. */
  @Put('quota')
  setQuota(@Req() req: AuthRequest, @Body() body?: { personalGb?: unknown }) {
    if (roleOf(req) !== 'owner') {
      throw new ForbiddenException('Apenas o dono altera a reserva.');
    }
    return this.mediaService.setPersonalQuota(body?.personalGb);
  }

  /** Entrega de um arquivo da área da família. */
  @Get('file/familia/:year/:month/:filename')
  getFamilyFile(
    @Param('year') year: string,
    @Param('month') month: string,
    @Param('filename') filename: string,
    @Res() res: Response,
  ): Promise<void> {
    return this.send('familia', year, month, filename, res);
  }

  @Delete('file/familia/:year/:month/:filename')
  @HttpCode(204)
  async removeFamily(
    @Param('year') year: string,
    @Param('month') month: string,
    @Param('filename') filename: string,
  ): Promise<void> {
    await this.mediaService.delete(year, month, filename, 'familia');
  }

  /**
   * Entrega o arquivo. `res.sendFile` faz streaming do disco (sem carregar
   * o arquivo na RAM) e implementa Range/206, ETag e Last-Modified,
   * o que permite reproduzir e "pular" vídeos no app.
   */
  @Get('file/:year/:month/:filename')
  getFile(
    @Req() req: AuthRequest,
    @Param('year') year: string,
    @Param('month') month: string,
    @Param('filename') filename: string,
    @Res() res: Response,
  ): Promise<void> {
    resolveArea(roleOf(req), 'pessoal');
    return this.send('pessoal', year, month, filename, res);
  }

  private async send(
    area: Area,
    year: string,
    month: string,
    filename: string,
    res: Response,
  ): Promise<void> {
    const file = await this.mediaService.locateFile(
      year,
      month,
      filename,
      area,
    );

    // Nomes são UUIDs imutáveis: o cache do cliente pode ser agressivo.
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    res.sendFile(
      file.filename,
      { root: file.directory, dotfiles: 'deny' },
      (error) => {
        // Cliente que cancela a conexão (ex.: fechar o vídeo) não é um erro.
        if (error && !res.headersSent) {
          res
            .status(500)
            .json({ statusCode: 500, message: 'Falha ao ler o arquivo.' });
        }
      },
    );
  }

  /**
   * Apaga uma mídia, de forma definitiva. 204 se apagou, 404 se não existe,
   * 400 se o caminho é inválido, 503 se o armazenamento está indisponível.
   */
  @Delete('file/:year/:month/:filename')
  @HttpCode(204)
  async remove(
    @Req() req: AuthRequest,
    @Param('year') year: string,
    @Param('month') month: string,
    @Param('filename') filename: string,
  ): Promise<void> {
    resolveArea(roleOf(req), 'pessoal');
    await this.mediaService.delete(year, month, filename);
  }
}
