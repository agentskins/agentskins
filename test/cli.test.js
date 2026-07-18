import assert from 'node:assert/strict';
import {
  access,
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import * as filesModule from '../src/files.js';
import * as providerModule from '../src/provider.js';

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
const cliPath = join(repositoryRoot, 'bin', 'agentskins.js');
const hatchSkillPath = join(repositoryRoot, 'skills', 'hatch-skin', 'SKILL.md');
const readmePath = join(repositoryRoot, 'README.md');
const fixtureRegistryUrl = pathToFileURL(
  join(repositoryRoot, 'test', 'fixtures', 'registry.json')
).href;
const runtimeProviderThemeName = process.platform === 'win32' ? 'active-theme' : 'theme';

function mockActiveTheme(provider) {
  return join(provider, runtimeProviderThemeName);
}

async function temporaryDirectory(t, prefix) {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function runCli(args, environment = {}, { timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd: repositoryRoot,
      env: { ...process.env, ...environment },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timeout =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            child.kill('SIGKILL');
          }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timeout);
      resolve({ code, signal, stdout, stderr, timedOut });
    });
  });
}

function createFifo(path) {
  return new Promise((resolve, reject) => {
    const child = spawn('mkfifo', [path], { stdio: 'ignore' });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`mkfifo exited ${code}`));
    });
  });
}

function runPosixShell(command, environment = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/sh', ['-c', command], {
      cwd: repositoryRoot,
      env: { ...process.env, ...environment },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      resolve({ code, signal, stderr });
    });
  });
}

function installEnvironment(home) {
  return {
    AGENTSKINS_HOME: home,
    AGENTSKINS_REGISTRY_URL: fixtureRegistryUrl,
  };
}

async function installFixture(home, slug = 'neon-garden') {
  const result = await runCli(['install', slug], installEnvironment(home));
  assert.equal(result.code, 0, result.stderr || result.stdout);
}

async function copySkinFixture(root, slug = 'neon-garden', directoryName = 'source') {
  const source = join(root, directoryName);
  await cp(join(repositoryRoot, 'test', 'fixtures', slug), source, { recursive: true });
  return source;
}

async function copyMockProvider(t, root) {
  const provider = join(root, 'mock-provider');
  await cp(join(repositoryRoot, 'test', 'fixtures', 'mock-provider'), provider, {
    recursive: true,
  });
  await chmod(join(provider, 'scripts', 'start-dream-skin-macos.sh'), 0o755);
  await chmod(join(provider, 'scripts', 'restore-dream-skin-macos.sh'), 0o755);
  t.after(() => rm(provider, { recursive: true, force: true }));
  return provider;
}

test('install downloads and validates a listed skin package', async (t) => {
  const home = await temporaryDirectory(t, 'agentskins-install-');

  const result = await runCli(['install', 'neon-garden'], installEnvironment(home));

  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Installed Neon Garden/);
  const installed = JSON.parse(
    await readFile(join(home, 'library', 'neon-garden', 'skin.json'), 'utf8')
  );
  assert.equal(installed.slug, 'neon-garden');
  assert.equal(
    await readFile(join(home, 'library', 'neon-garden', 'background.webp'), 'utf8'),
    'RIFF1234WEBPfixture neon background\n'
  );
});

test('install supports a valid WebP package without a palette', async (t) => {
  const home = await temporaryDirectory(t, 'agentskins-install-png-');

  const result = await runCli(['install', 'paper-sun'], installEnvironment(home));

  assert.equal(result.code, 0, result.stderr || result.stdout);
  await access(join(home, 'library', 'paper-sun', 'background.webp'));
  await assert.rejects(access(join(home, 'library', 'paper-sun', 'palette.json')));
});

test('install rejects an unsafe package member without landing the package', async (t) => {
  const home = await temporaryDirectory(t, 'agentskins-install-evil-');

  const result = await runCli(['install', 'evil-script'], installEnvironment(home));

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /evil\.js.*not allowed/i);
  await assert.rejects(access(join(home, 'library', 'evil-script')));
});

test('install rejects remote URLs in package JSON without landing the package', async (t) => {
  const home = await temporaryDirectory(t, 'agentskins-install-url-');

  const result = await runCli(['install', 'external-link'], installEnvironment(home));

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /remote URL.*not allowed/i);
  await assert.rejects(access(join(home, 'library', 'external-link')));
});

test('add copies a valid local skin package into the library', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-add-');
  const home = join(root, 'home');
  const source = await copySkinFixture(root);

  const result = await runCli(['add', source], { AGENTSKINS_HOME: home });

  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Added Neon Garden/);
  const destination = join(home, 'library', 'neon-garden');
  assert.deepEqual(
    JSON.parse(await readFile(join(destination, 'skin.json'), 'utf8')),
    JSON.parse(await readFile(join(source, 'skin.json'), 'utf8'))
  );
  assert.equal(
    await readFile(join(destination, 'background.webp'), 'utf8'),
    await readFile(join(source, 'background.webp'), 'utf8')
  );
});

