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
//! `From<CommandError> for InvokeError` makes the same string directly. The one exception is `NotEmpty`
//! (SSD-412): the storage code of the app acts on it, so it reaches the page as `{ code, message }` and is told
//! by the code, never by its words.

use std::borrow::Cow;
use std::fmt;
use std::io;
use std::path::{Path, PathBuf};

use tauri::ipc::InvokeError;

#[derive(Debug)]
pub(crate) enum CommandError {
  /// The fs scope does not allow the path, or forbids it, or it is a name Windows would turn into another.
  Forbidden(PathBuf),
  /// A path of the request that is refused as written (`safe_path`): it climbs out of its folder (`..`, in the
  /// words of `SafePathBuf`) or it is not absolute.
  UnsafePath(&'static str),
  /// A root of the fs scope, or a folder that holds one: not removed.
  Protected(PathBuf),
  /// The path has no last name to act on (`/`, `C:\`). An empty path of a request is refused before, as not
  /// absolute.
  NoFileName(PathBuf),
  /// A file system call of the command failed: `failed to <what> <path>: <source>`.
  Io { what: &'static str, path: PathBuf, source: io::Error },
  /// The rename of the temporary file over the target failed.
  Replace { target: PathBuf, temp: PathBuf, source: io::Error },
  /// The scope of the capability could not be built.
  Scope(tauri::Error),
  /// The request is not what the command expects (the header, the body, the escapes of the path).
  BadRequest(&'static str),
  /// `remove_entry` with `emptyOnly` met a folder with something in it, and left it whole.
  NotEmpty,
}

/// The `code` of `NotEmpty` on the page (`tauri-storage.ts` maps it to the storage code `not_empty`).
const NOT_EMPTY_CODE: &str = "not_empty";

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

const VERBATIM_PREFIX: &str = r"\\?\";

/// The path as a user spells it: `C:\...` for `\\?\C:\...` and `\\server\share\...` for `\\?\UNC\server\share\...`.
/// `fs::canonicalize` on Windows answers with the verbatim form, which no user and no file manager shows; the
/// other verbatim forms (`\\?\Volume{...}`) have no plain spelling and stay as they are, and so does a drive without
/// a root, `\\?\C:`: `C:` is another place, the current folder of that drive. Text in, text out, so it
/// does not depend on the platform it runs on; `UserPath` is what applies it, on Windows only.
pub(crate) fn plain_text(text: &str) -> Cow<'_, str> {
  let Some(rest) = text.strip_prefix(VERBATIM_PREFIX) else {
    return Cow::Borrowed(text);
  };
  let unc = rest.get(..4).filter(|head| head.eq_ignore_ascii_case(r"UNC\")).map(|_| &rest[4..]);
  if let Some(share) = unc.filter(|share| !share.is_empty()) {
    return Cow::Owned(format!(r"\\{share}"));
  }
  match rest.as_bytes() {
    [letter, b':', tail @ ..] if letter.is_ascii_alphabetic() && matches!(tail, [b'\\', ..]) => {
      Cow::Borrowed(rest)
    }
    _ => Cow::Borrowed(text),
  }
}

/// A path inside the text of an error. The one place where a path becomes words for the user: every variant
/// of `CommandError` that names a path names it through this. On macOS and Linux it is `Path::display`, as it
/// was (a name there may start with `\\?\` and mean it); the paths themselves are never changed, only what is said.
struct UserPath<'a>(&'a Path);

impl fmt::Display for UserPath<'_> {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    if cfg!(windows) {
      f.write_str(&plain_text(&self.0.to_string_lossy()))
    } else {
      fmt::Display::fmt(&self.0.display(), f)
    }
  }
}

impl fmt::Display for CommandError {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    match self {
      Self::Forbidden(path) => {
        write!(f, "forbidden path: {}, it is not allowed by the fs scope", UserPath(path))
      }
      Self::UnsafePath(reason) => write!(f, "forbidden path: {reason}"),
      Self::Protected(path) => write!(
        f,
        "protected path: {} is a root of the fs scope or holds one, it cannot be removed",
        UserPath(path)
      ),
      Self::NoFileName(path) => write!(f, "no file name in path: {}", UserPath(path)),
      Self::Io { what, path, source } => {
        write!(f, "failed to {what} {}: {source}", UserPath(path))
      }
      Self::Replace { target, temp, source } => {
        write!(f, "failed to replace {} with {}: {source}", UserPath(target), UserPath(temp))
      }
      Self::Scope(error) => write!(f, "{error}"),
      Self::BadRequest(reason) => f.write_str(reason),
      Self::NotEmpty => f.write_str("directory is not empty"),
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

/// The page gets the text of the error as a string, as it did when the commands returned `String`; `NotEmpty` is
/// an object with the code and the text.
impl From<CommandError> for InvokeError {
  fn from(error: CommandError) -> Self {
    match error {
      CommandError::NotEmpty => Self(serde_json::json!({
        "code": NOT_EMPTY_CODE,
        "message": error.to_string(),
      })),
      _ => Self::from_error(error),
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  /// Each text, written out. `error_texts` (test_support.rs) holds each of the texts to the IPC too, `Replace` (a
  /// failed rename in `write_atomic_with`, atomic_write.rs:127) and `Scope` (`Policy::from_entries`,
  /// fs_scope/policy.rs:51) included; here they are written out whole, with the system's words made up.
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
      (CommandError::NotEmpty, "directory is not empty"),
    ];
    for (error, text) in cases {
      assert_eq!(error.to_string(), text);
    }
  }

