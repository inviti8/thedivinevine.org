//! Everything the app does to the site's repository, by running `git` (and
//! `gh` for sign-in) as outside programs. Nothing here knows about the window,
//! so it is tested on its own against a local repository (see the tests below).
//!
//! The rules (docs/EDITOR.md §4):
//! - the clone never holds unpublished work: every save starts from the remote's `main`;
//! - only content paths are ever written or committed;
//! - a refused push is retried on top of the new remote state.

use std::fmt;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};

use base64::Engine;
use serde::{Deserialize, Serialize};

/// The only places the app writes to.
pub const CONTENT_PATHS: [&str; 3] = ["src/content", "src/data", "public/images"];

/// Marks a commit as made by this app, which is what "Undo last change" looks for.
pub const TRAILER: &str = "Published-with: The Divine Vine editor";

const BRANCH: &str = "main";
const PUSH_ATTEMPTS: usize = 3;

#[derive(Debug)]
pub struct GitError(pub String);

impl fmt::Display for GitError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl From<std::io::Error> for GitError {
    fn from(e: std::io::Error) -> Self {
        GitError(e.to_string())
    }
}

pub type Result<T> = std::result::Result<T, GitError>;

fn err<T>(message: impl Into<String>) -> Result<T> {
    Err(GitError(message.into()))
}

/// Looks for a program on the PATH and then in the usual install folders. An app
/// started from the Mac's Dock gets a short PATH that leaves out Homebrew.
pub fn find_tool(name: &str, extra_dirs: &[PathBuf]) -> Option<PathBuf> {
    let file = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    dirs.extend(extra_dirs.iter().cloned());
    let usual: &[&str] = if cfg!(windows) {
        &["C:\\Program Files\\Git\\cmd", "C:\\Program Files\\GitHub CLI"]
    } else {
        &["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
    };
    dirs.extend(usual.iter().map(PathBuf::from));
    dirs.into_iter().map(|d| d.join(&file)).find(|p| p.is_file())
}

/// A command that never opens a console window and never stops to ask a question.
pub fn command(program: &Path) -> Command {
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c.stdin(Stdio::null())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_COLOR", "1");
    c
}

/// Runs to the end; Ok(stdout) on success, otherwise the program's own error text.
pub fn run(mut c: Command) -> Result<String> {
    let out = c.output()?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        err(if stderr.is_empty() { stdout } else { stderr })
    }
}

/// One file to write or remove. Exactly one of text, base64 and delete is used.
#[derive(Debug, Clone, Deserialize)]
pub struct Change {
    pub path: String,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub base64: Option<String>,
    #[serde(default)]
    pub delete: bool,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct FileEntry {
    pub path: String,
    pub text: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    /// False when the files already said exactly this; nothing was published.
    pub changed: bool,
    pub commit: String,
}

/// Turns a repository path from the interface into a safe relative path, or
/// refuses it. Only content paths pass; nothing can climb out with "..".
pub fn content_path(path: &str) -> Result<PathBuf> {
    let allowed = CONTENT_PATHS.iter().any(|root| {
        path.strip_prefix(root).is_some_and(|rest| rest.starts_with('/') && rest.len() > 1)
    });
    let rel = Path::new(path);
    let plain = rel.components().all(|c| matches!(c, Component::Normal(_)));
    if !allowed || !plain || path.contains('\\') || path.contains(':') || path.ends_with('/') {
        return err(format!("The editor is not allowed to change \"{path}\"."));
    }
    Ok(rel.to_path_buf())
}

pub struct Repo {
    pub dir: PathBuf,
    pub git: PathBuf,
    /// When present, pushes and fetches sign in through gh's stored sign-in.
    pub gh: Option<PathBuf>,
    /// Name and email put on the commits.
    pub author: (String, String),
}

impl Repo {
    fn git(&self, args: &[&str]) -> Result<String> {
        let mut c = command(&self.git);
        c.current_dir(&self.dir);
        // Files are written exactly as the app produced them, on Windows too.
        c.args(["-c", "core.autocrlf=false", "-c", "core.quotepath=false"]);
        c.args(credential_args(self.gh.as_deref()));
        c.args(args);
        run(c)
    }

    /// Downloads the repository. `dir` must not exist yet.
    pub fn clone(git: &Path, gh: Option<&Path>, url: &str, dir: &Path) -> Result<()> {
        if let Some(parent) = dir.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut c = command(git);
        c.args(["-c", "core.autocrlf=false"]);
        c.args(credential_args(gh));
        c.args(["clone", "--branch", BRANCH, "--", url]).arg(dir);
        run(c).map(|_| ())
    }

    pub fn head(&self) -> Result<String> {
        self.git(&["rev-parse", "HEAD"])
    }