test('add rejects an illegal member without creating a destination', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-add-illegal-');
  const home = join(root, 'home');
  const source = await copySkinFixture(root);
  await writeFile(join(source, 'install.js'), 'throw new Error("not data");\n');

  const result = await runCli(['add', source], { AGENTSKINS_HOME: home });

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /install\.js.*not allowed/i);
  await assert.rejects(access(join(home, 'library', 'neon-garden')));
  await assert.rejects(access(join(home, 'library')));
});

test('add rejects active-content declarations in package JSON without landing', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-add-active-content-');
  const skinSource = await copySkinFixture(root, 'neon-garden', 'skin-source');
  const skin = JSON.parse(await readFile(join(skinSource, 'skin.json'), 'utf8'));
  skin.metadata = { hooks: { postinstall: 'run-me' } };
  await writeFile(join(skinSource, 'skin.json'), JSON.stringify(skin));

  const skinResult = await runCli(['add', skinSource], {
    AGENTSKINS_HOME: join(root, 'skin-home'),
  });

  assert.notEqual(skinResult.code, 0);
  assert.match(skinResult.stderr, /skin\.json.*active-content key hooks.*not allowed/i);
  await assert.rejects(access(join(root, 'skin-home', 'library', 'neon-garden')));

  const paletteSource = await copySkinFixture(root, 'neon-garden', 'palette-source');
  const palette = JSON.parse(await readFile(join(paletteSource, 'palette.json'), 'utf8'));
  palette.metadata = { nested: { scripts: { prepare: 'run-me' } } };
  await writeFile(join(paletteSource, 'palette.json'), JSON.stringify(palette));

  const paletteResult = await runCli(['add', paletteSource], {
    AGENTSKINS_HOME: join(root, 'palette-home'),
  });

  assert.notEqual(paletteResult.code, 0);
  assert.match(paletteResult.stderr, /palette\.json.*active-content key scripts.*not allowed/i);
  await assert.rejects(access(join(root, 'palette-home', 'library', 'neon-garden')));
});

test('add rejects directory and symlink package members without landing', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-add-members-');
  const directorySource = await copySkinFixture(root, 'neon-garden', 'directory-source');
  await mkdir(join(directorySource, 'extra.webp'));
  const directoryHome = join(root, 'directory-home');

  const directoryResult = await runCli(['add', directorySource], {
    AGENTSKINS_HOME: directoryHome,
  });

  assert.notEqual(directoryResult.code, 0);
  assert.match(directoryResult.stderr, /extra\.webp.*not a regular file/i);
  await assert.rejects(access(join(directoryHome, 'library', 'neon-garden')));

  const symlinkSource = await copySkinFixture(root, 'neon-garden', 'symlink-source');
  await symlink(
    join(symlinkSource, 'background.webp'),
    join(symlinkSource, 'extra.webp'),
    'file'
  );
  const symlinkHome = join(root, 'symlink-home');

  const symlinkResult = await runCli(['add', symlinkSource], {
    AGENTSKINS_HOME: symlinkHome,
  });

  assert.notEqual(symlinkResult.code, 0);
  assert.match(symlinkResult.stderr, /extra\.webp.*not a regular file/i);
  await assert.rejects(access(join(symlinkHome, 'library', 'neon-garden')));
});

test('add rejects a POSIX FIFO member promptly without landing', { skip: process.platform === 'win32' }, async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-add-fifo-');
  const home = join(root, 'home');
  const source = await copySkinFixture(root);
  const background = join(source, 'background.webp');
  await rm(background);
  try {
    await createFifo(background);
  } catch (error) {
    if (error.code === 'ENOENT') {
      t.skip('mkfifo is unavailable');
      return;
    }
    throw error;
  }

  const result = await runCli(
    ['add', source],
    { AGENTSKINS_HOME: home },
    { timeoutMs: 750 }
  );

  assert.equal(result.timedOut, false, 'add blocked while opening a FIFO package member');
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /background\.webp.*not a regular file/i);
  await assert.rejects(access(join(home, 'library', 'neon-garden')));
});

test('add rejects an oversized local member without landing', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-add-oversized-');
  const home = join(root, 'home');
  const source = await copySkinFixture(root);
  const oversized = join(source, 'oversized.webp');
  await writeFile(oversized, '');
  await truncate(oversized, 16 * 1024 * 1024 + 1);

  const result = await runCli(['add', source], { AGENTSKINS_HOME: home });

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /oversized\.webp.*exceeds 16777216 bytes/i);
  await assert.rejects(access(join(home, 'library', 'neon-garden')));
});

test('add rejects an existing slug without --force', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-add-existing-');
  const home = join(root, 'home');
  const source = await copySkinFixture(root);
  const first = await runCli(['add', source], { AGENTSKINS_HOME: home });
  assert.equal(first.code, 0, first.stderr || first.stdout);
  const destinationImage = join(home, 'library', 'neon-garden', 'background.webp');
  await writeFile(destinationImage, 'locally modified destination\n');

  const result = await runCli(['add', source], { AGENTSKINS_HOME: home });

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /already installed/i);
  assert.equal(await readFile(destinationImage, 'utf8'), 'locally modified destination\n');
});