  /// `NotEmpty` is the one error the page tells by a code (SSD-412): an object with the code and the words, where
  /// every other variant is its words as a string.
  #[test]
  fn not_empty_reaches_the_page_with_a_code_and_the_others_as_a_string() {
    assert_eq!(
      InvokeError::from(CommandError::NotEmpty).0,
      serde_json::json!({ "code": "not_empty", "message": "directory is not empty" })
    );
    for error in [
      CommandError::protected(Path::new("/p")),
      CommandError::BadRequest("directory is not empty"),
      CommandError::io("remove", Path::new("/p"), io::Error::other("x")),
    ] {
      assert!(InvokeError::from(error).0.is_string());
    }
  }

  #[test]
  fn the_page_gets_the_text_as_a_json_string() {
    let error = CommandError::Protected(PathBuf::from("/p"));
    let text = error.to_string();
    assert_eq!(InvokeError::from(error).0, serde_json::Value::String(text));
  }

  #[test]
  fn the_verbatim_prefix_is_taken_off_where_it_has_a_plain_spelling() {
    let cases = [
      (r"\\?\C:\Users\me\a.json", r"C:\Users\me\a.json"),
      (r"\\?\c:\a", r"c:\a"),
      (r"\\?\C:", r"\\?\C:"),
      (r"\\?\C:\", r"C:\"),
      (r"\\?\UNC\server\share\a.json", r"\\server\share\a.json"),
      (r"\\?\unc\server\share", r"\\server\share"),
      (r"\\?\UNC\server", r"\\server"),
      (r"C:\Users\me\a.json", r"C:\Users\me\a.json"),
      (r"\\server\share\a.json", r"\\server\share\a.json"),
      (r"\\.\C:\a", r"\\.\C:\a"),
      ("/p/a.json", "/p/a.json"),
      ("a.json", "a.json"),
      ("", ""),
    ];
    for (text, plain) in cases {
      assert_eq!(plain_text(text), plain, "{text}");
    }
  }

  #[test]
  fn the_verbatim_prefix_stays_where_it_has_no_plain_spelling() {
    for text in [
      r"\\?\",
      r"\\?\UNC\",
      r"\\?\UNCX\server",
      r"\\?\Volume{01234567-89ab-cdef-0123-456789abcdef}\a",
      r"\\?\GLOBALROOT\Device\a",
      r"\\?\C:a",
      r"\\?\1:\a",
      r"\\?\Ж:\a",
      r"x\\?\C:\a",
    ] {
      assert_eq!(plain_text(text), text, "{text}");
    }
  }

  /// A name that starts with the prefix on a system where it is no prefix is a name, and is said as it is.
  #[cfg(not(windows))]
  #[test]
  fn a_path_is_said_as_it_is_off_windows() {
    let path = PathBuf::from(r"\\?\C:\a.json");
    assert_eq!(
      CommandError::forbidden(&path).to_string(),
      format!("forbidden path: {}, it is not allowed by the fs scope", path.display())
    );
  }

  /// What `fs::canonicalize` gives on Windows reaches the text of every variant that names a path without its
  /// prefix (SSD-332); the system's own words are not touched.
  #[cfg(windows)]
  #[test]
  fn no_variant_shows_the_verbatim_prefix() {
    let drive = || PathBuf::from(r"\\?\C:\p\a.json");
    let share = || PathBuf::from(r"\\?\UNC\server\share\.t");
    let source = || io::Error::other("the system's words");
    let cases = [
      (
        CommandError::forbidden(&drive()),
        r"forbidden path: C:\p\a.json, it is not allowed by the fs scope",
      ),
      (
        CommandError::protected(&drive()),
        r"protected path: C:\p\a.json is a root of the fs scope or holds one, it cannot be removed",
      ),
      (CommandError::no_file_name(&drive()), r"no file name in path: C:\p\a.json"),
      (
        CommandError::io("remove", &drive(), source()),
        r"failed to remove C:\p\a.json: the system's words",
      ),
      (
        CommandError::Replace { target: drive(), temp: share(), source: source() },
        r"failed to replace C:\p\a.json with \\server\share\.t: the system's words",
      ),
    ];
    for (error, text) in cases {
      assert_eq!(error.to_string(), text);
    }
  }
}
