import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  access,
  copyFile,
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOWED_DOWNLOAD_PROTOCOLS = new Set(['file:', 'http:', 'https:']);
const DOWNLOAD_TIMEOUT_MS = 30_000;

export async function pathExists(path) {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function assertDirectory(path) {
  const info = await lstat(path);
  if (info.isSymbolicLink()) {
    throw new Error(`Refusing to use symbolic link as a write directory: ${path}`);
  }
  if (!info.isDirectory()) throw new Error(`Write path is not a directory: ${path}`);
}

export async function assertSafeDirectory(path) {
  const absolute = resolve(path);
  await assertDirectory(absolute);
  return absolute;
}

export async function ensureSafeDirectory(root, ...segments) {
  const absoluteRoot = resolve(root);
  await mkdir(absoluteRoot, { recursive: true });
  await assertDirectory(absoluteRoot);

  let current = absoluteRoot;
  for (const segment of segments) {
    if (
      typeof segment !== 'string' ||
      segment === '' ||
      segment === '.' ||
      segment === '..' ||
      basename(segment) !== segment ||
      isAbsolute(segment)
    ) {
      throw new Error(`Invalid write path segment: ${String(segment)}`);
    }
    current = join(current, segment);
    await mkdir(current, { recursive: true });
    await assertDirectory(current);
  }
  return current;
}

async function readHttpUrl(parsed, maximumBytes) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetch(parsed, {
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Download failed (${response.status}) for ${parsed.href}`);
    }
    const declaredSize = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredSize) && declaredSize > maximumBytes) {
      controller.abort();
      throw new Error(`Download exceeds ${maximumBytes} bytes: ${parsed.href}`);
    }

    const chunks = [];
    let total = 0;
    if (response.body) {
      for await (const chunk of response.body) {
        const bytes = Buffer.from(chunk);
        total += bytes.length;
        if (total > maximumBytes) {
          controller.abort();
          throw new Error(`Download exceeds ${maximumBytes} bytes: ${parsed.href}`);
        }
        chunks.push(bytes);
      }
    }
    return Buffer.concat(chunks, total);
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(`Download timed out after ${DOWNLOAD_TIMEOUT_MS} ms: ${parsed.href}`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function readUrl(url, maximumBytes) {
  const parsed = url instanceof URL ? url : new URL(url);
  if (!ALLOWED_DOWNLOAD_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(`Unsupported download protocol: ${parsed.protocol}`);
  }

  if (parsed.protocol !== 'file:') return readHttpUrl(parsed, maximumBytes);

  const path = fileURLToPath(parsed);
  const fileInfo = await stat(path);
  if (fileInfo.size > maximumBytes) {
    throw new Error(`Download exceeds ${maximumBytes} bytes: ${parsed.href}`);
  }
  const bytes = await readFile(path);
  if (bytes.length > maximumBytes) {
    throw new Error(`Download exceeds ${maximumBytes} bytes: ${parsed.href}`);
  }
  return bytes;
}

export async function readJsonUrl(url, maximumBytes = 1024 * 1024) {
  const bytes = await readUrl(url, maximumBytes);
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    throw new Error(`Invalid JSON at ${url.href}: ${error.message}`);
  }
}

function replacementJournalPath(destination) {
  return `${destination}.replace.json`;
}

function validateReplacementJournal(destination, journal) {
  const parent = dirname(destination);
  const temporaryPrefix = `.${basename(destination)}-`;
  if (
    !journal ||
    typeof journal.previous !== 'string' ||
    typeof journal.temporary !== 'string' ||
    dirname(journal.previous) !== parent ||
    !journal.previous.startsWith(`${destination}.previous-`) ||
    dirname(journal.temporary) !== parent ||
    !basename(journal.temporary).startsWith(temporaryPrefix) ||
    !journal.temporary.endsWith('.tmp')
  ) {
    throw new Error(`Invalid file replacement journal for ${destination}`);
  }
}

export async function recoverFileReplacement(destination) {
  const journalPath = replacementJournalPath(destination);
  if (!(await pathExists(journalPath))) return false;

  let journal;
  try {
    journal = JSON.parse(await readFile(journalPath, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid file replacement journal for ${destination}: ${error.message}`);
  }
  validateReplacementJournal(destination, journal);

  if (!(await pathExists(destination))) {
    if (await pathExists(journal.temporary)) {
      await rename(journal.temporary, destination);
    } else if (await pathExists(journal.previous)) {
      await rename(journal.previous, destination);
    } else {
      throw new Error(`Cannot recover interrupted file replacement for ${destination}`);
    }
  }
  await rm(journal.temporary, { force: true }).catch(() => {});
  await rm(journal.previous, { force: true }).catch(() => {});
  await rm(journalPath, { force: true });
  return true;
}