test('add --force replaces an existing package from either flag position', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-add-force-');
  const home = join(root, 'home');
  const source = await copySkinFixture(root);
  const first = await runCli(['add', source], { AGENTSKINS_HOME: home });
  assert.equal(first.code, 0, first.stderr || first.stdout);
  const destinationImage = join(home, 'library', 'neon-garden', 'background.webp');
  await writeFile(destinationImage, 'stale destination\n');

  const result = await runCli(['add', '--force', source], { AGENTSKINS_HOME: home });

  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.equal(
    await readFile(destinationImage, 'utf8'),
    'RIFF1234WEBPfixture neon background\n'
  );
  await writeFile(destinationImage, 'stale again\n');

  const trailingFlag = await runCli(['add', source, '--force'], {
    AGENTSKINS_HOME: home,
  });

  assert.equal(trailingFlag.code, 0, trailingFlag.stderr || trailingFlag.stdout);
  assert.equal(
    await readFile(destinationImage, 'utf8'),
    'RIFF1234WEBPfixture neon background\n'
  );
});

test('add rejects unknown and duplicate flags', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-add-flags-');
  const home = join(root, 'home');
  const source = await copySkinFixture(root);

  const unknown = await runCli(['add', source, '--replace'], { AGENTSKINS_HOME: home });
  const duplicate = await runCli(['add', '--force', source, '--force'], {
    AGENTSKINS_HOME: home,
  });

  assert.notEqual(unknown.code, 0);
  assert.match(unknown.stderr, /unknown flag.*--replace/i);
  assert.notEqual(duplicate.code, 0);
  assert.match(duplicate.stderr, /duplicate flag.*--force/i);
  await assert.rejects(access(join(home, 'library', 'neon-garden')));
});

test('add requires exactly one source directory', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-add-arguments-');
  const source = await copySkinFixture(root);
  const home = join(root, 'home');

  const missing = await runCli(['add'], { AGENTSKINS_HOME: home });
  const extra = await runCli(['add', source, source], { AGENTSKINS_HOME: home });

  assert.notEqual(missing.code, 0);
  assert.match(missing.stderr, /missing source directory/i);
  assert.notEqual(extra.code, 0);
  assert.match(extra.stderr, /unexpected argument/i);
  await assert.rejects(access(join(home, 'library', 'neon-garden')));
});

test('apply exits 2 and links Dream-Skin when the provider is absent', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-apply-missing-');
  const home = join(root, 'home');
  await installFixture(home);

  const result = await runCli(['apply', 'neon-garden'], {
    ...installEnvironment(home),
    AGENTSKINS_PROVIDER_DIR: join(root, 'missing-provider'),
  });

  assert.equal(result.code, 2, result.stderr || result.stdout);
  assert.match(result.stderr, /github\.com\/Fei-Away\/Codex-Dream-Skin/);
});

test('apply backs up the active theme and writes the mapped skin', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-apply-');
  const home = join(root, 'home');
  const provider = await copyMockProvider(t, root);
  await installFixture(home);

  const result = await runCli(['apply', 'neon-garden'], {
    ...installEnvironment(home),
    AGENTSKINS_PROVIDER_DIR: provider,
  });

  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /agentskins restore/);
  const mapped = JSON.parse(
    await readFile(join(mockActiveTheme(provider), 'theme.json'), 'utf8')
  );
  const expectedTheme = {
    schemaVersion: 1,
    id: 'agentskins-neon-garden',
    name: 'Neon Garden',
    image: 'background.webp',
    appearance: 'auto',
    art: { safeArea: 'auto', taskMode: 'auto' },
  };
  if (process.platform === 'win32') {
    expectedTheme.palette = { accent: '#7cff46' };
  } else {
    expectedTheme.tagline = 'Electric flowers in a quiet night garden.';
    expectedTheme.colors = {
      background: '#07120f',
      panel: '#10231d',
      accent: '#7cff46',
      accentAlt: '#42d9c8',
      text: '#f3fff7',
      muted: '#9ab7a5',
      line: '#28533e',
    };
  }
  assert.deepEqual(mapped, expectedTheme);
  assert.equal(
    await readFile(join(mockActiveTheme(provider), 'background.webp'), 'utf8'),
    'RIFF1234WEBPfixture neon background\n'
  );
  const state = JSON.parse(await readFile(join(home, 'state.json'), 'utf8'));
  assert.equal(state.slug, 'neon-garden');
  assert.equal(state.providerRoot, provider);
  assert.equal(
    await readFile(join(state.backup, 'theme', 'original.jpg'), 'utf8'),
    'original provider image\n'
  );
  assert.equal(await readFile(join(provider, 'apply.log'), 'utf8'), '\n');
});

