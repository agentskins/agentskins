import { constants } from 'node:fs';
import { access, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { getAgentskinsHome } from './config.js';
import { detectHostPath, HOSTS } from './hosts.js';
import { DREAM_SKIN_URL, resolveProvider } from './provider.js';

async function detectMacBundleVersion(hostPath) {
  if (process.platform !== 'darwin' || !hostPath) return null;
  try {
    const plist = await readFile(join(hostPath, 'Contents', 'Info.plist'), 'utf8');
    const match = plist.match(
      /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/
    );
    return match?.[1] || null;
  } catch {
    return null;
  }
}

async function countInstalledSkins(environment) {
  const library = join(getAgentskinsHome(environment), 'library');
  let entries;
  try {
    entries = await readdir(library, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
  const checks = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(async (entry) => {
        try {
          await access(join(library, entry.name, 'skin.json'), constants.R_OK);
          return 1;
        } catch {
          return 0;
        }
      })
  );
  return checks.reduce((total, value) => total + value, 0);
}

export async function getDoctorReport(environment = process.env) {
  const host = HOSTS[0];
  const hostPath = detectHostPath(host);
  const [hostVersion, provider, skinCount] = await Promise.all([
    detectMacBundleVersion(hostPath),
    resolveProvider(environment),
    countInstalledSkins(environment),
  ]);
  const hostDescription = hostPath ? `installed at ${hostPath}` : 'not found';
  const providerDescription = provider.available
    ? `installed (${provider.kind}) at ${provider.root}`
    : `not installed — ${DREAM_SKIN_URL}`;
  const skinLabel = skinCount === 1 ? 'skin' : 'skins';

  return [
    `Host: ${host.name} — ${hostDescription}`,
    `Host version: ${hostVersion || 'unavailable'}`,
    `Dream-Skin provider: ${providerDescription}`,
    `Local library: ${skinCount} ${skinLabel}`,
  ];
}

export async function doctor(environment = process.env) {
  const report = await getDoctorReport(environment);
  console.log(`\nAgentSkins doctor\n\n${report.join('\n')}\n`);
}
