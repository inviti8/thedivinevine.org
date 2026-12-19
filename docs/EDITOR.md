# Owner editor app — design

Status: **Draft v1** (2026-12-18). Agreed in discussion; items marked **[OPEN]** still need a decision.

A small Mac app that lets the owner manage the shop's content without seeing files, markdown or git.
She fills in forms; the app writes the files, commits them and pushes to her GitHub fork; the site
rebuilds. No part of it runs on the public site.

## 1. Why an app and not an admin page

- **Security**: the public site has no admin login to attack. The only credential is her GitHub sign-in,
  kept in the Mac keychain.
- **No bloat**: nothing is added to the site's pages or its server code.
- **Her machine is the limit**: editing only works on the Mac where the app is installed. Accepted.

## 2. Decisions

| Decision | Choice |
|---|---|
| Who owns the live repo | The owner's **fork**. She has full ownership; nobody signs off on her changes. |
| When changes go live | **Immediately** on save. No drafts branch, no review step. |
| Technology | **Tauri** (Rust core) with a **Svelte** interface. |
| Git | The app drives `git` and `gh` as outside tools, the way Inkternity's web publish does (`infinipaint/docs/design/WEB_EXPORT.md` §3.9). It does not call GitHub's API itself. |
| Where the code lives | This repo, in `editor/`, with its own `package.json`. |
| Signing | Unsigned at first, installed with a walkthrough (§9). Signed and notarized later with the existing Apple Developer ID. |
| Claude | A built-in MCP server with content-only tools (§8). No infrastructure access. |

## 3. What she can edit

| Screen | Files | Notes |
|---|---|---|
| Products | `src/content/products/*.mdx` | Add, edit, hide (`inStock`), feature, delete. |
| Categories | `src/content/categories/*.mdx` | Name, description, order. |
| Journal | `src/content/journal/*.mdx` | Title, excerpt, date, draft switch, body. |
| Shipping | `src/data/shop.json` | Rates, free-shipping amount, quantity cap. |
| Booking | `src/data/booking.json` | Consultation types, prices, lengths, weekly hours, meeting link. |
| Photos | `public/images/products/` | Picked from the Mac; resized and converted by the app. |

Not editable in the app: page layouts, colours, legal pages, code. Those stay with the developer.

### Forms

- One field per frontmatter value. Lists (ingredients, cautions, tags) are add/remove rows.
- The description is a plain text box with bold and italic buttons. It is saved as paragraphs,
  `**bold**` and `*italic*` only.
- The file name (and so the page address) is made from the product name when it is created, and
  never changes afterwards, so links don't break.
- A file that contains anything the forms can't represent (imports, components, raw HTML) opens
  read-only with a note to ask the developer. The app never rewrites what it doesn't understand.

### Validation

The app can't run the site build (no Node on her Mac), so the forms must enforce the same rules the
build does.

- Move the schemas out of `src/content.config.ts` and `src/lib/site-config.ts` into plain modules
  (`src/schema/`) that both the site and the editor import. One definition, two users.
- Errors are shown on the field in plain words ("Add at least one caution"), never as schema messages.
- **Wording check**: product text is scanned for disease claims ("cures", "treats", "prevents" and
  similar) and warns before saving. A warning, not a block.

## 4. How saving works

The app keeps its own clone in its data folder (`~/Library/Application Support/…`). She never opens
it, and it is separate from any clone she made by hand.

1. **On launch and before each edit**: `git fetch`, then reset the clone to her fork's `main`.
   The clone never holds unpublished work between sessions.
2. **On save**: write the files, commit only content paths (`src/content`, `src/data`,
   `public/images`) with a plain message ("Update Evening Calm Tea"), then push.
3. **If the push is refused** (the fork moved): fetch, reset, re-apply the form's values to the fresh
   files, commit and push again. She sees "Saving…", never a git message.
4. **After the push**: show "Publishing — live in about two minutes", then confirm once the deploy
   finishes. **[OPEN]** how to read deploy status: Cloudflare Pages reports to GitHub on each commit,
   which `gh` can read; to be verified.
5. **Undo**: "Undo last change" reverts the most recent commit made by the app and pushes.

If a deploy fails, the app says so and offers the undo. A failed deploy leaves the previous version
of the site live.

## 5. First run

1. **Tools.** Use `git` and `gh` from the system when present. Otherwise download `gh` from its
   GitHub release into the app's data folder. A Mac without git shows the system's one-step
   install prompt.
