/**
 * Contas da família, num arquivo JSON fora do armazenamento de mídias.
 * Sem dependência do Nest: também é usado pelo comando `npm run usuario`.
 * Guarda só hashes (scrypt para senhas, SHA-256 para tokens de sessão).
 */
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'crypto';
import { promises as fs } from 'fs';

export const MIN_PASSWORD_LENGTH = 10;
export const SESSION_DAYS = 180;
const MAX_SESSIONS = 5;
export const USERNAME_REGEX = /^[a-z0-9._-]{2,32}$/;

interface Session {
  hash: string;
  expiresAt: number;
}
interface User {
  salt: string;
  password: string;
  sessions: Session[];
}
type Users = Record<string, User>;

const hashPassword = (password: string, salt: string): Promise<Buffer> =>
  new Promise((resolve, reject) =>
    scrypt(password, salt, 64, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

export class UsersStore {
  /** Fila de gravações: duas ao mesmo tempo perderiam dados. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  async names(): Promise<string[]> {
    return Object.keys(await this.read());
  }

  /** Cria a conta ou troca a senha (encerrando as sessões abertas). */
  async setPassword(name: string, password: string): Promise<void> {
    if (!USERNAME_REGEX.test(name)) {
      throw new Error('Usuário: 2 a 32 caracteres (a-z, 0-9, ponto, _ ou -).');
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`Senha: ao menos ${MIN_PASSWORD_LENGTH} caracteres.`);
    }
    const salt = randomBytes(16).toString('hex');
    const hash = (await hashPassword(password, salt)).toString('hex');
    await this.update((users) => {
      users[name] = { salt, password: hash, sessions: [] };
    });
  }

  async remove(name: string): Promise<boolean> {
    return this.update((users) => {
      const existed = name in users;
      delete users[name];
      return existed;
    });
  }

  /** Devolve um token de sessão novo, ou `null` se usuário/senha não conferem. */
  async login(name: string, password: string): Promise<string | null> {
    const users = await this.read();
    const user = Object.prototype.hasOwnProperty.call(users, name)
      ? users[name]
      : undefined;
    // Calcula o hash mesmo sem usuário, para o tempo não revelar quem existe.
    const received = await hashPassword(password, user?.salt ?? 'sem-usuario');
    if (!user) return null;
    if (!timingSafeEqual(received, Buffer.from(user.password, 'hex'))) {
      return null;
    }
    const token = randomBytes(32).toString('hex');
    return this.update((current) => {
      const target = current[name];
      if (!target || target.password !== user.password) return null;
      const session = {
        hash: hashToken(token),
        expiresAt: Date.now() + SESSION_DAYS * 86_400_000,
      };
      target.sessions = [...target.sessions, session].slice(-MAX_SESSIONS);
      return token;
    });
  }

  /** Nome do dono da sessão, se o token for válido e não expirou. */
  async userForToken(token: string): Promise<string | null> {
    const hash = hashToken(token);
    const now = Date.now();
    for (const [name, user] of Object.entries(await this.read())) {
      if (user.sessions.some((s) => s.hash === hash && s.expiresAt > now)) {
        return name;
      }
    }
    return null;
  }

  async logout(token: string): Promise<void> {
    const hash = hashToken(token);
    await this.update((users) => {
      for (const user of Object.values(users)) {
        user.sessions = user.sessions.filter((s) => s.hash !== hash);
      }
    });
  }

  private async read(): Promise<Users> {
    try {
      return JSON.parse(await fs.readFile(this.file, 'utf8')) as Users;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw error; // arquivo corrompido: nunca sobrescrever em silêncio
    }
  }

  private update<T>(change: (users: Users) => T): Promise<T> {
    const result = this.queue.then(async () => {
      const users = await this.read();
      const value = change(users);
      const temp = `${this.file}.tmp`;
      await fs.writeFile(temp, JSON.stringify(users), { mode: 0o600 });
      await fs.rename(temp, this.file);
      return value;
    });
    this.queue = result.catch(() => undefined);
    return result;
  }
}
