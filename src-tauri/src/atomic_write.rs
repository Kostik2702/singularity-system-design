//! Crash-safe file write (SSD-109): the `write_file_atomic` command.
//!
//! The fs plugin writes with `write_all` and never `sync_all` (tauri-plugin-fs 2.8.0 commands.rs:1202), so
//! "write a temporary file, then rename it over the target" can still leave an empty or old file after a
//! power loss: the rename may reach the disk before the data does. Here the order is: create a hidden
//! temporary file next to the target, write, `sync_all` it, rename it over the target, flush the folder.
//!
//! `File::sync_all` is `fcntl(F_FULLFSYNC)` on Apple platforms (std sys/fs/unix.rs `fsync`, `target_vendor =
//! "apple"`) with no fallback when a volume refuses it, so on macOS `sync_file` falls back to a plain `fsync`
//! (an error only when that fails too); on other Unix `sync_all` is `fsync`, on Windows `FlushFileBuffers`.
//! A Unix folder is flushed by opening it and flushing that. Windows has no such call for a folder (std's
//! `rename` is `MoveFileExW(MOVEFILE_REPLACE_EXISTING)` without write-through, sys/fs/windows.rs `rename`);
//! there the rename relies on the NTFS metadata journal. A failed folder flush after the rename is logged,
//! not returned: the file is already replaced and its content flushed.
//!
//! The command is not covered by a capability permission, so it checks the path itself, against the same
//! scope the fs plugin's commands use (see `Policy`): both the target and the temporary file.

use std::ffi::OsString;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::ipc::{
  CommandArg, CommandItem, GlobalScope, InvokeBody, InvokeError, Request, ScopeObject,
};
use tauri::path::SafePathBuf;
use tauri::utils::acl::Value;
use tauri::utils::config::FsScope;
use tauri::{AppHandle, Manager, Runtime, Webview};
use tauri_plugin_fs::FsExt;

/// One entry of the `fs:scope` permission of the capability, read the way the fs plugin reads it.
#[derive(Debug)]
pub struct ScopeEntry {
  path: Option<PathBuf>,
}

impl ScopeObject for ScopeEntry {
  type Error = io::Error;

  fn deserialize<R: Runtime>(app: &AppHandle<R>, raw: Value) -> Result<Self, Self::Error> {
    let raw: serde_json::Value = raw.into();
    let path = raw
      .as_str()
      .or_else(|| raw.get("path").and_then(serde_json::Value::as_str))
      .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid fs scope entry"))?;
    match app.path().parse(path) {
      Ok(path) => Ok(Self { path: Some(path) }),
      Err(tauri::Error::UnknownPath) => Ok(Self { path: None }),
      Err(error) => Err(io::Error::other(error)),
    }
  }
}

/// The global scope of the `fs` plugin (what `fs:scope` in the capability grants). A command of the app
/// itself would get the scope of the app (`__app-acl__`), which is empty here, so the plugin's key is
/// asked for explicitly. `ScopeEntry` is a type of its own, so this does not touch the plugin's cache
/// (tauri keeps one cached global scope per scope type, not per key).
pub struct FsGrant(GlobalScope<ScopeEntry>);

impl<'a, R: Runtime> CommandArg<'a, R> for FsGrant {
  fn from_command(command: CommandItem<'a, R>) -> Result<Self, InvokeError> {
    GlobalScope::from_command(CommandItem {
      plugin: Some("fs"),
      name: command.name,
      key: command.key,
      message: command.message,
      acl: command.acl,
    })
    .map(Self)
  }
}

fn forbidden(path: &Path) -> String {
  format!(
    "forbidden path: {}, it is not allowed by the fs scope",
    path.display()
  )
}

/// What the fs plugin's `resolve_path` (tauri-plugin-fs 2.8.0 commands.rs:1552-1620) decides, built from
/// the same two scopes: the one the folder dialog extends at run time and the one of the capability.
struct Policy {
  runtime: tauri::fs::Scope,
  granted: tauri::fs::Scope,
  /// What the plugin matches the deny patterns with, see `matches_forbidden_pattern`.
  literal_dot: bool,
}

impl Policy {
  fn new<R: Runtime>(webview: &Webview<R>, grant: &FsGrant) -> Result<Self, String> {
    let paths = |entries: &Vec<std::sync::Arc<ScopeEntry>>| -> Vec<PathBuf> {
      entries.iter().filter_map(|e| e.path.clone()).collect()
    };
    Self::from_entries(
      webview,
      webview.fs_scope(),
      paths(grant.0.allows()),
      paths(grant.0.denies()),
    )
  }

  /// `new` without the webview: the entries of the capability scope are given as paths.
  fn from_entries<R: Runtime, M: Manager<R>>(
    manager: &M,
    runtime: tauri::fs::Scope,
    allow: Vec<PathBuf>,
    deny: Vec<PathBuf>,
  ) -> Result<Self, String> {
    // `plugins.fs.requireLiteralLeadingDot` of tauri.conf.json, the default of the plugin otherwise.
    let literal_dot = manager
      .config()
      .plugins
      .0
      .get("fs")
      .and_then(|fs| fs.get("requireLiteralLeadingDot"))
      .and_then(serde_json::Value::as_bool)
      .unwrap_or(cfg!(unix));
    Self::build(manager, runtime, allow, deny, literal_dot)
  }

  fn build<R: Runtime, M: Manager<R>>(
    manager: &M,
    runtime: tauri::fs::Scope,
    allow: Vec<PathBuf>,
    deny: Vec<PathBuf>,
    literal_dot: bool,
  ) -> Result<Self, String> {
    let granted = tauri::fs::Scope::new(
      manager,
      &FsScope::Scope {
        allow,
        deny,
        require_literal_leading_dot: Some(literal_dot),
      },
    )
    .map_err(|error| error.to_string())?;
    Ok(Self {
      runtime,
      granted,
      literal_dot,
    })
  }

  /// Like the plugin: every symlink in the path is resolved (also in the folders of a file that does not
  /// exist yet) and the real location must be allowed, not forbidden, by either scope. A path that cannot
  /// be resolved is refused. Deny patterns are matched like the plugin matches them and, on top of that,
  /// folded (see `matches_forbidden_pattern`). `write_atomic` asks about the target and the
  /// temporary file, so the folder whose entry gets replaced is checked even when the target is a link
  /// that points elsewhere.
  fn authorize(&self, path: &Path) -> Result<(), String> {
    let real = resolve_real_path(path).map_err(|_| forbidden(path))?;
    let is_forbidden = |scope: &tauri::fs::Scope| {
      matches_forbidden_pattern(scope, path, self.literal_dot)
        || matches_forbidden_pattern(scope, &real, self.literal_dot)
    };
    if is_forbidden(&self.runtime)
      || is_forbidden(&self.granted)
      || !(self.runtime.is_allowed(&real) || self.granted.is_allowed(&real))
    {
      return Err(forbidden(path));
    }
    Ok(())
  }
}

/// Whether `path` matches one of the forbidden patterns of `scope`, as is (no path resolution). First the
/// plugin's own check, a copy of its function of the same name (tauri-plugin-fs 2.8.0
/// commands.rs:1728-1746), which keeps it private: the same `MatchOptions`. `Default` of
/// `glob::MatchOptions` is case-INsensitive, but only for ASCII (glob 0.3.4 `chars_eq`), so `.PERSISTED-SCOPE`
/// is as forbidden as `.persisted-scope`, while `.persiſted-ſcope` is not, although macOS and Windows file
/// systems give the same file under that name. So the path is also checked folded, see `matches_folded`:
/// stricter than the plugin, never looser.
fn matches_forbidden_pattern(
  scope: &tauri::fs::Scope,
  path: &Path,
  require_literal_leading_dot: bool,
) -> bool {
  let path: PathBuf = path.components().collect();
  let options = glob::MatchOptions {
    require_literal_separator: true,
    require_literal_leading_dot,
    ..Default::default()
  };
  let patterns = scope.forbidden_patterns();
  patterns.iter().any(|p| p.matches_path_with(&path, options))
    || matches_folded(&patterns, &path, options)
}

