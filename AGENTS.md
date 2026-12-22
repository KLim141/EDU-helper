# EDU-helper — Project Rules for Antigravity

## Project Overview
Cross-browser WebExtension (Chrome MV3 + Firefox) for `https://edu.stankin.ru/` (Moodle / СЭО 3KL).
Extracts question content (text, options, MathJax/LaTeX formulas, images) on click, queries a user-configured AI provider, and renders a collapsible response panel inside a Shadow DOM container directly below the question.

## Stack & Commands
- **Framework**: WXT + TypeScript
- **Package Manager**: npm (on Windows PowerShell 5.1, invoke `npm.cmd` / `npx.cmd` instead of `npm` / `npx` if `ps1` execution policy blocks scripts)
- **Dev (Chrome)**: `npm.cmd run dev`
- **Dev (Firefox)**: `npm.cmd run dev:firefox`
- **Build (Chrome)**: `npm.cmd run build`
- **Build (Firefox)**: `npm.cmd run build:firefox`
- **Typecheck**: `npm.cmd run compile`
- **Unit tests**: `npm.cmd test`

## Architecture
- `entrypoints/content.ts` — Content script injected on `https://edu.stankin.ru/*`. Finds question blocks, mounts Shadow DOM UI widgets, handles hotkeys (`Alt+E/S/A/1/2/3`) and storage sync.
- `entrypoints/background.ts` & `src/background/` — Background service worker, request routing, per-request in-memory tracing (`trace.ts`), session-backed question history (`history.ts`), and request settings builders (`requestSettings.ts`). Performs all AI API HTTP requests (avoids CORS issues and keeps API keys out of page context).
- `entrypoints/popup/` — Modular settings UI (`dom.ts`, `state.ts`, `profiles.ts`, `autosave.ts`, `main.ts`) for provider selection, model/key/base URL configuration, `.md` context profiles, and custom system prompt.
- `src/moodle/` — DOM parser for Moodle / СЭО 3KL questions (`parser.ts`, `domMath.ts`, `tables.ts`, `latex.ts`) and modular Shadow DOM widget subsystem (`src/moodle/widget/`: `styles.ts`, `markdown.ts`, `cache.ts`, `stealth.ts`, `screenshot.ts`, `autoAsk.ts`, `presets.ts`, `messaging.ts`, `registry.ts`, `resultView.ts`, `askController.ts`, `host.ts`, `index.ts`).
- `src/providers/` — Unified AI provider interface, shared HTTP/error/timeout helper (`http.ts`, `abort.ts`), and adapters:
  - `gemini.ts` — Google Gemini API (supports free Google AI Studio keys, multimodal, thinking levels/budgets).
  - `openai-compat.ts` — OpenAI-compatible API (covers OpenAI, OpenRouter `:free`, Groq, local Ollama/LM Studio on `localhost`, and remote servers via SSH tunnel).
  - `claude.ts` — Anthropic Claude API (with ephemeral prompt caching).
  - `opencode/` — OpenCode server adapter (`types.ts`, `helpers.ts`, `session.ts`, `index.ts`) supporting stateless generation and persistent rotating sessions.
- `src/shared/` — Shared types (`types.ts`), settings validators & sanitizer (`settings.ts`), storage & legacy migration (`storage.ts`), prompt builder (`prompt.ts`), FNV-1a hashing (`hash.ts`).
- `tests/` — Vitest + `happy-dom` unit test suite.

## Guidelines
- Never hardcode or commit API keys or `.env` files.
- Isolate all injected page UI inside **Shadow DOM** so Moodle CSS never breaks extension styles and vice versa.
- Keep all external API calls in the background script, never in content scripts.
- Support both Chrome and Firefox builds cleanly; verify both builds after structural changes.
- See `PLAN.md` for current milestone status and `docs/stankin-moodle.md` for target site details.
