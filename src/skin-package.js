const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_JSON_BYTES = 1024 * 1024;
const SAFE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SAFE_IMAGE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(?:jpe?g|png|webp)$/i;
const REQUIRED_BACKGROUND = /^background\.(?:jpe?g|png|webp)$/i;
const REMOTE_URL = /(?:https?:)?\/\//i;
const ACTIVE_CONTENT_KEYS = new Set(['hooks', 'scripts', 'postinstall']);

export function assertSafeSlug(slug) {
  if (typeof slug !== 'string' || !SAFE_SLUG.test(slug)) {
    throw new Error(`Invalid skin slug: ${slug || '(missing)'}`);
  }
}

function isAllowedPackageFilename(filename) {
  return filename === 'skin.json' || filename === 'palette.json' || SAFE_IMAGE.test(filename);
}

export function validatePackageFileList(filenames) {
  if (!Array.isArray(filenames) || filenames.length === 0) {
    throw new Error('Registry entry must list package files');
  }
  const unique = new Set();
  for (const filename of filenames) {
    if (
      typeof filename !== 'string' ||
      filename.includes('/') ||
      filename.includes('\\') ||
      !isAllowedPackageFilename(filename)
    ) {
      throw new Error(`Package member ${String(filename)} is not allowed`);
    }
    if (unique.has(filename)) throw new Error(`Duplicate package member: ${filename}`);
    unique.add(filename);
  }
  if (!unique.has('skin.json')) throw new Error('Package is missing skin.json');
  if (!unique.has('preview.webp')) throw new Error('Package is missing preview.webp');
  if (![...unique].some((filename) => REQUIRED_BACKGROUND.test(filename))) {
    throw new Error('Package is missing a supported background image');
  }
}

function containsRemoteUrl(value) {
  if (typeof value === 'string') return REMOTE_URL.test(value);
  if (Array.isArray(value)) return value.some(containsRemoteUrl);
  if (value && typeof value === 'object') {
    return Object.values(value).some(containsRemoteUrl);
  }
  return false;
}

function findActiveContentKey(value) {
  if (Array.isArray(value)) {
    for (const member of value) {
      const found = findActiveContentKey(member);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (!value || typeof value !== 'object') return undefined;
  for (const [key, member] of Object.entries(value)) {
    if (ACTIVE_CONTENT_KEYS.has(key.toLowerCase())) return key;
    const found = findActiveContentKey(member);
    if (found !== undefined) return found;
  }
  return undefined;
}

function parsePackageJson(bytes, filename) {
  try {
    const value = JSON.parse(bytes.toString('utf8'));
    if (!value || Array.isArray(value) || typeof value !== 'object') {
      throw new Error('top level must be an object');
    }
    const activeContentKey = findActiveContentKey(value);
    if (activeContentKey !== undefined) {
      throw new Error(`active-content key ${activeContentKey} is not allowed`);
    }
    if (containsRemoteUrl(value)) {
      throw new Error('remote URL data is not allowed');
    }
    return value;
  } catch (error) {
    throw new Error(`Invalid ${filename}: ${error.message}`);
  }
}

function hasBytes(bytes, expected, offset = 0) {
  if (bytes.length < offset + expected.length) return false;
  return expected.every((value, index) => bytes[offset + index] === value);
}

function validateImageSignature(bytes, filename) {
  const extension = filename.toLowerCase().split('.').pop();
  let valid = false;
  if (extension === 'jpg' || extension === 'jpeg') {
    valid = hasBytes(bytes, [0xff, 0xd8, 0xff]);
  } else if (extension === 'png') {
    valid = hasBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  } else if (extension === 'webp') {
    valid =
      hasBytes(bytes, [0x52, 0x49, 0x46, 0x46]) &&
      hasBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8);
  }
  if (!valid) throw new Error(`Invalid ${filename}: image signature does not match extension`);
}

function validateSkin(skin, expectedSlug) {
  if (skin.schemaVersion !== 'agentskins/v0') {
    throw new Error('Invalid skin.json: schemaVersion must be agentskins/v0');
  }
  if (expectedSlug === undefined) {
    assertSafeSlug(skin.slug);
    expectedSlug = skin.slug;
  }
  if (skin.slug !== expectedSlug) {
    throw new Error(`Invalid skin.json: slug must be ${expectedSlug}`);
  }
  if (typeof skin.name !== 'string' || skin.name.trim() === '') {
    throw new Error('Invalid skin.json: name is required');
  }
  if (skin.provider !== 'codex-dream-skin') {
    throw new Error('Invalid skin.json: provider must be codex-dream-skin');
  }
  if (!Array.isArray(skin.hosts) || !skin.hosts.includes('chatgpt-desktop')) {
    throw new Error('Invalid skin.json: hosts must include chatgpt-desktop');
  }
}

export function maximumPackageFileBytes(filename) {
  return filename.endsWith('.json') ? MAX_JSON_BYTES : MAX_IMAGE_BYTES;
}

export function validatePackageFile(filename, bytes, expectedSlug) {
  if (typeof filename !== 'string' || !isAllowedPackageFilename(filename)) {
    throw new Error(`Package member ${String(filename)} is not allowed`);
  }
  if (!Buffer.isBuffer(bytes)) {
    throw new Error(`Invalid ${filename}: package member must be bytes`);
  }
  const maximumBytes = maximumPackageFileBytes(filename);
  if (bytes.length > maximumBytes) {
    throw new Error(`Package member ${filename} exceeds ${maximumBytes} bytes`);
  }
  if (filename === 'skin.json') {
    const skin = parsePackageJson(bytes, filename);
    validateSkin(skin, expectedSlug);
    return skin;
  }
  if (filename === 'palette.json') return parsePackageJson(bytes, filename);
  validateImageSignature(bytes, filename);
  return undefined;
}