/// Stands for a run of non-ASCII characters in the second folding, see `fold`. A noncharacter, so that no
/// real name contains it.
const NON_ASCII: char = '\u{FFFF}';

/// Combining marks and characters that file systems ignore or that do not show: dropped by `fold`, because
/// `.persi` + U+0307 + `sted-scope` is not the same name for the code but looks like one and is cheap to
/// refuse. HFS+ ignores the format characters outright; APFS and ext4 casefold compare after decomposition.
fn is_ignorable(c: char) -> bool {
  matches!(c,
    '\u{00AD}' | '\u{0300}'..='\u{036F}' | '\u{180B}'..='\u{180E}' | '\u{1AB0}'..='\u{1AFF}'
    | '\u{1DC0}'..='\u{1DFF}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}'
    | '\u{2060}'..='\u{206F}' | '\u{20D0}'..='\u{20FF}' | '\u{FE00}'..='\u{FE0F}'
    | '\u{FE20}'..='\u{FE2F}' | '\u{FEFF}')
}

/// The name as the file systems compare it, or more coarsely: what two spellings that a case-insensitive or
/// normalization-insensitive file system may take for one file have in common. Per character:
/// - ASCII letters lower case;
/// - the full-width forms U+FF01..U+FF5E become their ASCII counterparts (no file system known to me
///   equates them, a refusal for a false match is accepted);
/// - U+037E and U+1FEF, whose canonical decomposition (what APFS compares after) is `;` and `` ` ``;
/// - anything else upper case, then lower case, twice: `str::to_uppercase` / `to_lowercase` are the full
///   Unicode mappings with the special casing, so `ſ` → `s`, `K` (Kelvin) → `k`, `ı` → `i`, `ß` and `ẞ` →
///   `ss`, `ﬁ` → `fi`, `ﬆ` → `st`, `İ` → `i` + U+0307. Twice, because `ẞ` is lower-cased to `ß` first;
/// - `is_ignorable` characters are dropped.
///
/// With `collapse` every run of what is still not ASCII becomes one `NON_ASCII`: names that differ only in
/// the form of a non-ASCII letter (`й` against `и` + U+0306) are then equal, which full normalization would
/// decide without a table. The price is that all-non-ASCII names look alike to a pattern that has one.
fn fold(text: &str, collapse: bool) -> String {
  let mut out = String::with_capacity(text.len());
  let mut push = |c: char| {
    if c.is_ascii() || !collapse {
      out.push(c);
    } else if !out.ends_with(NON_ASCII) {
      out.push(NON_ASCII);
    }
  };
  for c in text.chars() {
    match c {
      _ if c.is_ascii() => push(c.to_ascii_lowercase()),
      '\u{FF01}'..='\u{FF5E}' => {
        push(char::from_u32(c as u32 - 0xFEE0).map_or(c, |a| a.to_ascii_lowercase()))
      }
      '\u{037E}' => push(';'),
      '\u{1FEF}' => push('`'),
      _ => {
        let once = c.to_uppercase().flat_map(char::to_lowercase);
        for folded in once.flat_map(|c| c.to_uppercase().flat_map(char::to_lowercase)) {
          if !is_ignorable(folded) {
            push(folded);
          }
        }
      }
    }
  }
  out
}

/// Whether `path` matches a pattern after both are folded (`fold`, with and without `collapse`). A folded
/// pattern that no longer compiles counts as a match: refusing too much is allowed, letting one through is
/// not. The path is taken as text, a part that is not UTF-8 becomes U+FFFD, which only makes it coarser.
fn matches_folded<'a>(
  patterns: impl IntoIterator<Item = &'a glob::Pattern>,
  path: &Path,
  options: glob::MatchOptions,
) -> bool {
  let path = path.to_string_lossy();
  let patterns: Vec<&glob::Pattern> = patterns.into_iter().collect();
  [false, true].into_iter().any(|collapse| {
    let path = fold(&path, collapse);
    patterns.iter().any(|pattern| {
      glob::Pattern::new(&fold(pattern.as_str(), collapse))
        .map_or(true, |folded| folded.matches_with(&path, options))
    })
  })
}

/// Whether Windows would take the name for another one: a trailing dot or space is dropped (`a.json.` is
/// `a.json`), a colon starts an alternate data stream (`a.json:stream`, `a.json::$DATA`). Refused on every
/// system, so that the answer does not depend on the machine the file is moved to.
fn is_windows_alias(name: &std::ffi::OsStr) -> bool {
  let bytes = name.as_encoded_bytes();
  matches!(bytes.last(), Some(b'.' | b' ')) || bytes.contains(&b':')
}

/// Maximum number of symlinks followed by `resolve_real_path`, like `MAXSYMLINKS` / `ELOOP`.
const MAX_SYMLINK_FOLLOWS: usize = 40;

/// The path the OS operates on: the canonical path if it exists, otherwise the canonical path of its
/// nearest existing ancestor with the rest appended. Dangling symlinks are followed. Copied from the fs
/// plugin (commands.rs:1657-1708), which keeps it private.
fn resolve_real_path(path: &Path) -> io::Result<PathBuf> {
  resolve_real_path_inner(path, 0)
}

fn resolve_real_path_inner(path: &Path, symlinks_followed: usize) -> io::Result<PathBuf> {
  use std::path::Component;

  if let Ok(canonical) = fs::canonicalize(path) {
    return Ok(canonical);
  }

  if fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) {
    if symlinks_followed >= MAX_SYMLINK_FOLLOWS {
      return Err(io::Error::other("too many levels of symbolic links"));
    }
    let target = fs::read_link(path)?;
    let target = match path.parent() {
      Some(parent) if target.is_relative() => parent.join(target),
      _ => target,
    };
    return resolve_real_path_inner(&target, symlinks_followed + 1);
  }

  let mut components = path.components();
  let last = components.next_back();
  let parent = components.as_path();
  if parent.as_os_str().is_empty() {
    return Ok(path.to_path_buf());
  }
  match last {
    Some(Component::Normal(name)) => {
      Ok(resolve_real_path_inner(parent, symlinks_followed)?.join(name))
    }
    Some(Component::ParentDir) => {
      let mut resolved = resolve_real_path_inner(parent, symlinks_followed)?;
      resolved.pop();
      Ok(resolved)
    }
    Some(Component::CurDir) => resolve_real_path_inner(parent, symlinks_followed),
    _ => Ok(path.to_path_buf()),
  }
}

/// `.<name>.<nonce>.tmp`, the nonce being `<pid>g<nanoseconds>g<counter>` in hex (`g` cannot be a digit, so
/// the parts never run together): the shape `isTempFileName` (src/storage/adapters/temp-file-name.ts,
/// `[0-9a-z]+`) recognizes, so leftovers of a crash are cleaned up by the app.
fn temp_name(name: &std::ffi::OsStr) -> OsString {
  static COUNTER: AtomicU64 = AtomicU64::new(0);
  let nanos = SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map_or(0, |d| d.as_nanos());
  let count = COUNTER.fetch_add(1, Ordering::Relaxed);
  let mut temp = OsString::from(".");
  temp.push(name);
  temp.push(format!(".{:x}g{:x}g{:x}.tmp", std::process::id(), nanos, count));
  temp
}

