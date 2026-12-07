import type { Request } from 'express';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * true se a requisição veio da internet pelo Tailscale Funnel, que entrega
 * tudo pela própria máquina (loopback) com o endereço público no cabeçalho.
 * Quem acessa pela rede Tailscale conecta direto e não passa por aqui.
 */
export function isPublicClient(request: Request): boolean {
  const host = String(request.headers.host ?? '').split(':')[0];
  return (
    LOOPBACK.has(request.socket?.remoteAddress ?? '') &&
    (request.headers['x-forwarded-for'] !== undefined ||
      host.endsWith('.ts.net'))
  );
}
