use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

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
      Some(Component::Normal(name)) => {
        (Some(Then::Join(name.to_os_string())), parent.to_path_buf())
      }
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

#[cfg(test)]
mod tests {
  use super::*;
  use crate::test_support::TestDir;

  #[test]
  fn resolves_a_path_that_does_not_exist_through_its_existing_folder() {
    let dir = TestDir::new("resolve");
    let real = fs::canonicalize(dir.path()).expect("canon");
    let resolved = resolve_real_path(&dir.path().join("a").join("b.txt")).expect("resolve");
    assert_eq!(resolved, real.join("a").join("b.txt"));
  }

  #[test]
  fn a_missing_folder_is_resolved_through_the_nearest_existing_one() {
    let dir = TestDir::new("resolve-shapes");
    let root = fs::canonicalize(dir.path()).expect("root");
    fs::create_dir(root.join("real")).expect("real");
    let resolve = |path: PathBuf| resolve_real_path(&path).expect("resolved");
    assert_eq!(
      resolve(root.join("real").join("a").join("b")),
      root.join("real").join("a").join("b")
    );
    assert_eq!(
      resolve(root.join("real").join("a").join("..").join("b")),
      root.join("real").join("b")
    );
    assert_eq!(
      resolve(root.join("missing").join("..").join("..").join("b")),
      root.parent().expect("parent").join("b")
    );
    assert_eq!(resolve(root.join("real").join(".").join("a")), root.join("real").join("a"));
    assert_eq!(resolve(root.join("real")), root.join("real"));
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn a_link_in_a_missing_path_is_followed_and_a_loop_of_links_is_refused() {
    let dir = TestDir::new("resolve-links");
    let root = fs::canonicalize(dir.path()).expect("root");
    fs::create_dir(root.join("real")).expect("real");
    // A dangling link, then a name below it that does not exist either.
    std::os::unix::fs::symlink(root.join("real").join("later"), root.join("dangling"))
      .expect("symlink");
    assert_eq!(
      resolve_real_path(&root.join("dangling").join("x.json")).expect("resolved"),
      root.join("real").join("later").join("x.json")
    );
    std::os::unix::fs::symlink(root.join("loop-b"), root.join("loop-a")).expect("symlink");
    std::os::unix::fs::symlink(root.join("loop-a"), root.join("loop-b")).expect("symlink");
    assert!(resolve_real_path(&root.join("loop-a").join("x.json")).is_err());
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn a_chain_of_forty_links_is_followed_and_one_more_is_refused() {
    // The chain ends in nothing, so the system's own `canonicalize` fails and every link is followed by the loop.
    let dir = TestDir::new("resolve-chain");
    let root = fs::canonicalize(dir.path()).expect("root");
    let chain = |links: usize| {
      let name = |i: usize| root.join(format!("link-{links}-{i}"));
      for i in 0..links {
        let target = if i + 1 < links { name(i + 1) } else { root.join("missing") };
        std::os::unix::fs::symlink(target, name(i)).expect("symlink");
      }
      name(0)
    };
    assert_eq!(resolve_real_path(&chain(2)).expect("two"), root.join("missing"));
    assert_eq!(
      resolve_real_path(&chain(MAX_SYMLINK_FOLLOWS)).expect("the limit"),
      root.join("missing")
    );
    let error = resolve_real_path(&chain(MAX_SYMLINK_FOLLOWS + 1)).expect_err("one over the limit");
    assert!(error.to_string().contains("too many levels of symbolic links"), "{error}");
    // The limit is the 40 of the system (`MAXSYMLINKS` is 32 on macOS, 40 on Linux), not a number of the test.
    assert_eq!(MAX_SYMLINK_FOLLOWS, 40);
  }
}
