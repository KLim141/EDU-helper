# PLAN — EDU-helper

## Stage 0 — Workspace & Antigravity Setup
- [x] Check local toolchain (Git, Node.js)
- [x] Create `AGENTS.md`, `PLAN.md`, `docs/stankin-moodle.md`, `.gitignore`
- [x] Initialize Git repository

## Stage 1 — WXT + TypeScript Extension Scaffold
- [x] Initialize WXT project with TypeScript
- [x] Configure `wxt.config.ts` (manifest permissions for `edu.stankin.ru`, `storage`, Chrome + Firefox targets)
- [x] Verify `npm.cmd run build` (Chrome) and `npm.cmd run build:firefox` (Firefox)

## Stage 2 — Moodle Parser & Shadow DOM UI
- [x] Implement Moodle / СЭО 3KL question parser (`src/moodle/parser.ts`): text, options, MathJax/LaTeX formulas
- [x] Implement authenticated image fetcher for `/pluginfile.php/...` (`credentials: "include"` → base64)
- [x] Mount Shadow DOM widget under each question: «Спросить ИИ», «Копировать промпт», collapsible answer box

## Stage 3 — AI Providers & Popup Settings
- [x] Define unified provider interface & message protocol (`content` ↔ `background`)
- [x] Implement `gemini.ts` (Google AI Studio, text + images)
- [x] Implement `openai-compat.ts` (OpenRouter / Groq / OpenAI / Ollama / LM Studio / SSH tunnel)
- [x] Implement `claude.ts` (Anthropic Messages API)
- [x] Build Popup settings UI (provider switcher, API key / base URL, model, system prompt)

## Stage 4 — Real Page Tuning & MVP Polish
- [x] Test against real `edu.stankin.ru` СЭО 3KL pages
- [x] Match EOS light theme, green `#639d56` accent, square corners (`border-radius: 0`), regular answer font
- [x] Compact 1-line answer + expandable explanation, `Alt+E` visibility toggle, `runAt: document_start`
- [x] Add Gemini Effort (`MINIMAL`/`LOW`/`MEDIUM`/`HIGH`), topic context notes, and auto-resetting question history window
- [x] Make initial MVP Git commit

## Stage 5 — Speed, Parsing & UX Improvements
- [x] Persist `Alt+E` visibility state across page navigations (`storage.local`)
- [x] Add «Проверить подключение» button with response latency (ms) in popup
- [x] Lightweight zero-dependency LaTeX formatter for explanation blocks
- [x] Preserve whitespace-aligned pseudo-tables (`&nbsp;`) in `src/moodle/parser.ts`

## Stage 6 — Interactive Widget Actions
- [x] Add «Глубже (HIGH)» re-ask button next to «Пояснение»
- [x] Add «Скрин вопроса» button (capture & crop `.que` block and send as image to AI)
- [x] Add follow-up question input inside the expanded explanation panel

## Stage 7 — Subject Context Profiles (`.md` files)
- [x] Align on `.md` profile import/switching UX
- [x] Implement `.md` subject context profiles in popup and storage

## Stage 8 — Customizable Widget Appearance & Keyboard / Stealth Mode
- [x] «В тон странице» (blend) theme: transparent surfaces, page font/color sampled from the question block
- [x] Optional STANKIN logo in widget toolbar (built-in from edu.stankin.ru header, or user-uploaded image ≤512 KB)
- [x] `Alt+1` / `Alt+2` hotkeys and stealth mode (hidden widget + subtle dot on the correct option)

## Stage 9 — Refactoring, Appearance Simplification & Test Suite
- [x] Remove transparent (`blend`) widget theme, widget logo (`stankinLogo.ts`), and popup appearance card; sanitize & migrate legacy storage keys on install/save
- [x] Fix `TEST_CONNECTION` leaking active `.md` context profile, isolate per-request tracing in background memory (`GET_TRACE`), back question history with `storage.session`, and eliminate startup widget flash in stealth/hidden mode
- [x] Decompose `src/moodle/widget.ts` into `src/moodle/widget/*` with deterministic `dispose()` cleanup, unify DOM math extraction (`src/moodle/domMath.ts`), and clean `entrypoints/content.ts`
- [x] Decompose `src/providers/opencode.ts` into `src/providers/opencode/*` and unify provider HTTP/error/JSON helpers in `src/providers/http.ts`
- [x] Decompose `entrypoints/popup/main.ts` into `dom.ts`, `state.ts`, `profiles.ts`, `autosave.ts`, and slim `main.ts`
- [x] Add Vitest + `happy-dom` unit test suite covering settings, prompt, latex, tables, parser, markdown, stealth, cache, providers HTTP, OpenCode helpers, popup autosave, and background logic
