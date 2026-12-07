import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Request } from 'express';
import { moveToTrash, purgeTrash, TRASH_DIR } from '../storage/trash';
import { LoginGuardrail } from './login-guardrail';
import { isPublicClient } from './public-client';
import { UsersStore } from './users.store';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'murus-auth-'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('UsersStore', () => {
  const senha = 'uma-senha-longa';

  it('faz login, reconhece a sessão e encerra', async () => {
    const store = new UsersStore(path.join(dir, 'users.json'));
    await store.setPassword('maria', senha);
    expect(await store.login('maria', 'errada-errada')).toBeNull();
    expect(await store.login('ninguem', senha)).toBeNull();
    const token = (await store.login('maria', senha))!;
    expect(await store.userForToken(token)).toBe('maria');
    await store.logout(token);
    expect(await store.userForToken(token)).toBeNull();
  });

  it('trocar a senha ou remover a conta derruba as sessões', async () => {
    const store = new UsersStore(path.join(dir, 'users.json'));
    await store.setPassword('maria', senha);
    const token = (await store.login('maria', senha))!;
    await store.setPassword('maria', 'outra-senha-longa');
    expect(await store.userForToken(token)).toBeNull();
    expect(await store.remove('maria')).toBe(true);
    expect(await store.names()).toEqual([]);
  });

  it('não grava senha nem token em texto e recusa senha curta', async () => {
    const file = path.join(dir, 'users.json');
    const store = new UsersStore(file);
    await expect(store.setPassword('maria', 'curta')).rejects.toThrow(/Senha/);
    await store.setPassword('maria', senha);
    const token = (await store.login('maria', senha))!;
    const saved = await fs.readFile(file, 'utf8');
    expect(saved).not.toContain(senha);
    expect(saved).not.toContain(token);
  });
});

it('bloqueia a conta após 10 erros, por 15 minutos', () => {
  const guard = new LoginGuardrail();
  for (let i = 0; i < 10; i++) guard.fail('maria', 0);
  expect(guard.isBlocked('maria', 1000)).toBe(true);
  expect(guard.isBlocked('maria', 16 * 60_000)).toBe(false);
});

it('reconhece quem chega pela internet', () => {
  const req = (address: string, headers: Record<string, string>) =>
    ({ socket: { remoteAddress: address }, headers }) as unknown as Request;
  expect(
    isPublicClient(req('127.0.0.1', { 'x-forwarded-for': '8.8.8.8' })),
  ).toBe(true);
  expect(isPublicClient(req('::1', { host: 'srv.abc.ts.net' }))).toBe(true);
  expect(isPublicClient(req('127.0.0.1', { host: '127.0.0.1:3000' }))).toBe(
    false,
  );
  expect(isPublicClient(req('100.64.0.2', { host: 'srv.abc.ts.net' }))).toBe(
    false,
  );
});

it('a lixeira guarda por 30 dias', async () => {
  const file = path.join(dir, 'a.jpg');
  await fs.writeFile(file, 'x');
  await moveToTrash(dir, file, 1_000);
  await purgeTrash(dir, 1_000 + 29 * 86_400_000);
  expect(await fs.readdir(path.join(dir, TRASH_DIR))).toHaveLength(1);
  await purgeTrash(dir, 1_000 + 31 * 86_400_000);
  expect(await fs.readdir(path.join(dir, TRASH_DIR))).toHaveLength(0);
});
