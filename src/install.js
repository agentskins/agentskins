import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { getAgentskinsHome, getRegistryUrl } from './config.js';
import {
  ensureSafeDirectory,
  landNewDirectory,
  readJsonUrl,
  readUrl,
} from './files.js';
import {
  assertSafeSlug,
  maximumPackageFileBytes,
  validatePackageFile,
  validatePackageFileList,
} from './skin-package.js';

function findRegistryEntry(registry, slug) {
  if (!Array.isArray(registry)) throw new Error('Registry must be a JSON array');
  const matches = registry.filter((entry) => entry?.slug === slug);
  if (matches.length === 0) throw new Error(`Skin not found in registry: ${slug}`);
  if (matches.length > 1) throw new Error(`Registry has duplicate slug: ${slug}`);
  return matches[0];
}

function packageBaseUrl(entry, registryUrl) {
  if (entry.baseUrl !== undefined && typeof entry.baseUrl !== 'string') {
    throw new Error('Registry baseUrl must be a string');
  }
  return new URL(entry.baseUrl || `${entry.slug}/`, registryUrl);
}

export async function installSkin(slug, environment = process.env) {
  assertSafeSlug(slug);
  const registryUrl = getRegistryUrl(environment);
  const registry = await readJsonUrl(registryUrl);
  const entry = findRegistryEntry(registry, slug);
  assertSafeSlug(entry.slug);
  validatePackageFileList(entry.files);

  const home = getAgentskinsHome(environment);
  await ensureSafeDirectory(home);
  const library = await ensureSafeDirectory(home, 'library');
  const staging = await mkdtemp(join(library, `.${slug}-`));
  const baseUrl = packageBaseUrl(entry, registryUrl);

  try {
    for (const filename of entry.files) {
      const bytes = await readUrl(
        new URL(filename, baseUrl),
        maximumPackageFileBytes(filename)
      );
      validatePackageFile(filename, bytes, slug);
      await writeFile(join(staging, filename), bytes, { flag: 'wx' });
    }
    const destination = join(library, slug);
    await landNewDirectory(staging, destination);
    return { slug, name: entry.name || slug, destination };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

export async function readInstalledSkin(slug, environment = process.env) {
  assertSafeSlug(slug);
  const directory = join(getAgentskinsHome(environment), 'library', slug);
  const skin = validatePackageFile(
    'skin.json',
    await readFile(join(directory, 'skin.json')),
    slug
  );
  return { directory, skin };
}
