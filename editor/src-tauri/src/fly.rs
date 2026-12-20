//! The server side of the shop (docs/EDITOR.md §8, tier 3): the settings the
//! running site needs, such as its Stripe key and its email password. They live on
//! Fly.io, and this module is the only thing in the app that talks to Fly, by
//! running Fly's own tool (`flyctl`) with the sign-in that tool keeps.
//!
//! Rules:
//! - only the names in SETTINGS can be changed, and only on the shop's own app;
//! - a value goes from the screen to flyctl's input and nowhere else: never on a
//!   command line (where other programs could read it), never in a log or a message;
//! - Fly never gives a value back, so the app can only say whether one is set.

use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use crate::git::{self, GitError, Result};
use crate::github::{self, Download};

const FLY_RELEASES: &str = "https://api.github.com/repos/superfly/flyctl/releases/latest";
const FLY_DOWNLOADS: &str = "https://github.com/superfly/flyctl/releases/download/";

/// For development and testing only: a separate folder for Fly's sign-in, so
/// trying the sign-in doesn't replace the one this computer already has.
pub const FLY_CONFIG_VAR: &str = "VINE_EDITOR_FLY_CONFIG";

/// The settings the app may change. Anything else on the app (the backup
/// bucket's keys, for example) is left to Fly.
pub const SETTINGS: [&str; 7] = [
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "FORWARD_EMAIL_PASSWORD",
    "EMAIL_FROM",
    "OWNER_EMAIL",
    "SIGNING_SECRET",
    "OWNER_ICS_URL",
];

const MAX_VALUE: usize = 4096;

fn err<T>(message: impl Into<String>) -> Result<T> {
    Err(GitError(message.into()))
}

fn command(fly: &Path) -> std::process::Command {
    let mut c = git::command(fly);
    // Never stop to ask a question, and never offer to update itself mid-command.
    c.env("FLY_NO_PROMPT", "1").env("FLY_NO_UPDATE_CHECK", "1");
    if let Some(dir) = std::env::var_os(FLY_CONFIG_VAR).filter(|v| !v.is_empty()) {
        c.env("FLY_CONFIG_DIR", dir);
    }
    c
}

/// Fly's tool: the app's own copy first, then one already on the computer.
pub fn find(tools: &Path) -> Option<PathBuf> {
    let mut dirs = vec![tools.to_path_buf()];
    if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        dirs.push(PathBuf::from(home).join(".fly").join("bin"));
    }
    git::find_tool("flyctl", &dirs).or_else(|| git::find_tool("fly", &dirs))
}

fn release_suffix() -> Option<String> {
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x86_64",
        _ => return None,
    };
    match std::env::consts::OS {
        "macos" => Some(format!("macOS_{arch}.tar.gz")),
        "windows" => Some(format!("Windows_{arch}.zip")),
        _ => None,
    }
}

/// Downloads Fly's tool into the app's own folder, checked against its published checksum.
pub fn install(tools: &Path) -> Result<PathBuf> {
    let suffix = release_suffix().ok_or_else(|| GitError("There is no download of Fly's tool for this kind of computer.".into()))?;
    github::install_release(tools, &Download { label: "Fly's tool", releases: FLY_RELEASES, downloads: FLY_DOWNLOADS, prefix: "flyctl_", suffix, binary: "flyctl" })
}

pub fn version(fly: &Path) -> Option<String> {
    let mut c = command(fly);
    c.arg("version");
    git::run(c).ok().and_then(|out| out.lines().next().map(|l| l.split(" Commit:").next().unwrap_or(l).trim().to_string()))
}

/// The email address of the Fly account this computer is signed in to, if any.
pub fn account(fly: &Path) -> Option<String> {
    let mut c = command(fly);
    c.args(["auth", "whoami", "--json"]);
    let out = git::run(c).ok()?;
    let json: Value = serde_json::from_str(&out).ok()?;
    json["email"].as_str().map(String::from)
}

// ── Signing in ──────────────────────────────────────────────────────────────

