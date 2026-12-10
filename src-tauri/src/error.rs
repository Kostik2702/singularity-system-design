//! The error of the commands of the app (`write_file_atomic`, `remove_entry`), typed inside the crate and a string
//! at the page: what reaches the window is `Display`, character for character.
//!
//! The text is a contract, not a message for people only: the self-check of the app tells the kinds of error apart
//! by it (`viaOf` in lib.rs), and the app's own storage code reads some of them. All of the words live here, so that
//! a change of one of them is a change of this file; `error_texts` in test_support.rs holds each of them to the
//! text a command gives through the IPC.
//!
//! `Serialize` is not implemented: `serde` is not a dependency of the crate (and a new one is not worth a
//! trait impl). tauri turns every `Serialize` error into its JSON form, which for a string is the string, and
//! `From<CommandError> for InvokeError` makes the same string directly.

use std::fmt;
use std::io;
use std::path::{Path, PathBuf};

use tauri::ipc::InvokeError;

#[derive(Debug)]
pub(crate) enum CommandError {
  /// The fs scope does not allow the path, or forbids it, or it is a name Windows would turn into another.
  Forbidden(PathBuf),
  /// What `SafePathBuf` says of a path of the request that climbs out of its folder (`..`).
  UnsafePath(&'static str),
  /// A root of the fs scope, or a folder that holds one: not removed.
  Protected(PathBuf),
  /// The path has no last name to act on (`/`, an empty path).
  NoFileName(PathBuf),
  /// A file system call of the command failed: `failed to <what> <path>: <source>`.
  Io { what: &'static str, path: PathBuf, source: io::Error },
  /// The rename of the temporary file over the target failed.
  Replace { target: PathBuf, temp: PathBuf, source: io::Error },
  /// The scope of the capability could not be built.
  Scope(tauri::Error),
  /// The request is not what the command expects (the header, the body, the escapes of the path).
  BadRequest(&'static str),
}

impl CommandError {
  pub(crate) fn forbidden(path: &Path) -> Self {
    Self::Forbidden(path.to_path_buf())
  }

  pub(crate) fn protected(path: &Path) -> Self {
    Self::Protected(path.to_path_buf())
  }

  pub(crate) fn no_file_name(path: &Path) -> Self {
    Self::NoFileName(path.to_path_buf())
  }

  pub(crate) fn io(what: &'static str, path: &Path, source: io::Error) -> Self {
    Self::Io { what, path: path.to_path_buf(), source }
  }
}

impl fmt::Display for CommandError {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    match self {
      Self::Forbidden(path) => {
        write!(f, "forbidden path: {}, it is not allowed by the fs scope", path.display())
      }
      Self::UnsafePath(reason) => write!(f, "forbidden path: {reason}"),
      Self::Protected(path) => write!(
        f,
        "protected path: {} is a root of the fs scope or holds one, it cannot be removed",
        path.display()
      ),
      Self::NoFileName(path) => write!(f, "no file name in path: {}", path.display()),
      Self::Io { what, path, source } => {
        write!(f, "failed to {what} {}: {source}", path.display())
      }
      Self::Replace { target, temp, source } => {
        write!(f, "failed to replace {} with {}: {source}", target.display(), temp.display())
      }
      Self::Scope(error) => write!(f, "{error}"),
      Self::BadRequest(reason) => f.write_str(reason),
    }
  }
}

impl std::error::Error for CommandError {
  fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
    match self {
      Self::Io { source, .. } | Self::Replace { source, .. } => Some(source),
      Self::Scope(error) => Some(error),
      _ => None,
    }
  }
}

/// The page gets the text of the error as a string, as it did when the commands returned `String`.
impl From<CommandError> for InvokeError {
  fn from(error: CommandError) -> Self {
    Self::from_error(error)
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  /// Each text, written out. `error_texts` (test_support.rs) holds the texts to the IPC, except `Replace` and
  /// `Scope`: no test in the tree gives them through the IPC. `Replace` is built only in `write_atomic_with`
  /// (atomic_write.rs:121, a failed rename); `Scope` only in `Policy::from_entries` (fs_scope/policy.rs:51).
  #[test]
  fn every_variant_says_what_it_always_said() {
    let path = || PathBuf::from("/p/a.json");
    let source = || io::Error::other("the system's words");
    let cases = [
      (
        CommandError::Forbidden(path()),
        "forbidden path: /p/a.json, it is not allowed by the fs scope",
      ),
      (CommandError::UnsafePath("cannot traverse"), "forbidden path: cannot traverse"),
      (
        CommandError::Protected(path()),
        "protected path: /p/a.json is a root of the fs scope or holds one, it cannot be removed",
      ),
      (CommandError::NoFileName(path()), "no file name in path: /p/a.json"),
      (
        CommandError::Io { what: "remove", path: path(), source: source() },
        "failed to remove /p/a.json: the system's words",
      ),
      (
        CommandError::Replace { target: path(), temp: PathBuf::from("/p/.t"), source: source() },
        "failed to replace /p/a.json with /p/.t: the system's words",
      ),
      (CommandError::Scope(tauri::Error::UnknownPath), "unknown path"),
      (CommandError::BadRequest("missing file path"), "missing file path"),
    ];
    for (error, text) in cases {
      assert_eq!(error.to_string(), text);
    }
  }

  #[test]
  fn the_page_gets_the_text_as_a_json_string() {
    let error = CommandError::Protected(PathBuf::from("/p"));
    let text = error.to_string();
    assert_eq!(InvokeError::from(error).0, serde_json::Value::String(text));
  }
}
