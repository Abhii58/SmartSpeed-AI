# Contributing to SmartSpeed AI

Thanks for taking the time to contribute to **SmartSpeed AI**! This is a **Chrome Extension (Manifest V3)** that adds a floating speed controller for HTML5 videos, plus AI-powered features (via NVIDIA’s OpenAI-compatible API).

## Table of Contents
- [What to Contribute](#what-to-contribute)
- [Development Setup](#development-setup)
- [Project Structure (Quick Map)](#project-structure-quick-map)
- [Coding Guidelines](#coding-guidelines)
- [Branching & Pull Requests](#branching--pull-requests)
- [Issues & Feature Requests](#issues--feature-requests)
- [Testing & Verification](#testing--verification)
- [AI / NVIDIA Notes (Important)](#ai--nvidia-notes-important)
- [Security & Privacy](#security--privacy)
- [Release Checklist](#release-checklist)

## What to Contribute
Good contributions include:
- Bug fixes (especially site-specific playback edge cases)
- UI improvements to the popup/controller/notes/creator tools
- New AI features or transcript/analytics improvements
- Performance improvements (avoid excessive DOM scanning / keep observers lightweight)
- Documentation updates (README/workflow/how-to guides)

## Development Setup
1. **Clone / open the repo** in VS Code.
2. Load the extension locally in Chrome:
   - Open `chrome://extensions`
   - Enable **Developer mode**
   - Click **Load unpacked**
   - Select the project folder
3. Work on files and refresh the extension page if needed.

### Recommended workflow
- Make changes in the relevant file(s).
- Reload the extension after changes (or use Chrome’s extension reload flow).

## Project Structure (Quick Map)
- `manifest.json` — extension configuration (MV3)
- `content.js` — injected logic: video detection, floating controller, AI loop, mini notes, transcript collection, creator tools
- `background.js` — MV3 service worker: settings, analytics updates, AI request routing
- `popup.html` / `popup.js` / `popup.css` — extension popup UI and settings
- `styles.css`, `analytics.*` — styling and analytics page
- `config.js` — AI provider configuration 
- `ai-service.js` — AI service wrapper (prompts + request/response handling)

## Coding Guidelines
General:
- Keep changes small and focused.
- Preserve existing patterns for state handling and storage (`chrome.storage.sync` vs `chrome.storage.local`).
- Prefer defensive coding: pages differ wildly in how video/audio/transcripts behave.

Style & quality:
- Follow the existing code style (this codebase is plain JS, not TypeScript).
- Avoid introducing new global variables.
- Ensure listeners are cleaned up when UI components are destroyed.

Manifest V3 considerations:
- Background is a **service worker**: don’t rely on long-running state.
- Content scripts handle DOM observation, playback manipulation, and UI injection.

## Branching & Pull Requests
1. Create a branch from `main`:
   - Name it like `yourname/feature-name` or `yourname/fix-bugname`
2. Commit with clear messages.
3. Open a Pull Request (PR) and include:
   - What you changed
   - Why you changed it
   - How to verify (steps)
   - Screenshots/logs if relevant

### PR expectations
- PRs should pass basic runtime verification (see [Testing & Verification](#testing--verification)).
- Avoid bundling unrelated refactors with feature work.

## Issues & Feature Requests
When creating an issue:
- **Bug report**: include the site/URL type (e.g., YouTube, Coursera, “custom embedded player”), expected vs actual behavior, and any console errors.
- **Feature request**: explain the user problem first, then the proposed behavior.

## Testing & Verification
Because this is a browser extension, “tests” are mostly manual verification. Please verify:

### Core playback controller
- Controller appears on a visible HTML5 video.
- Slower/Faster/reset actions work.
- Speed cycling uses the intended presets.
- Controller follows navigation (single-page apps / history changes).

### AI Smart Mode
- AI toggle works.
- Audio analysis fallback behavior doesn’t break playback.
- AI mode doesn’t get stuck when switching videos.



### Storage
- Per-site settings persist.
- Global toggles persist.


### Local dev note
- Don’t hardcode secrets in code changes.
- Always validate that the UI -> storage -> background request flow still works.

## Security & Privacy
- Don’t log API keys.
- Don’t add new collection of personal data.
- Keep analytics aggregate-only (hostname + time saved) as intended.


## License
By contributing, you agree your contributions will be licensed under the project’s license (see `LICENSE`).