/// A sign-in that is waiting for the person to approve it on Fly's page, which
/// Fly's tool opens in the browser itself.
pub struct SignIn {
    child: Child,
    log: Arc<Mutex<String>>,
}

/// The sign-in page's address, if the tool printed one (it does when it can't open the browser).
pub fn find_login_url(text: &str) -> Option<String> {
    let start = ["https://fly.io/", "https://auth.fly.io/"].iter().filter_map(|p| text.find(p)).min()?;
    let rest = &text[start..];
    let end = rest.find(|c: char| c.is_whitespace() || matches!(c, ')' | '"' | '\'' | '>')).unwrap_or(rest.len());
    Some(rest[..end].trim_end_matches(['.', ',']).to_string())
}

impl SignIn {
    pub fn start(fly: &Path) -> Result<SignIn> {
        let mut c = command(fly);
        c.args(["auth", "login"]);
        c.stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = c.spawn()?;
        let log = Arc::new(Mutex::new(String::new()));
        let gather = |stream: Box<dyn std::io::Read + Send>| {
            let log = log.clone();
            thread::spawn(move || {
                for line in BufReader::new(stream).lines().map_while(std::result::Result::ok) {
                    if let Ok(mut all) = log.lock() {
                        all.push_str(&line);
                        all.push('\n');
                    }
                }
            });
        };
        gather(Box::new(child.stdout.take().expect("stdout was piped")));
        gather(Box::new(child.stderr.take().expect("stderr was piped")));
        Ok(SignIn { child, log })
    }

    /// The address to open by hand, once the tool has said it.
    pub fn url(&self) -> Option<String> {
        self.log.lock().ok().and_then(|l| find_login_url(&l))
    }

    /// None while the person is still on Fly's page; then whether it worked.
    pub fn poll(&mut self) -> Result<Option<()>> {
        match self.child.try_wait()? {
            None => Ok(None),
            Some(status) if status.success() => Ok(Some(())),
            Some(_) => {
                let said = self.log.lock().map(|l| l.trim().to_string()).unwrap_or_default();
                let last = said.lines().last().unwrap_or("").to_string();
                err(format!("The sign-in did not finish. {last}"))
            }
        }
    }
}

impl Drop for SignIn {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

// ── The shop's app on Fly ───────────────────────────────────────────────────

/// Which Fly app is the shop, and where the site is, read from the shop's own fly.toml.
#[derive(Debug, Serialize, PartialEq, Clone)]
pub struct Site {
    pub app: String,
    /// The site's address, without a trailing slash, when fly.toml gives one.
    pub url: Option<String>,
}

fn quoted(line: &str) -> Option<&str> {
    let value = line.split_once('=')?.1.trim();
    let quote = value.chars().next().filter(|c| matches!(c, '\'' | '"'))?;
    let rest = &value[1..];
    rest.find(quote).map(|end| &rest[..end])
}

fn valid_app(name: &str) -> bool {
    !name.is_empty() && name.len() <= 63 && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') && !name.starts_with('-')
}

/// Reads `app = '…'` and the PUBLIC_SITE_URL setting out of a fly.toml.
pub fn read_site(fly_toml: &str) -> Option<Site> {
    let mut app = None;
    let mut url = None;
    for line in fly_toml.lines().map(str::trim) {
        if line.starts_with('#') {
            continue;
        }
        let key = line.split('=').next().unwrap_or("").trim();
        if key == "app" && app.is_none() {
            app = quoted(line).filter(|a| valid_app(a)).map(String::from);
        } else if key == "PUBLIC_SITE_URL" {
            url = quoted(line).filter(|u| u.starts_with("https://")).map(|u| u.trim_end_matches('/').to_string());
        }
    }
    app.map(|app| Site { app, url })
}

pub fn site_of(clone: &Path) -> Result<Site> {
    let text = fs::read_to_string(clone.join("fly.toml")).map_err(|_| GitError("The shop's files don't say where the site is hosted (fly.toml is missing).".into()))?;
    read_site(&text).ok_or_else(|| GitError("The shop's files don't name the site's app on Fly (fly.toml has no app line).".into()))
}

/// One setting as Fly reports it: its name and when it was last changed. Never its value.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Setting {
    pub name: String,
    /// When it was last changed (as Fly writes it), if Fly says.
    pub changed: Option<String>,
}