    /// Makes the clone identical to the remote's main. Anything local is dropped,
    /// which is correct: the clone holds no work of its own between saves.
    pub fn sync(&self) -> Result<String> {
        self.git(&["fetch", "--prune", "origin", BRANCH])?;
        self.git(&["reset", "--hard", &format!("origin/{BRANCH}")])?;
        let mut clean = vec!["clean", "-fd", "--"];
        clean.extend(CONTENT_PATHS);
        self.git(&clean)?;
        self.head()
    }

    /// The text files under one content folder, e.g. "src/content/products".
    pub fn list(&self, dir: &str) -> Result<Vec<FileEntry>> {
        let rel = content_path(&format!("{dir}/x"))?;
        let rel = rel.parent().unwrap_or(Path::new("")).to_path_buf();
        let mut found = Vec::new();
        walk(&self.dir, &rel, &mut found)?;
        found.sort();
        let mut out = Vec::new();
        for path in found {
            let is_text = matches!(
                path.extension().and_then(|e| e.to_str()),
                Some("mdx" | "md" | "json")
            );
            if is_text {
                out.push(FileEntry {
                    path: slashed(&path),
                    text: fs::read_to_string(self.dir.join(&path))?,
                });
            }
        }
        Ok(out)
    }

    /// One file's bytes as base64 (used to show photos).
    pub fn read_base64(&self, path: &str) -> Result<String> {
        let rel = content_path(path)?;
        Ok(base64::engine::general_purpose::STANDARD.encode(fs::read(self.dir.join(rel))?))
    }

    fn apply(&self, changes: &[Change]) -> Result<()> {
        for change in changes {
            let full = self.dir.join(content_path(&change.path)?);
            if change.delete {
                if full.exists() {
                    fs::remove_file(&full)?;
                }
                continue;
            }
            let bytes = match (&change.text, &change.base64) {
                (Some(text), None) => text.clone().into_bytes(),
                (None, Some(data)) => base64::engine::general_purpose::STANDARD
                    .decode(data)
                    .map_err(|e| GitError(format!("{}: {e}", change.path)))?,
                _ => return err(format!("{}: nothing to write", change.path)),
            };
            if let Some(parent) = full.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(&full, bytes)?;
        }
        Ok(())
    }

    /// Stages every change under the content paths and nothing else. Git refuses
    /// a path it has never seen, so a content folder that doesn't exist yet (and
    /// holds no tracked files) is left out.
    fn stage_content(&self) -> Result<()> {
        let mut add = vec!["add", "-A", "--"];
        for path in CONTENT_PATHS {
            if self.dir.join(path).exists() || !self.git(&["ls-files", "--", path])?.is_empty() {
                add.push(path);
            }
        }
        if add.len() > 3 {
            self.git(&add)?;
        }
        Ok(())
    }

    fn commit(&self, message: &str) -> Result<()> {
        let name = format!("user.name={}", self.author.0);
        let email = format!("user.email={}", self.author.1);
        self.git(&["-c", &name, "-c", &email, "commit", "--quiet", "-m", message, "-m", TRAILER])
            .map(|_| ())
    }

    fn push(&self) -> Result<()> {
        self.git(&["push", "--quiet", "origin", &format!("HEAD:{BRANCH}")]).map(|_| ())
    }

    /// Writes the changes on top of the remote's current state, commits the
    /// content paths and pushes. If the remote moved in the meantime, starts over
    /// from the new state.
    pub fn save(&self, changes: &[Change], message: &str) -> Result<SaveResult> {
        // Refuse a bad path before touching anything.
        for change in changes {
            content_path(&change.path)?;
        }
        let mut last = String::new();
        for _ in 0..PUSH_ATTEMPTS {
            self.sync()?;
            self.apply(changes)?;
            self.stage_content()?;
            if self.git(&["status", "--porcelain"])?.is_empty() {
                return Ok(SaveResult { changed: false, commit: self.head()? });
            }
            self.commit(message)?;
            match self.push() {
                Ok(()) => return Ok(SaveResult { changed: true, commit: self.head()? }),
                Err(e) => last = e.0,
            }
        }
        // Leave the clone clean; the caller still has the form's values.
        let _ = self.sync();
        err(format!("The change could not be published. {last}"))
    }

    /// Reverses the most recent change, if this app made it, and publishes that.
    /// Returns the description of the change that was undone.
    pub fn undo(&self) -> Result<String> {
        self.sync()?;
        let subject = self.git(&["log", "-1", "--format=%s"])?;
        let body = self.git(&["log", "-1", "--format=%b"])?;
        if !body.contains(TRAILER) {
            return err("The most recent change to the site was not made in this app, so it can't be undone here.");
        }
        self.git(&["revert", "--no-commit", "HEAD"])?;
        self.commit(&format!("Undo: {subject}"))?;
        if let Err(e) = self.push() {
            let _ = self.sync();
            return Err(e);
        }
        Ok(subject)
    }

