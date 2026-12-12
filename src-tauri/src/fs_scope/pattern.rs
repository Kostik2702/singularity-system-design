use std::path::{Path, PathBuf};

/// One path component of a glob pattern as plain text, or `None` when it is a wildcard. `Pattern::escape` writes
/// a metacharacter as a class of one (`[*]`, `[?]`, `[[]`), which stands for that character.
fn literal_component(component: &str) -> Option<String> {
  let mut literal = String::new();
  let mut chars = component.chars();
  while let Some(c) = chars.next() {
    match c {
      '[' => {
        let (Some(inner), Some(']')) = (chars.next(), chars.next()) else {
          return None;
        };
        literal.push(inner);
      }
      '*' | '?' => return None,
      _ => literal.push(c),
    }
  }
  Some(literal)
}

/// The folder a pattern allows: its leading literal components, i.e. the pattern without its trailing `**` or `*`
/// (`X/**`, `X/*` and `X` are all `X`). A wildcard in the middle (`a/*/b/**`) ends the literal part there, so the
/// root becomes `a`: a larger set to protect, never a smaller one.
pub(crate) fn pattern_root(pattern: &str) -> PathBuf {
  use std::path::Component;
  let mut root = PathBuf::new();
  for component in Path::new(pattern).components() {
    match component {
      Component::Normal(name) => match literal_component(&name.to_string_lossy()) {
        Some(literal) => root.push(literal),
        None => break,
      },
      // The scope writes the canonical form of a Windows path escaped, `\\[?]\C:`, which a `Path` there takes for a
      // network share named `[?]`: unescaped it is the prefix `\\?\C:` it stands for.
      Component::Prefix(prefix) => root.push(literal_prefix(&prefix.as_os_str().to_string_lossy())),
      other => root.push(other.as_os_str()),
    }
  }
  root
}

/// The prefix of a pattern as the path it stands for: `[?]` is `?`. A prefix with a bare `?` (`\\?\C:` written as it
/// is) is no escaped one and stays.
fn literal_prefix(prefix: &str) -> String {
  literal_component(prefix).unwrap_or_else(|| prefix.to_string())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_pattern_root_is_the_literal_start_of_the_pattern() {
    let root = |p: &str| pattern_root(p);
    assert_eq!(root("/a/b"), PathBuf::from("/a/b"));
    assert_eq!(root("/a/b/**"), PathBuf::from("/a/b"));
    assert_eq!(root("/a/b/*"), PathBuf::from("/a/b"));
    // How the scope writes a folder with a name that has glob characters in it.
    assert_eq!(root("/a/[*]x/[[]y[]]/**"), PathBuf::from("/a/*x/[y]"));
    assert_eq!(root("/a/b[?]c/*"), PathBuf::from("/a/b?c"));
    // A wildcard in the middle: the part before it.
    assert_eq!(root("/a/*/b/**"), PathBuf::from("/a"));
    assert_eq!(root("/a/b?/c"), PathBuf::from("/a"));
    assert_eq!(root("/a/[ab]/c"), PathBuf::from("/a"));
    assert_eq!(root("/**"), PathBuf::from("/"));
  }

  #[test]
  fn a_prefix_of_a_pattern_is_unescaped_to_the_path_it_stands_for() {
    // The scope stores the canonical form of `C:\X` as `\\[?]\C:\X\**` (`glob::Pattern::escape`): a `Path` on
    // Windows reads `\\[?]\C:` as a share, which is no root and a network request at each removal.
    assert_eq!(literal_prefix("\\\\[?]\\C:"), "\\\\?\\C:");
    assert_eq!(literal_prefix("\\\\?\\C:"), "\\\\?\\C:");
    assert_eq!(literal_prefix("C:"), "C:");
    assert_eq!(literal_prefix("\\\\server\\share"), "\\\\server\\share");
    // Every class `Pattern::escape` writes.
    assert_eq!(literal_prefix("[*][?][[][]]"), "*?[]");
    // The same in a folder name, which is what `a_pattern_root_is_the_literal_start...` also covers.
    assert_eq!(pattern_root("/a/[?]x/[]]y/**"), PathBuf::from("/a/?x/]y"));
  }

  // cfg(windows): only `std::path` on Windows reads `\\[?]\C:` as a prefix (a share) and `C:` as a drive; on Unix the
  // same text is a folder name, so the assertions mean nothing there.
  #[cfg(windows)]
  #[test]
  fn a_windows_pattern_in_the_escaped_canonical_form_has_the_root_it_stands_for() {
    assert_eq!(pattern_root(r"\\[?]\C:\X\Y\**"), PathBuf::from(r"\\?\C:\X\Y"));
    assert_eq!(pattern_root(r"C:\X\[?]a\**"), PathBuf::from(r"C:\X\?a"));
  }
}