/// Picks the names and dates out of `fly secrets list --json`.
pub fn read_settings(json: &str) -> Result<Vec<Setting>> {
    let list: Value = serde_json::from_str(json).map_err(|e| GitError(format!("Fly's answer could not be read. {e}")))?;
    let rows = list.as_array().ok_or_else(|| GitError("Fly's answer was not a list.".into()))?;
    Ok(rows
        .iter()
        .filter_map(|row| {
            let name = row["name"].as_str().or_else(|| row["Name"].as_str())?;
            let changed = ["updated_at", "created_at", "UpdatedAt", "CreatedAt"].iter().find_map(|k| row[*k].as_str());
            Some(Setting { name: name.to_string(), changed: changed.map(String::from) })
        })
        .collect())
}

fn plain(e: GitError) -> GitError {
    let said = e.0.to_lowercase();
    if said.contains("no access token") || said.contains("not logged in") || said.contains("unauthenticated") || said.contains("unauthorized") {
        GitError("This computer is not signed in to Fly, or the sign-in has run out. Sign in again.".into())
    } else if said.contains("could not find app") || said.contains("not found") {
        GitError("The Fly account that is signed in can't see the shop's app. Is it the right account?".into())
    } else {
        e
    }
}

/// Which settings are set on the shop's app.
pub fn settings(fly: &Path, app: &str) -> Result<Vec<Setting>> {
    let mut c = command(fly);
    c.args(["secrets", "list", "--app", app, "--json"]);
    read_settings(&git::run(c).map_err(plain)?)
}

/// Whether `value` can be stored under `name`, or the reason it can't. The
/// screens check the shape of each kind of value; this is the backstop.
pub fn check_value(name: &str, value: &str) -> Result<()> {
    if !SETTINGS.contains(&name) {
        return err(format!("The editor is not allowed to change \"{name}\"."));
    }
    if value.is_empty() {
        return err("The value is empty.");
    }
    if value.len() > MAX_VALUE {
        return err("The value is too long to be right.");
    }
    if value.chars().any(|c| c.is_control()) || value != value.trim() {
        return err("The value has a line break or a space at its start or end. Copy it again, on its own.");
    }
    Ok(())
}

/// Stores one setting on the shop's app and waits while Fly restarts the site
/// with it. The value is written to flyctl's input, not put on its command line.
pub fn set(fly: &Path, app: &str, name: &str, value: &str) -> Result<()> {
    check_value(name, value)?;
    if !valid_app(app) {
        return err("That is not an app's name.");
    }
    let mut c = command(fly);
    c.args(["secrets", "set", "--app", app, &format!("{name}=-")]);
    c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn()?;
    {
        let mut input = child.stdin.take().expect("stdin was piped");
        input.write_all(value.as_bytes())?;
    } // closed here, which is how flyctl knows the value is complete
    let out = child.wait_with_output()?;
    if out.status.success() {
        return Ok(());
    }
    let said = format!("{}\n{}", String::from_utf8_lossy(&out.stderr).trim(), String::from_utf8_lossy(&out.stdout).trim());
    // Whatever the tool said, the value itself must not travel on in an error message.
    let said = said.replace(value, "(the value)");
    Err(plain(GitError(said.trim().lines().last().unwrap_or("Fly refused the change.").to_string())))
}

