use std::path::PathBuf;

use tauri::path::SafePathBuf;

use crate::error::CommandError;

/// The path of a request. Same refusal of `..` as the plugin's `SafeFilePath`.
pub(crate) fn safe_path(raw: String) -> Result<PathBuf, CommandError> {
  let path = SafePathBuf::new(PathBuf::from(raw)).map_err(CommandError::UnsafePath)?;
  Ok(path.as_ref().to_path_buf())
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
    assert_eq!(safe_path("/allowed/./x".to_string()).expect("safe"), PathBuf::from("/allowed/./x"));
  }
}
