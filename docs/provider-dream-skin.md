# Dream-Skin provider research

Research target: [`Fei-Away/Codex-Dream-Skin`](https://github.com/Fei-Away/Codex-Dream-Skin), default branch `main`, inspected 2026-07-17. The repository history exposed `26c6c410e0e0bfc053356474620e17f934f483fc` as the current `main` head during this pass. All paths below are relative to that upstream repository unless explicitly described as installed/runtime paths.

This document answers the five A0 questions from `docs/tasks/task-A-cli-v0.2.md`. Dream-Skin remains the runtime provider: AgentSkins should generate provider data and call provider-owned lifecycle scripts, not copy or replace Dream-Skin's injector, CSS, application discovery, or CDP process management.

## 1. Theme input structure

Dream-Skin's portable input is a directory containing `theme.json` and one local image named by `theme.json.image`. The runtime CSS and renderer script are provider engine assets, not part of an individual theme: both injectors load `assets/dream-skin.css` and `assets/renderer-inject.js` from the provider root while loading theme JSON and image bytes from the selected theme directory. Sources: `macos/scripts/injector.mjs`; `windows/scripts/injector.mjs`; examples in `macos/assets/theme.json` and `windows/assets/theme.json`.

The common, cross-platform subset is:

```text
<theme-directory>/
├── theme.json
└── <image>.jpg|jpeg|png|webp
```

```json
{
  "schemaVersion": 1,
  "id": "agentskins-neon-garden",
  "name": "Neon Garden",
  "image": "background.jpg",
  "appearance": "auto",
  "art": {
    "focusX": null,
    "focusY": null,
    "safeArea": "auto",
    "taskMode": "auto"
  }
}
```

`appearance` accepts `auto`, `light`, or `dark`; `focusX`/`focusY` are optional normalized `0..1` coordinates; `safeArea` accepts `auto`, `left`, `right`, `center`, or `none`; and `taskMode` accepts `auto`, `ambient`, `banner`, or `off`. Sources: `docs/platforms.md`; `macos/scripts/write-theme.mjs`; `windows/scripts/injector.mjs`.

On macOS, `schemaVersion` must equal `1`, `image` must be a basename in the same directory, and the loader accepts `.png`, `.jpg`, `.jpeg`, and `.webp`. The provider additionally understands presentation strings (`brandSubtitle`, `tagline`, `projectPrefix`, `projectLabel`, `statusText`, `quote`) and `colors` keys `background`, `panel`, `panelAlt`, `accent`, `accentAlt`, `secondary`, `highlight`, `text`, `muted`, and `line`. The active input directory is `~/Library/Application Support/CodexDreamSkinStudio/theme/`; saved switchable packs are under `~/Library/Application Support/CodexDreamSkinStudio/themes/<id>/`. Sources: `macos/scripts/common-macos.sh`; `macos/scripts/injector.mjs`; `macos/scripts/write-theme.mjs`; `macos/scripts/switch-theme-macos.sh`; `macos/assets/theme.json`.

On Windows, the bundled canonical JSON also uses `schemaVersion: 1`, although the current loader validates the object and relative `image` rather than enforcing that version field. It accepts the same four image extensions and understands `id`, `name`, `image`, `appearance`, `art`, and `palette.accent`; other palette keys are not consumed by the current injector. The active input is `%LOCALAPPDATA%\CodexDreamSkin\active-theme\theme.json` plus the image it names in that same directory. Saved packs and the image archive live in `%LOCALAPPDATA%\CodexDreamSkin\themes\<id>\` and `%LOCALAPPDATA%\CodexDreamSkin\images\`. Sources: `windows/assets/theme.json`; `windows/scripts/injector.mjs`; `windows/scripts/theme-windows.ps1` (`Get-DreamSkinThemePaths`, `Read-DreamSkinTheme`, and `Set-DreamSkinActiveTheme`).

Both loaders reject an absent/empty image, an image outside the selected theme directory, and unsupported formats. Both enforce a 16 MiB prepared-image ceiling; the current providers also validate declared image dimensions against 16,384 px per side and 50 megapixels. Sources: `macos/scripts/injector.mjs`; `windows/scripts/injector.mjs`; `docs/platforms.md`.

## 2. How apply is triggered

### macOS

The installed engine entrypoint is `~/.codex/codex-dream-skin-studio/scripts/start-dream-skin-macos.sh` (upstream source `macos/scripts/start-dream-skin-macos.sh`), defaulting to port `9341`. It discovers and validates the signed Codex/ChatGPT desktop bundle and bundled Node runtime, reuses a verified loopback CDP session when possible, otherwise launches the official app with `--remote-debugging-address=127.0.0.1` and `--remote-debugging-port=<port>`, starts `injector.mjs --watch --theme-dir "$THEME_DIR"`, records state, and verifies injection. It refuses to restart an already-running non-CDP host unless `--restart-existing` is explicit or `--prompt-restart` obtains confirmation. Sources: `macos/scripts/start-dream-skin-macos.sh`; `macos/scripts/common-macos.sh`.

For a saved provider pack, the higher-level switch entry is `scripts/switch-theme-macos.sh --id <id>`. It copies `themes/<id>/*` into the active `theme/` directory, hot-reapplies through the existing CDP session when available, and otherwise calls the full start entrypoint. Its cold path passes `--restart-existing`, so an AgentSkins wrapper must treat invoking this command as a potentially disruptive restart action. Sources: `macos/scripts/switch-theme-macos.sh`; `macos/scripts/common-macos.sh` (`hot_reapply_theme`).

The least-surprising wrapper sequence is: back up the current active `theme/` directory; atomically materialize the mapped JSON and image there (or place a complete pack under `themes/<id>/` and use `switch-theme-macos.sh`); then call `start-dream-skin-macos.sh` without a restart flag. That entrypoint hot-reapplies or starts a closed host, but fails closed when an ordinary host session would need a restart. Only pass `--restart-existing` after the caller has explicitly authorized that restart. This recommendation follows the behavior in `macos/scripts/start-dream-skin-macos.sh` and `macos/scripts/switch-theme-macos.sh`.

### Windows

The entrypoint is `windows/scripts/start-dream-skin.ps1`, defaulting to port `9335`. It validates the registered `OpenAI.Codex` Store package and Node runtime, initializes the `%LOCALAPPDATA%` theme store, reuses a verified loopback CDP session or launches Codex with loopback remote-debugging arguments, then starts the hidden injector with `--watch --theme-dir <active-theme> --pause-file <paused>` and writes `state.json`. It refuses to close an already-running ordinary Codex process unless `-RestartExisting` is explicit or `-PromptRestart` obtains confirmation. Sources: `windows/scripts/start-dream-skin.ps1`; `windows/scripts/common-windows.ps1`; `windows/scripts/theme-windows.ps1`.

The Windows watch injector fingerprints `theme.json` plus the referenced image and reloads them when they change, so replacing a valid active theme while Dream-Skin is running is enough for a hot update. When it is not running, the wrapper-safe start is `powershell -NoProfile -ExecutionPolicy Bypass -File <provider>\scripts\start-dream-skin.ps1`, with no `-RestartExisting` unless explicitly authorized. Sources: `windows/scripts/injector.mjs`; `windows/scripts/start-dream-skin.ps1`.

On both platforms apply changes renderer state through loopback CDP; it does not modify the official application package, `app.asar`, or code signature. Sources: `README.md`; `macos/README.md`; `macos/scripts/injector.mjs`; `windows/SKILL.md`; `windows/scripts/injector.mjs`.

## 3. Restore mechanism and entrypoint

On macOS, `~/.codex/codex-dream-skin-studio/scripts/restore-dream-skin-macos.sh` is the restore entrypoint. It validates saved process identity, stops the recorded injector, removes the live injected DOM/CSS through `injector.mjs --remove`, removes the themed launchd job and state file, and can restore the saved `[desktop]` appearance keys with `--restore-base-theme`. `--restart-codex` closes the CDP-launched host when needed and reopens it normally; the official installer-created one-click launcher uses `--restore-base-theme --restart-codex`. The selective config backup is `~/Library/Application Support/CodexDreamSkinStudio/theme-backup.json`; it preserves `appearanceTheme` and `appearanceDarkCodeThemeId`, and is consumed after a successful base-theme restore. Sources: `macos/scripts/restore-dream-skin-macos.sh`; `macos/scripts/install-dream-skin-macos.sh`; `macos/scripts/theme-config.mjs`; `macos/scripts/common-macos.sh`.

On Windows, `windows/scripts/restore-dream-skin.ps1` is the restore entrypoint. It stops the tray and recorded injector, closes the verified CDP session when authorized, removes `state.json` and the pause marker, optionally restores the saved native appearance keys with `-RestoreBaseTheme`, and normally relaunches the official executable without a debugging port. `-RecoverConfigBackup` is the separate byte-for-byte config recovery mode; `-Uninstall` additionally removes shortcuts. The official restore shortcut uses `-RestoreBaseTheme -PromptRestart`; a noninteractive wrapper may use `-ForceRestart` only because the user explicitly invoked a restore operation. The pre-install config backup is `%LOCALAPPDATA%\CodexDreamSkin\config.before-dream-skin.toml`, and completed restores archive it. Sources: `windows/scripts/restore-dream-skin.ps1`; `windows/scripts/install-dream-skin.ps1`; `windows/SKILL.md`.

Restore produces the official appearance primarily by removing the live injection and returning to a normal non-CDP launch; it does not delete the local active/saved theme library. Therefore the AgentSkins backup required before `apply` is an additional product-level rollback of provider theme data, distinct from Dream-Skin's own pre-install `config.toml` backup. Sources: `macos/scripts/restore-dream-skin-macos.sh`; `windows/scripts/restore-dream-skin.ps1`; `macos/scripts/theme-config.mjs`; `windows/scripts/theme-windows.ps1`.

## 4. macOS and Windows path differences

| Purpose | macOS | Windows | Upstream source |
|---|---|---|---|
| Provider engine/scripts | Stable installed copy at `~/.codex/codex-dream-skin-studio/` | No stable engine copy is created: scripts run from the delivered/checked-out `windows/` directory | `macos/scripts/common-macos.sh`; `macos/scripts/install-dream-skin-macos.sh`; `windows/scripts/install-dream-skin.ps1`; `docs/platforms.md` |
| Provider state root | `~/Library/Application Support/CodexDreamSkinStudio/` | `%LOCALAPPDATA%\CodexDreamSkin\` | `macos/scripts/common-macos.sh`; `windows/scripts/theme-windows.ps1`; `docs/platforms.md` |
| Active theme | `<state>/theme/theme.json` plus its same-directory image | `<state>\active-theme\theme.json` plus its same-directory image | `macos/scripts/common-macos.sh`; `macos/scripts/injector.mjs`; `windows/scripts/theme-windows.ps1`; `windows/scripts/start-dream-skin.ps1` |
| Saved theme library | `<state>/themes/<id>/` | `<state>\themes\<id>\` | `macos/scripts/switch-theme-macos.sh`; `macos/scripts/load-image-theme-macos.sh`; `windows/scripts/theme-windows.ps1` |
| Image archive | `<state>/images/` | `<state>\images\` | `macos/scripts/load-image-theme-macos.sh`; `windows/scripts/theme-windows.ps1` |
| Runtime state | `<state>/state.json` | `<state>\state.json` | `macos/scripts/common-macos.sh`; `windows/scripts/theme-windows.ps1` |
| Provider config backup | `<state>/theme-backup.json` (selected appearance keys in JSON) | `<state>\config.before-dream-skin.toml` (pre-install TOML used for selective or explicit recovery) | `macos/scripts/theme-config.mjs`; `windows/scripts/install-dream-skin.ps1`; `windows/scripts/restore-dream-skin.ps1` |
| Codex config | `~/.codex/config.toml` | `%USERPROFILE%\.codex\config.toml` | `macos/scripts/common-macos.sh`; `windows/scripts/install-dream-skin.ps1`; `docs/platforms.md` |
| Default CDP port | `9341` | `9335` | `macos/scripts/start-dream-skin-macos.sh`; `windows/scripts/start-dream-skin.ps1`; `docs/platforms.md` |

Provider discovery should therefore default to `~/.codex/codex-dream-skin-studio` on macOS. On Windows, `%LOCALAPPDATA%\CodexDreamSkin` proves that provider state exists but does not contain the lifecycle scripts; the wrapper still needs the delivered `windows/` provider root (the directory containing both `scripts/` and `assets/`), so `AGENTSKINS_PROVIDER_DIR` is the reliable override until Dream-Skin supplies a stable Windows engine-install path. Sources: `macos/scripts/common-macos.sh`; `windows/scripts/install-dream-skin.ps1`; `windows/scripts/start-dream-skin.ps1`; `docs/platforms.md`.

## 5. Minimal AgentSkins-to-Dream-Skin mapping

AgentSkins should generate a provider-specific `theme.json`; copying `skin.json` itself into the provider is neither required nor consumed. `preview.webp`, rights metadata, creator metadata, provider ID, and host list remain AgentSkins library/registry data. Sources for the provider's consumed fields: `macos/scripts/injector.mjs`; `windows/scripts/injector.mjs`; `macos/assets/theme.json`; `windows/assets/theme.json`.

| AgentSkins input | macOS Dream-Skin output | Windows Dream-Skin output | Rule/source |
|---|---|---|---|
| `skin.json.slug` | `theme.json.id = "agentskins-<slug>"` | Same | Both loaders consume `id`; sources: `macos/scripts/injector.mjs`, `windows/scripts/injector.mjs` |
| `skin.json.name` | `theme.json.name` | `theme.json.name` | Both loaders consume `name`; sources: `macos/scripts/injector.mjs`, `windows/scripts/injector.mjs` |
| `skin.json.description` | Optional `theme.json.tagline`; omission is safe | No minimal mapping; current loader drops it | Sources: `macos/assets/theme.json`, `macos/scripts/injector.mjs`, `windows/scripts/injector.mjs` |
| `background.jpg` | Copy as `<active-theme>/background.jpg`; set `theme.json.image = "background.jpg"` | Same under `active-theme\` | The image must be local, relative/same-directory, nonempty, supported, and within limits; sources: both `scripts/injector.mjs` files |
| `palette.json.accent` | `theme.json.colors.accent` | `theme.json.palette.accent` | macOS reads `colors.*`; Windows currently reads only `palette.accent`; sources: both `scripts/injector.mjs` files |
| Other supported color keys in `palette.json` (`background`, `panel`, `panelAlt`, `accentAlt`, `secondary`, `highlight`, `text`, `muted`, `line`) | Copy recognized valid values into the same keys under `theme.json.colors` | Do not emit them as effective Windows overrides; the current loader ignores them | Source: `macos/scripts/injector.mjs`; absence of these keys in the Windows normalized theme is explicit in `windows/scripts/injector.mjs` |
| No AgentSkins field | `schemaVersion: 1`, `appearance: "auto"`, `art.safeArea: "auto"`, `art.taskMode: "auto"`; omit/null focus coordinates | Same | Safe adaptive defaults; sources: `docs/platforms.md`, `macos/scripts/write-theme.mjs`, `windows/scripts/injector.mjs` |

Minimal generated macOS JSON:

```json
{
  "schemaVersion": 1,
  "id": "agentskins-neon-garden",
  "name": "Neon Garden",
  "image": "background.jpg",
  "appearance": "auto",
  "art": { "safeArea": "auto", "taskMode": "auto" },
  "colors": { "accent": "#7cff46" }
}
```

Minimal generated Windows JSON:

```json
{
  "schemaVersion": 1,
  "id": "agentskins-neon-garden",
  "name": "Neon Garden",
  "image": "background.jpg",
  "appearance": "auto",
  "art": { "safeArea": "auto", "taskMode": "auto" },
  "palette": { "accent": "#7cff46" }
}
```

These platform-specific JSON variants are preferable to pretending `palette.json` has identical semantics on both providers. The background image can remain byte-identical if it already meets provider limits. AgentSkins must back up the complete current active theme directory before replacement, write the new image and JSON transactionally, and then delegate apply/restore to the entrypoints documented above. Sources: `macos/scripts/injector.mjs`; `windows/scripts/injector.mjs`; `macos/scripts/switch-theme-macos.sh`; `windows/scripts/theme-windows.ps1`; `macos/scripts/restore-dream-skin-macos.sh`; `windows/scripts/restore-dream-skin.ps1`.