test('restore delegates to Dream-Skin and restores the latest theme backup', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-restore-');
  const home = join(root, 'home');
  const provider = await copyMockProvider(t, root);
  const environment = {
    ...installEnvironment(home),
    AGENTSKINS_PROVIDER_DIR: provider,
  };
  await installFixture(home);
  const applied = await runCli(['apply', 'neon-garden'], environment);
  assert.equal(applied.code, 0, applied.stderr || applied.stdout);
  const state = JSON.parse(await readFile(join(home, 'state.json'), 'utf8'));

  const result = await runCli(['restore'], environment);

  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Restored the previous Dream-Skin appearance/);
  assert.equal(
    await readFile(join(mockActiveTheme(provider), 'original.jpg'), 'utf8'),
    'original provider image\n'
  );
  assert.equal(
    JSON.parse(await readFile(join(mockActiveTheme(provider), 'theme.json'), 'utf8')).id,
    'original-provider-theme'
  );
  await assert.rejects(access(join(mockActiveTheme(provider), 'background.webp')));
  assert.equal(
    await readFile(join(provider, 'restore.log'), 'utf8'),
    process.platform === 'win32'
      ? '-RestoreBaseTheme -ForceRestart\n'
      : '--restore-base-theme --restart-codex\n'
  );
  await assert.rejects(access(join(home, 'state.json')));
  await access(join(state.backup, 'theme', 'original.jpg'));
});

test('doctor reports host, provider, and installed skin count', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-doctor-');
  const home = join(root, 'home');
  const provider = await copyMockProvider(t, root);
  await installFixture(home, 'neon-garden');
  await installFixture(home, 'paper-sun');

  const result = await runCli(['doctor'], {
    ...installEnvironment(home),
    AGENTSKINS_PROVIDER_DIR: provider,
  });

  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Host: ChatGPT\/Codex desktop/);
  assert.match(result.stdout, /Host version: (?:unavailable|[^\n]+)/);
  assert.match(result.stdout, /Dream-Skin provider: installed/);
  assert.match(result.stdout, /Local library: 2 skins/);
});

test('doctor exits zero and reports a missing provider and empty library', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-doctor-empty-');

  const result = await runCli(['doctor'], {
    AGENTSKINS_HOME: join(root, 'home'),
    AGENTSKINS_PROVIDER_DIR: join(root, 'missing-provider'),
  });

  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Dream-Skin provider: not installed/);
  assert.match(result.stdout, /Local library: 0 skins/);
});

test('hatch prints Surprise blind box and Custom mode guidance', async () => {
  const result = await runCli(['hatch']);

  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /hatch-skin Skill/);
  assert.match(result.stdout, /Surprise blind box/i);
  assert.match(result.stdout, /default/i);
  assert.match(result.stdout, /skills[/\\]hatch-skin/);
  assert.match(result.stdout, /\bcp\s+/);
  assert.match(result.stdout, /\.codex[/\\]skills[/\\]hatch-skin/);
  assert.match(result.stdout, /Codex/i);
  assert.match(result.stdout, /--custom/);
  assert.match(result.stdout, /reroll|再抽/i);
  assert.match(
    result.stdout,
    /Use the hatch-skin Skill to open a Surprise blind box for me\./
  );
});

test(
  'hatch install command is repeat-safe and copies only SKILL.md',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = await temporaryDirectory(t, 'agentskins-hatch-install-');
    const home = join(root, 'home');
    const result = await runCli(['hatch']);
    const command = result.stdout.match(/^\s*(mkdir -p [^\n]+ && cp [^\n]+)$/m)?.[1];

    assert.equal(result.code, 0, result.stderr || result.stdout);
    assert.ok(command, 'hatch output must contain one executable install command');
    for (let run = 0; run < 2; run += 1) {
      const installed = await runPosixShell(command, { HOME: home });
      assert.equal(installed.code, 0, installed.stderr);
    }

    const installedSkillDirectory = join(home, '.codex', 'skills', 'hatch-skin');
    const installedSkill = join(installedSkillDirectory, 'SKILL.md');
    assert.equal(await readFile(installedSkill, 'utf8'), await readFile(hatchSkillPath, 'utf8'));
    assert.deepEqual(await readdir(installedSkillDirectory), ['SKILL.md']);
    await assert.rejects(access(join(installedSkillDirectory, 'hatch-skin')));
  }
);

