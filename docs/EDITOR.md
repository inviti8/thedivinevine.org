# Owner editor app — design

Status: **Draft v2** (2026-12-18). Agreed in discussion; items marked **[OPEN]** still need a decision.

A small desktop app that lets the owner manage the shop's content without seeing files, markdown or git.
It is built for the Mac (her computer) and for Windows (where it is developed and tested).
She fills in forms; the app writes the files, commits them and pushes to her GitHub fork; the site
rebuilds. No part of it runs on the public site.

**Long-term goal**: the owner and her own Claude run the site with no help from the developer. The
app is therefore also the place where Claude gets the tools and the written direction to look after
the server (§8).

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
| Claude | A built-in MCP server in three tiers: content, routine upkeep and maintenance (§8), with a runbook. |
| Accounts | The owner holds every account (GitHub, Fly.io, Stripe, Forward Email, the domain). The developer has access only during the build. |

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
   finishes. The deploy is a GitHub Actions run on her fork (DESIGN.md §2 "Hosting"), so the app
   follows it with `gh run watch`.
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

Note: the `gh` sign-in covers her whole GitHub account, not only this repository. It asks for the
`workflow` permission as well, because a site update (§6) includes the publish workflow's file and
GitHub refuses such a push without it.

How it is built (`editor/src-tauri/src/github.rs`):

- **The GitHub tool** is downloaded from its latest release with the system's `curl`, checked against
  the release's published checksum, and unpacked into the app's `tools` folder.
- **Sign-in** runs `gh auth login --web`. The app reads the one-time code from it, shows the code, and
  opens `github.com/login/device` in the browser. The screen moves on when GitHub has the code.
- **Her copy** is made with `gh repo fork`. The app then tries to switch on the publish checks in the
  new copy; whether that worked shows in "Check setup".
- **Check setup** (the button at the top right) lists tools, sign-in, repository, whether she may
  publish, whether the publish checks and the live-site switch are on, whether the web host's key is
  present, and how the last publish went. It only reads.
- **After a save** the app asks GitHub every 15 seconds how the publish is going and says, in plain
  words, when the change is live, or which step stopped it.

**To try on a real account** (none of this has been run against GitHub):

1. Sign in from the app with a one-time code, through to "Signed in to GitHub as …". Note how many
   browser tabs open: the app opens the page itself, and `gh` is not expected to, but if it does there
   will be two.
2. "Make my own copy of the shop", including on an account that already has a repository named
   `thedivinevine.org` (GitHub then gives the copy another name; the app looks the copy up rather
   than assuming the name).
3. **Whether a new copy's publish checks really run.** The app switches Actions on through GitHub's
   settings API and "Check setup" reads the same setting. A new fork may still show a one-time
   "I understand my workflows, go ahead and enable them" button on its Actions tab, which no API is
   known to press. If so, "Check setup" would say "Switched on" for a copy that publishes nothing,
   and that line needs a better test (for example, whether the workflow has ever run).
4. Publish one change and watch the follower report it; then "Check setup".
5. All of it on a Mac, including the "Install Git" button on a Mac without Git.

For trying this without touching the sign-ins a computer already has, set `VINE_EDITOR_GH_CONFIG` to
an empty folder: `gh` keeps its sign-in there instead. `VINE_EDITOR_UPSTREAM` stands in for the
developer's repository when trying site updates in test mode.

## 6. Site software updates

Her fork owns the content; the developer keeps improving the code in `inviti8/thedivinevine.org`.

- The app checks whether the upstream repo has new commits and shows "A site update is available".
- **Update** merges upstream `main` into her `main` and pushes. Rules for the merge:
  - content paths (§4) always keep **her** version;
  - a conflict anywhere else stops the update, changes nothing, and tells her to contact the developer.
- After the handoff, upstream stops editing content files, so merges stay clean.
- Database changes apply themselves when the new version starts (DESIGN.md §2 "Hosting"). An update
  that needs a new secret says so in its notes, and the app asks her for the value before it installs.
- Once the developer has stepped away there may be no upstream updates at all. The site keeps
  running without them.

## 7. Hosting ownership

"Full ownership of her fork" means the live site must build from **her fork**.

- The site is hosted on Fly.io and deployed by a GitHub Actions workflow on every push to `main`.
  For her fork to be the live repo, Actions must be switched on in the fork (GitHub turns them off
  in forks by default) and the fork needs the Fly deploy token as a repository secret. Both are
  one-time setup by the developer.
- Because she is to run the site alone, **she owns every account**: GitHub, Fly.io, Stripe, Forward
  Email and the domain registrar. The developer is a member of each during the build and is removed
  at handoff (§11).

## 8. Claude as the site's operator (MCP server)

