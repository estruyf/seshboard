# Releasing

How a Seshboard release is prepared and published, and the docs checklist that goes with it. Branches (`dev` and `main`) are in [AGENTS.md](../AGENTS.md#branches). None of this is needed while building a feature: per feature, only the `CHANGELOG.md` line and the `website/src/content/features.json` entry are (see AGENTS.md, Working on a feature).

## Release

Releases are built by `.github/workflows/release.yml`, which runs when a release is published on GitHub. Prepare it on `dev`:

1. Rename the `## [Unreleased]` section of `CHANGELOG.md` to `## [X.Y.Z] - YYYY-MM-DD` (or add that section, written for people using the app), and set `version` in `apps/desktop/package.json` to match.
2. Run `npm run check` and the full `npm run smoke:demo` on `dev`, and look at the latest `Check` run on `dev` (`gh run list --workflow check.yml --branch dev`): it must have finished and passed for the commit you release, on all three platforms. The maintainers' pull requests skip `Check`, and a newer push cancels a run, so a skipped or cancelled run says nothing. `gh workflow run check.yml --ref dev` starts one by hand. The release workflow itself doesn't run the smoke test. Features are only checked step by step while they are built, so this is where one breaking another shows up. Fix what fails before you go on.
3. Retake the README screenshots with `npm run screenshots` and look at every image in `docs/screenshots` against the README's alt text and the CHANGELOG section. If the tour fails, a view it drives has changed: fix `apps/desktop/src/main/screenshotTour.ts` (or the demo world in `scripts/screenshot-demo.ts`) rather than skipping it. If a released feature belongs in a picture that doesn't show it yet, update the demo world or add a view. Commit the new images with the release.
4. Go through the [docs checklist](#docs-checklist): docs pages, `features.json`, website screenshots and `npm run website:build`. A release is not done until the docs are updated.
5. Pick the release's highlights for What's new (see [What's new](#whats-new)). Stable releases only: a beta gets none.
6. Merge `dev` into `main` (`git checkout main && git merge --ff-only dev`) and push both.
7. Publish a GitHub release with tag `vX.Y.Z` on `main` (only when the user asks). The notes may be left empty; the workflow fills them from the CHANGELOG section.

**Hotfix.** A fix that can't wait for the next release: commit it on `main`, add its `## [X.Y.Z]` section and version, release it from `main`, then merge `main` back into `dev`.

**Beta.** Lighter, for testing what comes next between releases: publish a GitHub *pre-release* tagged `vX.Y.Z-beta.N` on `dev` (only when the user asks), where `X.Y.Z` is the next release, never one already out (the workflow checks). Leave `## [Unreleased]` and `apps/desktop/package.json` as they are; the version comes from the tag and the notes from Unreleased. Screenshots and the docs checklist wait for the release. Only apps on the Beta channel are offered it (see [building-and-signing.md](building-and-signing.md#channels-and-pre-releases)).

The workflow builds for macOS, Windows and Linux side by side, with the version from the tag: the Mac job signs and notarises the app and checks Gatekeeper accepts it; the Windows job builds the installer, signs it (Azure Trusted Signing through a secretless OpenID Connect login in the `windows-signing` environment, or a `.pfx`) and checks the signatures and their publisher; the Linux jobs (x64 and Arm64 runners) build the AppImage, `.deb` and `.rpm`, which aren't signed. Only when all pass does the publish job attach all the files to the release, the update feeds last, so a release never has one platform without the others. It never attaches an unsigned macOS or Windows build. Run by hand, the workflow is a dry run: every build is made (macOS and Windows signed) and kept as workflow artifacts, and nothing is published. For a Stable release it then pushes the stamped cask (`homebrew/seshboard.rb`) to `estruyf/homebrew-tap`; edit the cask here, never in the tap (see `docs/homebrew.md`). `npm run dist:notarized` is for checking a signed build locally.

The VS Code companion is released separately by `.github/workflows/release-vscode.yml`, to the Visual Studio Marketplace and Open VSX: a GitHub release tagged `vscode-vX.Y.Z` (which `release.yml` skips), a commit on `main` whose message has both `#release` and `#vscode`, or a manual run. Bump `version` in `apps/vscode-extension/package.json` and add a section to `apps/vscode-extension/CHANGELOG.md` first; only release when the user asks. See [vscode-companion.md](vscode-companion.md#releasing-the-extension).

## What's new

On the first start after an update, the app shows the release's highlights once, one page each (`apps/ui/src/components/whatsNew/`). A new install gets the welcome tour after the setup instead. Betas show nothing: a beta user sees the stable release's highlights once, on reaching it.

1. Pick three or four highlights from the release's CHANGELOG section: what people notice and use, not every fix.
2. Give each a title (at most 60 characters) and one to three short sentences. Plain words, no lists.
3. Give each a picture from the website screenshots (docs checklist step 3). Copy both `<name>-light.png` and `<name>-dark.png` from `website/src/assets/screenshots/` to `apps/ui/src/components/whatsNew/images/`.
4. Write them to `apps/ui/src/components/whatsNew/releases/X.Y.Z.json`: `{ "version": "X.Y.Z", "highlights": [{ "title", "text", "image" }] }`. A highlight can also ask a question (`"question"`, one of `QUESTIONS` in `content.ts`), such as turning a new feature on.
5. Run `npx vitest run apps/ui/src/components/whatsNew`: it checks each title, the sentences, the pictures and the questions.

A release without a file shows no dialog.

## Docs checklist

The website (`website/`, published at https://seshboard.app/) documents every feature. Do these before every release, as step 4 of the release above:

1. For every user-facing change since the last release (the `## [Unreleased]` section of `CHANGELOG.md`), check that its docs page in `website/src/content/docs/` is updated. Add a page if the feature is new, and add it to the sidebar in `website/src/sidebar.mjs`.
2. Update `website/src/content/features.json` (one entry per feature, with the page that covers it) and make sure the coverage test passes: `npx vitest run website` (it is part of `npm run check`). It fails when a palette command, a shortcut, a Settings section or a project tab has no entry, or when an entry points at a page that doesn't exist.
3. On a Mac, run `npm run website:screenshots` and commit the changed images in `website/src/assets/screenshots/`. Look at them: demo data only, no real projects, paths or names. If a screen fails, its `data-*` hooks changed: fix `scripts/website-screenshots.ts` rather than skipping it. When a feature with a clip on the features page looks different now, record it again with `npm run website:clips -- --only <name>` (needs `ffmpeg`) and watch it in dark and light. The features on that page are in `website/src/lib/showcase.ts`, the clips in `scripts/website-clips.ts`.
4. Check that `CHANGELOG.md` has the release section and that the Changelog page shows it (`npm run website:dev`, then `/changelog/`).
5. Update the homepage (`website/src/content/docs/index.mdx`) for the release's highlights, and the `news` line in `website/src/components/overrides/Hero.astro`. The page makes one promise (see which agent needs you) in five sections, after *Why Seshboard*: a highlight that serves it goes into one of those, any other can take the place of one under *When you want more* (keep it to six). Look at the page in light and dark, and at the width of a phone.
6. Run `npm run website:build`. It validates every internal link (`starlight-links-validator`) and fails on a broken one or a missing screenshot; it must pass.
7. A release is not done until the docs are updated.

Docs cover macOS and Windows. Shortcuts go through `<Kbd shortcut="…">` (or `keys="mod+…"`), which shows each reader the keys of their platform; words that differ use `<Os mac="Finder" windows="File Explorer" />`, and whole passages for one platform `<OnlyOn os="windows">`. Never type ⌘ or Ctrl in the text for a shortcut.

The keyboard shortcuts page and the changelog page are generated at build time from `apps/ui/src/lib/shortcuts.ts` and `CHANGELOG.md`, so they need no edits. Writing rules for the docs are the same as for the app ([AGENTS.md](../AGENTS.md#ui), Copy): plain short sentences, no em dashes, the exact labels from the UI.

## Where the website is hosted

Cloudflare Pages (project `switchboard`, address `switchboard-3c7.pages.dev`) builds the site on every push and serves it:

| Branch | Address | Search engines |
|---|---|---|
| `main` (the production branch) | https://seshboard.app/ | Indexed. Canonical links, sitemap and social images say `https://seshboard.app`. |
| `dev` | https://beta.seshboard.app/ | `noindex`, with the deployment's own address |
| Any other branch, pull requests | `https://<branch>.switchboard-3c7.pages.dev` | `noindex`, with the deployment's own address |

- `buildTarget` (`website/src/plugins/indexing.mjs`) tells them apart by `CF_PAGES_BRANCH`. When the production branch changes in Cloudflare, change `PRODUCTION_BRANCH` there too: otherwise the real site says `noindex`, and no build can see that.
- Every build checks itself at the end (`indexingProblems`) and fails on `noindex` or another address in production, and on a preview without `noindex`. Cloudflare keeps the last good deployment when a build fails.
- `.github/workflows/website.yml` still publishes `main` to GitHub Pages, at the old address `switchboard.struyfconsulting.com`. Its canonical links point to seshboard.app.
- After a release, check the live site: `curl -s https://seshboard.app/ | grep -oE '<(meta name="robots"|link rel="canonical")[^>]*>'` shows the canonical link on seshboard.app and nothing else.
