import { fileURLToPath } from 'node:url';

import { addSkin } from './add.js';
import { doctor } from './doctor.js';
import { detect, list } from './hosts.js';
import { installSkin } from './install.js';
import { applySkin, restoreSkin } from './provider.js';

function usage() {
  console.log('\nUsage: agentskins <command>\n');
  console.log('  detect          Show which AI agent desktop apps are installed (default)');
  console.log('  list            Show known skin tools for each host app');
  console.log('  install <slug>  Download and validate a skin into the local library');
  console.log('  add <dir> [--force]  Validate and copy a local skin into the library');
  console.log('  apply <slug>    Apply an installed skin through Dream-Skin');
  console.log('  restore         Restore the previous Dream-Skin appearance');
  console.log('  doctor          Check host, provider, and local library status');
  console.log('  hatch           Show hatch-skin Skill instructions\n');
}

function requireArgument(args, index, label) {
  const value = args[index];
  if (!value) throw new Error(`Missing ${label}`);
  if (args.length > index + 1) throw new Error(`Unexpected argument: ${args[index + 1]}`);
  return value;
}

function parseAddArguments(args) {
  let sourceDirectory;
  let force = false;
  for (const argument of args) {
    if (argument === '--force') {
      if (force) throw new Error('Duplicate flag: --force');
      force = true;
    } else if (argument.startsWith('-')) {
      throw new Error(`Unknown flag: ${argument}`);
    } else if (sourceDirectory === undefined) {
      sourceDirectory = argument;
    } else {
      throw new Error(`Unexpected argument: ${argument}`);
    }
  }
  if (sourceDirectory === undefined) throw new Error('Missing source directory');
  return { sourceDirectory, force };
}

function hatch() {
  const bundledSkill = fileURLToPath(
    new URL('../skills/hatch-skin/SKILL.md', import.meta.url)
  );
  console.log('\nHatch a private Surprise blind box with the hatch-skin Skill\n');
  console.log(`Bundled path: ${bundledSkill}`);
  console.log('1. Copy the bundled Skill into Codex:');
  console.log(
    `   mkdir -p "$HOME/.codex/skills/hatch-skin" && cp "${bundledSkill}" "$HOME/.codex/skills/hatch-skin/SKILL.md"`
  );
  console.log('2. Open the default Surprise blind box in Codex:');
  console.log('   “Use the hatch-skin Skill to open a Surprise blind box for me.”');
  console.log('   Codex reads the conversation, reveals one private skin, and lets you');
  console.log('   say “reroll” or “再抽一次” for one fresh pull.');
  console.log('3. Want full control instead? Ask:');
  console.log('   “Use hatch-skin --custom to design a private desktop skin with me.”\n');
}

export async function runCli(args = [], environment = process.env) {
  const command = args[0];
  try {
    if (command === undefined || command === 'detect') {
      if (args.length > 1) throw new Error(`Unexpected argument: ${args[1]}`);
      detect();
      return 0;
    }
    if (command === 'list') {
      if (args.length > 1) throw new Error(`Unexpected argument: ${args[1]}`);
      list();
      return 0;
    }
    if (command === 'install') {
      const slug = requireArgument(args, 1, 'skin slug');
      const installed = await installSkin(slug, environment);
      console.log(`Installed ${installed.name} to ${installed.destination}`);
      return 0;
    }
    if (command === 'add') {
      const { sourceDirectory, force } = parseAddArguments(args.slice(1));
      const added = await addSkin(sourceDirectory, { force }, environment);
      console.log(`Added ${added.name} to ${added.destination}`);
      return 0;
    }
    if (command === 'apply') {
      const slug = requireArgument(args, 1, 'skin slug');
      const applied = await applySkin(slug, environment);
      console.log(`Applied ${applied.name}. To restore, run: agentskins restore`);
      return 0;
    }
    if (command === 'restore') {
      if (args.length > 1) throw new Error(`Unexpected argument: ${args[1]}`);
      await restoreSkin(environment);
      console.log('Restored the previous Dream-Skin appearance.');
      return 0;
    }
    if (command === 'doctor') {
      if (args.length > 1) throw new Error(`Unexpected argument: ${args[1]}`);
      await doctor(environment);
      return 0;
    }
    if (command === 'hatch') {
      if (args.length > 1) throw new Error(`Unexpected argument: ${args[1]}`);
      hatch();
      return 0;
    }
    if (command === 'help' || command === '--help' || command === '-h') {
      usage();
      return 0;
    }
    usage();
    return 1;
  } catch (error) {
    console.error(`agentskins: ${error.message}`);
    return Number.isInteger(error.exitCode) ? error.exitCode : 1;
  }
}