/// Flushes `file` to the disk. `File::sync_all` is `fcntl(F_FULLFSYNC)` on Apple platforms, and std does
/// not fall back to `fsync` when a volume refuses it (some network shares, some external drives), so on
/// macOS the fallback is made here. Elsewhere `sync_all` is `fsync` / `FlushFileBuffers`.
fn sync_file(file: &fs::File) -> io::Result<()> {
  #[cfg(target_os = "macos")]
  {
    flush_with_fallback(|| full_fsync(file), || plain_fsync(file))
  }
  #[cfg(not(target_os = "macos"))]
  {
    file.sync_all()
  }
}

/// The full flush is tried first; when it fails, whatever the reason, the plain flush is tried, and only
/// when that fails too is it an error (the error of the plain one). SQLite, libuv and LevelDB fall back on
/// any error of `F_FULLFSYNC` the same way (Go on `ENOTSUP` only): a volume that cannot do it answers with
/// different codes (`ENOTSUP`, `ENOTTY`, `EINVAL`, `EOPNOTSUPP`), and a real I/O failure shows up in the
/// plain flush as well, so nothing is hidden by trying it.
#[cfg(any(target_os = "macos", test))]
fn flush_with_fallback(
  full: impl FnOnce() -> io::Result<()>,
  plain: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
  full().or_else(|_| plain())
}

#[cfg(target_os = "macos")]
fn retry_on_interrupt(mut call: impl FnMut() -> libc::c_int) -> io::Result<()> {
  loop {
    if call() != -1 {
      return Ok(());
    }
    let error = io::Error::last_os_error();
    if error.kind() != io::ErrorKind::Interrupted {
      return Err(error);
    }
  }
}

/// What std's `File::sync_all` does on Apple platforms.
#[cfg(target_os = "macos")]
fn full_fsync(file: &fs::File) -> io::Result<()> {
  use std::os::fd::AsRawFd;
  // SAFETY: the descriptor is open for as long as `file` is borrowed.
  retry_on_interrupt(|| unsafe { libc::fcntl(file.as_raw_fd(), libc::F_FULLFSYNC) })
}

#[cfg(target_os = "macos")]
fn plain_fsync(file: &fs::File) -> io::Result<()> {
  use std::os::fd::AsRawFd;
  // SAFETY: as above.
  retry_on_interrupt(|| unsafe { libc::fsync(file.as_raw_fd()) })
}

#[cfg(unix)]
fn sync_dir(dir: &Path) -> io::Result<()> {
  sync_file(&fs::File::open(dir)?)
}

#[cfg(not(unix))]
fn sync_dir(_dir: &Path) -> io::Result<()> {
  // A folder cannot be flushed through std on Windows; see the module comment.
  Ok(())
}

fn io_error(what: &str, path: &Path, error: io::Error) -> String {
  format!("failed to {what} {}: {error}", path.display())
}

/// Writes `data` to `target` so that a crash leaves either the old file or the new one. A name that
/// Windows turns into another one (`is_windows_alias`) is refused first, then `authorize` is asked about the
/// target and about the temporary file, all before anything is created. On an error before the rename the
/// target is untouched and the temporary file is removed.
fn write_atomic(
  target: &Path,
  data: &[u8],
  authorize: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
  write_atomic_with(target, data, authorize, &flush_folder)
}

/// The folder flush `write_atomic` is wired to.
fn flush_folder(dir: &Path) -> io::Result<()> {
  #[cfg(test)]
  tests::FLUSHED_FOLDERS.with(|folders| folders.borrow_mut().push(dir.to_path_buf()));
  sync_dir(dir)
}

/// `write_atomic` with the folder flush given, so that a test can make it fail.
fn write_atomic_with(
  target: &Path,
  data: &[u8],
  authorize: &dyn Fn(&Path) -> Result<(), String>,
  flush_dir: &dyn Fn(&Path) -> io::Result<()>,
) -> Result<(), String> {
  if target.file_name().is_some_and(is_windows_alias) {
    return Err(forbidden(target));
  }
  authorize(target)?;
  let (Some(dir), Some(name)) = (target.parent(), target.file_name()) else {
    return Err(format!("no file name in path: {}", target.display()));
  };
  let temp = dir.join(temp_name(name));
  authorize(&temp)?;

  // `create_new`: never follow or reuse a file that is already there; it is not ours to remove either.
  let mut file = OpenOptions::new()
    .write(true)
    .create_new(true)
    .open(&temp)
    .map_err(|e| io_error("create the temporary file", &temp, e))?;
  let written = file
    .write_all(data)
    .and_then(|()| sync_file(&file))
    .map_err(|e| io_error("write", &temp, e));
  // The handle is closed before the rename (Windows cannot rename an open file).
  drop(file);
  let swapped = written.and_then(|()| {
    fs::rename(&temp, target)
      .map_err(|e| format!("failed to replace {} with {}: {e}", target.display(), temp.display()))
  });
  if let Err(error) = swapped {
    let _ = fs::remove_file(&temp);
    return Err(error);
  }
  // The file is replaced and its content was flushed before the rename, so a failure to flush the folder
  // is not a failed write: the data is in place, only the durability of the rename itself through a power
  // loss is not guaranteed. Reporting it would show "not saved" for a file that is saved.
  if let Err(error) = flush_dir(dir) {
    eprintln!("write_file_atomic: {}", io_error("flush the folder", dir, error));
  }
  Ok(())
}

/// `%XX` escapes of a header value (what JS `encodeURIComponent` made) back to the path.
fn decode_path(raw: &[u8]) -> Result<String, String> {
  let mut bytes = Vec::with_capacity(raw.len());
  let mut rest = raw.iter();
  while let Some(&byte) = rest.next() {
    if byte != b'%' {
      bytes.push(byte);
      continue;
    }
    let hex = |b: Option<&u8>| {
      b.and_then(|b| (*b as char).to_digit(16))
        .ok_or("bad percent escape in the path")
    };
    let high = hex(rest.next())?;
    let low = hex(rest.next())?;
    bytes.push(u8::try_from(high * 16 + low).map_err(|_| "bad percent escape in the path")?);
  }
  String::from_utf8(bytes).map_err(|_| "path is not a valid UTF-8".to_string())
}

/// The path of the request header. Same refusal of `..` as the plugin's `SafeFilePath`.
fn path_from_header(raw: &[u8]) -> Result<PathBuf, String> {
  let path = SafePathBuf::new(PathBuf::from(decode_path(raw)?))
    .map_err(|reason| format!("forbidden path: {reason}"))?;
  Ok(path.as_ref().to_path_buf())
}

/// Request: raw body = the bytes, header `path` = the percent-encoded path (like the plugin's `write_file`).
#[tauri::command]
pub async fn write_file_atomic<R: Runtime>(
  webview: Webview<R>,
  grant: FsGrant,
  request: Request<'_>,
) -> Result<(), String> {
  let raw = request.headers().get("path").ok_or("missing file path")?;
  let path = path_from_header(raw.as_bytes())?;
  let InvokeBody::Raw(data) = request.body() else {
    return Err("unexpected invoke body".into());
  };
  let policy = Policy::new(&webview, &grant)?;
  write_atomic(&path, data, &|p| policy.authorize(p))
}

#[cfg(test)]
mod tests {
  use super::*;

