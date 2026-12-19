//! The window's side of the app: each command below is something a screen can
//! ask for. The work on the repository itself is in git.rs.

mod git;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use git::{Change, FileEntry, Repo, SaveResult};

/// The developer's repository, which the owner's fork is made from.
const UPSTREAM: &str = "inviti8/thedivinevine.org";
const REPO_NAME: &str = "thedivinevine.org";

/// For development and testing only: any git address or local folder, used
/// instead of a GitHub repository so nothing is pushed to the real site.
const DEV_REPO_VAR: &str = "VINE_EDITOR_REPO";

/// One repository action at a time (docs/EDITOR.md §8).
struct Busy(Mutex<()>);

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

fn version(program: &Path) -> Option<String> {
    let mut c = git::command(program);
    c.arg("--version");
    git::run(c).ok().and_then(|out| out.lines().next().map(String::from))
}

fn gh_out(gh: &Path, args: &[&str]) -> git::Result<String> {
    let mut c = git::command(gh);
    c.args(args);
    git::run(c)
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
    for repo in [format!("{login}/{REPO_NAME}"), UPSTREAM.to_string()] {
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

#[tauri::command(async)]
fn last_change(app: AppHandle) -> CmdResult<LastChange> {
    let (description, can_undo) = open_repo(&app)?.last_change().map_err(text)?;
    Ok(LastChange { description, can_undo })
}

pub fn run() {
    tauri::Builder::default()
        .manage(Busy(Mutex::new(())))
        .invoke_handler(tauri::generate_handler![
            status, candidates, connect, sync, list_files, list_images, read_image, save, undo, last_change
        ])
        .run(tauri::generate_context!())
        .expect("the editor could not start");
}