test('hatch-skin Skill has the required structure and complete skin example', async () => {
  const skill = await readFile(hatchSkillPath, 'utf8');
  const frontmatter = skill.match(/^---\n([\s\S]*?)\n---\n/);

  assert.ok(frontmatter, 'SKILL.md must begin with YAML frontmatter');
  assert.deepEqual(
    [...frontmatter[1].matchAll(/^([a-z][a-z0-9-]*):/gm)].map((match) => match[1]),
    ['name', 'description']
  );
  assert.match(frontmatter[1], /^name: hatch-skin$/m);
  assert.match(frontmatter[1], /^description: Use when .+/m);

  const jsonBlocks = [...skill.matchAll(/```json\n([\s\S]*?)\n```/g)];
  assert.equal(jsonBlocks.length, 1, 'SKILL.md must contain one complete skin.json example');
  const skin = JSON.parse(jsonBlocks[0][1]);
  assert.equal(skin.schemaVersion, 'agentskins/v0');
  for (const field of ['slug', 'name', 'nameZh', 'creator', 'description']) {
    assert.equal(typeof skin[field], 'string', `skin.json ${field} must be a string`);
    assert.ok(skin[field], `skin.json ${field} must not be empty`);
  }
  assert.deepEqual(skin.hosts, ['chatgpt-desktop']);
  assert.equal(skin.provider, 'codex-dream-skin');
  assert.equal(skin.rights.source, 'original');
  assert.match(
    skin.rights.method,
    /^ai-generated \([^,()]+, \d{4}-\d{2}-\d{2}\)$/,
    'rights.method must substitute an actual model and date'
  );
  assert.equal(skin.rights.commercial, true);
});

