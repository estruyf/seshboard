# CLAUDE.md

@AGENTS.md

AGENTS.md (imported above, so there is no need to read it again) has the architecture, commands, conventions and how to keep a feature's runs short (Working on a feature). The UI rules in `.claude/rules/ui.md` load by themselves when you work in `apps/ui`. Open the detail they point to (`docs/ui-patterns.md`, the subsystem docs) only for the area you change.

## Releases

Before every release, go through [docs/releasing.md](docs/releasing.md): the release steps and the docs checklist (docs pages, `features.json`, website screenshots, `npm run website:build`). A release is not done until the docs are updated.
