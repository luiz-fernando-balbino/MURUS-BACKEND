import { BadRequestException, ForbiddenException } from '@nestjs/common';

/** Quem está chamando: o dono (API_TOKEN) ou a família (FAMILY_TOKEN). */
export type Role = 'owner' | 'family';

/** Área da galeria. `pessoal` é só do dono; `familia` é de todos. */
export type Area = 'pessoal' | 'familia';

/** Subpasta de STORAGE_PATH que guarda a área da família. */
export const FAMILY_DIR = 'familia';

/**
 * Área pedida em `?area=`. Sem o parâmetro, o dono usa a área pessoal (o
 * backup automático nunca publica nada para a família) e a família, a dela.
 */
export function resolveArea(role: Role, requested?: unknown): Area {
  const area =
    requested === undefined || requested === ''
      ? role === 'owner'
        ? 'pessoal'
        : 'familia'
      : requested;
  if (area !== 'pessoal' && area !== 'familia') {
    throw new BadRequestException('Parâmetro "area" inválido.');
  }
  if (area === 'pessoal' && role !== 'owner') {
    throw new ForbiddenException('Área restrita ao dono.');
  }
  return area;
}
