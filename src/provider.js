import { randomUUID } from 'node:crypto';
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';

import { getAgentskinsHome } from './config.js';
import {
  assertSafeDirectory,
  copyFileAtomic,
  ensureSafeDirectory,
  pathExists,
  recoverFileReplacement,
  writeFileAtomic,
} from './files.js';
import { readInstalledSkin } from './install.js';

export const DREAM_SKIN_URL = 'https://github.com/Fei-Away/Codex-Dream-Skin';

const MAC_COLOR_KEYS = [
  'background',
  'panel',
  'panelAlt',
  'accent',
  'accentAlt',
  'secondary',
  'highlight',
  'text',
  'muted',
  'line',
];
const SAFE_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const BACKGROUND_FILE = /^background\.(?:jpe?g|png|webp)$/i;

export class ProviderMissingError extends Error {
  constructor(provider) {
    const windowsGuidance =
      provider?.kind === 'windows'
        ? ' Set AGENTSKINS_PROVIDER_DIR to the delivered Windows provider root and ' +
          'AGENTSKINS_PROVIDER_STATE_DIR to %LOCALAPPDATA%\\CodexDreamSkin.'
        : '';
    super(
      `Dream-Skin is not installed. Install it from ${DREAM_SKIN_URL}.` +
        windowsGuidance
    );
    this.exitCode = 2;
  }
}

function absoluteConfiguredPath(path) {
  return isAbsolute(path) ? path : resolve(path);
}

function providerKind(runtimePlatform) {
  return runtimePlatform === 'win32' ? 'windows' : 'macos';
}

function defaultWindowsStateRoot(environment) {
  const localAppData = environment.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  return join(localAppData, 'CodexDreamSkin');
}

function defaultProviderRoot(kind, environment) {
  if (kind === 'windows') return defaultWindowsStateRoot(environment);
  return join(homedir(), '.codex', 'codex-dream-skin-studio');
}

function defaultStateRoot(kind, environment) {
  if (kind === 'windows') return defaultWindowsStateRoot(environment);
  return join(
    homedir(),
    'Library',
    'Application Support',
    'CodexDreamSkinStudio'
  );
}

function providerDefinition(root, stateRoot, kind) {
  if (kind === 'windows') {
    return {
      root,
      stateRoot,
      kind,
      applyScript: join(root, 'scripts', 'start-dream-skin.ps1'),
      restoreScript: join(root, 'scripts', 'restore-dream-skin.ps1'),
      activeThemeDir: join(stateRoot, 'active-theme'),
      activeThemeName: 'active-theme',
    };
  }
  return {
    root,
    stateRoot,
    kind,
    applyScript: join(root, 'scripts', 'start-dream-skin-macos.sh'),
    restoreScript: join(root, 'scripts', 'restore-dream-skin-macos.sh'),
    activeThemeDir: join(stateRoot, 'theme'),
    activeThemeName: 'theme',
  };
}

export async function resolveProvider(
  environment = process.env,
  runtimePlatform = process.platform
) {
  const kind = providerKind(runtimePlatform);
  const configuredRoot = environment.AGENTSKINS_PROVIDER_DIR;
  const root = configuredRoot
    ? absoluteConfiguredPath(configuredRoot)
    : defaultProviderRoot(kind, environment);
  const configuredStateRoot = environment.AGENTSKINS_PROVIDER_STATE_DIR;
  const stateRoot = configuredStateRoot
    ? absoluteConfiguredPath(configuredStateRoot)
    : configuredRoot
      ? root
      : defaultStateRoot(kind, environment);
  const provider = providerDefinition(root, stateRoot, kind);
  const [hasApply, hasRestore] = await Promise.all([
    pathExists(provider.applyScript),
    pathExists(provider.restoreScript),
  ]);
  return { ...provider, available: hasApply && hasRestore };
}

export function getProviderCommand(provider, action) {
  const isRestore = action === 'restore';
  if (provider.kind === 'windows') {
    return {
      executable: 'powershell.exe',
      args: [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        isRestore ? provider.restoreScript : provider.applyScript,
        ...(isRestore ? ['-RestoreBaseTheme', '-ForceRestart'] : []),
      ],
    };
  }
  return {
    executable: isRestore ? provider.restoreScript : provider.applyScript,
    args: isRestore ? ['--restore-base-theme', '--restart-codex'] : [],
  };
}

export function runProvider(provider, action, environment = process.env) {
  const command = getProviderCommand(provider, action);
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command.executable, command.args, {
      cwd: provider.root,
      env: { ...process.env, ...environment },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolvePromise({ stdout, stderr });
        return;
      }
      const detail = stderr.trim() || stdout.trim() || `exit ${code ?? signal}`;
      reject(new Error(`Dream-Skin ${action} failed: ${detail}`));
    });
  });
}

