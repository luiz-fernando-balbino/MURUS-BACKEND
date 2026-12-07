import { promises as fs } from 'fs';
import * as path from 'path';

/** Pasta (oculta, dentro do armazenamento) para onde vão as mídias apagadas. */
export const TRASH_DIR = '.lixeira';
export const TRASH_DAYS = 30;

/** Move para a lixeira. O nome guarda quando e de onde saiu, para restaurar. */
export async function moveToTrash(
  root: string,
  file: string,
  now = Date.now(),
): Promise<void> {
  const origin = path.relative(root, file).split(path.sep).join('_');
  const trash = path.join(root, TRASH_DIR);
  await fs.mkdir(trash, { recursive: true });
  await fs.rename(file, path.join(trash, `${now}_${origin}`));
}

/** Apaga de vez o que está na lixeira há mais de TRASH_DAYS dias. */
export async function purgeTrash(
  root: string,
  now = Date.now(),
): Promise<void> {
  const trash = path.join(root, TRASH_DIR);
  const names = await fs.readdir(trash).catch(() => [] as string[]);
  for (const name of names) {
    const deletedAt = Number(name.split('_')[0]);
    if (deletedAt && now - deletedAt > TRASH_DAYS * 86_400_000) {
      await fs.unlink(path.join(trash, name)).catch(() => undefined);
    }
  }
}
