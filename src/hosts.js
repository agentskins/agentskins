import { existsSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

export const HOSTS = [
  {
    name: 'ChatGPT/Codex desktop',
    mac: ['/Applications/Codex.app', '/Applications/ChatGPT.app'],
    win: ['AppData/Local/Programs/ChatGPT', 'AppData/Local/ChatGPT'],
    electron: true,
    tools: [
      'Codex-Dream-Skin (CDP injection, full image skins) — https://github.com/Fei-Away/Codex-Dream-Skin',
      'DexThemes (native import strings) — https://www.dexthemes.com/',
    ],
  },
  {
    name: 'Claude Desktop',
    mac: '/Applications/Claude.app',
    win: ['AppData/Local/AnthropicClaude', 'AppData/Local/Programs/Claude'],
    electron: true,
    tools: [
      'No mature cross-platform skin tool yet — the biggest open gap',
      'claude-desktop-bin (Linux only) — https://github.com/patrickjaja/claude-desktop-bin',
    ],
  },
  {
    name: 'Cursor',
    mac: '/Applications/Cursor.app',
    win: ['AppData/Local/Programs/cursor'],
    electron: true,
    tools: [
      'vscode-custom-ui-style (loader) — https://github.com/subframe7536/vscode-custom-ui-style',
      'vscode-custom-css (loader) — https://github.com/be5invis/vscode-custom-css',
    ],
  },
  {
    name: 'Antigravity',
    mac: '/Applications/Antigravity.app',
    win: ['AppData/Local/Programs/Antigravity'],
    electron: true,
    tools: [
      'Any VS Code color theme via Open VSX',
      'Guide — https://agentpedia.codes/blog/change-antigravity-theme-guide',
    ],
  },
  {
    name: 'Windsurf',
    mac: '/Applications/Windsurf.app',
    win: ['AppData/Local/Programs/Windsurf'],
    electron: true,
    tools: [
      'vscode-custom-ui-style (loader) — https://github.com/subframe7536/vscode-custom-ui-style',
    ],
  },
  {
    name: 'Zed',
    mac: '/Applications/Zed.app',
    win: ['AppData/Local/Programs/Zed'],
    electron: false,
    tools: ['Native JSON themes only — https://zed.dev/extensions?filter=themes'],
  },
  {
    name: 'Warp',
    mac: '/Applications/Warp.app',
    win: ['AppData/Local/Programs/Warp'],
    electron: false,
    tools: ['Native YAML themes only — https://docs.warp.dev/appearance/custom-themes'],
  },
];

export function detectHostPath(host) {
  if (platform() === 'darwin') {
    const candidates = Array.isArray(host.mac) ? host.mac : [host.mac];
    return candidates.find((candidate) => existsSync(candidate)) || null;
  }
  if (platform() === 'win32') {
    for (const relativePath of host.win) {
      const candidate = join(homedir(), relativePath);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function pad(value, length) {
  return String(value).padEnd(length);
}

export function detect() {
  console.log('\nagentskins — skinnable AI agent desktop apps on this machine\n');
  console.log(pad('App', 26) + pad('Installed', 12) + 'Skinnable');
  console.log('-'.repeat(60));
  for (const host of HOSTS) {
    const installedPath = detectHostPath(host);
    const skinnable = host.electron ? 'Yes (Electron)' : 'Native themes only';
    console.log(
      pad(host.name, 26) + pad(installedPath ? 'Yes' : 'No', 12) + skinnable
    );
  }
  console.log(
    '\nRun `npx @agentskins/cli list` for skin tools per app.' +
      '\nFull catalog: https://github.com/agentskins/awesome-agent-skins\n'
  );
}

export function list() {
  console.log('\nSkin tools per host app\n');
  for (const host of HOSTS) {
    const installed = detectHostPath(host) ? ' (installed)' : '';
    console.log(`${host.name}${installed}`);
    for (const tool of host.tools) console.log(`  - ${tool}`);
    console.log('');
  }
  console.log('Full curated list: https://github.com/agentskins/awesome-agent-skins\n');
}