async function readPalette(directory) {
  try {
    const palette = JSON.parse(await readFile(join(directory, 'palette.json'), 'utf8'));
    if (!palette || Array.isArray(palette) || typeof palette !== 'object') {
      throw new Error('top level must be an object');
    }
    return palette;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error(`Invalid palette.json: ${error.message}`);
  }
}

function mappedColors(palette, keys) {
  const colors = {};
  for (const key of keys) {
    if (palette[key] === undefined) continue;
    if (typeof palette[key] !== 'string' || !SAFE_COLOR.test(palette[key])) {
      throw new Error(`Invalid palette color ${key}: expected a hex color`);
    }
    colors[key] = palette[key];
  }
  return colors;
}

export function mapSkinToTheme(skin, palette, image, kind) {
  const theme = {
    schemaVersion: 1,
    id: `agentskins-${skin.slug}`,
    name: skin.name,
    image,
    appearance: 'auto',
    art: { safeArea: 'auto', taskMode: 'auto' },
  };
  if (kind === 'windows') {
    const colors = mappedColors(palette, ['accent']);
    if (colors.accent) theme.palette = { accent: colors.accent };
    return theme;
  }
  if (typeof skin.description === 'string' && skin.description.trim() !== '') {
    theme.tagline = skin.description;
  }
  const colors = mappedColors(palette, MAC_COLOR_KEYS);
  if (Object.keys(colors).length > 0) theme.colors = colors;
  return theme;
}

async function findBackground(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const matches = entries.filter(
    (entry) => entry.isFile() && BACKGROUND_FILE.test(entry.name)
  );
  if (matches.length !== 1) {
    throw new Error('Installed skin must contain exactly one supported background image');
  }
  return matches[0].name;
}

async function ensureProviderActiveTheme(provider) {
  await ensureSafeDirectory(provider.stateRoot);
  const activeThemeDir = await ensureSafeDirectory(
    provider.stateRoot,
    provider.activeThemeName
  );
  if (activeThemeDir !== resolve(provider.activeThemeDir)) {
    throw new Error('Provider active-theme path escaped its configured state root');
  }
  return activeThemeDir;
}

