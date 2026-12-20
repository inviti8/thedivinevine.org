# The Divine Vine — Shop Editor

The owner's app for managing the shop without touching files or git. The design is in
[`docs/EDITOR.md`](../docs/EDITOR.md). Tauri (Rust) with a Svelte interface; it runs on the Mac
(the owner's computer) and on Windows (where it is developed and tested).

## What works so far

- Products: list, edit, add, photo, hide, feature, remove.
- Categories: add, edit, reorder, remove (only when no product uses it).
- Journal: write, edit, keep as a draft, remove.
- Shipping: ways to ship, the free-shipping amount, the quantity limit.
- Booking: consultation types, weekly hours, how meetings are held, timing rules.
- Publishing: every save is committed and pushed to the repository's `main`; "Undo last change".
- A setup check (git, the GitHub tool, sign-in, repository).

Each section is hand-built for now. Making them data-driven (a description file per content folder,
so sections can be added without a new app) is planned as a second pass.

- First run: installing the GitHub tool, signing in, making the owner's own copy of the shop.
- Site updates from the developer's repository, and following a publish until it is live.
- Connections: the site's payment and email settings on Fly.

Not built yet: the Claude (MCP) server. What has and hasn't been tried is in `docs/EDITOR.md` §5 and §8.

## Working on it

Needs Node 22, Rust, `git`, and on Windows the MSVC build tools and WebView2.

```bash
cd editor
npm install
npm test                         # form logic (vitest)
npm run check                    # types
cd src-tauri && cargo test --lib # the git core, against a throwaway local repository
```

### Run it without touching the real shop

Set `VINE_EDITOR_REPO` to any git address or folder and the app uses that instead of GitHub. It shows
a "Test mode" badge while this is set.

```powershell
git clone --bare .. $env:TEMP\practice.git      # a practice copy of the shop
$env:VINE_EDITOR_REPO = "$env:TEMP\practice.git"
npm run tauri dev
```

Without the variable the app uses the signed-in GitHub account (`gh auth login`) and publishes to the
repository chosen on the setup screen. **That is the real shop.**

The app's own files (its copy of the shop and its settings) are in
`%APPDATA%\org.thedivinevine.editor` on Windows and
`~/Library/Application Support/org.thedivinevine.editor` on the Mac. Deleting that folder resets the app.

## Building installers

| For | Where | Command | Result |
|---|---|---|---|
| Windows | this machine | `npm run tauri build -- --bundles msi` | `src-tauri/target/release/bundle/msi/*.msi` |
| Mac | GitHub Actions (a Mac can't be built on Windows) | run "Build the editor app" | a `.dmg` attached to the run |
| Windows | GitHub Actions | same run | a `.msi` attached to the run |

Windows uses MSI rather than the NSIS `.exe`: unsigned NSIS installers built on GitHub are flagged as
a virus by Windows. Neither installer is signed yet; see docs/EDITOR.md §9 for the Mac walkthrough.

## Layout

```
src/lib/         form logic, no window needed: mdx.ts (files); products.ts, categories.ts, journal.ts
                 and settings.ts (form ↔ file, checks); wording.ts (claims check); photo.ts (resize);
                 api.ts (calls into Rust)
src/*.svelte     the screens
src-tauri/src/   git.rs (everything done to the repository), lib.rs (the commands the screens call)
../src/schema/   the content rules, shared with the site
```
