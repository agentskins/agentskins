import { constants } from 'node:fs';
import { lstat, mkdtemp, open, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { getAgentskinsHome } from './config.js';
import {
  ensureSafeDirectory,
  landNewDirectory,
  replaceDirectory,
} from './files.js';
import {
  maximumPackageFileBytes,
  validatePackageFile,
  validatePackageFileList,
} from './skin-package.js';

const NO_FOLLOW_UNSUPPORTED_CODES = new Set(['EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS']);

async function resolvedSourceDirectory(sourceDirectory) {
  if (typeof sourceDirectory !== 'string' || sourceDirectory === '') {
    throw new Error('Missing source directory');
  }
  const source = resolve(sourceDirectory);
  const info = await lstat(source);
  if (info.isSymbolicLink()) {
    throw new Error(`Refusing to import a symbolic link: ${source}`);
  }
  if (!info.isDirectory()) throw new Error(`Skin package source is not a directory: ${source}`);
  return source;
}

async function entryExists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function notRegularFile(filename) {
  return new Error(`Package member ${filename} is not a regular file`);
}

function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

async function openRegularFile(path, filename) {
  const noFollow = constants.O_NOFOLLOW;
  if (typeof noFollow === 'number' && noFollow !== 0) {
    try {
      const handle = await open(path, constants.O_RDONLY | noFollow);
      try {
        const info = await handle.stat();
        if (!info.isFile()) throw notRegularFile(filename);
        return { handle, info };
      } catch (error) {
        await handle.close();
        throw error;
      }
    } catch (error) {
      if (error.code === 'ELOOP') throw notRegularFile(filename);
      if (!NO_FOLLOW_UNSUPPORTED_CODES.has(error.code)) throw error;
    }
  }

  const before = await lstat(path);
  if (before.isSymbolicLink() || !before.isFile()) throw notRegularFile(filename);
  const handle = await open(path, constants.O_RDONLY);
  try {
    const [info, after] = await Promise.all([handle.stat(), lstat(path)]);
    if (
      !info.isFile() ||
      after.isSymbolicLink() ||
      !after.isFile() ||
      !sameFile(before, info) ||
      !sameFile(after, info)
    ) {
      throw notRegularFile(filename);
    }
    return { handle, info };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function readPackageMember(source, filename) {
  const { handle, info } = await openRegularFile(join(source, filename), filename);
  try {
    const maximumBytes = maximumPackageFileBytes(filename);
    if (info.size > maximumBytes) {
      throw new Error(`Package member ${filename} exceeds ${maximumBytes} bytes`);
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function addSkin(
  sourceDirectory,
  { force = false } = {},
  environment = process.env
) {
  const source = await resolvedSourceDirectory(sourceDirectory);
  const entries = await readdir(source, { withFileTypes: true });
  const filenames = entries.map((entry) => entry.name);
  validatePackageFileList(filenames);
  for (const entry of entries) {
    if (!entry.isFile()) throw notRegularFile(entry.name);
  }

  const validatedBytes = new Map();
  const skinBytes = await readPackageMember(source, 'skin.json');
  const skin = validatePackageFile('skin.json', skinBytes);
  validatedBytes.set('skin.json', skinBytes);
  for (const filename of filenames) {
    if (filename === 'skin.json') continue;
    const bytes = await readPackageMember(source, filename);
    validatePackageFile(filename, bytes, skin.slug);
    validatedBytes.set(filename, bytes);
  }

  const home = getAgentskinsHome(environment);
  await ensureSafeDirectory(home);
  const library = await ensureSafeDirectory(home, 'library');
  const destination = join(library, skin.slug);
  if (!force && (await entryExists(destination))) {
    throw new Error(`Skin is already installed: ${skin.slug}`);
  }

  const staging = await mkdtemp(join(library, `.${skin.slug}-`));
  try {
    for (const [filename, bytes] of validatedBytes) {
      await writeFile(join(staging, filename), bytes, { flag: 'wx' });
    }
    if (force) {
      await replaceDirectory(staging, destination);
    } else {
      await landNewDirectory(staging, destination);
    }
    return { slug: skin.slug, name: skin.name, destination };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}
