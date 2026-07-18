import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_REGISTRY_URL =
  'https://raw.githubusercontent.com/agentskins/skins/main/registry.json';

export function getAgentskinsHome(environment = process.env) {
  const configured = environment.AGENTSKINS_HOME;
  if (!configured) return join(homedir(), '.agentskins');
  return isAbsolute(configured) ? configured : resolve(configured);
}

export function getRegistryUrl(environment = process.env) {
  const configured = environment.AGENTSKINS_REGISTRY_URL || DEFAULT_REGISTRY_URL;
  try {
    return new URL(configured);
  } catch {
    return pathToFileURL(resolve(configured));
  }
}