  thread_local! {
    /// The folders `flush_folder` was asked to flush on this thread.
    pub(super) static FLUSHED_FOLDERS: std::cell::RefCell<Vec<PathBuf>> = const { std::cell::RefCell::new(Vec::new()) };
  }

  struct TestDir(PathBuf);

  impl TestDir {
    fn new(label: &str) -> Self {
      static COUNTER: AtomicU64 = AtomicU64::new(0);
      let unique = format!(
        "ssd109-{label}-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
      );
      let dir = fs::canonicalize(std::env::temp_dir())
        .expect("temp dir")
        .join(unique);
      fs::create_dir_all(&dir).expect("create test dir");
      Self(dir)
    }

    fn path(&self) -> &Path {
      &self.0
    }

    fn names(&self, dir: &Path) -> Vec<String> {
      let mut names: Vec<String> = fs::read_dir(dir)
        .expect("read dir")
        .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
        .collect();
      names.sort();
      names
    }
  }

  impl Drop for TestDir {
    fn drop(&mut self) {
      let _ = fs::remove_dir_all(&self.0);
    }
  }

  /// Allows everything that really lies below `root`, resolving links like `Policy::authorize` does.
  fn below(root: &Path) -> impl Fn(&Path) -> Result<(), String> {
    let root = fs::canonicalize(root).expect("root");
    move |path| {
      let real = resolve_real_path(path).map_err(|_| forbidden(path))?;
      if real.starts_with(&root) {
        Ok(())
      } else {
        Err(forbidden(path))
      }
    }
  }

  #[test]
  fn writes_a_new_file() {
    let dir = TestDir::new("new");
    let target = dir.path().join("a.json");
    write_atomic(&target, b"{\"v\":1}", &below(dir.path())).expect("write");
    assert_eq!(fs::read(&target).expect("read"), b"{\"v\":1}");
    assert_eq!(dir.names(dir.path()), ["a.json"]);
  }

  #[test]
  fn replaces_an_existing_file_and_binary_content() {
    let dir = TestDir::new("replace");
    let target = dir.path().join("a.png");
    fs::write(&target, b"old content that is longer").expect("seed");
    let png = [0x89, b'P', b'N', b'G', 0, 0xff, 0x1a, 0];
    write_atomic(&target, &png, &below(dir.path())).expect("write");
    assert_eq!(fs::read(&target).expect("read"), png);
    assert_eq!(dir.names(dir.path()), ["a.png"]);
  }

  #[test]
  fn an_empty_body_makes_an_empty_file() {
    let dir = TestDir::new("empty");
    let target = dir.path().join("a.txt");
    fs::write(&target, b"old").expect("seed");
    write_atomic(&target, b"", &below(dir.path())).expect("write");
    assert_eq!(fs::read(&target).expect("read"), b"");
  }

  #[test]
  fn refuses_a_target_outside_the_allowed_folder_and_creates_nothing() {
    let root = TestDir::new("allowed");
    let outside = TestDir::new("outside");
    let target = outside.path().join("a.json");
    let error = write_atomic(&target, b"x", &below(root.path())).expect_err("must refuse");
    assert!(error.contains("forbidden path"), "{error}");
    assert!(outside.names(outside.path()).is_empty());
    assert!(root.names(root.path()).is_empty());
  }

  #[test]
  fn refuses_when_only_the_temporary_file_is_outside_the_scope() {
    let dir = TestDir::new("tempscope");
    let target = dir.path().join("a.json");
    fs::write(&target, b"old").expect("seed");
    // A scope that, like a literal-leading-dot scope, lets the target through but not a hidden sibling.
    let no_hidden = |path: &Path| {
      let hidden = path
        .file_name()
        .is_some_and(|n| n.to_string_lossy().starts_with('.'));
      if hidden { Err(forbidden(path)) } else { Ok(()) }
    };
    let error = write_atomic(&target, b"new", &no_hidden).expect_err("must refuse");
    assert!(error.contains("forbidden path"), "{error}");
    assert_eq!(fs::read(&target).expect("read"), b"old");
    assert_eq!(dir.names(dir.path()), ["a.json"]);
  }

  #[test]
  fn an_error_leaves_no_temporary_file_and_the_target_untouched() {
    let dir = TestDir::new("fail");
    // A directory cannot be replaced by a file: the rename fails after the temporary file was written.
    let target = dir.path().join("taken");
    fs::create_dir(&target).expect("dir");
    fs::write(target.join("inner.txt"), b"keep").expect("seed");
    let error = write_atomic(&target, b"new", &below(dir.path())).expect_err("rename must fail");
    assert!(error.contains("failed to replace"), "{error}");
    assert_eq!(dir.names(dir.path()), ["taken"]);
    assert_eq!(fs::read(target.join("inner.txt")).expect("read"), b"keep");
  }

  #[test]
  fn a_missing_folder_is_an_error_and_creates_nothing() {
    let dir = TestDir::new("nofolder");
    let target = dir.path().join("missing").join("a.json");
    let error = write_atomic(&target, b"x", &below(dir.path())).expect_err("must fail");
    assert!(error.contains("failed to create the temporary file"), "{error}");
    assert!(dir.names(dir.path()).is_empty());
  }

  #[test]
  fn a_path_without_a_file_name_is_refused() {
    let dir = TestDir::new("noname");
    let error = write_atomic(Path::new("/"), b"x", &|_| Ok(())).expect_err("must fail");
    assert!(error.contains("no file name"), "{error}");
    assert!(dir.names(dir.path()).is_empty());
  }

  #[test]
  fn the_temporary_name_has_the_shape_the_app_cleans_up() {
    // src/storage/adapters/temp-file-name.ts: /^\..+\.[0-9a-z]+\.tmp$/
    let name = temp_name(std::ffi::OsStr::new("project.json"))
      .into_string()
      .expect("utf-8");
    let inner = name
      .strip_prefix(".project.json.")
      .and_then(|rest| rest.strip_suffix(".tmp"))
      .expect("shape");
    // pid, nanoseconds and counter, each in hex, apart by `g`: [0-9a-z]+ as a whole.
    let parts: Vec<&str> = inner.split('g').collect();
    assert_eq!(parts.len(), 3, "{inner}");
    for part in parts {
      assert!(!part.is_empty() && part.chars().all(|c| c.is_ascii_hexdigit()), "{inner}");
    }
    assert_ne!(
      OsString::from(name),
      temp_name(std::ffi::OsStr::new("project.json"))
    );
  }

  #[test]
  fn decodes_what_encode_uri_component_makes() {
    assert_eq!(decode_path(b"/a%20b/%D0%BF%D1%80.json").as_deref(), Ok("/a b/пр.json"));
    assert_eq!(decode_path(b"C%3A%5Cx").as_deref(), Ok("C:\\x"));
    assert!(decode_path(b"/a%2").is_err());
    assert!(decode_path(b"/a%zz").is_err());
    assert!(decode_path(b"%ff").is_err());
  }

  #[test]
  fn parent_components_are_refused_before_any_resolution() {
    assert!(SafePathBuf::new(PathBuf::from("/allowed/../etc/x")).is_err());
    assert!(SafePathBuf::new(PathBuf::from("/allowed/./x")).is_ok());
  }

  #[test]
  fn resolves_a_path_that_does_not_exist_through_its_existing_folder() {
    let dir = TestDir::new("resolve");
    let real = fs::canonicalize(dir.path()).expect("canon");
    let resolved = resolve_real_path(&dir.path().join("a").join("b.txt")).expect("resolve");
    assert_eq!(resolved, real.join("a").join("b.txt"));
  }

