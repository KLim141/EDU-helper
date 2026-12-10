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

## Architecture
- `entrypoints/content.ts` — Content script injected on `https://edu.stankin.ru/*`. Finds question blocks, mounts Shadow DOM UI widgets, handles button clicks and prompt copy / `chatgpt.com/?q=...` launch.
- `entrypoints/background.ts` — Background service worker. Performs all AI API HTTP requests (avoids CORS issues and keeps API keys out of page context).
- `entrypoints/popup/` — Settings UI (provider selection, model name, API key / base URL, custom system prompt).
- `src/moodle/` — DOM parser for Moodle / СЭО 3KL questions (text, choices, LaTeX/MathJax, authenticated `/pluginfile.php` images via `fetch(..., { credentials: "include" })`).
- `src/providers/` — Unified AI provider interface & adapters:
  - `gemini.ts` — Google Gemini API (supports free Google AI Studio keys, multimodal).
  - `openai-compat.ts` — OpenAI-compatible API (covers OpenAI, OpenRouter `:free`, Groq, local Ollama/LM Studio on `localhost`, and remote servers via SSH tunnel).
  - `claude.ts` — Anthropic Claude API.
- `src/shared/` — Shared types, storage helpers (`browser.storage.local`), prompt builder.

## Guidelines
- Never hardcode or commit API keys or `.env` files.
- Isolate all injected page UI inside **Shadow DOM** so Moodle CSS never breaks extension styles and vice versa.
- Keep all external API calls in the background script, never in content scripts.
- Support both Chrome and Firefox builds cleanly; verify both builds after structural changes.
- See `PLAN.md` for current milestone status and `docs/stankin-moodle.md` for target site details.