async function replaceFile(temporary, destination) {
  await recoverFileReplacement(destination);
  try {
    await rename(temporary, destination);
    return;
  } catch (error) {
    if (error.code !== 'EEXIST' && error.code !== 'EPERM') throw error;
  }

  const previous = `${destination}.previous-${randomUUID()}`;
  const journalPath = replacementJournalPath(destination);
  const journalTemporary = `${journalPath}.${randomUUID()}.tmp`;
  await writeFile(
    journalTemporary,
    `${JSON.stringify({ previous, temporary })}\n`,
    { flag: 'wx' }
  );
  await rename(journalTemporary, journalPath);
  await rename(destination, previous);
  try {
    await rename(temporary, destination);
  } catch (error) {
    try {
      await recoverFileReplacement(destination);
      return;
    } catch (recoveryError) {
      throw new Error(`${error.message}; recovery failed: ${recoveryError.message}`);
    }
  }
  await recoverFileReplacement(destination);
}

export async function writeFileAtomic(destination, data) {
  const parent = await assertSafeDirectory(dirname(destination));
  await recoverFileReplacement(destination);
  const temporary = join(parent, `.${basename(destination)}-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, data, { flag: 'wx' });
    await replaceFile(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export async function copyFileAtomic(source, destination) {
  const parent = await assertSafeDirectory(dirname(destination));
  await recoverFileReplacement(destination);
  const temporary = join(parent, `.${basename(destination)}-${randomUUID()}.tmp`);
  try {
    await copyFile(source, temporary, constants.COPYFILE_EXCL);
    await replaceFile(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export async function landNewDirectory(stagingDirectory, destination) {
  await assertSafeDirectory(dirname(destination));
  if (await pathExists(destination)) {
    throw new Error(`Skin is already installed: ${basename(destination)}`);
  }
  try {
    await rename(stagingDirectory, destination);
  } catch (error) {
    if (error.code === 'EEXIST' || error.code === 'ENOTEMPTY') {
      throw new Error(`Skin is already installed: ${basename(destination)}`);
    }
    throw error;
  }
  return destination;
}

export async function replaceDirectory(stagingDirectory, destination) {
  await assertSafeDirectory(dirname(destination));

  let destinationInfo;
  try {
    destinationInfo = await lstat(destination);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await rename(stagingDirectory, destination);
    return destination;
  }
  if (destinationInfo.isSymbolicLink()) {
    throw new Error(`Refusing to replace symbolic link: ${destination}`);
  }
  if (!destinationInfo.isDirectory()) {
    throw new Error(`Replacement path is not a directory: ${destination}`);
  }

  const previous = `${destination}.previous-${randomUUID()}`;
  await rename(destination, previous);
  try {
    await rename(stagingDirectory, destination);
  } catch (error) {
    try {
      await rename(previous, destination);
    } catch (rollbackError) {
      throw new Error(`${error.message}; rollback failed: ${rollbackError.message}`);
    }
    throw error;
  }
  // Recursive cleanup can fail after partially deleting the old package. Publication is
  // already committed, so keep the complete new destination and leave any remainder hidden.
  await rm(previous, { recursive: true }).catch(() => {});
  return destination;
}