  #[cfg(unix)]
  #[test]
  fn refuses_a_write_through_a_symlinked_folder_that_leaves_the_allowed_folder() {
    let root = TestDir::new("link-root");
    let outside = TestDir::new("link-outside");
    std::os::unix::fs::symlink(outside.path(), root.path().join("link")).expect("symlink");
    let target = root.path().join("link").join("a.json");
    let error = write_atomic(&target, b"x", &below(root.path())).expect_err("must refuse");
    assert!(error.contains("forbidden path"), "{error}");
    assert!(outside.names(outside.path()).is_empty());
  }

  #[cfg(unix)]
  #[test]
  fn refuses_a_write_over_a_dangling_symlink_that_points_outside() {
    let root = TestDir::new("dangling-root");
    let outside = TestDir::new("dangling-outside");
    let victim = outside.path().join("victim.txt");
    std::os::unix::fs::symlink(&victim, root.path().join("a.json")).expect("symlink");
    let error = write_atomic(&root.path().join("a.json"), b"x", &below(root.path()))
      .expect_err("must refuse");
    assert!(error.contains("forbidden path"), "{error}");
    assert!(!victim.exists());
    assert!(outside.names(outside.path()).is_empty());
  }

  #[cfg(unix)]
  #[test]
  fn refuses_a_link_outside_that_points_into_the_allowed_folder() {
    // The rename would replace the link, which lies outside, although what it points to is allowed.
    let root = TestDir::new("into-root");
    let outside = TestDir::new("into-outside");
    let inside = root.path().join("real.txt");
    fs::write(&inside, b"old").expect("seed");
    let link = outside.path().join("link.txt");
    std::os::unix::fs::symlink(&inside, &link).expect("symlink");
    let error = write_atomic(&link, b"new", &below(root.path())).expect_err("must refuse");
    assert!(error.contains("forbidden path"), "{error}");
    assert_eq!(fs::read(&inside).expect("read"), b"old");
    assert!(fs::symlink_metadata(&link).expect("meta").file_type().is_symlink());
  }

  #[cfg(unix)]
  #[test]
  fn a_symlink_target_inside_the_allowed_folder_is_replaced_not_followed() {
    let root = TestDir::new("link-inside");
    let real_file = root.path().join("real.txt");
    fs::write(&real_file, b"old").expect("seed");
    let link = root.path().join("link.txt");
    std::os::unix::fs::symlink(&real_file, &link).expect("symlink");
    write_atomic(&link, b"new", &below(root.path())).expect("write");
    assert_eq!(fs::read(&real_file).expect("read"), b"old");
    assert_eq!(fs::read(&link).expect("read"), b"new");
    assert!(!fs::symlink_metadata(&link).expect("meta").file_type().is_symlink());
  }

  #[cfg(unix)]
  #[test]
  fn flushes_a_folder() {
    let dir = TestDir::new("syncdir");
    sync_dir(dir.path()).expect("sync folder");
    assert!(sync_dir(&dir.path().join("missing")).is_err());
  }

  #[test]
  fn a_failed_folder_flush_after_the_rename_is_not_a_failed_write() {
    let dir = TestDir::new("flushfail");
    let target = dir.path().join("a.json");
    fs::write(&target, b"old").expect("seed");
    let flushed = std::cell::Cell::new(false);
    let refuse = |_: &Path| {
      flushed.set(true);
      Err(io::Error::other("folder flush refused"))
    };
    write_atomic_with(&target, b"new", &below(dir.path()), &refuse).expect("saved");
    assert!(flushed.get(), "the folder flush must have been tried");
    assert_eq!(fs::read(&target).expect("read"), b"new");
    assert_eq!(dir.names(dir.path()), ["a.json"]);
  }

  #[test]
  fn a_failure_before_the_rename_is_still_an_error_whatever_the_folder_flush_says() {
    let dir = TestDir::new("flushok");
    let target = dir.path().join("taken");
    fs::create_dir(&target).expect("dir");
    let error = write_atomic_with(&target, b"new", &below(dir.path()), &|_| Ok(()))
      .expect_err("rename must fail");
    assert!(error.contains("failed to replace"), "{error}");
  }

  #[test]
  fn the_full_flush_falls_back_to_the_plain_one_and_only_both_failing_is_an_error() {
    use std::cell::Cell;
    let refused = || Err(io::Error::from_raw_os_error(45)); // ENOTSUP on macOS

    let plain_calls = Cell::new(0);
    let plain = || {
      plain_calls.set(plain_calls.get() + 1);
      Ok(())
    };
    assert!(flush_with_fallback(refused, plain).is_ok());
    assert_eq!(plain_calls.get(), 1);

    // No fallback when the full flush works.
    let plain_calls = Cell::new(0);
    let plain = || {
      plain_calls.set(plain_calls.get() + 1);
      Ok(())
    };
    assert!(flush_with_fallback(|| Ok(()), plain).is_ok());
    assert_eq!(plain_calls.get(), 0);

    // Another kind of failure of the full flush is tried with the plain one too.
    assert!(flush_with_fallback(|| Err(io::Error::from_raw_os_error(5)), || Ok(())).is_ok());

    // Both fail: the error is the one of the plain flush.
    let error = flush_with_fallback(refused, || Err(io::Error::from_raw_os_error(5)))
      .expect_err("both failed");
    assert_eq!(error.raw_os_error(), Some(5));
  }

  #[cfg(target_os = "macos")]
  #[test]
  fn a_file_that_refuses_the_full_flush_is_flushed_with_the_plain_one() {
    // /dev/null answers F_FULLFSYNC with ENODEV and fsync with success: a stand-in for a volume that does
    // not support the full flush, which std's `sync_all` (F_FULLFSYNC only) turns into an error.
    let file = fs::File::open("/dev/null").expect("open");
    assert!(full_fsync(&file).is_err());
    assert!(file.sync_all().is_err());
    sync_file(&file).expect("falls back to fsync");
  }

  #[cfg(target_os = "macos")]
  #[test]
  fn both_flushes_work_on_a_real_file_and_a_real_folder() {
    let dir = TestDir::new("realsync");
    let file = fs::File::create(dir.path().join("a.txt")).expect("file");
    full_fsync(&file).expect("full");
    plain_fsync(&file).expect("plain");
    sync_file(&file).expect("sync_file");
    sync_dir(dir.path()).expect("folder");
  }

  // The tests below run the real scope check (`Policy`) on a mock app, with the scope of
  // capabilities/default.json and the file the persisted-scope plugin forbids.

  const CAPABILITY: &str = include_str!("../capabilities/default.json");
  const TAURI_CONF: &str = include_str!("../tauri.conf.json");

  /// A mock app whose `plugins` section of the config is `plugins` (an object of plugin name → config).
  fn mock_app_with_plugins(plugins: serde_json::Value) -> tauri::App<tauri::test::MockRuntime> {
    use tauri::test::{mock_builder, mock_context, noop_assets};
    let mut context = mock_context(noop_assets());
    context.config_mut().plugins =
      tauri::utils::config::PluginConfig(serde_json::from_value(plugins).expect("plugins"));
    mock_builder().build(context).expect("mock app")
  }

  /// `plugins.fs.requireLiteralLeadingDot` of tauri.conf.json, as the file says it.
  fn conf_literal_dot() -> Option<bool> {
    let conf: serde_json::Value = serde_json::from_str(TAURI_CONF).expect("tauri.conf.json");
    conf["plugins"]["fs"]["requireLiteralLeadingDot"].as_bool()
  }

