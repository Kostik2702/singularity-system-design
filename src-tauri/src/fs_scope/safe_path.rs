use std::path::PathBuf;

use tauri::path::SafePathBuf;

use crate::error::CommandError;

/// The path of a request. Same refusal of `..` as the plugin's `SafeFilePath`, then a refusal of a path that is
/// not absolute (`Path::is_absolute`; on Windows that takes a root and a drive or a share, so `/a`, `a:b` and `C:x`
/// are not): where such a path leads depends on the folder the app was started from. Both come before the scope
/// and the disk are asked.
pub(crate) fn safe_path(raw: String) -> Result<PathBuf, CommandError> {
  let path = SafePathBuf::new(PathBuf::from(raw)).map_err(CommandError::UnsafePath)?;
  let path = path.as_ref();
  if !path.is_absolute() {
    return Err(CommandError::UnsafePath("not an absolute path"));
  }
  Ok(path.to_path_buf())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_parent_component_is_refused_with_the_words_of_tauri_and_a_current_one_is_not() {
    let error = safe_path("/allowed/../etc/x".to_string()).expect_err("must refuse");
    assert_eq!(
      error.to_string(),
      "forbidden path: cannot traverse directory, rewrite the path without the use of `../`"
    );
    assert!(safe_path("..".to_string()).is_err());
    let current = if cfg!(windows) { "C:/allowed/./x" } else { "/allowed/./x" };
    assert_eq!(safe_path(current.to_string()).expect("safe"), PathBuf::from(current));
  }

  #[test]
  fn a_path_that_is_not_absolute_is_refused() {
    for path in ["a/b.json", "./a.json", ""] {
      assert_eq!(
        safe_path(path.to_string()).map_err(|error| error.to_string()),
        Err("forbidden path: not an absolute path".to_string()),
        "{path}"
      );
    }
  }

  /// Compared as text: two `Path`s are equal whatever `.` and doubled `/` are in them.
  #[test]
  fn an_absolute_path_passes_letter_for_letter() {
    let paths: &[&str] = if cfg!(windows) {
      &[
        "C:/a",
        r"C:\a",
        "C:/a/./b//c.json",
        "//server/share/a",
        r"\\?\C:\a",
        r"\\?\C:",
        r"\\.\PIPE\x",
        "//./C:/a",
        "//?/C:/a",
      ]
    } else {
      &["/", "/a/b.json", "/a/./b//c.json"]
    };
    for path in paths {
      let passed = safe_path(path.to_string()).map(|safe| safe.to_str().map(str::to_string));
      assert_eq!(passed.map_err(|error| error.to_string()), Ok(Some(path.to_string())), "{path}");
    }
  }
}
