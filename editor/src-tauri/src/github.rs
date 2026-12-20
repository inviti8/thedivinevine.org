//! The GitHub side of the app (docs/EDITOR.md §5): getting the `gh` tool, signing
//! in, making the owner's copy of the shop, and following a publish until the
//! site is live. Everything goes through `gh`, so the only credential on the
//! computer is the one `gh` stores.

use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use crate::git::{self, GitError, Result};

/// The workflow in the site's repository that checks and deploys each publish.
const DEPLOY_WORKFLOW: &str = "deploy.yml";
const DEVICE_PAGE: &str = "https://github.com/login/device";
const GH_RELEASES: &str = "https://api.github.com/repos/cli/cli/releases/latest";
const GH_DOWNLOADS: &str = "https://github.com/cli/cli/releases/download/";

fn err<T>(message: impl Into<String>) -> Result<T> {
    Err(GitError(message.into()))
}

pub fn gh(gh: &Path, args: &[&str]) -> Result<String> {
    let mut c = git::command(gh);
    c.args(args);
    git::run(c)
}

// ── Getting the gh tool ─────────────────────────────────────────────────────

/// The ending of the release file for this computer, e.g. "macOS_arm64.zip".
fn release_suffix() -> Option<String> {
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "amd64",
        _ => return None,
    };
    let os = match std::env::consts::OS {
        "macos" => "macOS",
        "windows" => "windows",
        _ => return None,
    };
    Some(format!("{os}_{arch}.zip"))
}

/// A command-line tool the app fetches from its GitHub release page.
pub(crate) struct Download<'a> {
    /// What to call it in messages, e.g. "The GitHub tool".
    pub label: &'a str,
    /// The address that describes the latest release.
    pub releases: &'a str,
    /// Every file must come from an address starting with this.
    pub downloads: &'a str,
    /// The start of the file's name, e.g. "gh_".
    pub prefix: &'a str,
    /// The end of the file's name for this computer, e.g. "macOS_arm64.zip".
    pub suffix: String,
    /// The program inside the download, without ".exe".
    pub binary: &'a str,
}

/// Picks this computer's download and the checksum list out of a release description.
fn pick_assets(release: &Value, downloads: &str, prefix: &str, suffix: &str) -> Option<(String, String, String)> {
    let assets = release["assets"].as_array()?;
    let url_of = |want: &dyn Fn(&str) -> bool| {
        assets.iter().find_map(|a| {
            let name = a["name"].as_str()?;
            let url = a["browser_download_url"].as_str()?;
            (want(name) && url.starts_with(downloads)).then(|| (name.to_string(), url.to_string()))
        })
    };
    let (name, url) = url_of(&|n| n.starts_with(prefix) && n.ends_with(suffix))?;
    let (_, sums) = url_of(&|n| n.ends_with("_checksums.txt"))?;
    Some((name, url, sums))
}

/// The first run of 64 hex characters in a tool's output (shasum and certutil both print one).
fn first_sha256(output: &str) -> Option<String> {
    output
        .split(|c: char| !c.is_ascii_hexdigit())
        .find(|w| w.len() == 64)
        .map(|w| w.to_ascii_lowercase())
}

fn sha256_of(file: &Path) -> Result<String> {
    let out = if cfg!(windows) {
        let tool = system_tool("certutil").ok_or_else(|| GitError("certutil was not found.".into()))?;
        let mut c = git::command(&tool);
        c.arg("-hashfile").arg(file).arg("SHA256");
        git::run(c)?
    } else {
        let tool = git::find_tool("shasum", &[]).ok_or_else(|| GitError("shasum was not found.".into()))?;
        let mut c = git::command(&tool);
        c.args(["-a", "256"]).arg(file);
        git::run(c)?
    };
    first_sha256(&out).ok_or_else(|| GitError("The download could not be checked.".into()))
}

fn find_file(dir: &Path, name: &str) -> Option<PathBuf> {
    for entry in fs::read_dir(dir).ok()?.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Some(found) = find_file(&path, name) {
                return Some(found);
            }
        } else if path.file_name().and_then(|n| n.to_str()) == Some(name) {
            return Some(path);
        }
    }
    None
}