  /// A real `Policy` over a temporary "home": the `fs:scope` entries of the capability with `$DOCUMENT` and
  /// `$APPCONFIG` replaced by folders there, plus `<appconfig>/.persisted-scope` forbidden in the run-time
  /// scope, as the persisted-scope plugin does (`forbid_file`). The app has the `plugins` section of
  /// tauri.conf.json, so `Policy::from_entries` reads the leading-dot rule from it. On macOS `$APPCONFIG` is
  /// the app data folder.
  struct Home {
    dir: TestDir,
    documents: PathBuf,
    appconfig: PathBuf,
    policy: Policy,
    // The mock app has to outlive the scopes made from it.
    _app: tauri::App<tauri::test::MockRuntime>,
  }

  impl Home {
    fn new(label: &str) -> Self {
      Self::with_deny(label, &[])
    }

    /// `deny`: names in the app config folder that the capability scope forbids (it forbids none itself).
    fn with_deny(label: &str, deny: &[&str]) -> Self {
      let dir = TestDir::new(label);
      let documents = dir.path().join("Documents");
      let appconfig = dir.path().join("config").join("com.singularity.systemdesign");
      fs::create_dir_all(documents.join("singularity-system-design")).expect("documents");
      fs::create_dir_all(&appconfig).expect("appconfig");
      let conf: serde_json::Value = serde_json::from_str(TAURI_CONF).expect("tauri.conf.json");
      let app = mock_app_with_plugins(conf["plugins"].clone());

      let capability: serde_json::Value = serde_json::from_str(CAPABILITY).expect("capability");
      let allow: Vec<PathBuf> = capability["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .find(|p| p["identifier"] == "fs:scope")
        .expect("fs:scope permission")["allow"]
        .as_array()
        .expect("allow")
        .iter()
        .map(|entry| {
          let raw = entry["path"].as_str().expect("path");
          [("$DOCUMENT", &documents), ("$APPCONFIG", &appconfig)]
            .iter()
            .find_map(|(variable, folder)| {
              raw
                .strip_prefix(variable)
                .map(|rest| PathBuf::from(format!("{}{rest}", folder.display())))
            })
            .unwrap_or_else(|| panic!("a variable of the scope that the test does not know: {raw}"))
        })
        .collect();
      assert_eq!(allow.len(), 4, "{allow:?}");

      let runtime = tauri::fs::Scope::new(
        &app,
        &FsScope::Scope {
          allow: Vec::new(),
          deny: Vec::new(),
          require_literal_leading_dot: conf_literal_dot(),
        },
      )
      .expect("run-time scope");
      runtime
        .forbid_file(appconfig.join(".persisted-scope"))
        .expect("forbid the state file");
      let deny = deny.iter().map(|name| appconfig.join(name)).collect();
      let policy = Policy::from_entries(&app, runtime, allow, deny).expect("policy");
      Self {
        dir,
        documents,
        appconfig,
        policy,
        _app: app,
      }
    }

    fn projects(&self) -> PathBuf {
      self.documents.join("singularity-system-design")
    }

    /// What the command does after it has the request: the header, the scope check, the write.
    fn write(&self, path: &Path, data: &[u8]) -> Result<(), String> {
      let path = path_from_header(path.to_str().expect("utf-8").as_bytes())?;
      write_atomic(&path, data, &|p| self.policy.authorize(p))
    }
  }

  #[test]
  fn the_real_scope_lets_the_projects_folder_and_the_app_config_folder_through() {
    let home = Home::new("real-allow");
    let nested = home.projects().join("p1");
    fs::create_dir(&nested).expect("nested");
    for target in [
      nested.join("project.json"),
      home.projects().join("a.json"),
      home.appconfig.join("settings.json"),
    ] {
      home.write(&target, b"one").expect("write");
      home.write(&target, b"two").expect("replace");
      assert_eq!(fs::read(&target).expect("read"), b"two");
    }
    assert_eq!(home.dir.names(&nested), ["project.json"]);
    assert_eq!(home.dir.names(&home.appconfig), ["settings.json"]);
  }

  #[test]
  fn the_real_scope_refuses_everything_outside_the_two_folders() {
    let home = Home::new("real-outside");
    let outside = [
      home.dir.path().join("x.txt"),
      home.documents.join("x.txt"),
      home.documents.join("singularity-system-design-evil").join("x.txt"),
      home.appconfig.with_file_name("other-app").join("x.txt"),
    ];
    for target in outside {
      let error = home.write(&target, b"x").expect_err("must refuse");
      assert!(error.contains("forbidden path"), "{target:?}: {error}");
      assert!(!target.exists(), "{target:?}");
    }
    assert!(home.dir.names(&home.documents).iter().all(|n| n == "singularity-system-design"));
    assert!(home.dir.names(&home.appconfig).is_empty());
  }

