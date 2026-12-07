import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { createHash, timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { isPublicClient } from '../auth/public-client';
import { UsersStore } from '../auth/users.store';
import { EnvVars } from '../config/env.validation';
import type { Role } from '../media/area';
import { IS_PUBLIC_KEY } from './public.decorator';

export type AuthRequest = Request & { murusRole?: Role };

/**
 * Guard global: exige "Authorization: Bearer <API_TOKEN>" quando API_TOKEN
 * está configurado. É uma segunda camada: a primeira é a rede (Tailscale +
 * firewall). Se API_TOKEN não estiver definido (apenas em desenvolvimento),
 * todas as rotas ficam abertas e um aviso é emitido na inicialização.
 */
@Injectable()
export class ApiTokenGuard implements CanActivate, OnModuleInit {
  private readonly logger = new Logger(ApiTokenGuard.name);
  private readonly expectedDigest: Buffer | null;

  private readonly familyDigest: Buffer | null;

  constructor(
    private readonly reflector: Reflector,
    config: ConfigService<EnvVars, true>,
    private readonly users: UsersStore,
  ) {
    const token = config.get('API_TOKEN', { infer: true });
    this.expectedDigest = token ? this.digest(token) : null;
    const family = config.get('FAMILY_TOKEN', { infer: true });
    this.familyDigest = family ? this.digest(family) : null;
  }

  onModuleInit(): void {
    if (!this.expectedDigest) {
      this.logger.warn(
        'API_TOKEN não definido: a API está SEM autenticação (aceitável apenas em desenvolvimento).',
      );
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<AuthRequest>();
    // Sem token configurado (só em desenvolvimento) todos são o dono.
    if (!this.expectedDigest) request.murusRole = 'owner';
    if (isPublic || !this.expectedDigest) return true;

    const header = request.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');

    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw new UnauthorizedException('Token de acesso ausente ou malformado.');
    }
    // Comparamos digests SHA-256 (tamanho fixo) em tempo constante.
    // Os tokens fixos só valem na rede privada: pela internet, só login.
    const received = this.digest(token);
    const fixed = !isPublicClient(request);
    if (fixed && timingSafeEqual(received, this.expectedDigest)) {
      request.murusRole = 'owner';
    } else if (
      fixed &&
      this.familyDigest &&
      timingSafeEqual(received, this.familyDigest)
    ) {
      request.murusRole = 'family';
    } else if (await this.users.userForToken(token)) {
      request.murusRole = 'family';
    } else {
      this.logger.warn(`Token inválido recebido de ${request.ip}`);
      throw new UnauthorizedException('Token de acesso inválido.');
    }
    return true;
  }

  private digest(value: string): Buffer {
    return createHash('sha256').update(value).digest();
  }
}