/// The copy of a tool that comes with the system. On Windows the PATH can put
/// another program's `tar` first (Git's reads "C:" as the name of another
/// computer), so the one in System32 is asked for by its full path.
pub(crate) fn system_tool(name: &str) -> Option<PathBuf> {
    if cfg!(windows) {
        let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("C:\\Windows"));
        let own = root.join("System32").join(format!("{name}.exe"));
        if own.is_file() {
            return Some(own);
        }
    }
    git::find_tool(name, &[])
}

/// Downloads the current `gh` from its GitHub release into `tools`.
pub fn install_gh(tools: &Path) -> Result<PathBuf> {
    let suffix = release_suffix().ok_or_else(|| GitError("There is no GitHub tool download for this kind of computer.".into()))?;
    install_release(tools, &Download { label: "The GitHub tool", releases: GH_RELEASES, downloads: GH_DOWNLOADS, prefix: "gh_", suffix, binary: "gh" })
}

/// Downloads a tool's current release into `tools`, checks it against the
/// release's published checksum, and returns where it was put. Uses the `curl`
/// and `tar` that come with macOS and Windows.
pub(crate) fn install_release(tools: &Path, what: &Download) -> Result<PathBuf> {
    let label = what.label;
    let curl = system_tool("curl").ok_or_else(|| GitError("curl was not found on this computer.".into()))?;
    let tar = system_tool("tar").ok_or_else(|| GitError("tar was not found on this computer.".into()))?;
    let fetch = |url: &str, to: Option<&Path>| {
        let mut c = git::command(&curl);
        c.args(["--fail", "--silent", "--show-error", "--location", "--max-time", "300"]);
        if let Some(to) = to {
            c.arg("--output").arg(to);
        }
        c.arg(url);
        git::run(c).map_err(|e| GitError(format!("The download failed. {e}")))
    };

    let release: Value = serde_json::from_str(&fetch(what.releases, None)?)
        .map_err(|e| GitError(format!("GitHub's answer could not be read. {e}")))?;
    let (name, url, sums_url) = pick_assets(&release, what.downloads, what.prefix, &what.suffix)
        .ok_or_else(|| GitError(format!("{label}'s download for this computer was not found.")))?;

    let work = tools.join(".download");
    let _ = fs::remove_dir_all(&work);
    fs::create_dir_all(&work)?;
    let done = (|| {
        let zip = work.join("download");
        fetch(&url, Some(&zip))?;
        let sums = fetch(&sums_url, None)?;
        let expected = sums
            .lines()
            .find(|l| l.trim_end().ends_with(&name))
            .and_then(first_sha256)
            .ok_or_else(|| GitError("The download's checksum was not published.".into()))?;
        if sha256_of(&zip)? != expected {
            return err("The download did not match its published checksum, so it was not installed.");
        }
        let mut c = git::command(&tar);
        c.arg("-xf").arg(&zip).arg("-C").arg(&work);
        git::run(c)?;
        let file = if cfg!(windows) { format!("{}.exe", what.binary) } else { what.binary.to_string() };
        let found = find_file(&work, &file).ok_or_else(|| GitError(format!("The download did not contain what was expected ({file}).")))?;
        let target = tools.join(&file);
        fs::copy(&found, &target)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&target, fs::Permissions::from_mode(0o755))?;
        }
        Ok(target)
    })();
    let _ = fs::remove_dir_all(&work);
    done
}

// ── Signing in ──────────────────────────────────────────────────────────────

/// A one-time code looks like "AB12-CD34".
pub fn find_code(line: &str) -> Option<String> {
    line.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
        .find(|w| {
            w.len() == 9
                && w.chars().enumerate().all(|(i, c)| if i == 4 { c == '-' } else { c.is_ascii_uppercase() || c.is_ascii_digit() })
        })
        .map(String::from)
}

/// A sign-in that is waiting for the person to enter the code on GitHub's page.
pub struct SignIn {
    child: Child,
    log: Arc<Mutex<String>>,
}

