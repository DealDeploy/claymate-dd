# Repository Guidelines

## Project Structure & Module Organization
- `content.js` is the main content script injected into Clay table pages and contains the core logic.
- `styles.css` styles the injected UI.
- `manifest.json` defines the Chrome Extension (Manifest V3) configuration and permissions.
- `icon.png` provides the extension icon used in the toolbar and UI.
- `.claude/CLAUDE.md` documents the JSON schema format the extension imports/exports.
- `waterfall-plan.md` and `oakman-contacts.json` are reference assets used for docs/examples.

## Build, Test, and Development Commands
There is no build step or bundler. Development is manual:
- Load the extension locally via `chrome://extensions` → **Developer mode** → **Load unpacked** and select the repo directory.
- After code changes, click **Reload** on the extension card and refresh the Clay table page.
- Pull updates with `git pull` when needed.

## Coding Style & Naming Conventions
- Indentation: 2 spaces, no tabs.
- JavaScript uses semicolons and single quotes.
- Use `camelCase` for functions/variables and `SCREAMING_SNAKE_CASE` for constants.
- Keep DOM selectors and Clay API payloads readable; prefer small helper functions.

## Testing Guidelines
No automated test suite is present. Use manual verification:
- Open a table at `https://app.clay.com/*` and confirm the UI loads.
- Exercise copy/export/import flows and watch the DevTools console for errors.
- Validate that created columns match the schema order and types.

## Commit & Pull Request Guidelines
Git history uses short, imperative, sentence‑case messages without prefixes (e.g., “Enhance README and schema documentation”). Follow that pattern.
PRs should include:
- A clear summary of changes and rationale.
- A test plan (manual steps are fine).
- Screenshots or GIFs for UI changes.
- Linked issue or context if applicable.

## Security & Configuration Tips
- Be cautious when changing `manifest.json` permissions; explain why new permissions or host matches are needed.
- Avoid hard‑coding account‑specific IDs in sample schemas; use placeholders and document replacements.