/// Asks the site's health check whether it is up, trying for up to `tries` × 5 seconds.
/// None when curl isn't available to ask with.
pub fn healthy(site_url: &str, tries: usize) -> Option<bool> {
    let curl = github::system_tool("curl")?;
    for attempt in 0..tries {
        if attempt > 0 {
            thread::sleep(Duration::from_secs(5));
        }
        let mut c = git::command(&curl);
        c.args(["--fail", "--silent", "--max-time", "8"]).arg(format!("{site_url}/api/health"));
        if let Ok(body) = git::run(c) {
            if serde_json::from_str::<Value>(&body).ok().and_then(|v| v["ok"].as_bool()) == Some(true) {
                return Some(true);
            }
        }
    }
    Some(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_app_and_address_from_fly_toml() {
        let toml = "# app = 'commented-out'\napp = 'thedivinevine'\nprimary_region = 'sjc'\n\n[env]\n  DATABASE_PATH = '/data/x.db'\n  PUBLIC_SITE_URL = 'https://thedivinevine.org/'\n";
        assert_eq!(read_site(toml), Some(Site { app: "thedivinevine".into(), url: Some("https://thedivinevine.org".into()) }));
        assert_eq!(read_site("app = \"shop-2\"\n"), Some(Site { app: "shop-2".into(), url: None }));
        assert_eq!(read_site("primary_region = 'sjc'\n"), None);
        // A name that could be read as an option to the tool is not an app's name.
        assert_eq!(read_site("app = '--access-token'\n"), None);
        assert_eq!(read_site("app = 'Has Spaces'\n"), None);
    }

    #[test]
    fn lists_settings_by_name_and_date_only() {
        let json = r#"[{"name":"STRIPE_SECRET_KEY","digest":"abc123","status":"Deployed","created_at":"2026-12-19T09:42:14Z","updated_at":"2026-12-20T10:00:00Z"},{"name":"OWNER_EMAIL","digest":"def"}]"#;
        assert_eq!(
            read_settings(json).unwrap(),
            vec![
                Setting { name: "STRIPE_SECRET_KEY".into(), changed: Some("2026-12-20T10:00:00Z".into()) },
                Setting { name: "OWNER_EMAIL".into(), changed: None },
            ]
        );
        assert!(read_settings("not json").is_err());
    }

    #[test]
    fn only_known_settings_with_clean_values_can_be_stored() {
        assert!(check_value("STRIPE_SECRET_KEY", "sk_live_abc").is_ok());
        assert!(check_value("AWS_SECRET_ACCESS_KEY", "x").is_err());
        assert!(check_value("FLY_API_TOKEN", "x").is_err());
        assert!(check_value("STRIPE_SECRET_KEY", "").is_err());
        assert!(check_value("STRIPE_SECRET_KEY", "sk_live_abc\n").is_err());
        assert!(check_value("STRIPE_SECRET_KEY", " sk_live_abc").is_err());
        assert!(check_value("STRIPE_SECRET_KEY", "a\nOTHER=b").is_err());
        assert!(check_value("STRIPE_SECRET_KEY", &"x".repeat(MAX_VALUE + 1)).is_err());
    }

    #[test]
    fn finds_the_sign_in_address_when_the_tool_prints_one() {
        assert_eq!(
            find_login_url("failed opening browser. Copy the url (https://fly.io/app/auth/cli/abc123) into a browser and continue").as_deref(),
            Some("https://fly.io/app/auth/cli/abc123")
        );
        assert_eq!(find_login_url("Waiting for session..."), None);
    }

    #[test]
    fn says_plainly_when_the_sign_in_is_missing() {
        assert!(plain(GitError("Error: no access token available. Please login with 'flyctl auth login'".into())).0.contains("not signed in"));
        assert!(plain(GitError("Error: Could not find App \"x\"".into())).0.contains("right account"));
        assert_eq!(plain(GitError("something else".into())).0, "something else");
    }

    /// Reaches the network; run with `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn install_downloads_a_working_tool() {
        let dir = std::env::temp_dir().join(format!("vine-fly-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let fly = install(&dir).unwrap();
        assert!(version(&fly).unwrap().contains("v"));
        let _ = fs::remove_dir_all(&dir);
    }
}
