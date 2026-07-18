---
name: hatch-skin
description: Use when a user wants to create, hatch, surprise-generate, reroll, or custom-design a private local AgentSkins desktop skin with Codex image generation.
---

# Hatch Skin

Open a private local AgentSkins blind box. Default to one bold, context-led Surprise; use the question-led Custom flow only when the user explicitly asks for `--custom`.

## Modes

| Mode | Trigger | Promise |
|---|---|---|
| **Surprise mode (default)** | Any ordinary hatch request | Read the room, make one visual guess, and reveal exactly one skin per pull. Do not ask preference questions. |
| **Custom mode** | The user explicitly requests `hatch-skin --custom` | Ask up to four preference questions, generate three candidates, and let the user choose. |

Keep both modes private and local by default. A hatch writes only its working package and, after confirmation, the AgentSkins local library.

## Surprise mode (default)

### 1. Read the room and commit to one guess

- Do not ask the user preference questions. Scan the current conversation and project context for observable signals: recurring subjects, vocabulary, technical stack, visual metaphors, pace, humor, and the tension between what the user makes and how they make it.
- Choose exactly one visual theme or character direction. Do not ask the user to validate the inference and do not hedge with a menu.
- Prefer a surprising emotional connection over a literal tech-logo collage. Turn “security” into a watchful neon sentinel, “space and AI” into a quiet event horizon, or meticulous engineering into a tiny night-shift guardian keeping order.
- Optionally add one matching corner pet when it deepens the story. Keep the pet small, integrated into a corner, and secondary to desktop readability; do not ask a separate pet question.

### 2. Make the reveal feel like it knows them

Announce `为你抽到了：<主题名>` before generation, followed by one warm mind-read / 读心 line. Write the line as one natural observation with three beats:

This line is the soul of the blind box and its main share hook: the user should recognize one true detail and feel pleasantly seen, never analyzed.

1. **Seen:** name one concrete, non-sensitive signal the user will recognize from this conversation or project.
2. **Understood:** turn that signal into a taste, working rhythm, or emotional tension—not a personality diagnosis.
3. **Gifted:** connect that insight to the theme being unboxed.

The sentence must feel written for this user, not filled into a template. Use their language when it is distinctive. Never say “according to my context analysis,” recite a stack of technologies, invent evidence, or infer identity, health, politics, trauma, or other sensitive traits. When context is sparse, be candid and playful: use the request itself as the clue instead of pretending to know more.

Strong examples:

- `为你抽到了：〈霓虹守夜人〉`
  `看你连每个安全边界都要钉死，却把这件事叫作“孵化”；我猜你喜欢的不是冷冰冰的科技感，而是规则站稳之后那一点会呼吸的玩心——所以让一只霓虹机械鸟替你守夜。`
- `为你抽到了：〈事件视界静默带〉`
  `你总把模型和宇宙放在同一张桌上聊；我猜你迷恋的不是星空本身，而是答案出现前那几秒巨大的未知——这次给你一枚安静吞光的黑洞。`
- `为你抽到了：〈深夜编译通过〉 · 限定角落宠物「缓存狐」`
  `你会把一个边界条件追到最后，却还记得给工具藏颗彩蛋；我猜你要的不是“可爱”，而是忙到深夜时屏幕角落仍有个小家伙和你站一边。`
- Sparse-context fallback: `线索不多，但你把选择权整个交给我，本身就很像一次大胆下注——所以我不送安全牌，给你抽一场雨夜里的金色风暴。`

Do not write cold lines such as “You use TypeScript, so I chose blue,” generic praise such as “You are creative,” or creepy claims such as “I know you better than you know yourself.”

### 3. Add blind-box energy without fake odds

- Reveal ordinary pulls without a badge. Occasionally use `稀有款 / Rare` when several context signals converge into an unusually specific concept, or `限定 / Limited` when the concept belongs to this project or moment.
- Treat rarity as playful reveal copy only. Never invent probabilities, inventory, market value, or a claim of global uniqueness, and do not label every pull rare.
- Generate one skin per pull. After showing it, let the user either keep it or say `reroll / 再抽一次`.
- Keep reroll guilt-free: `这抽想收下，还是再拆一次？不对胃口也不用迁就，下一抽我会换一个真正不同的方向。`
- On a reroll, start a fresh pull: make one new, meaningfully different guess from the latest context and reveal one new skin. Do not turn rerolls into a gallery, silently generate batches, or overwrite an already added skin.