The app includes an MCP server so Claude's desktop app can do what the forms and buttons can. It is
the same binary started with a flag, and every tool goes through the same code as the app's own
screens. The owner does not know the jargon, so Claude is expected to do the diagnosing; the tools
and the runbook are what make that safe.

### Three tiers of tools

| Tier | What it covers | How it runs | Confirmation |
|---|---|---|---|
| **1. Content** | List, read, add and update products, categories and journal posts; in or out of stock; featured; shipping rates; consultation types and hours; undo last change | `git` and `gh` (§4) | Claude says what will change, then publishes |
| **2. Routine upkeep** | Is the site up; last publish status and its error; publish again; restart the site; go back to the previous version; back up the database now; install a site update (§6) | GitHub Actions workflows started with `gh`. The Fly token stays in the fork's secrets and never reaches her Mac. | A dialog in the app for restart and roll back |
| **3. Maintenance** | Read server logs; machine and disk status; replace a secret; restore the database from a backup; resize the machine or disk; renew the certificate | `flyctl`, with a token limited to this one app, kept in the keychain | A dialog in the app for every change; reads need none |

Tier 2 is a fixed list: each action is a workflow file in the repo, so nothing outside that list
can be done through it. Tier 3 is the part that can break the shop, so it carries the guard rails below.

### Guard rails

- **She confirms in the app, not in the chat.** A tool that changes the server makes the app show a
  dialog saying in plain words what will happen and what could go wrong. Claude reporting that she
  agreed is not enough.
- **Secrets never pass through Claude.** Tools report only a secret's name and whether it is set. To
  replace one, Claude asks the app to open a field; she pastes the value there.
- **A backup first.** Restore, resize and site updates take a database backup before they start.
- **Never offered, by anyone**: deleting the app, the disk, the repository or its history; anything
  to do with billing; turning off the checks that run before a deploy.
- **A record of everything.** Each action, by her or by Claude, is written to a log she can read in
  the app, with the time and the outcome. Content changes are also in git.
- **One thing at a time.** A second server action waits for the first to finish.

**Decided 2026-12-19: an ordinary Fly sign-in, not a limited token.** The app runs Fly's own tool with
the sign-in that tool keeps, the same way it uses `gh` for GitHub. It is her account on her own computer,
and what limits the damage is that the app only ever runs a fixed list of Fly commands, on the app named
in the shop's `fly.toml`.

**Built so far (the Connections screen, `src-tauri/src/fly.rs`):** installing Fly's tool, signing in,
listing which settings are set, and replacing one. Only seven named settings can be changed. A value is
handed to the tool through its input, never on its command line, and is never shown again, logged or
included in an error message. Every change is noted in `actions.log` in the app's folder. In test mode
the settings can be looked at but not changed, unless `VINE_EDITOR_FLY_APP` names a stand-in app;
`VINE_EDITOR_FLY_CONFIG` keeps a test sign-in apart from the computer's own.

Tried on Windows: the download of Fly's tool, and listing the real app's settings with a sign-in already
on the computer. **Not yet tried**: signing in to Fly from the app, replacing a setting, and anything on a Mac.

### The runbook

`docs/OPERATIONS.md` in this repo is the single written source for running the site. The MCP server
serves it to Claude, and the app shows it to her. It is written for Claude to act on:

- **House rules**: the wording rule on disease claims, that cautions are required, how prices and
  sizes are written, to confirm before publishing.
- **By symptom**, each with what to check, in order, and the fix: the site is down; a publish
  failed; checkout fails; an order was paid but no email arrived; emails bounce; the booking calendar
  is wrong; the disk is full; the certificate expired.
- **By task**: restore from a backup; replace a leaked key (Stripe, the mailbox password, the signing
  secret); install a site update; take the shop offline for a day.
- **Who to contact** when the runbook runs out: each provider's support, and what to tell them.

Every build milestone adds its entries, so the runbook grows with the site instead of being written
at the end.

### Outside the app

- **Code changes** are not an MCP tool. If the site's code needs fixing, Claude Code can work on her
  fork directly; the checks in the deploy workflow keep a broken change from going live.
- **Noticing problems**: an uptime check calls `/api/health` on a schedule and emails her when it
  fails. **[OPEN]** which service runs it.
- **Dependency updates**: automatic update pull requests on the fork, merged when the checks pass.
- **Orders**: she learns of orders by email today. A screen to look up an order and mark it shipped
  needs a way to read the database from the app. **[OPEN]** design this with tier 3.

### Connecting Claude

- A "Connect Claude" button registers the server with Claude's desktop app. **[OPEN]** the exact
  mechanism (config entry or an extension bundle) is to be verified when built.
- Needs a paid Claude plan with the desktop app on her Mac. **[OPEN]** whether she has one.

## 9. Building and installing

