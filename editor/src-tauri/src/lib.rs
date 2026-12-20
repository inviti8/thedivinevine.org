//! The window's side of the app: each command below is something a screen can
//! ask for. The work on the repository itself is in git.rs.

mod fly;
mod git;
mod github;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use git::{Change, FileEntry, Repo, SaveResult, UpdateInfo};
use github::{CheckLine, Deploy, SignIn};

/// The developer's repository, which the owner's fork is made from.
const UPSTREAM: &str = "inviti8/thedivinevine.org";
const REPO_NAME: &str = "thedivinevine.org";

/// For development and testing only: any git address or local folder, used
/// instead of a GitHub repository so nothing is pushed to the real site.
const DEV_REPO_VAR: &str = "VINE_EDITOR_REPO";

/// For development and testing only: stands in for the developer's repository
/// when trying out site updates.
const DEV_UPSTREAM_VAR: &str = "VINE_EDITOR_UPSTREAM";

/// For development and testing only: a stand-in Fly app, so replacing a setting
/// can be tried without touching the real shop. Without it, test mode can look
/// at the shop's settings but not change them.
const DEV_FLY_APP_VAR: &str = "VINE_EDITOR_FLY_APP";

/// The Fly sign-in that is waiting to be approved in the browser, if any.
struct PendingFlySignIn(Mutex<Option<fly::SignIn>>);

/// One repository action at a time (docs/EDITOR.md §8).
struct Busy(Mutex<()>);

/// The sign-in that is waiting for its code to be entered on GitHub, if any.
struct PendingSignIn(Mutex<Option<SignIn>>);