test('hatch-skin Skill makes Surprise the default blind box workflow', async () => {
  const skill = await readFile(hatchSkillPath, 'utf8');
  const surprise = skill.match(
    /## Surprise mode \(default\)\n([\s\S]*?)(?=\n## Custom mode)/i
  )?.[1];

  assert.ok(surprise, 'Skill must contain an operational Surprise mode section');
  assert.match(surprise, /盲盒|blind box/i);
  assert.match(surprise, /do not ask (?:the user )?preference questions/i);
  assert.match(surprise, /current conversation and project context/i);
  assert.match(surprise, /choose exactly one (?:visual )?theme/i);
  assert.match(surprise, /为你抽到了：/);
  assert.match(surprise, /读心|mind-read/i);
  assert.match(surprise, /exactly one landscape (?:candidate|image|skin)/i);
  assert.match(surprise, /Codex(?:'s)? (?:built-in )?image generation/i);
  assert.match(surprise, /never use PIL/i);
  assert.match(surprise, /landscape[\s\S]{0,160}negative space/i);
  assert.match(surprise, /optional[\s\S]{0,100}corner pet/i);
  assert.match(surprise, /ordinary pulls without a badge/i);
  assert.match(surprise, /稀有款[\s\S]{0,40}Rare/i);
  assert.match(surprise, /限定[\s\S]{0,40}Limited/i);
  assert.match(surprise, /never invent probabilities/i);
  assert.match(surprise, /one (?:skin|image|theme) per pull/i);
  assert.match(surprise, /reroll[\s\S]{0,180}meaningfully different/i);
  assert.match(surprise, /do not turn rerolls into a gallery/i);
});

test('hatch-skin Skill preserves the four-question Custom workflow', async () => {
  const skill = await readFile(hatchSkillPath, 'utf8');

  assert.match(skill, /Custom mode[\s\S]{0,80}`hatch-skin --custom`/i);
  assert.match(skill, /no more than (?:four|4) preference questions/i);
  for (const preference of ['atmosphere', 'palette', 'reference direction', 'light or dark']) {
    assert.match(skill, new RegExp(preference, 'i'));
  }
  assert.match(skill, /exactly (?:three|3) landscape candidates/i);
  assert.match(skill, /wait for the user to select one/i);
});

test('hatch-skin Skill keeps provenance, local privacy, and separate confirmation gates', async () => {
  const skill = await readFile(hatchSkillPath, 'utf8');
  const confirmations = skill.match(
    /## Confirm add, then confirm apply\n([\s\S]*?)(?=\n## Safety rules)/i
  )?.[1];

  assert.match(skill, /rights\.source[^\n]+exactly[^\n]+["`]original["`]/i);
  assert.match(
    skill,
    /rights\.method[^\n]+["`]ai-generated \(model, date\)["`][^\n]+actual model[^\n]+actual (?:generation )?date/i
  );

  assert.ok(confirmations, 'Skill must contain an operational confirmation section');
  const addConfirmation = confirmations.search(
    /ask for explicit confirmation[^\n]+before running `agentskins add <dir>`/i
  );
  const applyConfirmation = confirmations.search(
    /ask for a separate explicit confirmation[^\n]+before running `agentskins apply <slug>`/i
  );
  assert.ok(addConfirmation >= 0, 'Skill must confirm immediately before add');
  assert.ok(applyConfirmation > addConfirmation, 'Skill must separately confirm apply after add');
  assert.match(confirmations, /after add succeeds/i);
  assert.match(confirmations, /new unambiguous yes/i);
  assert.match(confirmations, /selection[\s\S]{0,160}is not apply confirmation/i);

  assert.match(skill, /(?:default[^\n]+private[^\n]+local|private[^\n]+local[^\n]+default)/i);
  assert.match(skill, /never publish, upload, or commit/i);
  assert.match(skill, /never restart the host/i);
  assert.match(skill, /never edit host configuration/i);
  assert.match(skill, /never open debug ports/i);
  assert.match(skill, /delegate apply[^\n]+`agentskins apply <slug>`/i);
  assert.doesNotMatch(skill, /\b(?:git push|npm publish|curl|wget)\b/i);
  assert.doesNotMatch(skill, /recognizable people|protected styles/i);
  assert.ok(skill.trimEnd().endsWith('满意就截图 @agentskins，晒晒你抽到了啥'));
});

test('README describes Surprise as default and three candidates as Custom-only', async () => {
  const readme = await readFile(readmePath, 'utf8');

  assert.match(
    readme,
    /hatch-skin[^\n]+reads the current context[^\n]+one finished pull[^\n]+reroll/i
  );
  assert.match(readme, /three candidates[^\n]+`--custom`/i);
});

test('detect and list retain their original discoverability output', async () => {
  const detected = await runCli(['detect']);
  const listed = await runCli(['list']);

  assert.equal(detected.code, 0, detected.stderr || detected.stdout);
  assert.match(detected.stdout, /ChatGPT\/Codex desktop/);
  assert.equal(listed.code, 0, listed.stderr || listed.stdout);
  assert.match(listed.stdout, /Codex-Dream-Skin/);
});

test('help lists every v0.2 command including add and package metadata is publishable', async () => {
  const result = await runCli(['--help']);
  const packageJson = JSON.parse(await readFile(join(repositoryRoot, 'package.json'), 'utf8'));

  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /add <dir> \[--force\]/);
  for (const command of [
    'detect',
    'list',
    'install',
    'add',
    'apply',
    'restore',
    'doctor',
    'hatch',
  ]) {
    assert.match(result.stdout, new RegExp(`\\b${command}\\b`));
  }
  assert.equal(packageJson.version, '0.2.0');
  assert.deepEqual(packageJson.dependencies, {});
  assert.ok(packageJson.files.includes('bin'));
  assert.ok(packageJson.files.includes('src'));
  assert.ok(packageJson.files.includes('skills'));
  assert.equal(packageJson.engines.node, '>=18');
});

test('provider override contains macOS writes even when theme does not exist', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-provider-root-');
  const provider = join(root, 'provider');
  await mkdir(join(provider, 'scripts'), { recursive: true });
  await writeFile(join(provider, 'scripts', 'start-dream-skin-macos.sh'), '');
  await writeFile(join(provider, 'scripts', 'restore-dream-skin-macos.sh'), '');

  const resolved = await providerModule.resolveProvider(
    { AGENTSKINS_PROVIDER_DIR: provider },
    'darwin'
  );

  assert.equal(resolved.available, true);
  assert.equal(resolved.stateRoot, provider);
  assert.equal(resolved.activeThemeDir, join(provider, 'theme'));
});

test('Windows provider uses explicit engine and state roots with documented commands', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-provider-windows-');
  const provider = join(root, 'provider');
  const stateRoot = join(root, 'state');
  await mkdir(join(provider, 'scripts'), { recursive: true });
  await writeFile(join(provider, 'scripts', 'start-dream-skin.ps1'), '');
  await writeFile(join(provider, 'scripts', 'restore-dream-skin.ps1'), '');

  const resolved = await providerModule.resolveProvider(
    {
      AGENTSKINS_PROVIDER_DIR: provider,
      AGENTSKINS_PROVIDER_STATE_DIR: stateRoot,
    },
    'win32'
  );
  const applyCommand = providerModule.getProviderCommand?.(resolved, 'apply');
  const restoreCommand = providerModule.getProviderCommand?.(resolved, 'restore');

  assert.equal(resolved.available, true);
  assert.equal(resolved.kind, 'windows');
  assert.equal(resolved.stateRoot, stateRoot);
  assert.equal(resolved.activeThemeDir, join(stateRoot, 'active-theme'));
  assert.deepEqual(applyCommand?.args.slice(-2), [
    '-File',
    join(provider, 'scripts', 'start-dream-skin.ps1'),
  ]);
  assert.deepEqual(restoreCommand?.args.slice(-2), ['-RestoreBaseTheme', '-ForceRestart']);
});

test('install rejects a symlinked library instead of escaping AGENTSKINS_HOME', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-symlink-library-');
  const home = join(root, 'home');
  const outside = join(root, 'outside');
  await mkdir(home);
  await mkdir(outside);
  await symlink(outside, join(home, 'library'), 'dir');

  const result = await runCli(['install', 'neon-garden'], installEnvironment(home));

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /symbolic link/i);
  await assert.rejects(access(join(outside, 'neon-garden')));
});

