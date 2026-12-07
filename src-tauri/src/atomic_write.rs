//! Crash-safe file write (SSD-109): the `write_file_atomic` command.
//!
//! The fs plugin writes with `write_all` and never `sync_all` (tauri-plugin-fs 2.8.0 commands.rs:1202), so
//! "write a temporary file, then rename it over the target" can still leave an empty or old file after a
//! power loss: the rename may reach the disk before the data does. Here the order is: create a hidden
//! temporary file next to the target, write, flush it (`sync_file`), rename it over the target, flush the
//! folder.
//!
//! `File::sync_all` is `fcntl(F_FULLFSYNC)` on Apple platforms (std sys/fs/unix.rs `fsync`, `target_vendor =
//! "apple"`) with no fallback when a volume refuses it, so on macOS `sync_file` falls back to a plain `fsync`
//! when the full flush is refused as "not supported"; on other Unix `sync_all` is `fsync`, on Windows
//! `FlushFileBuffers`. A flush refused as "not supported" (an error number of the host's `*_UNSUPPORTED`
//! table: a volume or device that cannot flush) does not fail the write: the file is written without the
//! flush and a line goes to stderr. Any other error (EIO, ENOSPC, EDQUOT, EROFS, a number not in the table)
//! is a failed write, with no second try: after an I/O error a repeated `fsync` often returns 0, and the
//! rename would replace a good old file with data that may never have reached the disk.
//! A Unix folder is flushed by opening it and flushing that. Windows has no such call for a folder (std's
//! `rename` is `MoveFileExW(MOVEFILE_REPLACE_EXISTING)` without write-through, sys/fs/windows.rs `rename`);
//! there the rename relies on the NTFS metadata journal. A failed folder flush after the rename is logged,
//! not returned: the file is already replaced and its content flushed.
//!
//! The command is granted by the app permission `allow-write-file-atomic` (permissions/app/write-file-atomic.toml),
//! which capabilities/default.json gives to the `main` window only. The path is checked again inside the command,
//! as a second defence, against the same scope the fs plugin's commands use (see `Policy`): both the target and
//! the temporary file.

use std::ffi::OsString;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU32, Ordering};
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

pub(crate) fn forbidden(path: &Path) -> String {
  format!(
    "forbidden path: {}, it is not allowed by the fs scope",
    path.display()
  )
}

/// What the fs plugin's `resolve_path` (tauri-plugin-fs 2.8.0 commands.rs:1552-1620) decides, built from
/// the same two scopes: the one the folder dialog extends at run time and the one of the capability.
pub(crate) struct Policy {
  pub(crate) runtime: tauri::fs::Scope,
  pub(crate) granted: tauri::fs::Scope,
  /// What the plugin matches the deny patterns with, see `matches_forbidden_pattern`.
  literal_dot: bool,
}