#[derive(Default, Serialize, Deserialize)]
struct Settings {
    /// "owner/name" on GitHub.
    repo: Option<String>,
    /// The GitHub user name the commits are made under.
    login: Option<String>,
    /// The address the app's copy was downloaded from. If the app is later
    /// pointed somewhere else, the copy is no longer used.
    source: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    git: Option<String>,
    gh: Option<String>,
    /// The signed-in GitHub user, when gh is installed and signed in.
    login: Option<String>,
    repo: Option<String>,
    /// True when the repository is a local test one (VINE_EDITOR_REPO).
    test_repo: bool,
    cloned: bool,
    data_dir: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Candidate {
    repo: String,
    can_publish: bool,
    is_fork: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LastChange {
    description: String,
    can_undo: bool,
}

type CmdResult<T> = Result<T, String>;

fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn data_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    let dir = app.path().app_data_dir().map_err(text)?;
    fs::create_dir_all(&dir).map_err(text)?;
    Ok(dir)
}

fn tool(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let extra = data_dir(app).map(|d| vec![d.join("tools")]).unwrap_or_default();
    git::find_tool(name, &extra)
}

fn load_settings(dir: &Path) -> Settings {
    fs::read_to_string(dir.join("settings.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_settings(dir: &Path, settings: &Settings) -> CmdResult<()> {
    let json = serde_json::to_string_pretty(settings).map_err(text)?;
    fs::write(dir.join("settings.json"), json).map_err(text)
}

/// Where the app's copy should come from right now, if that is decided.
fn target(settings: &Settings) -> Option<String> {
    dev_repo().or_else(|| settings.repo.as_ref().map(|r| format!("https://github.com/{r}.git")))
}

fn has_clone(dir: &Path, settings: &Settings) -> bool {
    dir.join("site").join(".git").exists() && settings.source.is_some() && settings.source == target(settings)
}

fn dev_repo() -> Option<String> {
    std::env::var(DEV_REPO_VAR).ok().filter(|v| !v.trim().is_empty())
}

/// Where site updates come from, or None when this copy is the developer's own
/// repository (or a practice one) and so has nothing to update from.
fn upstream_url(app: &AppHandle) -> CmdResult<Option<String>> {
    if let Some(url) = std::env::var(DEV_UPSTREAM_VAR).ok().filter(|v| !v.trim().is_empty()) {
        return Ok(Some(url));
    }
    if dev_repo().is_some() {
        return Ok(None);
    }
    let settings = load_settings(&data_dir(app)?);
    Ok(match settings.repo {
        Some(repo) if !repo.eq_ignore_ascii_case(UPSTREAM) => Some(format!("https://github.com/{UPSTREAM}.git")),
        _ => None,
    })
}

fn version(program: &Path) -> Option<String> {
    let mut c = git::command(program);
    c.arg("--version");
    git::run(c).ok().and_then(|out| out.lines().next().map(String::from))
}

fn gh_out(gh: &Path, args: &[&str]) -> git::Result<String> {
    github::gh(gh, args)
}

fn gh_login(gh: &Path) -> Option<String> {
    gh_out(gh, &["api", "user", "--jq", ".login"]).ok().filter(|s| !s.is_empty())
}

fn valid_slug(repo: &str) -> bool {
    let ok = |part: &str| {
        !part.is_empty()
            && !part.starts_with('.')
            && part.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    matches!(repo.split('/').collect::<Vec<_>>()[..], [owner, name] if ok(owner) && ok(name))
}

/// The app's clone, ready to use, or a plain-words reason why it isn't.
fn open_repo(app: &AppHandle) -> CmdResult<Repo> {
    let dir = data_dir(app)?;
    let settings = load_settings(&dir);
    let git = tool(app, "git").ok_or("Git is not installed on this computer.")?;
    let testing = dev_repo().is_some();
    let author = match (&settings.login, testing) {
        (Some(login), false) => (login.clone(), format!("{login}@users.noreply.github.com")),
        _ => ("Shop editor".to_string(), "editor@localhost".to_string()),
    };
    let repo = Repo {
        dir: dir.join("site"),
        git,
        gh: if testing { None } else { tool(app, "gh") },
        author,
    };
    if !has_clone(&dir, &settings) {
        return Err("The shop's files have not been downloaded yet.".into());
    }
    Ok(repo)
}

/// What is installed, who is signed in and which repository is connected.
/// Changes nothing; this is the "Check setup" screen.
#[tauri::command(async)]
fn status(app: AppHandle) -> CmdResult<Status> {
    let dir = data_dir(&app)?;
    let settings = load_settings(&dir);
    let gh = tool(&app, "gh");
    let dev = dev_repo();
    Ok(Status {
        cloned: has_clone(&dir, &settings),
        git: tool(&app, "git").and_then(|p| version(&p)),
        gh: gh.as_deref().and_then(version),
        login: gh.as_deref().and_then(gh_login),
        test_repo: dev.is_some(),
        repo: dev.or(settings.repo),
        data_dir: dir.to_string_lossy().into_owned(),
    })
}

/// The repositories this person could run the shop from: their own fork first,
/// then the developer's repository if they are allowed to publish to it.
#[tauri::command(async)]
fn candidates(app: AppHandle) -> CmdResult<Vec<Candidate>> {
    let gh = tool(&app, "gh").ok_or("The GitHub tool (gh) is not installed.")?;
    let login = gh_login(&gh).ok_or("Not signed in to GitHub yet.")?;
    let mut found = Vec::new();
    let own = github::find_fork(&gh, UPSTREAM, &login).unwrap_or_else(|| format!("{login}/{REPO_NAME}"));
    for repo in [own, UPSTREAM.to_string()] {
        if found.iter().any(|c: &Candidate| c.repo.eq_ignore_ascii_case(&repo)) {
            continue;
        }
        let Ok(json) = gh_out(&gh, &["repo", "view", &repo, "--json", "nameWithOwner,viewerPermission,isFork"]) else {
            continue;
        };
        let Ok(info) = serde_json::from_str::<serde_json::Value>(&json) else { continue };
        let permission = info["viewerPermission"].as_str().unwrap_or("");
        found.push(Candidate {
            repo: info["nameWithOwner"].as_str().unwrap_or(&repo).to_string(),
            can_publish: matches!(permission, "ADMIN" | "MAINTAIN" | "WRITE"),
            is_fork: info["isFork"].as_bool().unwrap_or(false),
        });
    }
    Ok(found)
}

/// Connects the app to a repository ("owner/name") and downloads it. With the
/// test variable set, the test repository is used whatever is passed.
#[tauri::command(async)]
fn connect(app: AppHandle, busy: State<Busy>, repo: String) -> CmdResult<Status> {
    {
        let _one = busy.0.lock().map_err(text)?;
        let dir = data_dir(&app)?;
        let git = tool(&app, "git").ok_or("Git is not installed on this computer.")?;
        let gh = tool(&app, "gh");
        let mut settings = load_settings(&dir);

        let (url, gh_for_clone) = match dev_repo() {
            Some(url) => (url, None),
            None => {
                if !valid_slug(&repo) {
                    return Err(format!("\"{repo}\" is not a repository name. It should look like name/{REPO_NAME}."));
                }
                let gh = gh.ok_or("The GitHub tool (gh) is not installed.")?;
                settings.login = Some(gh_login(&gh).ok_or("Not signed in to GitHub yet.")?);
                settings.repo = Some(repo.clone());
                (format!("https://github.com/{repo}.git"), Some(gh))
            }
        };

        // The app's own copy only: it holds no unpublished work, so replacing it is safe.
        let site = dir.join("site");
        if site.exists() {
            fs::remove_dir_all(&site).map_err(text)?;
        }
        Repo::clone(&git, gh_for_clone.as_deref(), &url, &site)
            .map_err(|e| format!("The shop's files could not be downloaded. {e}"))?;
        settings.source = Some(url);
        save_settings(&dir, &settings)?;
    }
    status(app)
}

/// Downloads the GitHub tool into the app's own folder (docs/EDITOR.md §5).
#[tauri::command(async)]
fn install_gh(app: AppHandle, busy: State<Busy>) -> CmdResult<Status> {
    {
        let _one = busy.0.lock().map_err(text)?;
        let tools = data_dir(&app)?.join("tools");
        fs::create_dir_all(&tools).map_err(text)?;
        github::install_gh(&tools).map_err(text)?;
    }
    status(app)
}

/// On a Mac without Git, asks macOS to show its own "install the developer tools" window.
#[tauri::command(async)]
fn install_git() -> CmdResult<()> {
    if !cfg!(target_os = "macos") {
        return Err("Install Git from git-scm.com, then press “Check again”.".into());
    }
    let mut c = git::command(Path::new("/usr/bin/xcode-select"));
    c.arg("--install");
    git::run(c).map(|_| ()).map_err(|e| format!("macOS could not start the install. {e}"))
}

/// Starts signing in to GitHub: returns the one-time code to type on GitHub's
/// page, and opens that page in the browser.
#[tauri::command(async)]
fn sign_in_start(app: AppHandle, pending: State<PendingSignIn>) -> CmdResult<String> {
    let gh = tool(&app, "gh").ok_or("The GitHub tool (gh) is not installed.")?;
    // Dropping a waiting sign-in ends its gh process.
    pending.0.lock().map_err(text)?.take();
    let test_config = std::env::var_os(git::GH_CONFIG_VAR).is_some_and(|v| !v.is_empty());
    let (sign_in, code) = SignIn::start(&gh, test_config).map_err(text)?;
    *pending.0.lock().map_err(text)? = Some(sign_in);
    // If the browser can't be opened the screen still shows the address to go to.
    let _ = github::open_device_page();
    Ok(code)
}

/// Waits until the code has been entered on GitHub (or the wait is cancelled).
#[tauri::command(async)]
fn sign_in_finish(app: AppHandle, pending: State<PendingSignIn>) -> CmdResult<Status> {
    loop {
        {
            let mut slot = pending.0.lock().map_err(text)?;
            let Some(sign_in) = slot.as_mut() else { return Err("The sign-in was cancelled.".into()) };
            match sign_in.poll() {
                Ok(None) => {}
                Ok(Some(())) => {
                    slot.take();
                    break;
                }
                Err(e) => {
                    slot.take();
                    return Err(e.to_string());
                }
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(700));
    }
    status(app)
}

#[tauri::command(async)]
fn sign_in_cancel(pending: State<PendingSignIn>) -> CmdResult<()> {
    pending.0.lock().map_err(text)?.take();
    Ok(())
}

/// Makes the signed-in person's own copy of the shop on GitHub. Returns its name.
#[tauri::command(async)]
fn create_fork(app: AppHandle, busy: State<Busy>) -> CmdResult<String> {
    let _one = busy.0.lock().map_err(text)?;
    let gh = tool(&app, "gh").ok_or("The GitHub tool (gh) is not installed.")?;
    let login = gh_login(&gh).ok_or("Not signed in to GitHub yet.")?;
    github::create_fork(&gh, UPSTREAM, &login).map_err(text)
}

/// The "Check setup" report: everything about this computer's and the
/// repository's setup, in plain words. Changes nothing.
#[tauri::command(async)]
fn check_setup(app: AppHandle) -> CmdResult<Vec<CheckLine>> {
    let now = status(app.clone())?;
    let line = |label: &str, ok: Option<bool>, detail: String| CheckLine { label: label.into(), ok, detail };
    let mut out = vec![line("Git", Some(now.git.is_some()), now.git.clone().unwrap_or_else(|| "Not installed.".into()))];
    if now.test_repo {
        out.push(line("Test mode", Some(true), format!("Publishing to a practice repository: {}", now.repo.clone().unwrap_or_default())));
        out.push(line("Shop's files", Some(now.cloned), if now.cloned { "Downloaded.".into() } else { "Not downloaded yet.".into() }));
        return Ok(out);
    }
    out.push(line("GitHub tool", Some(now.gh.is_some()), now.gh.clone().unwrap_or_else(|| "Not installed.".into())));
    out.push(line(
        "GitHub sign-in",
        Some(now.login.is_some()),
        now.login.as_ref().map(|l| format!("Signed in as {l}.")).unwrap_or_else(|| "Not signed in.".into()),
    ));
    match (tool(&app, "gh"), &now.login, &now.repo) {
        (Some(gh), Some(login), Some(repo)) => {
            out.push(line("Shop's files", Some(now.cloned), if now.cloned { "Downloaded.".into() } else { "Not downloaded yet.".into() }));
            out.extend(github::repo_report(&gh, repo, login));
        }
        (_, _, None) => out.push(line("Shop repository", Some(false), "Not chosen yet.".into())),
        _ => {}
    }
    out.push(line("App's folder", None, now.data_dir));
    Ok(out)
}

/// Where the publish of one change has got to. None in test mode, where nothing is deployed.
#[tauri::command(async)]
fn deploy_status(app: AppHandle, commit: String) -> CmdResult<Option<Deploy>> {
    if dev_repo().is_some() {
        return Ok(None);
    }
    if commit.len() != 40 || !commit.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("That is not a change's id.".into());
    }
    let gh = tool(&app, "gh").ok_or("The GitHub tool (gh) is not installed.")?;
    let repo = load_settings(&data_dir(&app)?).repo.ok_or("No shop repository is connected.")?;
    github::deploy_status(&gh, &repo, &commit).map(Some).map_err(text)
}

/// Brings the app's copy up to date with what is published.
#[tauri::command(async)]
fn sync(app: AppHandle, busy: State<Busy>) -> CmdResult<String> {
    let _one = busy.0.lock().map_err(text)?;
    open_repo(&app)?.sync().map_err(|e| format!("Could not reach the shop's files. {e}"))
}

#[tauri::command(async)]
fn list_files(app: AppHandle, dir: String) -> CmdResult<Vec<FileEntry>> {
    open_repo(&app)?.list(&dir).map_err(text)
}

#[tauri::command(async)]
fn list_images(app: AppHandle) -> CmdResult<Vec<String>> {
    git::list_images(&open_repo(&app)?).map_err(text)
}

#[tauri::command(async)]
fn read_image(app: AppHandle, path: String) -> CmdResult<String> {
    open_repo(&app)?.read_base64(&path).map_err(text)
}

/// Writes the files, and publishes them with `message` as the description.
#[tauri::command(async)]
fn save(app: AppHandle, busy: State<Busy>, changes: Vec<Change>, message: String) -> CmdResult<SaveResult> {
    let _one = busy.0.lock().map_err(text)?;
    let message = message.lines().next().unwrap_or("").trim().to_string();
    if message.is_empty() {
        return Err("A change needs a description.".into());
    }
    open_repo(&app)?.save(&changes, &message).map_err(text)
}

#[tauri::command(async)]
fn undo(app: AppHandle, busy: State<Busy>) -> CmdResult<String> {
    let _one = busy.0.lock().map_err(text)?;
    open_repo(&app)?.undo().map_err(text)
}

/// Whether the developer has published improvements to the site that this shop
/// doesn't have yet. None when there is nowhere to get updates from.
#[tauri::command(async)]
fn update_check(app: AppHandle, busy: State<Busy>) -> CmdResult<Option<UpdateInfo>> {
    let Some(upstream) = upstream_url(&app)? else { return Ok(None) };
    let _one = busy.0.lock().map_err(text)?;
    open_repo(&app)?.update_check(&upstream).map(Some).map_err(text)
}

/// Installs the waiting site update and publishes it.
#[tauri::command(async)]
fn update_install(app: AppHandle, busy: State<Busy>) -> CmdResult<UpdateInfo> {
    let upstream = upstream_url(&app)?.ok_or("This copy of the shop has nowhere to get updates from.")?;
    let _one = busy.0.lock().map_err(text)?;
    open_repo(&app)?.update(&upstream).map_err(text)
}

#[tauri::command(async)]
fn last_change(app: AppHandle) -> CmdResult<LastChange> {
    let (description, can_undo) = open_repo(&app)?.last_change().map_err(text)?;
    Ok(LastChange { description, can_undo })
}

// ── Connections: the settings the running site needs (fly.rs) ───────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Hosting {
    /// Fly's tool and its version, when it is on this computer.
    tool: Option<String>,
    /// The Fly account that is signed in.
    account: Option<String>,
    /// The shop's app on Fly.
    app: Option<String>,
    site: Option<String>,
    /// True when settings can be looked at but not changed (test mode).
    read_only: bool,
    /// Why the shop's app could not be worked out, if it couldn't.
    problem: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Replaced {
    /// Whether the site answered its health check afterwards; None when that couldn't be asked.
    healthy: Option<bool>,
}

fn fly_tool(app: &AppHandle) -> Option<PathBuf> {
    data_dir(app).ok().and_then(|d| fly::find(&d.join("tools")))
}

/// Which app to act on and whether it may be changed. A stand-in app named for
/// testing replaces the shop's and may be changed; otherwise the shop's own app
/// is used, and test mode may only look at it.
fn choose_target(shop: Option<fly::Site>, stand_in: Option<String>, test_mode: bool) -> Option<(fly::Site, bool)> {
    match stand_in.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(app) => Some((fly::Site { app, url: None }, true)),
        None => shop.map(|site| (site, !test_mode)),
    }
}

/// The shop's app on Fly, and whether this run may change it.
fn hosting_target(app: &AppHandle) -> CmdResult<(fly::Site, bool)> {
    let stand_in = std::env::var(DEV_FLY_APP_VAR).ok();
    let shop = fly::site_of(&data_dir(app)?.join("site"));
    let problem = shop.as_ref().err().map(text);
    choose_target(shop.ok(), stand_in, dev_repo().is_some()).ok_or_else(|| problem.unwrap_or_else(|| "The shop's server could not be worked out.".into()))
}

/// "2026-12-20 01:59:07Z" for a number of seconds since 1970.
fn stamp(secs: u64) -> String {
    let (days, rest) = (secs / 86_400, secs % 86_400);
    // Days since 1970 to a calendar date (Howard Hinnant's civil_from_days).
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}Z", rest / 3_600, rest % 3_600 / 60, rest % 60)
}

/// Adds a line to the record of what was done to the server (docs/EDITOR.md §8
/// "A record of everything"). Names and outcomes only; never a value.
fn record(app: &AppHandle, line: &str) {
    use std::io::Write;
    let Ok(dir) = data_dir(app) else { return };
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(dir.join("actions.log")) {
        let _ = writeln!(file, "{}  {line}", stamp(now));
    }
}

/// What is needed before the site's settings can be looked at: Fly's tool, a sign-in, and the shop's app.
#[tauri::command(async)]
fn hosting_status(app: AppHandle) -> CmdResult<Hosting> {
    let tool = fly_tool(&app);
    let target = hosting_target(&app);
    Ok(Hosting {
        account: tool.as_deref().and_then(fly::account),
        tool: tool.as_deref().and_then(fly::version),
        app: target.as_ref().ok().map(|(site, _)| site.app.clone()),
        site: target.as_ref().ok().and_then(|(site, _)| site.url.clone()),
        read_only: target.as_ref().map(|(_, writable)| !writable).unwrap_or(true),
        problem: target.err(),
    })
}

/// Downloads Fly's tool into the app's own folder.
#[tauri::command(async)]
fn fly_install(app: AppHandle, busy: State<Busy>) -> CmdResult<Hosting> {
    {
        let _one = busy.0.lock().map_err(text)?;
        let tools = data_dir(&app)?.join("tools");
        fs::create_dir_all(&tools).map_err(text)?;
        fly::install(&tools).map_err(text)?;
    }
    hosting_status(app)
}

/// Starts signing in to Fly. Fly's tool opens its own page in the browser.
#[tauri::command(async)]
fn fly_sign_in_start(app: AppHandle, pending: State<PendingFlySignIn>) -> CmdResult<()> {
    let tool = fly_tool(&app).ok_or("Fly's tool is not installed.")?;
    pending.0.lock().map_err(text)?.take();
    *pending.0.lock().map_err(text)? = Some(fly::SignIn::start(&tool).map_err(text)?);
    Ok(())
}

/// The sign-in page's address, for opening by hand if the browser didn't open. None if the tool hasn't printed one.
#[tauri::command(async)]
fn fly_sign_in_address(pending: State<PendingFlySignIn>) -> CmdResult<Option<String>> {
    Ok(pending.0.lock().map_err(text)?.as_ref().and_then(fly::SignIn::url))
}

/// Waits until the sign-in has been approved in the browser (or the wait is cancelled).
#[tauri::command(async)]
fn fly_sign_in_finish(app: AppHandle, pending: State<PendingFlySignIn>) -> CmdResult<Hosting> {
    loop {
        {
            let mut slot = pending.0.lock().map_err(text)?;
            let Some(sign_in) = slot.as_mut() else { return Err("The sign-in was cancelled.".into()) };
            match sign_in.poll() {
                Ok(None) => {}
                Ok(Some(())) => {
                    slot.take();
                    break;
                }
                Err(e) => {
                    slot.take();
                    return Err(e.to_string());
                }
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(700));
    }
    record(&app, "Signed in to Fly");
    hosting_status(app)
}

#[tauri::command(async)]
fn fly_sign_in_cancel(pending: State<PendingFlySignIn>) -> CmdResult<()> {
    pending.0.lock().map_err(text)?.take();
    Ok(())
}

/// Which of the site's settings are set, and when each last changed. Never their values.
#[tauri::command(async)]
fn settings_list(app: AppHandle) -> CmdResult<Vec<fly::Setting>> {
    let tool = fly_tool(&app).ok_or("Fly's tool is not installed.")?;
    let (site, _) = hosting_target(&app)?;
    fly::settings(&tool, &site.app).map_err(text)
}

/// Replaces one of the site's settings, waits for the site to restart with it,
/// and reports whether the site came back.
#[tauri::command(async)]
fn setting_replace(app: AppHandle, busy: State<Busy>, name: String, value: String) -> CmdResult<Replaced> {
    let _one = busy.0.lock().map_err(text)?;
    let tool = fly_tool(&app).ok_or("Fly's tool is not installed.")?;
    let (site, writable) = hosting_target(&app)?;
    if !writable {
        return Err("Test mode doesn't change the live site's settings.".into());
    }
    if let Err(e) = fly::set(&tool, &site.app, &name, &value) {
        record(&app, &format!("Replacing {name} on {} failed: {e}", site.app));
        return Err(format!("The setting was not changed. {e}"));
    }
    let healthy = site.url.as_deref().and_then(|url| fly::healthy(url, 18));
    record(
        &app,
        &format!("Replaced {name} on {}; the site {}", site.app, match healthy {
            Some(true) => "came back up",
            Some(false) => "did NOT answer its health check afterwards",
            None => "was not checked afterwards",
        }),
    );
    Ok(Replaced { healthy })
}

pub fn run() {
    tauri::Builder::default()
        .manage(Busy(Mutex::new(())))
        .manage(PendingSignIn(Mutex::new(None)))
        .manage(PendingFlySignIn(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            status, candidates, connect, sync, list_files, list_images, read_image, save, undo, last_change,
            update_check, update_install,
            install_gh, install_git, sign_in_start, sign_in_finish, sign_in_cancel, create_fork, check_setup, deploy_status,
            hosting_status, fly_install, fly_sign_in_start, fly_sign_in_address, fly_sign_in_finish, fly_sign_in_cancel,
            settings_list, setting_replace
        ])
        .build(tauri::generate_context!())
        .expect("the editor could not start")
        .run(|app, event| {
            // Closing the app while GitHub is waiting for a code: end that gh process too.
            if let tauri::RunEvent::Exit = event {
                if let Ok(mut waiting) = app.state::<PendingSignIn>().0.lock() {
                    waiting.take();
                }
                if let Ok(mut waiting) = app.state::<PendingFlySignIn>().0.lock() {
                    waiting.take();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{choose_target, stamp};
    use crate::fly::Site;

    #[test]
    fn test_mode_can_look_at_the_shops_settings_but_not_change_them() {
        let shop = || Some(Site { app: "thedivinevine".into(), url: Some("https://example.org".into()) });
        assert_eq!(choose_target(shop(), None, false), Some((shop().unwrap(), true)));
        assert_eq!(choose_target(shop(), None, true), Some((shop().unwrap(), false)));
        assert_eq!(choose_target(shop(), Some("  ".into()), true), Some((shop().unwrap(), false)));
        // A stand-in app replaces the shop's, so trying a change never reaches the real one.
        assert_eq!(choose_target(shop(), Some("practice-app".into()), true), Some((Site { app: "practice-app".into(), url: None }, true)));
        assert_eq!(choose_target(None, None, false), None);
    }

    #[test]
    fn writes_times_as_dates() {
        assert_eq!(stamp(0), "1970-01-01 00:00:00Z");
        assert_eq!(stamp(1_709_164_800), "2024-02-29 00:00:00Z");
        assert_eq!(stamp(1_797_731_947), "2026-12-20 01:59:07Z");
    }
}