2. **Sign in.** `gh auth login --web`: the app shows the one-time code and opens GitHub in the
   browser. `gh` stores the sign-in in the keychain; later launches don't ask.
3. **Repository.** Find her fork of `inviti8/thedivinevine.org`. If there is none, create it with
   `gh repo fork`. Clone it into the app's data folder.
4. **Check.** A "Check setup" screen reports tools, sign-in, repository and last deploy, and changes
   nothing. This is what the developer asks her to read out over the phone.

Note: the `gh` sign-in covers her whole GitHub account, not only this repository.

## 6. Site software updates

Her fork owns the content; the developer keeps improving the code in `inviti8/thedivinevine.org`.

- The app checks whether the upstream repo has new commits and shows "A site update is available".
- **Update** merges upstream `main` into her `main` and pushes. Rules for the merge:
  - content paths (§4) always keep **her** version;
  - a conflict anywhere else stops the update, changes nothing, and tells her to contact the developer.
- After the handoff, upstream stops editing content files, so merges stay clean.
- Updates that need more than code (a database migration, a new secret) are still done by the
  developer. The update notes say so, and the app shows them before she confirms.

## 7. Hosting ownership

"Full ownership of her fork" means the live site must build from **her fork**.

- **[OPEN]** Which accounts own Cloudflare (Pages and D1), Stripe and Forward Email: hers, or the
  developer's with her fork connected? This decides who can do the upkeep in §6.
- Whoever owns Cloudflare connects the Pages project to her fork once, at launch.

## 8. Claude (MCP server)

The app includes an MCP server so Claude's desktop app can make the same changes the forms can.
It is the same binary started with a flag, and uses the same save path as §4.

- **Tools**: list products; read one; add; update fields; mark in or out of stock; feature;
  add a journal post; change a shipping rate; change consultation hours; undo last change.
- **Not offered**: anything touching code, Cloudflare, Stripe, email settings or credentials.
  Server upkeep stays with the developer.
- **Runbook**: the server's instructions carry the house rules: the wording rule on disease claims,
  that cautions are required, how prices and sizes are written, and to confirm before publishing.
- **Connecting**: a "Connect Claude" button registers the server with Claude's desktop app.
  **[OPEN]** the exact mechanism (config entry or an extension bundle) is to be verified when built.
- Needs a paid Claude plan with the desktop app on her Mac. **[OPEN]** whether she has one.

## 9. Building and installing

- **Build**: a Mac app can't be built on the developer's Windows machine. A GitHub Actions workflow
  on the upstream repo builds it on a Mac runner and attaches it to a release.
- **Unsigned install** (first versions): macOS blocks the first launch. The walkthrough is: open the
  app once and dismiss the warning, then System Settings → Privacy & Security → "Open Anyway", and
  confirm with her password. This is needed once per version installed.
- **Signed install** (later): add the Apple Developer ID certificate and notarization credentials as
  Actions secrets; the same workflow then produces an app that opens without the override.
- **App updates**: the app checks the upstream repo's releases and offers the new version.
  Automatic install comes with signing; before that it links to the download.

## 10. Layout

```
editor/
  package.json          Svelte + Tauri front end
  src/                  screens and forms
  src-tauri/            Rust core: git/gh runner, file read/write, MCP server
src/schema/             shared content and config schemas (site + editor)
.github/workflows/      editor build
```

The site build only reads `src/`, `public/` and its config files, so `editor/` doesn't affect it.

## 11. Build order

1. **Shared schemas**: move them to `src/schema/`; the site keeps passing its checks.
2. **Core**: git/gh runner with `check`, clone, sync, save, undo; tested against a local repository.
3. **Products screen**: list, edit, add, photos. The first version she can use.
4. **Remaining screens**: categories, journal, shipping, booking.
5. **First run and updates**: sign-in flow, fork creation, site-update merge.
6. **Build workflow** and the unsigned install walkthrough.
7. **MCP server** and the Claude connection.
8. **Signing and notarization.**

## 12. Open questions

1. Account ownership for Cloudflare, Stripe and Forward Email (§7).
2. Her GitHub account name, and whether the existing fork is the one to keep.
3. Whether she has a paid Claude plan (§8).
4. Why she can't save files today. The app avoids her clone, but a disk permission problem could
   affect the app's own folder too. Worth one screenshot of the error.