test('apply rejects a symlinked backups directory', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-symlink-backup-');
  const home = join(root, 'home');
  const outside = join(root, 'outside');
  const provider = await copyMockProvider(t, root);
  await installFixture(home);
  await mkdir(outside);
  await symlink(outside, join(home, 'backups'), 'dir');

  const result = await runCli(['apply', 'neon-garden'], {
    ...installEnvironment(home),
    AGENTSKINS_PROVIDER_DIR: provider,
  });

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /symbolic link/i);
  assert.deepEqual(
    await readFile(join(mockActiveTheme(provider), 'theme.json'), 'utf8'),
    await readFile(
      join(
        repositoryRoot,
        'test',
        'fixtures',
        'mock-provider',
        runtimeProviderThemeName,
        'theme.json'
      ),
      'utf8'
    )
  );
});

test('a failed second apply preserves the previous restore state', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-apply-rollback-state-');
  const home = join(root, 'home');
  const provider = await copyMockProvider(t, root);
  const environment = {
    ...installEnvironment(home),
    AGENTSKINS_PROVIDER_DIR: provider,
  };
  await installFixture(home, 'neon-garden');
  await installFixture(home, 'paper-sun');
  assert.equal((await runCli(['apply', 'neon-garden'], environment)).code, 0);
  const committedState = await readFile(join(home, 'state.json'), 'utf8');
  const failingApplyScript =
    process.platform === 'win32'
      ? join(provider, 'scripts', 'start-dream-skin.ps1')
      : join(provider, 'scripts', 'start-dream-skin-macos.sh');
  await writeFile(
    failingApplyScript,
    process.platform === 'win32'
      ? 'Write-Error "fixture apply failure"\nexit 9\n'
      : '#!/bin/sh\necho "fixture apply failure" >&2\nexit 9\n'
  );
  if (process.platform !== 'win32') await chmod(failingApplyScript, 0o755);

  const failed = await runCli(['apply', 'paper-sun'], environment);

  assert.notEqual(failed.code, 0);
  assert.match(failed.stderr, /fixture apply failure/);
  assert.equal(await readFile(join(home, 'state.json'), 'utf8'), committedState);
  assert.equal(
    JSON.parse(await readFile(join(mockActiveTheme(provider), 'theme.json'), 'utf8')).id,
    'agentskins-neon-garden'
  );
  const restored = await runCli(['restore'], environment);
  assert.equal(restored.code, 0, restored.stderr || restored.stdout);
  assert.equal(
    JSON.parse(await readFile(join(mockActiveTheme(provider), 'theme.json'), 'utf8')).id,
    'original-provider-theme'
  );
});

test('install refuses to replace an existing library package', async (t) => {
  const home = await temporaryDirectory(t, 'agentskins-install-existing-');
  await installFixture(home);

  const result = await runCli(['install', 'neon-garden'], installEnvironment(home));

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /already installed/i);
  assert.equal(
    await readFile(join(home, 'library', 'neon-garden', 'background.webp'), 'utf8'),
    'RIFF1234WEBPfixture neon background\n'
  );
});

test('streaming downloads stop as soon as the byte limit is exceeded', async (t) => {
  let chunksSent = 0;
  let interval;
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/octet-stream' });
    interval = setInterval(() => {
      chunksSent += 1;
      response.write('1234');
      if (chunksSent === 50) {
        clearInterval(interval);
        response.end();
      }
    }, 5);
    response.on('close', () => clearInterval(interval));
  });
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  t.after(
    () =>
      new Promise((resolvePromise) => {
        clearInterval(interval);
        server.close(resolvePromise);
      })
  );
  const address = server.address();

  await assert.rejects(
    filesModule.readUrl(new URL(`http://127.0.0.1:${address.port}/large`), 8),
    /exceeds 8 bytes/
  );
  assert.ok(chunksSent < 50, `server sent all ${chunksSent} chunks before rejection`);
});

test('install rejects text renamed to an allowed image extension', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-fake-image-');
  const home = join(root, 'home');
  const registryRoot = join(root, 'registry');
  const packageRoot = join(registryRoot, 'fake-image');
  await mkdir(packageRoot, { recursive: true });
  const skin = JSON.parse(
    await readFile(join(repositoryRoot, 'test', 'fixtures', 'neon-garden', 'skin.json'), 'utf8')
  );
  skin.slug = 'fake-image';
  skin.name = 'Fake Image';
  await writeFile(
    join(registryRoot, 'registry.json'),
    JSON.stringify([
      {
        slug: 'fake-image',
        name: 'Fake Image',
        files: ['skin.json', 'background.jpg', 'preview.webp'],
      },
    ])
  );
  await writeFile(join(packageRoot, 'skin.json'), JSON.stringify(skin));
  await writeFile(join(packageRoot, 'background.jpg'), 'not really a jpeg');
  await writeFile(join(packageRoot, 'preview.webp'), 'RIFF1234WEBPfixture');

  const result = await runCli(['install', 'fake-image'], {
    AGENTSKINS_HOME: home,
    AGENTSKINS_REGISTRY_URL: pathToFileURL(join(registryRoot, 'registry.json')).href,
  });

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /background\.jpg.*signature/i);
  await assert.rejects(access(join(home, 'library', 'fake-image')));
});