impl Policy {
  pub(crate) fn new<R: Runtime>(webview: &Webview<R>, grant: &FsGrant) -> Result<Self, String> {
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
  pub(crate) fn from_entries<R: Runtime, M: Manager<R>>(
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
    self.decide(path, &real)
  }

  /// The decision of `authorize` for a path and its real location, which a test can give apart from each
  /// other without a link in the file system.
  pub(crate) fn decide(&self, path: &Path, real: &Path) -> Result<(), String> {
    let is_forbidden = |scope: &tauri::fs::Scope| {
      matches_forbidden_pattern(scope, path, self.literal_dot)
        || matches_forbidden_pattern(scope, real, self.literal_dot)
    };
    if is_forbidden(&self.runtime)
      || is_forbidden(&self.granted)
      || !(self.runtime.is_allowed(real) || self.granted.is_allowed(real))
    {
      return Err(forbidden(path));
    }
    Ok(())
  }

  /// `decide` for an entry that is acted on itself (`remove_entry`): `entry` is the real folder it lies in and its
  /// own name, and it is matched with the allowed patterns as it is. `decide` asks `Scope::is_allowed`, which
  /// resolves a link at the end first, so a link would be judged by what it points to; here it is judged by where
  /// the link itself is, which is what is removed.
  pub(crate) fn decide_entry(&self, path: &Path, entry: &Path) -> Result<(), String> {
    let options = glob::MatchOptions {
      require_literal_separator: true,
      require_literal_leading_dot: self.literal_dot,
      ..Default::default()
    };
    let entry: PathBuf = entry.components().collect();
    let is_allowed = |scope: &tauri::fs::Scope| {
      scope
        .allowed_patterns()
        .iter()
        .any(|pattern| pattern.matches_path_with(&entry, options))
    };
    if self.denies(path)
      || self.denies(&entry)
      || !(is_allowed(&self.runtime) || is_allowed(&self.granted))
    {
      return Err(forbidden(path));
    }
    Ok(())
  }

  /// Whether `path`, as it is, matches a forbidden pattern of either scope (see `matches_forbidden_pattern`).
  pub(crate) fn denies(&self, path: &Path) -> bool {
    [&self.runtime, &self.granted]
      .into_iter()
      .any(|scope| matches_forbidden_pattern(scope, path, self.literal_dot))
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

/// ASCII characters that the file system of a share stands in for with a private-use code point (the table
/// of "Services for Macintosh", SFM; Linux `cifs` `SFM_*` in fs/smb/client/cifs_unicode.h, Samba
/// `vfs_catia`, and what macOS does on exFAT and SMB): U+F001..U+F01F are the control characters
/// U+0001..U+001F, U+F020..U+F029 are `"` `*` `:` `<` `>` `?` `\` `|`, a trailing space and a trailing dot.
/// A name written with them is the same file as the name with the plain characters.
fn sfm_stand_in(c: char) -> Option<char> {
  const NAMED: [char; 10] = ['"', '*', ':', '<', '>', '?', '\\', '|', ' ', '.'];
  match c {
    '\u{F001}'..='\u{F01F}' => char::from_u32(c as u32 - 0xF000),
    '\u{F020}'..='\u{F029}' => Some(NAMED[c as usize - 0xF020]),
    _ => None,
  }
}

/// The name as the file systems compare it, or more coarsely: what two spellings that a case-insensitive or
/// normalization-insensitive file system may take for one file have in common. Per character:
/// - ASCII letters lower case;
/// - the full-width forms U+FF01..U+FF5E become their ASCII counterparts (no file system known to me
///   equates them, a refusal for a false match is accepted);
/// - the private-use stand-ins of the SFM table become the ASCII character they stand for, see `sfm_stand_in`;
/// - U+037E and U+1FEF, whose canonical decomposition (what APFS compares after) is `;` and `` ` ``;
/// - anything else upper case, then lower case, twice: `str::to_uppercase` / `to_lowercase` are the full
///   Unicode mappings with the special casing, so `ſ` → `s`, `K` (Kelvin) → `k`, `ı` → `i`, `ß` and `ẞ` →
///   `ss`, `ﬁ` → `fi`, `ﬆ` → `st`, `İ` → `i` + U+0307. Twice, because `ẞ` is lower-cased to `ß` first;
/// - `is_ignorable` characters are dropped.
///
/// With `collapse` every run of what is still not ASCII becomes one `NON_ASCII`: names that differ only in
/// the form of a non-ASCII letter (`й` against `и` + U+0306) are then equal, which full normalization would
/// decide without a table. The price is that all-non-ASCII names look alike to a pattern that has one.
///
/// With `pattern` the text is a glob pattern: an ASCII `*`, `?`, `[` or `]` that a full-width or SFM character
/// became is written as a class of one (`[*]`), so that it stays the character and does not turn into a
/// wildcard (or into a pattern that does not compile) that the pattern never had.
pub(crate) fn fold(text: &str, collapse: bool) -> String {
  fold_text(text, collapse, false)
}

fn fold_text(text: &str, collapse: bool, pattern: bool) -> String {
  let mut out = String::with_capacity(text.len());
  // `stand_in`: the character is the ASCII one a non-ASCII character stands for.
  let mut push = |c: char, stand_in: bool| {
    if !c.is_ascii() && collapse {
      if !out.ends_with(NON_ASCII) {
        out.push(NON_ASCII);
      }
    } else if stand_in && pattern && matches!(c, '*' | '?' | '[' | ']') {
      out.extend(['[', c, ']']);
    } else {
      out.push(c);
    }
  };
  for c in text.chars() {
    match c {
      _ if c.is_ascii() => push(c.to_ascii_lowercase(), false),
      '\u{FF01}'..='\u{FF5E}' => {
        push(char::from_u32(c as u32 - 0xFEE0).map_or(c, |a| a.to_ascii_lowercase()), true)
      }
      '\u{F001}'..='\u{F029}' => push(sfm_stand_in(c).map_or(c, |a| a.to_ascii_lowercase()), true),
      '\u{037E}' => push(';', false),
      '\u{1FEF}' => push('`', false),
      _ => {
        let once = c.to_uppercase().flat_map(char::to_lowercase);
        for folded in once.flat_map(|c| c.to_uppercase().flat_map(char::to_lowercase)) {
          if !is_ignorable(folded) {
            push(folded, false);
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
      glob::Pattern::new(&fold_text(pattern.as_str(), collapse, true))
        .map_or(true, |folded| folded.matches_with(&path, options))
    })
  })
}

/// Whether Windows would take the name for another one: a trailing dot or space is dropped (`a.json.` is
/// `a.json`), a colon starts an alternate data stream (`a.json:stream`, `a.json::$DATA`). Refused on every
/// system, so that the answer does not depend on the machine the file is moved to.
pub(crate) fn is_windows_alias(name: &std::ffi::OsStr) -> bool {
  let bytes = name.as_encoded_bytes();
  matches!(bytes.last(), Some(b'.' | b' ')) || bytes.contains(&b':')
}

/// Maximum number of symlinks followed by `resolve_real_path`, like `MAXSYMLINKS` / `ELOOP`.
const MAX_SYMLINK_FOLLOWS: usize = 40;

/// The path the OS operates on: the canonical path if it exists, otherwise the canonical path of its
/// nearest existing ancestor with the rest appended. Dangling symlinks are followed. Copied from the fs
/// plugin (commands.rs:1657-1708), which keeps it private, but as a loop: the plugin recurses once per
/// component of a path that does not exist, and a path of a few thousand components overflows the stack
/// (and takes the process down with it).
pub(crate) fn resolve_real_path(path: &Path) -> io::Result<PathBuf> {
  use std::path::Component;

  /// What is left to do to the real location of the folder once that is known.
  enum Then {
    Join(OsString),
    Pop,
  }

  let mut path = path.to_path_buf();
  let mut symlinks_followed = 0;
  let mut then = Vec::new();
  let mut resolved = loop {
    if let Ok(canonical) = fs::canonicalize(&path) {
      break canonical;
    }

    if fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
      if symlinks_followed >= MAX_SYMLINK_FOLLOWS {
        return Err(io::Error::other("too many levels of symbolic links"));
      }
      let target = fs::read_link(&path)?;
      path = match path.parent() {
        Some(parent) if target.is_relative() => parent.join(target),
        _ => target,
      };
      symlinks_followed += 1;
      continue;
    }

    let mut components = path.components();
    let last = components.next_back();
    let parent = components.as_path();
    if parent.as_os_str().is_empty() {
      break path;
    }
    let (step, parent) = match last {
      Some(Component::Normal(name)) => (Some(Then::Join(name.to_os_string())), parent.to_path_buf()),
      Some(Component::ParentDir) => (Some(Then::Pop), parent.to_path_buf()),
      Some(Component::CurDir) => (None, parent.to_path_buf()),
      _ => break path,
    };
    then.extend(step);
    path = parent;
  };
  for step in then.into_iter().rev() {
    match step {
      Then::Join(name) => resolved.push(name),
      Then::Pop => {
        resolved.pop();
      }
    }
  }
  Ok(resolved)
}

/// `.<name>.<nonce>.tmp`, the nonce being `<pid>g<start>g<counter>` in hex (`g` cannot be a digit, so the
/// parts never run together): the shape `isTempFileName` (src/storage/adapters/temp-file-name.ts,
/// `[0-9a-z]+`) recognizes, so leftovers of a crash are cleaned up by the app. Two writes of one process
/// differ by the counter; two processes alive together differ by the pid; a process that reuses the pid of
/// a crashed one differs by `start`, a per-process value taken from the clock at the first write. Each part
/// is at most 8 hex digits (`u32`), so the nonce is at most 26 characters.
fn temp_name(name: &std::ffi::OsStr) -> OsString {
  static COUNTER: AtomicU32 = AtomicU32::new(0);
  static START: OnceLock<u32> = OnceLock::new();
  let start = *START.get_or_init(|| {
    // The low 32 bits of the nanosecond clock: only a tie-breaker between processes of one pid.
    SystemTime::now()
      .duration_since(UNIX_EPOCH)
      .map_or(0, |d| d.as_nanos() as u32)
  });
  temp_name_of(
    name,
    std::process::id(),
    start,
    COUNTER.fetch_add(1, Ordering::Relaxed),
  )
}

fn temp_name_of(name: &std::ffi::OsStr, pid: u32, start: u32, count: u32) -> OsString {
  let mut temp = OsString::from(".");
  temp.push(name);
  temp.push(format!(".{pid:x}g{start:x}g{count:x}.tmp"));
  temp
}

// Error numbers a flush answers with when the volume or device cannot flush ("not supported"), per system.
// An allow-list: whatever is not here is a real failure (EIO, ENOSPC, EDQUOT, EROFS, an unknown number),
// and the write fails. The numbers differ between systems (EDQUOT is 69 on macOS and 122 on Linux), so
// there is a table per system, each checkable on any host; `HOST_UNSUPPORTED` picks the one of the
// system the app is built for. What is in a table: the numbers a flush answers with when the volume has no
// support for it (each with its source), and the numbers that mean "not supported / not implemented" by
// definition (ENOTSUP / EOPNOTSUPP, ENOSYS, ERROR_NOT_SUPPORTED, ERROR_CALL_NOT_IMPLEMENTED): a real I/O
// failure is never reported with them, and a volume that answers a flush so is a volume without flush support.

/// macOS (`F_FULLFSYNC` and `fsync`). XNU treats `ENOTTY`, `ENOTSUP` and `EINVAL` from the filesystem's
/// ioctl as "does not support it" (bsd/kern/kern_descrip.c, the `F_BARRIERFSYNC` promotion to
/// `F_FULLFSYNC`); Go falls back on `ENOTSUP` (SMB shares, internal/poll/fd_fsync_darwin.go); fsync(2)
/// documents `EINVAL` for "a file type that does not support this operation"; a device without an ioctl
/// answers `ENODEV` (bsd/dev/mem.c `mmioctl`, what `/dev/null` does). By definition (sys/errno.h of the
/// macOS SDK): `EOPNOTSUPP` 102 and `ENOSYS` 78.
#[cfg(any(target_os = "macos", test))]
const MACOS_UNSUPPORTED: &[i32] = &[
  19, // ENODEV
  22, // EINVAL
  25, // ENOTTY
  45, // ENOTSUP
  78, // ENOSYS
  102, // EOPNOTSUPP
];

/// Linux and other Unix (`fsync`). The kernel returns `EINVAL` when the file has no `fsync` operation
/// (fs/sync.c `vfs_fsync_range`), and fsync(2) lists `EINVAL` for a special file that does not support
/// synchronization. By definition (asm-generic/errno.h): `ENOSYS` 38, `EOPNOTSUPP` = `ENOTSUP` 95.
#[cfg(any(not(any(target_os = "macos", windows)), test))]
const LINUX_UNSUPPORTED: &[i32] = &[
  22, // EINVAL
  38, // ENOSYS
  95, // ENOTSUP / EOPNOTSUPP
];

/// Windows (`FlushFileBuffers`, whose `GetLastError` std returns as the raw OS error). A driver without a
/// flush handler completes the request with `STATUS_INVALID_DEVICE_REQUEST`, which `RtlNtStatusToDosError`
/// turns into `ERROR_INVALID_FUNCTION` (1). By definition (Win32 system error codes): `ERROR_NOT_SUPPORTED` 50
/// ("The request is not supported") and `ERROR_CALL_NOT_IMPLEMENTED` 120 ("This function is not supported").
#[cfg(any(windows, test))]
const WINDOWS_UNSUPPORTED: &[i32] = &[
  1,   // ERROR_INVALID_FUNCTION
  50,  // ERROR_NOT_SUPPORTED
  120, // ERROR_CALL_NOT_IMPLEMENTED
];

#[cfg(target_os = "macos")]
const HOST_UNSUPPORTED: &[i32] = MACOS_UNSUPPORTED;
#[cfg(windows)]
const HOST_UNSUPPORTED: &[i32] = WINDOWS_UNSUPPORTED;
#[cfg(not(any(target_os = "macos", windows)))]
const HOST_UNSUPPORTED: &[i32] = LINUX_UNSUPPORTED;

/// Whether `error` says "this flush is not supported" in the table of a system.
fn is_unsupported(unsupported: &[i32], error: &io::Error) -> bool {
  error
    .raw_os_error()
    .is_some_and(|code| unsupported.contains(&code))
}

/// What the write does with the answer of the file flush: `Ok(None)` flushed; `Ok(Some(error))` the flush
/// is not supported here, the write goes on without it; `Err` a real failure, the write fails.
fn tolerate_unsupported(
  unsupported: &[i32],
  flushed: io::Result<()>,
) -> io::Result<Option<io::Error>> {
  match flushed {
    Ok(()) => Ok(None),
    Err(error) if is_unsupported(unsupported, &error) => Ok(Some(error)),
    Err(error) => Err(error),
  }
}

/// Flushes `file` to the disk. `File::sync_all` is `fcntl(F_FULLFSYNC)` on Apple platforms, and std does
/// not fall back to `fsync` when a volume refuses it (some network shares, some external drives), so on
/// macOS the fallback is made here. Elsewhere `sync_all` is `fsync` / `FlushFileBuffers`. The error is
/// the raw one: `write_atomic_with` decides whether it is "not supported".
fn sync_file(file: &fs::File) -> io::Result<()> {
  #[cfg(test)]
  tests::FLUSHED_FILES.with(|files| {
    files
      .borrow_mut()
      .push(file.metadata().map(|m| (m.is_file(), m.len())).expect("metadata"))
  });
  #[cfg(target_os = "macos")]
  {
    flush_with_fallback(MACOS_UNSUPPORTED, || full_fsync(file), || plain_fsync(file))
  }
  #[cfg(not(target_os = "macos"))]
  {
    file.sync_all()
  }
}

/// The full flush is tried first. When it is refused as "not supported" (`unsupported`), the plain flush is
/// tried and its answer is the result; any other failure of the full flush is the result at once, with no
/// plain flush after it: SQLite, libuv and LevelDB fall back on any error, but after an I/O error (EIO) a
/// repeated `fsync` often returns 0, which would report a lost write as saved. Go falls back on `ENOTSUP` only.
#[cfg(any(target_os = "macos", test))]
fn flush_with_fallback(
  unsupported: &[i32],
  full: impl FnOnce() -> io::Result<()>,
  plain: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
  match full() {
    Err(error) if is_unsupported(unsupported, &error) => plain(),
    other => other,
  }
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
  #[cfg(test)]
  tests::FSYNC_CALLS.with(|calls| calls.borrow_mut().push("full"));
  // SAFETY: the descriptor is open for as long as `file` is borrowed.
  retry_on_interrupt(|| unsafe { libc::fcntl(file.as_raw_fd(), libc::F_FULLFSYNC) })
}

#[cfg(target_os = "macos")]
fn plain_fsync(file: &fs::File) -> io::Result<()> {
  use std::os::fd::AsRawFd;
  #[cfg(test)]
  tests::FSYNC_CALLS.with(|calls| calls.borrow_mut().push("plain"));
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

pub(crate) fn io_error(what: &str, path: &Path, error: io::Error) -> String {
  format!("failed to {what} {}: {error}", path.display())
}

/// Writes `data` to `target` so that a crash leaves either the old file or the new one. A name that
/// Windows turns into another one (`is_windows_alias`) is refused first, then `authorize` is asked about the
/// target and about the temporary file, all before anything is created. On an error before the rename (a
/// real failure of the file flush included) the target is untouched and the temporary file is removed.
fn write_atomic(
  target: &Path,
  data: &[u8],
  authorize: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
  write_atomic_with(target, data, authorize, &sync_file, &flush_folder)
}

/// The folder flush `write_atomic` is wired to.
fn flush_folder(dir: &Path) -> io::Result<()> {
  #[cfg(test)]
  tests::FLUSHED_FOLDERS.with(|folders| folders.borrow_mut().push(dir.to_path_buf()));
  sync_dir(dir)
}

/// `write_atomic` with the file flush and the folder flush given, so that a test can see when the file is
/// flushed and make either fail. `flush_file` answers with the raw error of the system; "not supported"
/// is told from a real failure here, by the table of the host.
fn write_atomic_with(
  target: &Path,
  data: &[u8],
  authorize: &dyn Fn(&Path) -> Result<(), String>,
  flush_file: &dyn Fn(&fs::File) -> io::Result<()>,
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
    .and_then(|()| tolerate_unsupported(HOST_UNSUPPORTED, flush_file(&file)))
    .map(|not_supported| {
      if let Some(error) = not_supported {
        eprintln!(
          "write_file_atomic: {}",
          io_error("flush (not supported here, written without it)", &temp, error)
        );
      }
    })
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
pub(crate) mod tests {
  use super::*;
  use std::sync::atomic::AtomicU64;

  thread_local! {
    /// The folders `flush_folder` was asked to flush on this thread.
    pub(super) static FLUSHED_FOLDERS: std::cell::RefCell<Vec<PathBuf>> = const { std::cell::RefCell::new(Vec::new()) };
    /// What `sync_file` was given on this thread: (is a regular file, its length).
    pub(super) static FLUSHED_FILES: std::cell::RefCell<Vec<(bool, u64)>> = const { std::cell::RefCell::new(Vec::new()) };
    /// Which of the two macOS flushes were called on this thread, in order.
    #[cfg(target_os = "macos")]
    pub(super) static FSYNC_CALLS: std::cell::RefCell<Vec<&'static str>> = const { std::cell::RefCell::new(Vec::new()) };
  }

  pub(crate) struct TestDir(PathBuf);

  impl TestDir {
    pub(crate) fn new(label: &str) -> Self {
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

    pub(crate) fn path(&self) -> &Path {
      &self.0
    }

    pub(crate) fn names(&self, dir: &Path) -> Vec<String> {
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
    // pid, start and counter, each in hex, apart by `g`: [0-9a-z]+ as a whole.
    let parts: Vec<&str> = inner.split('g').collect();
    assert_eq!(parts.len(), 3, "{inner}");
    for part in parts {
      assert!(!part.is_empty() && part.chars().all(|c| c.is_ascii_hexdigit()), "{inner}");
      assert!(!part.chars().any(|c| c.is_ascii_uppercase()), "{inner}");
    }
    // Two writes in a row in this process.
    assert_ne!(
      OsString::from(name),
      temp_name(std::ffi::OsStr::new("project.json"))
    );
  }

  #[test]
  fn the_temporary_name_tail_is_at_most_26_characters_and_differs_by_process_and_by_write() {
    let name = std::ffi::OsStr::new("a.json");
    let tail = |name: OsString| {
      let name = name.into_string().expect("utf-8");
      name
        .strip_prefix(".a.json.")
        .and_then(|rest| rest.strip_suffix(".tmp"))
        .expect("shape")
        .to_string()
    };
    // The longest a nonce can be: every part is a `u32` at its largest.
    let longest = tail(temp_name_of(name, u32::MAX, u32::MAX, u32::MAX));
    assert_eq!(longest, "ffffffffgffffffffgffffffff");
    assert_eq!(longest.len(), 26);
    // The real one, with a real counter and pid, is shorter still.
    assert!(tail(temp_name(name)).len() <= 26);
    // Same everything but one part: all different.
    let base = temp_name_of(name, 100, 7, 1);
    assert_ne!(base, temp_name_of(name, 101, 7, 1), "another process");
    assert_ne!(base, temp_name_of(name, 100, 8, 1), "same pid, another start");
    assert_ne!(base, temp_name_of(name, 100, 7, 2), "next write");
    // The separator keeps `1`+`23` apart from `12`+`3`.
    assert_ne!(temp_name_of(name, 1, 23, 4), temp_name_of(name, 12, 3, 4));
    assert_ne!(temp_name_of(name, 1, 2, 34), temp_name_of(name, 1, 23, 4));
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
    write_atomic_with(&target, b"new", &below(dir.path()), &sync_file, &refuse).expect("saved");
    assert!(flushed.get(), "the folder flush must have been tried");
    assert_eq!(fs::read(&target).expect("read"), b"new");
    assert_eq!(dir.names(dir.path()), ["a.json"]);
  }

  #[test]
  fn a_failure_before_the_rename_is_still_an_error_whatever_the_folder_flush_says() {
    let dir = TestDir::new("flushok");
    let target = dir.path().join("taken");
    fs::create_dir(&target).expect("dir");
    let error = write_atomic_with(&target, b"new", &below(dir.path()), &sync_file, &|_| Ok(()))
      .expect_err("rename must fail");
    assert!(error.contains("failed to replace"), "{error}");
  }

  #[cfg(target_os = "macos")]
  const HOST_REAL: &[i32] = MACOS_REAL;
  #[cfg(windows)]
  const HOST_REAL: &[i32] = WINDOWS_REAL;
  #[cfg(not(any(target_os = "macos", windows)))]
  const HOST_REAL: &[i32] = LINUX_REAL;

  #[test]
  fn the_file_is_flushed_after_it_is_written_and_before_the_rename() {
    for old in [Some(&b"old"[..]), None] {
      let dir = TestDir::new("order");
      let target = dir.path().join("a.json");
      if let Some(old) = old {
        fs::write(&target, old).expect("seed");
      }
      let calls = std::cell::Cell::new(0);
      let flush = |_: &fs::File| {
        calls.set(calls.get() + 1);
        // The target is still what it was (or not there), the temporary file already has the content.
        match old {
          Some(old) => assert_eq!(fs::read(&target).expect("target"), old),
          None => assert!(!target.exists(), "the target must not exist yet"),
        }
        let temps: Vec<String> = dir
          .names(dir.path())
          .into_iter()
          .filter(|n| n.starts_with(".a.json.") && n.ends_with(".tmp"))
          .collect();
        assert_eq!(temps.len(), 1, "{temps:?}");
        assert_eq!(fs::read(dir.path().join(&temps[0])).expect("temp"), b"new content");
        Ok(())
      };
      write_atomic_with(&target, b"new content", &below(dir.path()), &flush, &|_| Ok(()))
        .expect("write");
      assert_eq!(calls.get(), 1, "the file must be flushed once");
      assert_eq!(fs::read(&target).expect("read"), b"new content");
      assert_eq!(dir.names(dir.path()), ["a.json"]);
    }
  }

  #[test]
  fn a_real_failure_of_the_file_flush_fails_the_write_and_keeps_the_old_file() {
    for &code in HOST_REAL {
      for old in [Some(&b"old"[..]), None] {
        let dir = TestDir::new("realfail");
        let target = dir.path().join("a.json");
        if let Some(old) = old {
          fs::write(&target, old).expect("seed");
        }
        let folder_flushed = std::cell::Cell::new(false);
        let error = write_atomic_with(
          &target,
          b"new",
          &below(dir.path()),
          &|_| Err(os(code)),
          &|_| {
            folder_flushed.set(true);
            Ok(())
          },
        )
        .expect_err("a real failure must fail the write");
        assert!(error.contains("failed to write"), "{code}: {error}");
        assert!(!folder_flushed.get(), "{code}: nothing was replaced, nothing to flush");
        match old {
          Some(old) => {
            assert_eq!(fs::read(&target).expect("read"), old, "{code}");
            assert_eq!(dir.names(dir.path()), ["a.json"], "{code}");
          }
          None => assert!(dir.names(dir.path()).is_empty(), "{code}"),
        }
      }
    }
  }

  #[test]
  fn a_flush_that_is_not_supported_does_not_fail_the_write() {
    assert!(!HOST_UNSUPPORTED.is_empty(), "an empty table would make this test a loop over nothing");
    for &code in HOST_UNSUPPORTED {
      let dir = TestDir::new("unsupported");
      let target = dir.path().join("a.json");
      fs::write(&target, b"old").expect("seed");
      let folder_flushed = std::cell::Cell::new(false);
      write_atomic_with(
        &target,
        b"new",
        &below(dir.path()),
        &|_| Err(os(code)),
        &|_| {
          folder_flushed.set(true);
          Ok(())
        },
      )
      .unwrap_or_else(|error| panic!("{code}: {error}"));
      assert_eq!(fs::read(&target).expect("read"), b"new", "{code}");
      assert_eq!(dir.names(dir.path()), ["a.json"], "{code}");
      assert!(folder_flushed.get(), "{code}: the rename happened, the folder is flushed as always");
    }
  }

  // Error numbers of the three systems, as the tables are checked on any host.
  const MACOS_REAL: &[i32] = &[
    5,   // EIO
    28,  // ENOSPC
    69,  // EDQUOT
    30,  // EROFS
    9999,
  ];
  const LINUX_REAL: &[i32] = &[
    5,   // EIO
    28,  // ENOSPC
    122, // EDQUOT
    30,  // EROFS
    9999,
  ];
  const WINDOWS_REAL: &[i32] = &[
    5,    // ERROR_ACCESS_DENIED
    6,    // ERROR_INVALID_HANDLE
    19,   // ERROR_WRITE_PROTECT
    29,   // ERROR_WRITE_FAULT
    112,  // ERROR_DISK_FULL
    1117, // ERROR_IO_DEVICE
    1295, // ERROR_DISK_QUOTA_EXCEEDED
  ];

  fn os(code: i32) -> io::Error {
    io::Error::from_raw_os_error(code)
  }

  #[test]
  fn the_tables_tell_not_supported_from_a_real_failure_on_every_system() {
    for (table, real) in [
      (MACOS_UNSUPPORTED, MACOS_REAL),
      (LINUX_UNSUPPORTED, LINUX_REAL),
      (WINDOWS_UNSUPPORTED, WINDOWS_REAL),
    ] {
      assert!(!table.is_empty());
      for &code in table {
        assert!(is_unsupported(table, &os(code)), "{code} must be not supported");
        assert!(matches!(tolerate_unsupported(table, Err(os(code))), Ok(Some(_))), "{code}");
      }
      for &code in real {
        assert!(!is_unsupported(table, &os(code)), "{code} must be a real failure");
        let error = tolerate_unsupported(table, Err(os(code))).expect_err("a real failure");
        assert_eq!(error.raw_os_error(), Some(code));
      }
      // A flush that worked, and an error that has no OS number at all.
      assert!(matches!(tolerate_unsupported(table, Ok(())), Ok(None)));
      assert!(tolerate_unsupported(table, Err(io::Error::other("no number"))).is_err());
    }
    // The numbers are the ones of each system: 22 is EINVAL on the two Unix systems, but not a "not
    // supported" answer of Windows; 1 is not one of Unix; 69 is EDQUOT on macOS and nothing on Linux.
    assert_eq!(MACOS_UNSUPPORTED, [19, 22, 25, 45, 78, 102]);
    assert_eq!(LINUX_UNSUPPORTED, [22, 38, 95]);
    assert_eq!(WINDOWS_UNSUPPORTED, [1, 50, 120]);
    // 19 is ENODEV (not supported) on macOS and ERROR_WRITE_PROTECT (a real failure) on Windows; 5 is EIO on
    // Unix and ERROR_ACCESS_DENIED on Windows; 95 and 38 are nothing on Windows, 50 and 120 are other errors on Unix.
    assert!(is_unsupported(MACOS_UNSUPPORTED, &os(19)) && !is_unsupported(WINDOWS_UNSUPPORTED, &os(19)));
    assert!(!is_unsupported(LINUX_UNSUPPORTED, &os(19)));
    assert!(!is_unsupported(LINUX_UNSUPPORTED, &os(50)) && !is_unsupported(MACOS_UNSUPPORTED, &os(120)));
    assert!(!is_unsupported(WINDOWS_UNSUPPORTED, &os(95)) && !is_unsupported(WINDOWS_UNSUPPORTED, &os(38)));
    assert!(!is_unsupported(WINDOWS_UNSUPPORTED, &os(102)) && !is_unsupported(WINDOWS_UNSUPPORTED, &os(78)));
    assert!(!is_unsupported(LINUX_UNSUPPORTED, &os(102)) && !is_unsupported(LINUX_UNSUPPORTED, &os(78)));
    assert!(!is_unsupported(MACOS_UNSUPPORTED, &os(95)) && !is_unsupported(MACOS_UNSUPPORTED, &os(38)));
    assert!(!is_unsupported(WINDOWS_UNSUPPORTED, &os(22)));
    assert!(!is_unsupported(LINUX_UNSUPPORTED, &os(1)));
    assert!(!is_unsupported(MACOS_UNSUPPORTED, &os(1)));
  }

  #[test]
  fn the_table_of_the_host_is_the_table_of_this_system() {
    #[cfg(target_os = "macos")]
    assert_eq!(HOST_UNSUPPORTED, MACOS_UNSUPPORTED);
    #[cfg(windows)]
    assert_eq!(HOST_UNSUPPORTED, WINDOWS_UNSUPPORTED);
    #[cfg(not(any(target_os = "macos", windows)))]
    assert_eq!(HOST_UNSUPPORTED, LINUX_UNSUPPORTED);
    assert!(!HOST_UNSUPPORTED.is_empty());
  }

  #[test]
  fn the_temporary_name_starts_with_the_pid_of_the_process() {
    let name = temp_name(std::ffi::OsStr::new("a.json")).into_string().expect("utf-8");
    let tail = name
      .strip_prefix(".a.json.")
      .and_then(|rest| rest.strip_suffix(".tmp"))
      .expect("shape");
    assert_eq!(tail.split('g').next(), Some(format!("{:x}", std::process::id()).as_str()));
  }

  #[test]
  fn write_atomic_flushes_the_file_it_wrote() {
    let dir = TestDir::new("file-flush-wired");
    let target = dir.path().join("a.json");
    FLUSHED_FILES.with(|files| files.borrow_mut().clear());
    write_atomic(&target, b"12345", &below(dir.path())).expect("write");
    // The file (a regular file with the content already in it), then the folder.
    let flushed = FLUSHED_FILES.with(|files| files.borrow().clone());
    assert_eq!(flushed.iter().filter(|(is_file, _)| *is_file).collect::<Vec<_>>(), [&(true, 5)]);
    // A refused write flushes nothing.
    FLUSHED_FILES.with(|files| files.borrow_mut().clear());
    assert!(write_atomic(&target, b"x", &|p| Err(forbidden(p))).is_err());
    assert!(FLUSHED_FILES.with(|files| files.borrow().is_empty()));
  }

  #[test]
  fn the_full_flush_falls_back_to_the_plain_one_only_when_it_is_not_supported() {
    use std::cell::Cell;
    let plain_calls = Cell::new(0);
    let plain = || {
      plain_calls.set(plain_calls.get() + 1);
      Ok(())
    };

    // ENOTSUP (what SMB shares answer) -> the plain flush, whose answer is the result.
    assert!(flush_with_fallback(MACOS_UNSUPPORTED, || Err(os(45)), plain).is_ok());
    assert_eq!(plain_calls.get(), 1);
    // EOPNOTSUPP and ENOSYS are "not supported" by definition.
    for code in [102, 78] {
      plain_calls.set(0);
      assert!(flush_with_fallback(MACOS_UNSUPPORTED, || Err(os(code)), plain).is_ok());
      assert_eq!(plain_calls.get(), 1, "{code}");
    }
    let error = flush_with_fallback(MACOS_UNSUPPORTED, || Err(os(45)), || Err(os(5)))
      .expect_err("the plain flush failed");
    assert_eq!(error.raw_os_error(), Some(5));
    let error = flush_with_fallback(MACOS_UNSUPPORTED, || Err(os(45)), || Err(os(22)))
      .expect_err("the plain flush is not supported either");
    assert_eq!(error.raw_os_error(), Some(22));

    // No plain flush when the full flush works.
    plain_calls.set(0);
    assert!(flush_with_fallback(MACOS_UNSUPPORTED, || Ok(()), plain).is_ok());
    assert_eq!(plain_calls.get(), 0);

    // No plain flush after a real failure, however the plain one would answer: EIO, ENOSPC, EDQUOT, EROFS
    // and a number nobody knows are the result as they are.
    for &code in MACOS_REAL {
      plain_calls.set(0);
      let error = flush_with_fallback(MACOS_UNSUPPORTED, || Err(os(code)), plain)
        .expect_err("a real failure");
      assert_eq!(error.raw_os_error(), Some(code));
      assert_eq!(plain_calls.get(), 0, "{code}: the plain flush must not be tried");
    }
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
  fn sync_file_tries_the_full_flush_first_and_the_plain_one_only_after_a_refusal() {
    let dir = TestDir::new("fsync-order");
    let file = fs::File::create(dir.path().join("a.txt")).expect("file");
    FSYNC_CALLS.with(|calls| calls.borrow_mut().clear());
    sync_file(&file).expect("sync_file");
    assert_eq!(FSYNC_CALLS.with(|calls| calls.borrow().clone()), ["full"]);
    let null = fs::File::open("/dev/null").expect("open");
    FSYNC_CALLS.with(|calls| calls.borrow_mut().clear());
    sync_file(&null).expect("falls back");
    assert_eq!(FSYNC_CALLS.with(|calls| calls.borrow().clone()), ["full", "plain"]);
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
  pub(crate) struct Home {
    pub(crate) dir: TestDir,
    pub(crate) documents: PathBuf,
    pub(crate) appconfig: PathBuf,
    pub(crate) policy: Policy,
    // The mock app has to outlive the scopes made from it.
    _app: tauri::App<tauri::test::MockRuntime>,
  }

  impl Home {
    pub(crate) fn new(label: &str) -> Self {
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

    pub(crate) fn projects(&self) -> PathBuf {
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

  // SSD-146: what the review of SSD-144 found.

  #[test]
  fn folding_maps_the_sfm_stand_ins_to_the_characters_they_stand_for() {
    // The "Services for Macintosh" table: U+F001..U+F01F are U+0001..U+001F, then `" * : < > ? \ |`, a
    // space and a dot. exFAT under macOS gave U+F028 and U+F029 as the space and the dot (measured).
    let named = ['"', '*', ':', '<', '>', '?', '\\', '|', ' ', '.'];
    for (offset, expected) in named.into_iter().enumerate() {
      let stand_in = char::from_u32(0xF020 + offset as u32).expect("char").to_string();
      assert_eq!(fold(&stand_in, false), expected.to_string(), "{stand_in:?}");
      assert_eq!(fold(&stand_in, true), expected.to_string(), "{stand_in:?} collapsed");
    }
    for code in 0x01..=0x1F_u32 {
      let stand_in = char::from_u32(0xF000 + code).expect("char").to_string();
      let control = char::from_u32(code).expect("char").to_string();
      assert_eq!(fold(&stand_in, false), control, "U+{:04X}", 0xF000 + code);
    }
    assert_eq!(fold("\u{F029}persisted-scope", false), ".persisted-scope");
    // The neighbours of the table are not in it.
    for other in ["\u{F000}", "\u{F02A}"] {
      assert_eq!(fold(other, false), other);
      assert_eq!(fold(other, true), NON_ASCII.to_string());
    }
  }

  #[test]
  fn the_real_scope_refuses_the_state_file_under_its_sfm_spelling() {
    // On exFAT (and probably SMB) under macOS `U+F029` is a dot: this name is `.persisted-scope`.
    let home = Home::new("real-sfm");
    for name in [
      "\u{F029}persisted-scope",
      "\u{F029}PERSISTED-SCOPE",
      "\u{F029}persi\u{017F}ted-scope",
    ] {
      let error = home
        .write(&home.appconfig.join(name), b"attacker")
        .expect_err(name);
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
    // Not a stand-in of the dot: another name.
    for name in ["\u{F02A}persisted-scope", "\u{F029}persisted-scopes"] {
      home.write(&home.appconfig.join(name), b"x").expect(name);
    }
  }

  /// The ranges `is_ignorable` has to cover: marks and format characters that a file system drops or that
  /// do not show, as `[first, last]`.
  const IGNORABLE: [(u32, u32); 12] = [
    (0x00AD, 0x00AD),
    (0x0300, 0x036F),
    (0x180B, 0x180E),
    (0x1AB0, 0x1AFF),
    (0x1DC0, 0x1DFF),
    (0x200B, 0x200F),
    (0x202A, 0x202E),
    (0x2060, 0x206F),
    (0x20D0, 0x20FF),
    (0xFE00, 0xFE0F),
    (0xFE20, 0xFE2F),
    (0xFEFF, 0xFEFF),
  ];

  #[test]
  fn the_ignorable_characters_are_exactly_these_ranges() {
    for code in 0..=0xFFFF_u32 {
      let Some(c) = char::from_u32(code) else { continue };
      let expected = IGNORABLE.iter().any(|&(first, last)| (first..=last).contains(&code));
      assert_eq!(is_ignorable(c), expected, "U+{code:04X}");
    }
    // Dropped by `fold`, in the middle of a name and at its ends, whatever the form of the second folding.
    for &(first, last) in &IGNORABLE {
      for code in [first, last] {
        let mark = char::from_u32(code).expect("char");
        let spelled = format!("{mark}s{mark}c{mark}");
        assert_eq!(fold(&spelled, false), "sc", "U+{code:04X}");
        assert_eq!(fold(&spelled, true), "sc", "U+{code:04X} collapsed");
      }
    }
  }

  #[test]
  fn the_real_scope_refuses_the_state_file_with_a_character_a_file_system_skips() {
    // What HFS+ does not tell from nothing, found by trying every code point on a volume of each kind (U+037E
    // and U+1FEF are spelled `;` and a grave accent there, see `folding_maps_what_file_systems...`).
    let hfs_plus = [
      0x200C, 0x200D, 0x200E, 0x200F, 0x202A, 0x202B, 0x202C, 0x202D, 0x202E, 0x206A, 0x206B, 0x206C,
      0x206D, 0x206E, 0x206F, 0xFEFF,
    ];
    let home = Home::new("real-skipped");
    for code in hfs_plus {
      let mark = char::from_u32(code).expect("char");
      for name in [
        format!(".persi{mark}sted-scope"),
        format!("{mark}.persisted-scope"),
        format!(".persisted-scope{mark}"),
      ] {
        let error = home
          .write(&home.appconfig.join(&name), b"attacker")
          .expect_err(&name);
        assert!(error.contains("forbidden path"), "U+{code:04X} {name:?}: {error}");
      }
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
  }

  #[test]
  fn a_variation_selector_does_not_make_a_name_another_one() {
    assert_eq!(fold("s\u{FE0F}c", false), "sc");
    assert_eq!(fold("s\u{FE00}c", false), "sc");
    assert!(forbidden_by("/c/.persisted-scope", "/c/.persi\u{FE0F}sted-scope"));
  }

  #[test]
  fn both_foldings_are_asked() {
    // `?` is one character in a pattern: the folding that keeps non-ASCII letters tells `яж` from `ж`, the
    // one that makes a run of them one stand-in tells it from nothing at all.
    assert!(forbidden_by("/c/\u{044F}?", "/c/\u{042F}\u{0416}"));
    assert!(forbidden_by("/c/?.json", "/c/\u{044F}\u{0436}.json"));
    assert!(!forbidden_by("/c/\u{044F}?", "/c/\u{044F}\u{0436}\u{0436}"));
  }

  #[test]
  fn a_full_width_or_sfm_metacharacter_in_a_pattern_is_that_character_not_a_wildcard() {
    // Unfolded these patterns are plain names; folded to ASCII they would be a class that does not close and
    // a wildcard, and the pattern that does not compile forbids everything.
    for (pattern, forbidden, other) in [
      ("/c/a\u{FF3B}b/x", "/c/a[b/x", "/c/axb/x"),
      ("/c/a\u{FF3B}b/x", "/c/a\u{FF3B}b/x", "/c/unrelated"),
      ("/c/a\u{FF3D}b/x", "/c/a]b/x", "/c/ab/x"),
      ("/c/a\u{FF0A}\u{FF0A}b", "/c/a**b", "/c/aXXb"),
      ("/c/a\u{FF1F}b", "/c/a?b", "/c/axb"),
      ("/c/a\u{F021}b", "/c/a*b", "/c/axb"),
      ("/c/a\u{F025}b", "/c/a?b", "/c/axb"),
      ("/c/\u{FF3B}*", "/c/[x", "/c/x"),
    ] {
      assert!(forbidden_by(pattern, forbidden), "{pattern:?} against {forbidden:?}");
      assert!(!forbidden_by(pattern, other), "{pattern:?} against {other:?}");
    }
    // The metacharacters that the pattern itself has stay what they are.
    assert!(forbidden_by("/c/a*b", "/c/aXXb"));
    assert!(forbidden_by("/c/a[xy]b", "/c/ayb"));
    assert!(!forbidden_by("/c/a[xy]b", "/c/a[xy]b"));
  }

  #[test]
  fn a_forbidden_name_with_a_full_width_metacharacter_does_not_forbid_every_write() {
    let home = Home::with_deny("real-fw-deny", &["a\u{FF3B}b.txt", "x\u{FF0A}\u{FF0A}y.txt", "q\u{FF1F}.txt"]);
    for name in ["a\u{FF3B}b.txt", "a[b.txt", "A\u{FF3B}B.txt", "x\u{FF0A}\u{FF0A}y.txt", "x**y.txt", "q\u{FF1F}.txt", "q?.txt"] {
      let error = home
        .write(&home.appconfig.join(name), b"x")
        .expect_err(name);
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
    for name in ["public.txt", "ab.txt", "xy.txt", "xaay.txt", "qa.txt", "\u{0421}\u{0445}\u{0435}\u{043C}\u{0430}.json"] {
      home.write(&home.appconfig.join(name), b"x").expect(name);
    }
    home.write(&home.projects().join("a.json"), b"x").expect("projects");
  }

  #[test]
  fn the_decision_looks_at_the_path_as_given_and_at_its_real_location() {
    // Without a link in the file system (so also where links cannot be made): `real` is what a link, a
    // junction or an 8.3 name would resolve the path to.
    let home = Home::new("real-decide");
    let state = home.appconfig.join(".persisted-scope");
    let innocent = home.projects().join("a.json");
    home.policy.decide(&innocent, &innocent).expect("an allowed file");
    home.policy.decide(&home.appconfig.join("b.json"), &home.appconfig.join("b.json")).expect("an allowed file");
    // The path as given is the state file, what it leads to is allowed: the rename replaces the name.
    let error = home.policy.decide(&state, &innocent).expect_err("as given");
    assert!(error.contains("forbidden path"), "{error}");
    // The path as given is innocent, what it leads to is the state file.
    let error = home.policy.decide(&innocent, &state).expect_err("real location");
    assert!(error.contains("forbidden path"), "{error}");
    // Outside of the scope is refused by the real location alone.
    let error = home
      .policy
      .decide(&innocent, &home.dir.path().join("x.txt"))
      .expect_err("outside");
    assert!(error.contains("forbidden path"), "{error}");
  }

  /// The command itself, called the way the webview calls it, over the global scope of the `fs` plugin of
  /// a (resolved) capability: its `allow` and `deny` entries. `Policy::new` reads them from the request.
  fn call_write_file_atomic(
    allow: &[PathBuf],
    deny: &[PathBuf],
    targets: &[&Path],
  ) -> Vec<Result<(), String>> {
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
    use tauri::utils::acl::resolved::{Resolved, ResolvedScope};
    let entries = |paths: &[PathBuf]| paths.iter().map(|p| Value::String(p.display().to_string())).collect();
    let resolved = Resolved {
      global_scope: std::collections::BTreeMap::from([(
        "fs".to_string(),
        ResolvedScope {
          allow: entries(allow),
          deny: entries(deny),
        },
      )]),
      ..Default::default()
    };
    let mut context = mock_context(noop_assets());
    // The `plugins` section of tauri.conf.json: it says how dot files are matched.
    let conf: serde_json::Value = serde_json::from_str(TAURI_CONF).expect("tauri.conf.json");
    context.config_mut().plugins =
      tauri::utils::config::PluginConfig(serde_json::from_value(conf["plugins"].clone()).expect("plugins"));
    *context.runtime_authority_mut() = tauri::runtime_authority!(Default::default(), resolved);
    let app = mock_builder()
      .plugin(tauri_plugin_fs::init())
      .invoke_handler(tauri::generate_handler![write_file_atomic])
      .build(context)
      .expect("mock app");
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
      .build()
      .expect("webview");
    targets
      .iter()
      .map(|target| {
        let mut headers = tauri::http::HeaderMap::new();
        // What `encodeURIComponent` makes of it, as far as the header needs.
        let encoded: String = target
          .to_str()
          .expect("utf-8")
          .bytes()
          .map(|b| match b {
            b'0'..=b'9' | b'a'..=b'z' | b'A'..=b'Z' | b'-' | b'_' | b'.' | b'/' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
          })
          .collect();
        headers.insert("path", encoded.parse().expect("header"));
        let request = tauri::webview::InvokeRequest {
          cmd: "write_file_atomic".into(),
          callback: tauri::ipc::CallbackFn(0),
          error: tauri::ipc::CallbackFn(1),
          // The address of the app's own pages, where the page of the window comes from.
          url: (if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" })
            .parse()
            .expect("url"),
          body: InvokeBody::Raw(b"data".to_vec()),
          headers,
          invoke_key: INVOKE_KEY.to_string(),
        };
        get_ipc_response(&webview, request)
          .map(|_| ())
          .map_err(|error| error.as_str().unwrap_or("not a string").to_string())
      })
      .collect()
  }

  #[test]
  fn the_command_applies_the_allow_and_the_deny_entries_of_the_capability_scope() {
    let dir = TestDir::new("ipc");
    let allowed = dir.path().join("allowed");
    let elsewhere = dir.path().join("elsewhere");
    fs::create_dir_all(&allowed).expect("allowed");
    fs::create_dir_all(&elsewhere).expect("elsewhere");
    let allow = [allowed.join("**")];
    let deny = [allowed.join("secret.txt"), allowed.join("\u{FF3B}.txt")];
    let results = call_write_file_atomic(
      &allow,
      &deny,
      &[
        &allowed.join("ok.json"),
        &allowed.join("secret.txt"),
        &allowed.join("SECRET.TXT"),
        &allowed.join("\u{017F}ecret.txt"),
        &allowed.join("\u{FF3B}.txt"),
        &elsewhere.join("x.json"),
      ],
    );
    assert_eq!(results[0], Ok(()), "an allowed file");
    for (index, what) in [(1, "the denied name"), (2, "its upper case"), (3, "its long s"), (4, "a full-width one"), (5, "outside")] {
      let error = results[index].as_ref().expect_err(what);
      assert!(error.contains("forbidden path"), "{what}: {error}");
    }
    assert_eq!(dir.names(&allowed), ["ok.json"]);
    assert!(dir.names(&elsewhere).is_empty());
  }

  #[test]
  fn a_path_of_thousands_of_components_is_resolved_without_a_stack_overflow() {
    let dir = TestDir::new("deep");
    let root = fs::canonicalize(dir.path()).expect("root");
    let mut deep = root.clone();
    let mut expected = root.clone();
    for _ in 0..5000 {
      deep.push("a");
      expected.push("a");
    }
    deep.push("file.json");
    expected.push("file.json");
    assert_eq!(resolve_real_path(&deep).expect("resolved"), expected);
    // With `.` and `..` between them, still one answer: the folder that exists, then what is left.
    let mut winding = root.clone();
    for _ in 0..3000 {
      winding.push("x");
      winding.push("..");
      winding.push(".");
    }
    winding.push("y.json");
    assert_eq!(resolve_real_path(&winding).expect("resolved"), root.join("y.json"));
    // Allowed or not is still decided: a deep path inside is allowed, one that climbs out is not.
    let inside = below(&root);
    inside(&deep).expect("inside");
    let mut climbing = deep.clone();
    for _ in 0..5002 {
      climbing.push("..");
    }
    climbing.push("..");
    climbing.push("outside.json");
    assert!(inside(&climbing).is_err());
  }

  #[test]
  fn a_missing_folder_is_resolved_through_the_nearest_existing_one() {
    let dir = TestDir::new("resolve-shapes");
    let root = fs::canonicalize(dir.path()).expect("root");
    fs::create_dir(root.join("real")).expect("real");
    let resolve = |path: PathBuf| resolve_real_path(&path).expect("resolved");
    assert_eq!(resolve(root.join("real").join("a").join("b")), root.join("real").join("a").join("b"));
    assert_eq!(resolve(root.join("real").join("a").join("..").join("b")), root.join("real").join("b"));
    assert_eq!(resolve(root.join("missing").join("..").join("..").join("b")), root.parent().expect("parent").join("b"));
    assert_eq!(resolve(root.join("real").join(".").join("a")), root.join("real").join("a"));
    assert_eq!(resolve(root.join("real")), root.join("real"));
  }

  #[cfg(unix)]
  #[test]
  fn a_link_in_a_missing_path_is_followed_and_a_loop_of_links_is_refused() {
    let dir = TestDir::new("resolve-links");
    let root = fs::canonicalize(dir.path()).expect("root");
    fs::create_dir(root.join("real")).expect("real");
    // A dangling link, then a name below it that does not exist either.
    std::os::unix::fs::symlink(root.join("real").join("later"), root.join("dangling")).expect("symlink");
    assert_eq!(
      resolve_real_path(&root.join("dangling").join("x.json")).expect("resolved"),
      root.join("real").join("later").join("x.json")
    );
    std::os::unix::fs::symlink(root.join("loop-b"), root.join("loop-a")).expect("symlink");
    std::os::unix::fs::symlink(root.join("loop-a"), root.join("loop-b")).expect("symlink");
    assert!(resolve_real_path(&root.join("loop-a").join("x.json")).is_err());
  }
}