    /// The description of the most recent change, and whether "undo" applies to it.
    pub fn last_change(&self) -> Result<(String, bool)> {
        let subject = self.git(&["log", "-1", "--format=%s"])?;
        let body = self.git(&["log", "-1", "--format=%b"])?;
        Ok((subject, body.contains(TRAILER)))
    }
}

/// Git's own sign-in helpers are switched off and gh's is used instead, so the
/// only credential involved is the one `gh auth login` stored.
fn credential_args(gh: Option<&Path>) -> Vec<String> {
    match gh {
        Some(gh) => vec![
            "-c".into(),
            "credential.helper=".into(),
            "-c".into(),
            format!("credential.helper=!\"{}\" auth git-credential", slashed(gh)),
        ],
        None => Vec::new(),
    }
}

fn slashed(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn walk(root: &Path, rel: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
    let dir = root.join(rel);
    if !dir.is_dir() {
        return Ok(());
    }
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let child = rel.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            walk(root, &child, out)?;
        } else {
            out.push(child);
        }
    }
    Ok(())
}

/// Every file under public/images, as repository paths.
pub fn list_images(repo: &Repo) -> Result<Vec<String>> {
    let mut found = Vec::new();
    walk(&repo.dir, Path::new("public/images"), &mut found)?;
    found.sort();
    Ok(found.iter().map(|p| slashed(p)).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static N: AtomicUsize = AtomicUsize::new(0);

    /// A throwaway "GitHub": a bare repository with one product in it, plus a
    /// clone of it standing in for the app's own copy.
    struct Fixture {
        root: PathBuf,
        git: PathBuf,
        origin: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let git = find_tool("git", &[]).expect("git is needed to run these tests");
            let root = std::env::temp_dir().join(format!(
                "vine-editor-test-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::SeqCst)
            ));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).unwrap();
            let origin = root.join("origin.git");
            let f = Fixture { root, git, origin };
            f.raw(&f.root, &["init", "--quiet", "--bare", "-b", BRANCH, "origin.git"]);

            let seed = f.root.join("seed");
            f.raw(&f.root, &["clone", "--quiet", "origin.git", "seed"]);
            f.raw(&seed, &["checkout", "--quiet", "-b", BRANCH]);
            write(&seed, "src/content/products/tea.mdx", "---\nname: Tea\n---\n\nA tea.\n");
            write(&seed, "src/pages/index.astro", "<h1>Home</h1>\n");
            f.commit_all(&seed, "Start");
            f
        }

        fn raw(&self, dir: &Path, args: &[&str]) -> String {
            let mut c = command(&self.git);
            c.current_dir(dir).args(["-c", "user.name=Test", "-c", "user.email=test@example.com"]).args(args);
            run(c).unwrap_or_else(|e| panic!("git {args:?}: {e}"))
        }

        fn commit_all(&self, dir: &Path, message: &str) {
            self.raw(dir, &["add", "-A"]);
            self.raw(dir, &["commit", "--quiet", "-m", message]);
            self.raw(dir, &["push", "--quiet", "origin", &format!("HEAD:{BRANCH}")]);
        }

        fn repo(&self, name: &str) -> Repo {
            let dir = self.root.join(name);
            Repo::clone(&self.git, None, &self.origin.to_string_lossy(), &dir).unwrap();
            Repo { dir, git: self.git.clone(), gh: None, author: ("Owner".into(), "owner@example.com".into()) }
        }

        /// What the remote holds at a path, or None when the file isn't there.
        fn remote_file(&self, path: &str) -> Option<String> {
            let mut c = command(&self.git);
            c.current_dir(&self.origin).args(["show", &format!("{BRANCH}:{path}")]);
            run(c).ok()
        }

        fn remote_log(&self) -> Vec<String> {
            self.raw(&self.origin, &["log", "--format=%s", BRANCH]).lines().map(String::from).collect()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn write(dir: &Path, path: &str, text: &str) {
        let full = dir.join(path);
        fs::create_dir_all(full.parent().unwrap()).unwrap();
        fs::write(full, text).unwrap();
    }

    fn text(path: &str, text: &str) -> Change {
        Change { path: path.into(), text: Some(text.into()), base64: None, delete: false }
    }

    #[test]
    fn save_publishes_to_the_remote() {
        let f = Fixture::new();
        let repo = f.repo("app");
        let done = repo.save(&[text("src/content/products/tea.mdx", "---\nname: Green Tea\n---\n")], "Update Tea").unwrap();
        assert!(done.changed);
        assert_eq!(f.remote_file("src/content/products/tea.mdx").unwrap(), "---\nname: Green Tea\n---");
        assert_eq!(f.remote_log(), ["Update Tea", "Start"]);
        let body = f.raw(&f.origin, &["log", "-1", "--format=%b|%an", BRANCH]);
        assert!(body.contains(TRAILER) && body.ends_with("|Owner"), "{body}");
    }

    #[test]
    fn save_with_nothing_new_publishes_nothing() {
        let f = Fixture::new();
        let repo = f.repo("app");
        let done = repo.save(&[text("src/content/products/tea.mdx", "---\nname: Tea\n---\n\nA tea.\n")], "Update Tea").unwrap();
        assert!(!done.changed);
        assert_eq!(f.remote_log(), ["Start"]);
    }

    #[test]
    fn save_lands_on_top_of_changes_made_elsewhere() {
        let f = Fixture::new();
        let repo = f.repo("app");
        // The remote moves after the app last looked at it.
        let other = f.root.join("seed");
        write(&other, "src/content/products/salve.mdx", "---\nname: Salve\n---\n");
        f.commit_all(&other, "Add Salve elsewhere");

        repo.save(&[text("src/content/products/tea.mdx", "---\nname: Black Tea\n---\n")], "Update Tea").unwrap();
        assert_eq!(f.remote_log(), ["Update Tea", "Add Salve elsewhere", "Start"]);
        assert!(f.remote_file("src/content/products/salve.mdx").is_some());
    }

    #[test]
    fn save_adds_photos_and_deletes_files() {
        let f = Fixture::new();
        let repo = f.repo("app");
        let photo = Change { path: "public/images/products/tea.jpg".into(), text: None, base64: Some("AQID".into()), delete: false };
        repo.save(&[photo], "Add a photo").unwrap();
        assert_eq!(repo.read_base64("public/images/products/tea.jpg").unwrap(), "AQID");
        assert_eq!(list_images(&repo).unwrap(), ["public/images/products/tea.jpg"]);

        let gone = Change { path: "src/content/products/tea.mdx".into(), text: None, base64: None, delete: true };
        repo.save(&[gone], "Delete Tea").unwrap();
        assert!(f.remote_file("src/content/products/tea.mdx").is_none());
        assert!(repo.list("src/content/products").unwrap().is_empty());
    }

    #[test]
    fn only_content_paths_can_be_written() {
        let f = Fixture::new();
        let repo = f.repo("app");
        for bad in [
            "src/pages/index.astro",
            "src/content/../pages/index.astro",
            "src/content",
            "src/content/",
            "/src/content/x.mdx",
            "src\\content\\x.mdx",
            "C:/src/content/x.mdx",
            ".github/workflows/deploy.yml",
            "src/contents/x.mdx",
        ] {
            assert!(repo.save(&[text(bad, "x")], "Bad").is_err(), "{bad} was accepted");
        }
        assert_eq!(f.remote_log(), ["Start"]);
        assert_eq!(f.remote_file("src/pages/index.astro").unwrap(), "<h1>Home</h1>");
    }

    #[test]
    fn stray_files_outside_content_are_never_committed() {
        let f = Fixture::new();
        let repo = f.repo("app");
        write(&repo.dir, "src/pages/stray.astro", "stray");
        repo.save(&[text("src/content/products/tea.mdx", "changed\n")], "Update Tea").unwrap();
        assert!(f.remote_file("src/pages/stray.astro").is_none());
    }

    #[test]
    fn undo_reverses_the_last_change_made_in_the_app() {
        let f = Fixture::new();
        let repo = f.repo("app");
        // Nothing of the app's to undo yet.
        assert!(repo.undo().is_err());
        assert_eq!(repo.last_change().unwrap(), ("Start".to_string(), false));

        repo.save(&[text("src/content/products/tea.mdx", "changed\n")], "Update Tea").unwrap();
        assert_eq!(repo.last_change().unwrap(), ("Update Tea".to_string(), true));
        assert_eq!(repo.undo().unwrap(), "Update Tea");
        assert_eq!(f.remote_file("src/content/products/tea.mdx").unwrap(), "---\nname: Tea\n---\n\nA tea.");
        assert_eq!(f.remote_log(), ["Undo: Update Tea", "Update Tea", "Start"]);
    }

    #[test]
    fn list_returns_text_files_with_repository_paths() {
        let f = Fixture::new();
        let repo = f.repo("app");
        let files = repo.list("src/content/products").unwrap();
        assert_eq!(files, [FileEntry { path: "src/content/products/tea.mdx".into(), text: "---\nname: Tea\n---\n\nA tea.\n".into() }]);
        assert!(repo.list("src/pages").is_err());
    }
}