test('file replacement recovery completes a journaled interrupted publication', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-file-recovery-');
  const destination = join(root, 'theme.json');
  const previous = `${destination}.previous-fixture`;
  const temporary = join(root, '.theme.json-fixture.tmp');
  const journal = `${destination}.replace.json`;
  await writeFile(previous, 'old theme');
  await writeFile(temporary, 'new theme');
  await writeFile(journal, JSON.stringify({ previous, temporary }));

  assert.equal(typeof filesModule.recoverFileReplacement, 'function');
  await filesModule.recoverFileReplacement(destination);

  assert.equal(await readFile(destination, 'utf8'), 'new theme');
  await assert.rejects(access(previous));
  await assert.rejects(access(temporary));
  await assert.rejects(access(journal));
});

test('add directory replacement restores the old package when publication fails', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-directory-rollback-');
  const destination = join(root, 'neon-garden');
  await mkdir(destination);
  await writeFile(join(destination, 'marker.txt'), 'old package\n');

  await assert.rejects(
    filesModule.replaceDirectory(join(root, 'missing-staging'), destination),
    /ENOENT|no such file/i
  );

  assert.equal(await readFile(join(destination, 'marker.txt'), 'utf8'), 'old package\n');
});

test(
  'add directory replacement keeps the complete new package when old cleanup partially fails',
  { skip: process.platform === 'win32' || process.getuid?.() === 0 },
  async (t) => {
    const root = await temporaryDirectory(t, 'agentskins-directory-cleanup-rollback-');
    const destination = join(root, 'neon-garden');
    const staging = join(root, 'staging');
    const blocked = join(destination, 'zzz-blocked');
    const removableFiles = Array.from(
      { length: 8 },
      (_, index) => `old-removable-${index}.txt`
    );
    await mkdir(blocked, { recursive: true });
    for (const filename of removableFiles) {
      await writeFile(join(destination, filename), 'old package\n');
    }
    await writeFile(join(blocked, 'keep.txt'), 'blocked old data\n');
    await mkdir(staging);
    await writeFile(join(staging, 'marker.txt'), 'new package\n');
    await writeFile(join(staging, 'complete.txt'), 'complete new data\n');
    await chmod(blocked, 0o000);

    try {
      assert.equal(await filesModule.replaceDirectory(staging, destination), destination);
      assert.equal(await readFile(join(destination, 'marker.txt'), 'utf8'), 'new package\n');
      assert.equal(
        await readFile(join(destination, 'complete.txt'), 'utf8'),
        'complete new data\n'
      );
      await assert.rejects(access(staging));

      const previousName = (await readdir(root)).find((entry) =>
        entry.startsWith('neon-garden.previous-')
      );
      assert.ok(previousName, 'partial previous directory should remain hidden');
      let removedCount = 0;
      for (const filename of removableFiles) {
        try {
          await access(join(root, previousName, filename));
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          removedCount += 1;
        }
      }
      assert.ok(removedCount > 0, 'fixture should remove part of the old package before failing');
    } finally {
      for (const entry of await readdir(root)) {
        await chmod(join(root, entry, 'zzz-blocked'), 0o700).catch(() => {});
      }
    }
  }
);

test('apply refuses to overwrite an unresolved transaction', async (t) => {
  const root = await temporaryDirectory(t, 'agentskins-existing-transaction-');
  const home = join(root, 'home');
  const provider = await copyMockProvider(t, root);
  const environment = {
    ...installEnvironment(home),
    AGENTSKINS_PROVIDER_DIR: provider,
  };
  await installFixture(home, 'neon-garden');
  await installFixture(home, 'paper-sun');
  assert.equal((await runCli(['apply', 'neon-garden'], environment)).code, 0);
  const committedState = await readFile(join(home, 'state.json'), 'utf8');
  const interruptedBackup = join(home, 'backups', 'interrupted-apply');
  await mkdir(join(interruptedBackup, 'theme'), { recursive: true });
  await cp(mockActiveTheme(provider), join(interruptedBackup, 'theme'), {
    recursive: true,
  });
  const transactionState = {
    ...JSON.parse(committedState),
    phase: 'applying',
    slug: 'paper-sun',
    backup: interruptedBackup,
  };
  const transactionJson = `${JSON.stringify(transactionState, null, 2)}\n`;
  await writeFile(join(home, 'transaction.json'), transactionJson);

  const result = await runCli(['apply', 'paper-sun'], environment);

  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /interrupted apply.*restore/i);
  assert.equal(
    JSON.parse(await readFile(join(mockActiveTheme(provider), 'theme.json'), 'utf8')).id,
    'agentskins-neon-garden'
  );
  assert.equal(await readFile(join(home, 'transaction.json'), 'utf8'), transactionJson);
  const restored = await runCli(['restore'], environment);
  assert.equal(restored.code, 0, restored.stderr || restored.stdout);
  assert.equal(
    JSON.parse(await readFile(join(mockActiveTheme(provider), 'theme.json'), 'utf8')).id,
    'agentskins-neon-garden'
  );
});