impl SignIn {
    /// Starts `gh auth login` and returns once it has printed the one-time code.
    /// `workflow` is asked for so site updates, which include the publish
    /// workflow's file, can be pushed.
    pub fn start(gh: &Path, plain_storage: bool) -> Result<(SignIn, String)> {
        let mut c = git::command(gh);
        c.args(["auth", "login", "--web", "--hostname", "github.com", "--git-protocol", "https", "--scopes", "workflow"]);
        if plain_storage {
            c.arg("--insecure-storage"); // test runs only: keeps the test sign-in out of the system keychain
        }
        c.stdout(Stdio::null()).stderr(Stdio::piped());
        let mut child = c.spawn()?;
        let stderr = child.stderr.take().expect("stderr was piped");
        let log = Arc::new(Mutex::new(String::new()));
        let (found, code) = mpsc::channel();
        thread::spawn({
            let log = log.clone();
            move || {
                let mut sent = false;
                for line in BufReader::new(stderr).lines().map_while(std::result::Result::ok) {
                    if let Ok(mut all) = log.lock() {
                        all.push_str(&line);
                        all.push('\n');
                    }
                    if !sent {
                        if let Some(code) = find_code(&line) {
                            sent = found.send(code).is_ok();
                        }
                    }
                }
            }
        });
        match code.recv_timeout(Duration::from_secs(30)) {
            Ok(code) => Ok((SignIn { child, log }, code)),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                let said = log.lock().map(|l| l.trim().to_string()).unwrap_or_default();
                err(format!("GitHub did not give a sign-in code. {said}"))
            }
        }
    }

    /// None while the person is still on GitHub's page; then whether it worked.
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

