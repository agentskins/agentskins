# agentskins

Toolkit for skinning AI agent desktop apps — Codex, Claude Desktop, Cursor, Antigravity, Windsurf, and more.

```bash
npx @agentskins/cli              # detect skinnable agent apps on this machine
npx @agentskins/cli list         # known skin tools per host app
npx @agentskins/cli install <slug>   # download a skin package into your local library
npx @agentskins/cli apply <slug>     # apply it via the Dream-Skin runtime (backup first, reversible)
npx @agentskins/cli restore          # one-command restore to the official look
npx @agentskins/cli add <dir>        # import a locally created skin package
npx @agentskins/cli hatch            # generate your own skin with the hatch-skin skill
npx @agentskins/cli doctor           # host / provider / library health check
```

Zero runtime dependencies. No telemetry. Loopback-only. Skin packages are data-only (images + JSON) — no executable code, ever.

## How it works

- Full-image skins are applied through [Codex-Dream-Skin](https://github.com/Fei-Away/Codex-Dream-Skin) (MIT) as the runtime provider — this CLI never modifies application binaries and delegates apply/restore to the provider's own lifecycle scripts. See [docs/provider-dream-skin.md](docs/provider-dream-skin.md).
- `hatch-skin` (in [skills/hatch-skin](skills/hatch-skin)) runs inside your own Codex session: it reads the current context, surprises you with one finished pull, and lets you reroll; three candidates are reserved for explicit `--custom` mode. Private by default.

## Ecosystem

- Curated catalog: [awesome-agent-skins](https://github.com/agentskins/awesome-agent-skins)
- Website: [agentskins.ai](https://agentskins.ai)

Not affiliated with OpenAI, Anthropic, Google, or any host app vendor.

## License

[MIT](LICENSE). The AgentSkins name and logo are not granted by the software license. Skin artwork carries its own per-package rights declarations.
