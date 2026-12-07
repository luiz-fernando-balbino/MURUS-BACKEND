import {
  Body,
  Controller,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../common/public.decorator';
import { LoginGuardrail } from './login-guardrail';
import { USERNAME_REGEX, UsersStore } from './users.store';

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);
  private readonly guardrail = new LoginGuardrail();

  constructor(private readonly users: UsersStore) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(
    @Req() req: Request,
    @Body() body?: { username?: unknown; password?: unknown },
  ) {
    const name =
      typeof body?.username === 'string'
        ? body.username.trim().toLowerCase()
        : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!USERNAME_REGEX.test(name) || !password || password.length > 200) {
      throw new UnauthorizedException('Usuário ou senha inválidos.');
    }
    if (this.guardrail.isBlocked(name)) {
      throw new HttpException(
        'Muitas tentativas. Aguarde 15 minutos.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const token = await this.users.login(name, password);
    if (!token) {
      this.guardrail.fail(name);
      this.logger.warn(`Login recusado para "${name}" de ${req.ip}`);
      throw new UnauthorizedException('Usuário ou senha inválidos.');
    }
    this.guardrail.succeed(name);
    this.logger.log(`Login de "${name}" de ${req.ip}`);
    return { token };
  }

  /** Encerra a sessão do token enviado. */
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request): Promise<void> {
    const token = req.headers.authorization?.split(' ')[1];
    if (token) await this.users.logout(token);
  }
}