/// However a waiting sign-in ends (finished, cancelled, replaced by a new one, or
/// the app closing), its `gh` process ends with it.
impl Drop for SignIn {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Opens GitHub's "enter your code" page in the default browser. The address is
/// fixed here; nothing from outside is ever handed to the system to open.
pub fn open_device_page() -> Result<()> {
    let mut c = if cfg!(target_os = "macos") {
        let mut c = git::command(Path::new("/usr/bin/open"));
        c.arg(DEVICE_PAGE);
        c
    } else if cfg!(windows) {
        let mut c = git::command(Path::new("rundll32"));
        c.args(["url.dll,FileProtocolHandler", DEVICE_PAGE]);
        c
    } else {
        let mut c = git::command(Path::new("xdg-open"));
        c.arg(DEVICE_PAGE);
        c
    };
    c.spawn().map(|_| ()).map_err(|e| GitError(format!("The browser could not be opened. Go to {DEVICE_PAGE} yourself. ({e})")))
}

// ── The owner's copy of the shop ────────────────────────────────────────────

/// This person's own copy (fork) of `upstream`, as "owner/name", if they have one.
pub fn find_fork(gh_path: &Path, upstream: &str, login: &str) -> Option<String> {
    let forks = gh(gh_path, &["api", "--paginate", &format!("repos/{upstream}/forks?per_page=100"), "--jq", ".[] | [.owner.login, .full_name] | @tsv"]).ok()?;
    pick_fork(&forks, login)
}

/// One "owner<TAB>owner/name" line per copy; the one that belongs to `login`.
fn pick_fork(forks: &str, login: &str) -> Option<String> {
    forks.lines().find_map(|l| {
        let (owner, full) = l.split_once('\t')?;
        owner.eq_ignore_ascii_case(login).then(|| full.trim().to_string())
    })
}

/// Makes the signed-in person's own copy (fork) of `upstream` and waits until
/// GitHub has finished creating it. Returns "owner/name".
pub fn create_fork(gh_path: &Path, upstream: &str, login: &str) -> Result<String> {
    gh(gh_path, &["repo", "fork", upstream, "--clone=false", "--default-branch-only"])
        .map_err(|e| GitError(format!("Your copy of the shop could not be made. {e}")))?;
    // The copy is normally called {login}/{name}, but GitHub picks another name
    // when the account already has a repository called that, so ask which
    // repository is this person's copy instead of assuming.
    for _ in 0..20 {
        if let Some(fork) = find_fork(gh_path, upstream, login) {
            // A new copy starts with its publish checks switched off. This may be
            // refused on some accounts; "Check setup" reports the result either way.
            let _ = gh(gh_path, &["api", "--method", "PUT", &format!("repos/{fork}/actions/permissions"), "-F", "enabled=true", "-f", "allowed_actions=all"]);
            return Ok(fork);
        }
        thread::sleep(Duration::from_secs(2));
    }
    err("GitHub is still making your copy of the shop. Wait a minute, then press “Check again”.")
}

// ── Following a publish ─────────────────────────────────────────────────────

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Deploy {
    /// waiting | running | live | checked | failed
    pub state: &'static str,
    /// Plain words for the owner.
    pub detail: String,
    /// The run's page on GitHub, for the developer or Claude to read.
    pub url: Option<String>,
}

/// Turns what GitHub says about a publish's run into one of five states.
/// `runs` is `gh run list --json databaseId,status,conclusion,url`; `jobs` is
/// `gh run view --json jobs` for the first of them, once it has finished.
pub fn interpret(runs: &Value, jobs: Option<&Value>) -> Deploy {
    let Some(run) = runs.as_array().and_then(|r| r.first()) else {
        return Deploy { state: "waiting", detail: "Waiting for GitHub to pick up the change.".into(), url: None };
    };
    let url = run["url"].as_str().map(String::from);
    if run["status"].as_str() != Some("completed") {
        return Deploy { state: "running", detail: "The change is being checked and put on the site.".into(), url };
    }
    let empty = Vec::new();
    let jobs = jobs.and_then(|j| j["jobs"].as_array()).unwrap_or(&empty);
    let failed = jobs.iter().find(|j| matches!(j["conclusion"].as_str(), Some("failure" | "timed_out" | "startup_failure")));
    if let Some(job) = failed {
        let step = job["steps"]
            .as_array()
            .and_then(|s| s.iter().find(|s| s["conclusion"].as_str() == Some("failure")))
            .and_then(|s| s["name"].as_str())
            .unwrap_or("an unnamed step");
        let which = job["name"].as_str().unwrap_or("");
        let detail = if which == "deploy" {
            format!("The change passed its checks but could not be put on the site (it stopped at “{step}”). The site is still showing the previous version.")
        } else {
            format!("The change did not pass the site's checks (it stopped at “{step}”), so it was not put on the site. The site is still showing the previous version.")
        };
        return Deploy { state: "failed", detail, url };
    }
    match run["conclusion"].as_str() {
        Some("success") => {
            let deployed = jobs.iter().any(|j| j["name"].as_str() == Some("deploy") && j["conclusion"].as_str() == Some("success"));
            if deployed {
                Deploy { state: "live", detail: "The change is live on the site.".into(), url }
            } else {
                Deploy {
                    state: "checked",
                    detail: "The change is saved and passed its checks, but this copy of the shop is not set to publish to the live site.".into(),
                    url,
                }
            }
        }
        Some("cancelled") => Deploy { state: "failed", detail: "Publishing was cancelled before it finished. The site is still showing the previous version.".into(), url },
        _ => Deploy { state: "failed", detail: "Publishing did not finish. The site is still showing the previous version.".into(), url },
    }
}

fn parse(json: &str) -> Value {
    serde_json::from_str(json).unwrap_or(Value::Null)
}

/// Where the publish of `commit` has got to.
pub fn deploy_status(gh_path: &Path, repo: &str, commit: &str) -> Result<Deploy> {
    let runs = parse(&gh(
        gh_path,
        &["run", "list", "-R", repo, "--workflow", DEPLOY_WORKFLOW, "--commit", commit, "--limit", "1", "--json", "databaseId,status,conclusion,url"],
    )?);
    let finished = runs.as_array().and_then(|r| r.first()).filter(|r| r["status"].as_str() == Some("completed"));
    let jobs = match finished.and_then(|r| r["databaseId"].as_u64()) {
        Some(id) => Some(parse(&gh(gh_path, &["run", "view", &id.to_string(), "-R", repo, "--json", "jobs"])?)),
        None => None,
    };
    Ok(interpret(&runs, jobs.as_ref()))
}

// ── Check setup ─────────────────────────────────────────────────────────────

#[derive(Debug, Serialize)]
pub struct CheckLine {
    pub label: String,
    /// true: fine. false: needs attention. None: could not be found out.
    pub ok: Option<bool>,
    pub detail: String,
}

fn line(label: &str, ok: Option<bool>, detail: impl Into<String>) -> CheckLine {
    CheckLine { label: label.into(), ok, detail: detail.into() }
}

/// What GitHub says about the connected repository. Reads only.
pub fn repo_report(gh_path: &Path, repo: &str, login: &str) -> Vec<CheckLine> {
    let mut out = Vec::new();
    let info = gh(gh_path, &["repo", "view", repo, "--json", "viewerPermission,isFork,parent"]).map(|j| parse(&j));
    match &info {
        Ok(info) => {
            let own = repo.split('/').next().is_some_and(|owner| owner.eq_ignore_ascii_case(login));
            out.push(line(
                "Shop repository",
                Some(true),
                format!("{repo}{}", if own { " (your own copy)" } else { " (not under your own account)" }),
            ));
            let permission = info["viewerPermission"].as_str().unwrap_or("");
            let can = matches!(permission, "ADMIN" | "MAINTAIN" | "WRITE");
            out.push(line("Allowed to publish", Some(can), if can { "Yes.".to_string() } else { format!("No: this account can only read it ({permission}).") }));
        }
        Err(e) => out.push(line("Shop repository", Some(false), format!("{repo} could not be read. {e}"))),
    }

    match gh(gh_path, &["api", &format!("repos/{repo}/actions/permissions"), "--jq", ".enabled"]) {
        Ok(v) => out.push(line(
            "Publish checks",
            Some(v.trim() == "true"),
            if v.trim() == "true" { "Switched on." } else { "Switched off on GitHub (Actions is disabled for this repository)." },
        )),
        Err(e) => out.push(line("Publish checks", None, format!("Could not be read. {e}"))),
    }
    match gh(gh_path, &["variable", "get", "FLY_DEPLOY", "-R", repo]) {
        Ok(v) if v.trim() == "true" => out.push(line("Publishing to the live site", Some(true), "Switched on.")),
        Ok(v) => out.push(line("Publishing to the live site", Some(false), format!("Switched off (FLY_DEPLOY is “{}”).", v.trim()))),
        Err(_) => out.push(line("Publishing to the live site", Some(false), "Switched off (the FLY_DEPLOY setting is missing). Changes are saved but do not reach the site.")),
    }
    match gh(gh_path, &["secret", "list", "-R", repo, "--json", "name", "--jq", ".[].name"]) {
        Ok(names) => {
            let has = names.lines().any(|n| n.trim() == "FLY_API_TOKEN");
            out.push(line("Key for the web host", Some(has), if has { "Present." } else { "Missing (FLY_API_TOKEN). The developer needs to add it." }));
        }
        Err(e) => out.push(line("Key for the web host", None, format!("Could not be read. {e}"))),
    }
    let last = gh(
        gh_path,
        &["run", "list", "-R", repo, "--workflow", DEPLOY_WORKFLOW, "--branch", "main", "--limit", "1", "--json", "databaseId,status,conclusion,url,displayTitle,createdAt"],
    )
    .map(|j| parse(&j));
    match last {
        Ok(runs) => match runs.as_array().and_then(|r| r.first()) {
            Some(run) => {
                let jobs = run["databaseId"]
                    .as_u64()
                    .filter(|_| run["status"].as_str() == Some("completed"))
                    .and_then(|id| gh(gh_path, &["run", "view", &id.to_string(), "-R", repo, "--json", "jobs"]).ok())
                    .map(|j| parse(&j));
                let state = interpret(&runs, jobs.as_ref());
                out.push(line(
                    "Last publish",
                    Some(state.state != "failed"),
                    format!("“{}” ({}): {}", run["displayTitle"].as_str().unwrap_or(""), run["createdAt"].as_str().unwrap_or(""), state.detail),
                ));
            }
            None => out.push(line("Last publish", None, "Nothing has been published from this repository yet.")),
        },
        Err(e) => out.push(line("Last publish", None, format!("Could not be read. {e}"))),
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn finds_the_one_time_code() {
        assert_eq!(find_code("! First copy your one-time code: 1A2B-C3D4").as_deref(), Some("1A2B-C3D4"));
        assert_eq!(find_code("Open this URL to continue in your web browser: https://github.com/login/device"), None);
        assert_eq!(find_code("code: 1a2b-c3d4"), None);
    }

    #[test]
    fn finds_this_persons_copy_whatever_it_is_called() {
        let forks = "someone\tsomeone/thedivinevine.org\nSister\tSister/thedivinevine.org-1\n";
        assert_eq!(pick_fork(forks, "sister").as_deref(), Some("Sister/thedivinevine.org-1"));
        assert_eq!(pick_fork(forks, "nobody"), None);
        assert_eq!(pick_fork("", "sister"), None);
    }

    #[test]
    fn reads_checksums_from_either_tool() {
        let hex = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
        assert_eq!(first_sha256(&format!("{hex}  gh_2.0.0_macOS_arm64.zip")).as_deref(), Some(hex));
        let certutil = format!("SHA256 hash of gh.zip:\r\n{}\r\nCertUtil: -hashfile command completed successfully.", hex.to_uppercase());
        assert_eq!(first_sha256(&certutil).as_deref(), Some(hex));
        assert_eq!(first_sha256("no hash here"), None);
    }

    #[test]
    fn picks_this_computers_download_only_from_the_official_address() {
        let release = json!({ "assets": [
            { "name": "gh_2.0.0_checksums.txt", "browser_download_url": "https://github.com/cli/cli/releases/download/v2.0.0/gh_2.0.0_checksums.txt" },
            { "name": "gh_2.0.0_macOS_arm64.zip", "browser_download_url": "https://github.com/cli/cli/releases/download/v2.0.0/gh_2.0.0_macOS_arm64.zip" },
            { "name": "gh_2.0.0_windows_amd64.zip", "browser_download_url": "https://elsewhere.example/gh.zip" },
        ]});
        let pick = |suffix: &str| pick_assets(&release, GH_DOWNLOADS, "gh_", suffix);
        let (name, url, sums) = pick("macOS_arm64.zip").unwrap();
        assert_eq!(name, "gh_2.0.0_macOS_arm64.zip");
        assert!(url.ends_with("/gh_2.0.0_macOS_arm64.zip") && sums.ends_with("_checksums.txt"));
        assert!(pick("windows_amd64.zip").is_none());
        assert!(pick("linux_riscv.zip").is_none());
    }

    #[test]
    fn describes_where_a_publish_has_got_to() {
        let run = |status: &str, conclusion: &str| json!([{ "databaseId": 7, "status": status, "conclusion": conclusion, "url": "https://github.com/o/r/actions/runs/7" }]);
        let jobs = |check: &str, deploy: &str| json!({ "jobs": [
            { "name": "check", "conclusion": check, "steps": [{ "name": "Run npm ci", "conclusion": "success" }, { "name": "Run npm test", "conclusion": check }] },
            { "name": "deploy", "conclusion": deploy, "steps": [{ "name": "Run flyctl deploy --remote-only", "conclusion": deploy }] },
        ]});
        assert_eq!(interpret(&json!([]), None).state, "waiting");
        assert_eq!(interpret(&run("in_progress", ""), None).state, "running");
        assert_eq!(interpret(&run("completed", "success"), Some(&jobs("success", "success"))).state, "live");
        assert_eq!(interpret(&run("completed", "success"), Some(&jobs("success", "skipped"))).state, "checked");
        let bad_check = interpret(&run("completed", "failure"), Some(&jobs("failure", "skipped")));
        assert_eq!(bad_check.state, "failed");
        assert!(bad_check.detail.contains("did not pass the site's checks") && bad_check.detail.contains("Run npm test"), "{}", bad_check.detail);
        let bad_deploy = interpret(&run("completed", "failure"), Some(&jobs("success", "failure")));
        assert!(bad_deploy.detail.contains("could not be put on the site"), "{}", bad_deploy.detail);
        assert_eq!(interpret(&run("completed", "cancelled"), Some(&jobs("success", "cancelled"))).state, "failed");
    }

    /// Downloads the real tool, so it only runs when asked for:
    /// cargo test --lib install_gh -- --ignored
    #[test]
    #[ignore]
    fn install_gh_downloads_a_working_tool() {
        let dir = std::env::temp_dir().join(format!("vine-editor-gh-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let installed = install_gh(&dir).unwrap();
        let version = gh(&installed, &["--version"]).unwrap();
        assert!(version.starts_with("gh version"), "{version}");
        assert!(!dir.join(".download").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