  #[test]
  fn the_real_scope_refuses_the_state_file_of_the_scope_under_any_case() {
    let home = Home::new("real-state");
    for name in [
      ".persisted-scope",
      ".PERSISTED-SCOPE",
      ".Persisted-Scope",
      ".persisted-SCOPE",
    ] {
      let error = home
        .write(&home.appconfig.join(name), b"attacker")
        .expect_err(name);
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
  }

  #[test]
  fn the_real_scope_keeps_an_existing_state_file_whatever_the_case_of_the_request() {
    let home = Home::new("real-state-exists");
    let state = home.appconfig.join(".persisted-scope");
    fs::write(&state, b"saved").expect("seed");
    for name in [".persisted-scope", ".PERSISTED-SCOPE"] {
      home
        .write(&home.appconfig.join(name), b"attacker")
        .expect_err(name);
    }
    assert_eq!(fs::read(&state).expect("read"), b"saved");
    assert_eq!(home.dir.names(&home.appconfig), [".persisted-scope"]);
  }

  #[test]
  fn the_real_scope_refuses_a_parent_component() {
    let home = Home::new("real-dotdot");
    let escape = home.projects().join("..").join("x.txt");
    let error = home.write(&escape, b"x").expect_err("must refuse");
    assert!(error.contains("forbidden path"), "{error}");
    // Without the header check the resolution of the path alone still puts it outside.
    assert!(home.policy.authorize(&escape).is_err());
    assert!(!home.documents.join("x.txt").exists());
  }

  #[cfg(unix)]
  #[test]
  fn the_real_scope_refuses_a_link_that_leads_out_or_to_the_state_file() {
    let home = Home::new("real-links");
    let outside = TestDir::new("real-links-outside");
    std::os::unix::fs::symlink(outside.path(), home.projects().join("out")).expect("symlink");
    let error = home
      .write(&home.projects().join("out").join("a.json"), b"x")
      .expect_err("must refuse");
    assert!(error.contains("forbidden path"), "{error}");
    assert!(outside.names(outside.path()).is_empty());

    // A harmless name that is a link to the state file: what the OS would write to is forbidden.
    std::os::unix::fs::symlink(
      home.appconfig.join(".persisted-scope"),
      home.appconfig.join("innocent.json"),
    )
    .expect("symlink");
    let error = home
      .write(&home.appconfig.join("innocent.json"), b"x")
      .expect_err("must refuse");
    assert!(error.contains("forbidden path"), "{error}");
    assert!(!home.appconfig.join(".persisted-scope").exists());
  }

  #[test]
  fn a_scope_entry_of_the_capability_is_read_like_the_plugin_reads_it() {
    use tauri::test::{mock_builder, mock_context, noop_assets};
    let app = mock_builder()
      .build(mock_context(noop_assets()))
      .expect("mock app");
    let entry = |raw: &str| {
      ScopeEntry::deserialize(app.handle(), Value::String(raw.to_string()))
        .expect("entry")
        .path
    };
    // `$APPCONFIG` only: `$DOCUMENT` has no folder on a Linux machine without user-dirs.
    let all = entry("$APPCONFIG/**").expect("path");
    assert!(all.ends_with("**"), "{all:?}");
    assert!(entry("$APPCONFIG").is_some());
  }

  #[test]
  fn a_scope_entry_may_be_an_object_with_a_path_like_in_the_capability() {
    // capabilities/default.json writes its `fs:scope` entries as `{ "path": ... }`.
    let app = mock_app_with_plugins(serde_json::json!({}));
    let object = Value::Map(std::collections::BTreeMap::from([(
      "path".to_string(),
      Value::String("$APPCONFIG/**".to_string()),
    )]));
    let from_object = ScopeEntry::deserialize(app.handle(), object)
      .expect("entry")
      .path;
    let from_string = ScopeEntry::deserialize(app.handle(), Value::String("$APPCONFIG/**".into()))
      .expect("entry")
      .path;
    assert!(
      from_object.as_ref().is_some_and(|p| p.ends_with("**")),
      "{from_object:?}"
    );
    assert_eq!(from_object, from_string);
    // Neither a string nor an object with a path: an error, not an empty entry.
    let no_path = Value::Map(std::collections::BTreeMap::from([(
      "other".to_string(),
      Value::String("x".to_string()),
    )]));
    assert!(ScopeEntry::deserialize(app.handle(), no_path).is_err());
    assert!(ScopeEntry::deserialize(app.handle(), Value::Bool(true)).is_err());
  }

  #[test]
  fn the_leading_dot_rule_comes_from_the_plugins_section_of_the_config() {
    // The file says `false`; the real policy of `Home` has to say the same.
    assert_eq!(conf_literal_dot(), Some(false));
    assert!(!Home::new("dot-conf").policy.literal_dot);

    let from_config = |plugins: serde_json::Value| {
      let app = mock_app_with_plugins(plugins);
      let runtime = tauri::fs::Scope::new(
        &app,
        &FsScope::Scope {
          allow: Vec::new(),
          deny: Vec::new(),
          require_literal_leading_dot: None,
        },
      )
      .expect("scope");
      Policy::from_entries(&app, runtime, Vec::new(), Vec::new())
        .expect("policy")
        .literal_dot
    };
    assert!(from_config(
      serde_json::json!({ "fs": { "requireLiteralLeadingDot": true } })
    ));
    assert!(!from_config(
      serde_json::json!({ "fs": { "requireLiteralLeadingDot": false } })
    ));
    // Not set: the plugin's default.
    assert_eq!(from_config(serde_json::json!({})), cfg!(unix));
    assert_eq!(from_config(serde_json::json!({ "fs": {} })), cfg!(unix));
  }

  #[test]
  fn write_atomic_flushes_the_folder_of_the_target() {
    let dir = TestDir::new("flush-wired");
    let target = dir.path().join("a.json");
    FLUSHED_FOLDERS.with(|folders| folders.borrow_mut().clear());
    write_atomic(&target, b"x", &below(dir.path())).expect("write");
    let flushed = FLUSHED_FOLDERS.with(|folders| folders.borrow().clone());
    assert_eq!(flushed, [dir.path().to_path_buf()]);
    // A refused write flushes nothing.
    FLUSHED_FOLDERS.with(|folders| folders.borrow_mut().clear());
    assert!(write_atomic(&target, b"x", &|p| Err(forbidden(p))).is_err());
    assert!(FLUSHED_FOLDERS.with(|folders| folders.borrow().is_empty()));
  }

  // Folding: the characters below were checked against std (`char::to_uppercase` / `to_lowercase`).

  #[test]
  fn folding_maps_what_file_systems_take_for_one_letter_to_that_letter() {
    let cases: [(&str, &str); 24] = [
      ("\u{017F}", "s"),            // ſ, long s: upper case is S
      ("\u{212A}", "k"),            // K, Kelvin sign: lower case is k
      ("\u{0131}", "i"),            // ı, dotless i: upper case is I
      ("\u{0130}", "i"),            // İ: lower case is i + U+0307, and the mark is dropped
      ("\u{00DF}", "ss"),           // ß
      ("\u{1E9E}", "ss"),           // ẞ: ß first, then ss
      ("\u{FB00}", "ff"),           // ﬀ
      ("\u{FB01}", "fi"),           // ﬁ
      ("\u{FB02}", "fl"),           // ﬂ
      ("\u{FB03}", "ffi"),          // ﬃ
      ("\u{FB04}", "ffl"),          // ﬄ
      ("\u{FB05}", "st"),           // ﬅ, long s t
      ("\u{FB06}", "st"),           // ﬆ
      ("\u{FF53}", "s"),            // ｓ, full-width
      ("\u{FF33}", "s"),            // Ｓ, full-width capital
      ("\u{FF0D}", "-"),            // －, full-width hyphen
      ("\u{FF0E}", "."),            // ．, full-width full stop
      ("\u{037E}", ";"),            // Greek question mark, canonically `;`
      ("\u{1FEF}", "`"),            // Greek varia, canonically a grave accent
      ("s\u{0307}", "s"),           // s + combining dot above
      ("s\u{200D}c", "sc"),         // zero width joiner
      ("s\u{00AD}c", "sc"),         // soft hyphen
      ("S", "s"),
      (".Persisted-SCOPE", ".persisted-scope"),
    ];
    for (raw, folded) in cases {
      assert_eq!(fold(raw, false), folded, "{raw:?}");
      assert_eq!(fold(raw, true), folded, "{raw:?} collapsed");
    }
    // What is not ASCII after that stays in the first folding and is one stand-in per run in the second.
    assert_eq!(fold("Схема 1.json", false), "схема 1.json");
    assert_eq!(fold("Схема 1.json", true), format!("{NON_ASCII} 1.json"));
    assert_eq!(fold("\u{0439}", true), fold("\u{0438}\u{0306}", true));
    assert_ne!(fold("\u{0439}", false), fold("\u{0438}\u{0306}", false));
  }

  fn forbidden_by(pattern: &str, path: &str) -> bool {
    let pattern = glob::Pattern::new(pattern).expect("pattern");
    let options = glob::MatchOptions {
      require_literal_separator: true,
      require_literal_leading_dot: false,
      ..Default::default()
    };
    matches_folded([&pattern], Path::new(path), options)
  }

  #[test]
  fn folded_matching_catches_the_spellings_of_a_forbidden_name() {
    assert!(forbidden_by("/c/.persisted-scope", "/c/.persi\u{017F}ted-\u{017F}cope"));
    assert!(forbidden_by("/c/.token-key", "/c/.token-\u{212A}ey"));
    assert!(forbidden_by("/c/.past", "/c/.pa\u{FB05}"));
    assert!(forbidden_by("/c/.office", "/c/.o\u{FB03}ce"));
    assert!(forbidden_by("/c/.strasse", "/c/.stra\u{00DF}e"));
    assert!(forbidden_by("/c/.strasse", "/c/.stra\u{1E9E}e"));
    assert!(forbidden_by("/c/.iris", "/c/.\u{0130}r\u{0131}\u{017F}"));
    assert!(forbidden_by("/c/.libre", "/c/.\u{FF4C}\u{FF49}bre"));
    // A non-ASCII name of the pattern: other case, and the other form of the letter.
    assert!(forbidden_by("/c/\u{0437}\u{0430}\u{0439}", "/c/\u{0417}\u{0410}\u{0419}"));
    assert!(forbidden_by("/c/\u{0437}\u{0430}\u{0439}", "/c/\u{0437}\u{0430}\u{0438}\u{0306}"));
    // Folders count too, not only the last name.
    assert!(forbidden_by("/c/secret/**", "/c/\u{017F}ecret/a/b.json"));
    // The wildcards of the pattern keep working.
    assert!(forbidden_by("/c/.persisted-*", "/c/.persi\u{017F}ted-x"));
    // Names that are other names stay allowed.
    assert!(!forbidden_by("/c/.persisted-scope", "/c/.persisted-scopes"));
    assert!(!forbidden_by("/c/.persisted-scope", "/c/persisted-scope"));
    assert!(!forbidden_by("/c/.persisted-scope", "/c/\u{0421}\u{0445}\u{0435}\u{043C}\u{0430}.json"));
    assert!(!forbidden_by("/c/.persisted-scope", "/c/other/.persisted-scope"));
    assert!(!forbidden_by("/c/.persisted-scope", "/c/.persi\u{017F}ted-\u{017F}cope/x"));
  }

  #[test]
  fn a_pattern_that_does_not_compile_once_folded_forbids() {
    // `[U+0301]` is a class of one mark; folded, the mark is gone and `[]` is not a pattern.
    assert!(glob::Pattern::new("/c/[\u{0301}]").is_ok());
    assert!(forbidden_by("/c/[\u{0301}]", "/c/anything"));
  }

  #[test]
  fn the_real_scope_refuses_every_spelling_of_the_state_file_name() {
    let home = Home::new("real-spellings");
    for name in [
      ".persi\u{017F}ted-\u{017F}cope", // ſ twice: what APFS gives as `.persisted-scope`
      ".persi\u{017F}ted-scope",
      ".persisted-\u{017F}cope",
      ".PERSI\u{017F}TED-SCOPE",
      ".persi\u{FB06}ed-scope", // ﬆ
      ".persi\u{FB05}ed-scope", // ﬅ
      ".pers\u{0131}sted-scope", // dotless i
      ".pers\u{0130}sted-scope", // dotted capital i
      ".\u{FF50}\u{FF45}\u{FF52}\u{FF53}\u{FF49}\u{FF53}\u{FF54}\u{FF45}\u{FF44}\u{FF0D}\u{FF53}\u{FF43}\u{FF4F}\u{FF50}\u{FF45}",
      ".persi\u{0307}sted-scope", // a combining mark
      ".persisted\u{200D}-scope", // a zero width joiner
      ".persisted-scope\u{00AD}", // a soft hyphen
    ] {
      let error = home
        .write(&home.appconfig.join(name), b"attacker")
        .expect_err(name);
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
  }

  #[test]
  fn the_real_scope_keeps_a_state_file_that_lies_there_under_the_long_s_name() {
    let home = Home::new("real-state-long-s");
    let on_disk = home.appconfig.join(".persi\u{017F}ted-\u{017F}cope");
    fs::write(&on_disk, b"saved").expect("seed");
    for name in [
      ".PERSISTED-SCOPE",
      ".persisted-scope",
      ".persi\u{017F}ted-\u{017F}cope",
    ] {
      let error = home
        .write(&home.appconfig.join(name), b"attacker")
        .expect_err(name);
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert_eq!(fs::read(&on_disk).expect("read"), b"saved");
    assert_eq!(home.dir.names(&home.appconfig), [".persi\u{017F}ted-\u{017F}cope"]);
  }

  #[cfg(unix)]
  #[test]
  fn the_real_scope_refuses_the_name_of_the_state_file_even_as_a_link_to_an_allowed_file() {
    // The rename would replace the link, that is the state file's name, while what the link points to is
    // allowed: only the path as given tells.
    let home = Home::new("real-state-link");
    let inside = home.projects().join("a.json");
    fs::write(&inside, b"keep").expect("seed");
    for name in [".persisted-scope", ".persi\u{017F}ted-\u{017F}cope"] {
      let link = home.appconfig.join(name);
      std::os::unix::fs::symlink(&inside, &link).expect("symlink");
      let error = home.write(&link, b"attacker").expect_err(name);
      assert!(error.contains("forbidden path"), "{name}: {error}");
      assert!(fs::symlink_metadata(&link).expect("meta").file_type().is_symlink(), "{name}");
      fs::remove_file(&link).expect("remove link");
    }
    assert_eq!(fs::read(&inside).expect("read"), b"keep");
  }

  #[test]
  fn a_deny_of_the_capability_scope_holds_for_every_spelling() {
    // The capability forbids nothing today; the check of its forbidden paths is tested with one that does.
    let home = Home::with_deny("real-deny", &["secret.txt"]);
    for name in ["secret.txt", "SECRET.TXT", "\u{017F}ecret.txt", "secret.txt\u{200D}"] {
      let error = home
        .write(&home.appconfig.join(name), b"x")
        .expect_err(name);
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
    for name in ["secrets.txt", "public.txt"] {
      home.write(&home.appconfig.join(name), b"x").expect(name);
    }
    assert_eq!(home.dir.names(&home.appconfig), ["public.txt", "secrets.txt"]);
  }

  #[test]
  fn the_real_scope_refuses_names_that_windows_turns_into_other_names() {
    let home = Home::new("real-alias");
    for folder in [home.appconfig.clone(), home.projects()] {
      for name in [
        ".persisted-scope.",
        ".persisted-scope ",
        "settings.json.",
        "settings.json ",
        "settings.json. ",
        ".persisted-scope:stream",
        ".persisted-scope::$DATA",
        "settings.json:stream",
        "settings.json::$DATA",
        "a:b.json",
      ] {
        let error = home.write(&folder.join(name), b"x").expect_err(name);
        assert!(error.contains("forbidden path"), "{name}: {error}");
      }
      assert!(home.dir.names(&folder).iter().all(|n| n == "singularity-system-design"), "{folder:?}");
    }
  }

  #[test]
  fn the_real_scope_still_writes_ordinary_names() {
    let home = Home::new("real-ordinary");
    let names = [
      "project.json",
      "settings.json",
      "\u{0421}\u{0445}\u{0435}\u{043C}\u{0430} 1.json", // "Схема 1.json"
      "\u{043F}\u{0440}\u{043E}\u{0435}\u{043A}\u{0442}.json", // a name of Cyrillic letters
      "my.project.v2.json",
      "a b.json",
      "\u{017F}chema.json", // a long s that is not in a forbidden name
      ".persisted-scope.bak",
      "persisted-scope",
      ".persisted-scopes",
    ];
    for folder in [home.appconfig.clone(), home.projects()] {
      for name in names {
        let target = folder.join(name);
        home.write(&target, b"one").expect(name);
        home.write(&target, b"two").expect(name);
        assert_eq!(fs::read(&target).expect("read"), b"two", "{name}");
      }
    }
  }

  #[test]
  fn a_name_that_windows_would_change_is_refused_before_anything_is_created() {
    let dir = TestDir::new("alias");
    let asked = std::cell::Cell::new(0);
    let allow_all = |_: &Path| {
      asked.set(asked.get() + 1);
      Ok(())
    };
    for name in ["a.json.", "a.json ", "a.json:stream", "a.json::$DATA", "a:b", "x.", "x "] {
      let error = write_atomic(&dir.path().join(name), b"x", &allow_all).expect_err(name);
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(dir.names(dir.path()).is_empty());
    assert_eq!(asked.get(), 0, "the scope is not even asked");

    // The same name rules do not touch the usual ones.
    for name in ["a.json", "Схема 1.json", "a.b.c", ".hidden", "a b"] {
      write_atomic(&dir.path().join(name), b"x", &allow_all).expect(name);
    }
  }
}
