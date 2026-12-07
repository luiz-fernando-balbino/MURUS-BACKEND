/**
 * Gerencia as contas da família, no próprio servidor:
 *   npm run usuario -- criar <nome>    (também troca a senha)
 *   npm run usuario -- remover <nome>
 *   npm run usuario -- listar
 */
import * as readline from 'readline';
import { Writable } from 'stream';
import { UsersStore } from '../auth/users.store';

function askPassword(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) process.stdout.write(chunk as Buffer);
      done();
    },
  });
  const rl = readline.createInterface({
    input: process.stdin,
    output,
    terminal: true,
  });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

async function main() {
  const [command, rawName] = process.argv.slice(2);
  const name = rawName?.toLowerCase();
  const store = new UsersStore(process.env.USERS_FILE || './users.json');

  if (command === 'listar') {
    console.log((await store.names()).join('\n') || '(nenhuma conta)');
  } else if (command === 'remover' && name) {
    console.log((await store.remove(name)) ? 'Removida.' : 'Não existe.');
  } else if (command === 'criar' && name) {
    const password = await askPassword('Senha (não aparece): ');
    if (password !== (await askPassword('Repita a senha: '))) {
      throw new Error('As senhas não conferem.');
    }
    await store.setPassword(name, password);
    console.log(`Conta "${name}" pronta.`);
  } else {
    console.log('Uso: npm run usuario -- criar|remover <nome>  ou  listar');
    process.exitCode = 1;
  }
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
