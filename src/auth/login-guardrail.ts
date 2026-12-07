const MAX_FAILURES = 10;
const BLOCK_MS = 15 * 60_000;

/**
 * Freia a adivinhação de senha de uma conta, mesmo vinda de vários endereços
 * (o limite por IP é do ThrottlerGuard). Fica em memória.
 */
export class LoginGuardrail {
  private readonly failures = new Map<
    string,
    { count: number; until: number }
  >();

  isBlocked(name: string, now = Date.now()): boolean {
    const entry = this.failures.get(name);
    if (!entry) return false;
    if (entry.until <= now) {
      this.failures.delete(name);
      return false;
    }
    return entry.count >= MAX_FAILURES;
  }

  fail(name: string, now = Date.now()): void {
    // Limite de memória: nomes inventados não podem crescer sem fim.
    if (this.failures.size > 1000) this.failures.clear();
    const count = (this.failures.get(name)?.count ?? 0) + 1;
    this.failures.set(name, { count, until: now + BLOCK_MS });
  }

  succeed(name: string): void {
    this.failures.delete(name);
  }
}
