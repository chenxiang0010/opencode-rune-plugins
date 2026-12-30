# Contributing

Thanks for taking the time to improve OpenCode Rune Usage.

## Before you start

- Read [docs/architecture.md](docs/architecture.md) and [docs/development.md](docs/development.md).
- Search existing issues and pull requests.
- This repository is Go usage+ (`id = "go-usage"`), not a copy of the built-in Usage dialog.
- Never include real API keys, account IDs, prompts, session titles or personal file paths in an
  issue, pull request, fixture or screenshot.

## Development setup

```bash
git clone https://github.com/anak1n-twelf/opencode-rune-usage.git
cd opencode-rune-usage
node scripts/check.mjs
```

Copy or symlink the folder into your Rune user plugin directory and reload Rune. See
[docs/installation.md](docs/installation.md).

## What to include in a pull request

- A short description of the problem and the solution.
- The user-visible behavior change, with a screenshot or a short recording for UI work.
- A reference to the upstream change when the fix belongs in `opencode-rune`.
- Updated copy in **every** catalog under `locales/` (`en`, `es` and `zh`).
- Documentation updates when a section, state or data source changes.
- A clean `node scripts/check.mjs`.

## Style

- JavaScript (Psychoscript/CommonJS). No DOM, CSS or Solid/React patterns.
- Build `ui.*` nodes only inside a real render; use `view:Memo` with `changed:Version()` in the key.
- `require("./mod")` relative to the module that requires it.
- Official icon names and semantic color tokens. `icons/usage.svg` is the bar mark, because the app set has no chart icon.
- All user-facing strings go through `f.t` (the host `I18n:T`) with `{{placeholder}}` keys, present in every catalog.
- Comments explain why, not what.

## Commit messages

Short imperative subjects. One logical change per commit.

```text
Add the weekly reset countdown
Port upstream badges refresh fix
Document the Spanish catalog fallback
```

## Testing UI changes

There are no automated UI tests, upstream or here. Verify by running Rune with the plugin enabled:

1. Open **Settings → Usage**. Switch This computer / Console, Cost / Tokens / Limits, and 7 / 30 / 90 days.
2. Hover the chart: the mark stays on the day under the pointer.
3. Open a session: the speed chip and the Go chip, then **Open Go usage** (`Ctrl+Alt+U`).
4. Check light and dark themes, and English, Spanish and Chinese.

## Reporting security issues

Do not open a public issue. Follow [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contribution is licensed under the MIT license.