### 4. Generate and reveal one finished preview

- Use Codex's built-in image generation to create exactly one landscape image. Never use PIL or a procedural drawing substitute.
- Compose for a desktop: landscape framing, intentional negative space behind likely UI content, restrained focal detail, readable contrast, and no important subject under the central work area.
- If the pull includes an optional corner pet, render it as part of the same image rather than as a separate asset.
- Show the finished preview. Ask only: keep this pull, or `reroll / 再抽一次`? Do not package a rejected pull.

## Custom mode — `hatch-skin --custom`

1. Ask no more than four preference questions total: atmosphere, palette, reference direction, and light or dark. Accept an optional reference image.
2. Use Codex's built-in image generation to generate exactly three landscape candidates with desktop-safe negative space. Present all three together; do not write a package yet.
3. Wait for the user to select one candidate. Do not select on the user's behalf.
4. Continue with the shared package, add, and apply flow below. Custom mode does not remove either confirmation gate.

## Package the kept pull

Build one local package directory containing `skin.json`, `preview.webp`, and the kept image named `background.jpg`, `background.jpeg`, `background.png`, or `background.webp`. Optionally include `palette.json`. Use a lowercase hyphenated slug, valid image bytes, no remote URLs, and no other files.

Set `rights.source` exactly to `"original"`. Derive `rights.method` from the literal pattern `"ai-generated (model, date)"`, replacing `model` with the actual model or visible Codex image-generation method used and `date` with the actual generation date. Never leave either value as a placeholder and never guess a model name the tool did not expose.

### Complete `skin.json` example

Replace the identity and description with this pull's actual values. Replace the method and date when they differ from the real generation run.

```json
{
  "schemaVersion": "agentskins/v0",
  "slug": "neon-night-watch",
  "name": "Neon Night Watch",
  "nameZh": "霓虹守夜人",
  "creator": "local-user",
  "description": "A neon mechanical bird keeps watch from the quiet edge of a dark desktop.",
  "rights": {
    "source": "original",
    "method": "ai-generated (Codex image generation, 2026-07-19)",
    "commercial": true
  },
  "provider": "codex-dream-skin",
  "hosts": ["chatgpt-desktop"]
}
```

## Confirm add, then confirm apply

1. Show the package path, theme name, included pet if any, and provenance summary. Ask for explicit confirmation immediately before running `agentskins add <dir>`. Run it only after an unambiguous yes; never copy directly into the library or bypass a validation failure.
2. After add succeeds, show the result and ask for a separate explicit confirmation immediately before running `agentskins apply <slug>`. Run it only after a new unambiguous yes. Selection, “keep it,” package approval, add approval, silence, or general advance permission is not apply confirmation.
3. Delegate apply only to `agentskins apply <slug>`. Report the CLI result. If the user declines apply, leave the skin safely in the local library.
4. End the completed hatch with the exact share line at the bottom of this Skill.

## Safety rules

- Keep every hatch private and local by default. Write only the working package and the AgentSkins local library.
- Never publish, upload, or commit the image, package, metadata, or preview to any remote destination.
- Never restart the host, even if it is already running.
- Never edit host configuration or provider files.
- Never open debug ports or invoke provider scripts directly.
- Require separate confirmations for `agentskins add <dir>` and `agentskins apply <slug>`; stop when the immediate confirmation is missing, ambiguous, or refused.
- Stop and report any CLI validation or apply error. Do not work around it manually.

## Common mistakes

- Asking preferences in default Surprise mode or offering several themes before the first pull.
- Writing a generic read-mind line that merely names the user's tech stack.
- Generating three candidates in Surprise mode, or generating one candidate in Custom mode.
- Calling every pull rare, claiming fake odds, or changing only the color on a reroll.
- Hiding the focal subject behind the desktop UI or making the corner pet dominate the scene.
- Leaving `model` or `date` as placeholders in `rights.method`.
- Treating one yes as approval for both add and apply.
- Applying by touching Dream-Skin or host files instead of delegating to the CLI.

满意就截图 @agentskins，晒晒你抽到了啥