- **Build**: the Windows app is built and tested on the developer's machine. A Mac app can't be
  built on Windows, so a GitHub Actions workflow (`.github/workflows/editor.yml`) builds both: a
  `.dmg` on a Mac runner and an `.msi` on a Windows runner, attached to the run.
- **Windows installer is MSI**, not the NSIS `.exe`: unsigned NSIS installers built on GitHub are
  flagged as a virus by Windows (seen in the Inkternity and Keyternity repos).
- **Test mode**: with `VINE_EDITOR_REPO` set to a git address or folder, the app publishes there
  instead of to GitHub, so it can be exercised without touching the shop (`editor/README.md`).
- **Releases**: pushing a tag like `editor-v0.1.0` builds both installers and publishes them on the
  repository's Releases page, marked as a pre-release.
- **Unsigned install** (first versions): the Mac app is signed "ad hoc" (no developer certificate), so
  macOS blocks the first launch. The walkthrough is: open the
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
.github/workflows/      editor build; site deploy; upkeep actions (restart, backup, roll back)
docs/OPERATIONS.md      the runbook served to Claude (§8)
```

The site build only reads `src/`, `public/` and its config files, so `editor/` doesn't affect it.

## 11. Build order

1. **Shared schemas**: move them to `src/schema/`; the site keeps passing its checks. ✅ 2026-12-19
2. **Core**: git/gh runner with `check`, clone, sync, save, undo; tested against a local repository. ✅ 2026-12-19
3. **Products screen**: list, edit, add, photos. The first version she can use. ✅ 2026-12-19
   (verified on Windows against a practice repository; not yet run on a Mac)
4. **Remaining screens**: categories, journal, shipping, booking. ✅ 2026-12-19 (verified on Windows in
   test mode). Hand-built; a second pass will make sections data-driven, one description file per
   content folder, so a section can be added without a new app.
5. **First run and updates**: sign-in flow, fork creation, site-update merge, "Check setup", and
   following a publish until it is live. Written 2026-12-19. Tried on Windows: the site update (against
   practice repositories), the download of the GitHub tool, and the sign-in up to the point where
   GitHub shows the one-time code. **Not yet tried by anyone**: finishing a sign-in, making a fork,
   "Check setup" and the publish follower against a real repository, and all of it on a Mac.
6. **Build workflow** and the unsigned install walkthrough. (Workflow written 2026-12-19, not yet run.)
7. **MCP server, tier 1** (content) and the Claude connection; the runbook's house rules.
8. **Upkeep workflows and MCP tier 2**; the uptime check; the runbook's symptom entries.
9. **Maintenance mode and MCP tier 3**, behind the guard rails in §8. The Connections screen (the site's
   payment and email settings) was brought forward and written 2026-12-19; see §8 for what has been tried.
10. **Signing and notarization.**
11. **Handoff**: accounts moved to the owner, developer access removed, a rehearsal in which Claude
    restores the site from a backup using only the runbook.

## 12. Open questions

5. **Where the content checks run for Claude.** The form rules are TypeScript (shared with the site),
   but the MCP server is planned as the Rust binary. **Decided 2026-12-19: option A.** The options were:

   | | How | For | Against |
   |---|---|---|---|
   | **A** | The server passes each content tool to the running app, whose window runs the same form code. If the app isn't open, the server opens it. | One set of rules. Claude's changes take exactly the path a form save takes. The app has to be open anyway for the confirmation dialogs of tiers 2 and 3 and for the record of actions. | Needs a local channel between the two processes. The app must be running while Claude works. |
   | **B** | Write the rules a second time in Rust. | The server stands alone. | Two copies that will drift apart; every rule change is made twice. This is what §3 "Validation" set out to avoid. |
   | **C** | Run the shared rules inside the Rust binary with an embedded JavaScript engine. | One set of rules; the server stands alone. | A new, sizeable dependency, and it is unproven that the schema library runs correctly in such an engine. |
   | **D** | Write the MCP server in TypeScript and ship it as a Claude desktop extension, if those turn out to bring their own Node. | One set of rules, no second copy. | Depends on the unanswered question in §8 "Connecting Claude". Server actions would still need the app for their dialogs, so there would be two programs to keep in step. |
   | **E** | No check before saving; the publish checks reject bad content. | Nothing to build. | Claude learns of a mistake minutes later, from a failed publish, and the bad change is already in the shop's history. |

   **A was chosen.** It is the only option where "every tool goes through the same code as the
   app's own screens" (§8) stays literally true, and its one real cost, that the app must be open, is
   already required by the guard rails. E remains as the backstop it already is.

1. What an app-limited Fly token allows (§8).
2. Her GitHub account name, and whether the existing fork is the one to keep.
3. Whether she has a paid Claude plan (§8).
4. Why she can't save files today. The app avoids her clone, but a disk permission problem could
   affect the app's own folder too. Worth one screenshot of the error.