async function makeBackup(provider, environment) {
  await ensureProviderActiveTheme(provider);
  const home = getAgentskinsHome(environment);
  await ensureSafeDirectory(home);
  const backupsDirectory = await ensureSafeDirectory(home, 'backups');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = join(backupsDirectory, `${timestamp}-${randomUUID().slice(0, 8)}`);
  const themeBackup = join(backup, 'theme');
  await mkdir(backup);
  try {
    await cp(provider.activeThemeDir, themeBackup, {
      recursive: true,
      errorOnExist: true,
    });
    return backup;
  } catch (error) {
    await rm(backup, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function stageMappedTheme(installed, provider) {
  const image = await findBackground(installed.directory);
  const palette = await readPalette(installed.directory);
  const theme = mapSkinToTheme(installed.skin, palette, image, provider.kind);
  await assertSafeDirectory(provider.stateRoot);
  const staging = await mkdtemp(join(provider.stateRoot, '.agentskins-theme-'));
  try {
    await copyFile(join(installed.directory, image), join(staging, image));
    await writeFile(join(staging, 'theme.json'), `${JSON.stringify(theme, null, 2)}\n`, {
      flag: 'wx',
    });
    return staging;
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

async function publishThemeDirectory(sourceDirectory, activeThemeDir) {
  await assertSafeDirectory(sourceDirectory);
  await assertSafeDirectory(activeThemeDir);
  const sourceEntries = await readdir(sourceDirectory, { withFileTypes: true });
  for (const entry of sourceEntries) {
    if (!entry.isFile()) {
      throw new Error(`Provider theme contains unsupported entry: ${entry.name}`);
    }
  }
  const sourceNames = new Set(sourceEntries.map((entry) => entry.name));
  const orderedEntries = [
    ...sourceEntries.filter((entry) => entry.name !== 'theme.json'),
    ...sourceEntries.filter((entry) => entry.name === 'theme.json'),
  ];
  for (const entry of orderedEntries) {
    await copyFileAtomic(
      join(sourceDirectory, entry.name),
      join(activeThemeDir, entry.name)
    );
  }

  const activeEntries = await readdir(activeThemeDir, { withFileTypes: true });
  await Promise.allSettled(
    activeEntries
      .filter((entry) => !sourceNames.has(entry.name))
      .map((entry) =>
        rm(join(activeThemeDir, entry.name), { recursive: true, force: true })
      )
  );
}

function statePath(environment) {
  return join(getAgentskinsHome(environment), 'state.json');
}

function transactionPath(environment) {
  return join(getAgentskinsHome(environment), 'transaction.json');
}

async function writeStateFile(path, state, environment) {
  await ensureSafeDirectory(getAgentskinsHome(environment));
  await writeFileAtomic(path, `${JSON.stringify(state, null, 2)}\n`);
}

async function readStateFile(path) {
  try {
    await recoverFileReplacement(path);
    const state = JSON.parse(await readFile(path, 'utf8'));
    if (
      state?.version !== 1 ||
      typeof state.backup !== 'string' ||
      typeof state.providerRoot !== 'string' ||
      typeof state.providerStateRoot !== 'string' ||
      typeof state.activeThemeDir !== 'string'
    ) {
      throw new Error('required restore fields are missing');
    }
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`Invalid AgentSkins state: ${error.message}`);
  }
}

async function readRestoreState(environment) {
  const transaction = await readStateFile(transactionPath(environment));
  if (transaction) return transaction;
  const committed = await readStateFile(statePath(environment));
  if (committed) return committed;
  throw new Error('No AgentSkins backup is available to restore');
}

async function validateBackup(state, environment) {
  const home = getAgentskinsHome(environment);
  await assertSafeDirectory(home);
  const backupsDirectory = await assertSafeDirectory(join(home, 'backups'));
  const relativeBackup = relative(backupsDirectory, state.backup);
  if (
    relativeBackup === '' ||
    relativeBackup === '..' ||
    relativeBackup.startsWith(`..${sep}`) ||
    isAbsolute(relativeBackup)
  ) {
    throw new Error('Invalid AgentSkins state: backup is outside the backups directory');
  }
  await assertSafeDirectory(state.backup);
  await assertSafeDirectory(join(state.backup, 'theme'));
}

function makeState(slug, backup, provider) {
  return {
    version: 1,
    phase: 'applying',
    slug,
    backup,
    providerRoot: provider.root,
    providerStateRoot: provider.stateRoot,
    providerKind: provider.kind,
    activeThemeDir: provider.activeThemeDir,
  };
}

export async function applySkin(slug, environment = process.env) {
  await ensureSafeDirectory(getAgentskinsHome(environment));
  await recoverFileReplacement(transactionPath(environment));
  if (await pathExists(transactionPath(environment))) {
    throw new Error(
      'An interrupted apply transaction needs recovery; run agentskins restore first'
    );
  }
  const provider = await resolveProvider(environment);
  if (!provider.available) throw new ProviderMissingError(provider);
  const installed = await readInstalledSkin(slug, environment);
  const backup = await makeBackup(provider, environment);
  const transaction = makeState(slug, backup, provider);
  await writeStateFile(transactionPath(environment), transaction, environment);

  let staging;
  let mutationStarted = false;
  try {
    staging = await stageMappedTheme(installed, provider);
    mutationStarted = true;
    await publishThemeDirectory(staging, provider.activeThemeDir);
    await rm(staging, { recursive: true, force: true });
    staging = null;
    await runProvider(provider, 'apply', environment);
    await writeStateFile(
      statePath(environment),
      { ...transaction, phase: 'applied' },
      environment
    );
    await rm(transactionPath(environment), { force: true }).catch(() => {});
    return { slug, name: installed.skin.name, backup, provider };
  } catch (error) {
    if (staging) await rm(staging, { recursive: true, force: true }).catch(() => {});
    if (mutationStarted) {
      try {
        await publishThemeDirectory(join(backup, 'theme'), provider.activeThemeDir);
      } catch (rollbackError) {
        throw new Error(`${error.message}; rollback failed: ${rollbackError.message}`);
      }
    }
    await rm(transactionPath(environment), { force: true }).catch(() => {});
    throw error;
  }
}

export async function restoreSkin(environment = process.env) {
  const state = await readRestoreState(environment);
  const providerEnvironment = {
    ...environment,
    AGENTSKINS_PROVIDER_DIR:
      environment.AGENTSKINS_PROVIDER_DIR || state.providerRoot,
    AGENTSKINS_PROVIDER_STATE_DIR:
      environment.AGENTSKINS_PROVIDER_STATE_DIR || state.providerStateRoot,
  };
  const runtimePlatform = state.providerKind === 'windows' ? 'win32' : 'darwin';
  const provider = await resolveProvider(providerEnvironment, runtimePlatform);
  if (!provider.available) throw new ProviderMissingError(provider);
  if (
    resolve(provider.root) !== resolve(state.providerRoot) ||
    resolve(provider.stateRoot) !== resolve(state.providerStateRoot) ||
    resolve(provider.activeThemeDir) !== resolve(state.activeThemeDir)
  ) {
    throw new Error('The latest backup belongs to a different provider location');
  }
  await validateBackup(state, environment);
  await ensureProviderActiveTheme(provider);

  await runProvider(provider, 'restore', providerEnvironment);
  await publishThemeDirectory(join(state.backup, 'theme'), state.activeThemeDir);
  await Promise.all([
    rm(statePath(environment), { force: true }),
    rm(transactionPath(environment), { force: true }),
  ]);
  return { backup: state.backup, provider };
}
