//! Removing a file or a folder (SSD-153): the `remove_entry` command.
//!
//! The fs plugin's `remove` cannot be given to the window. The folder dialog extends the fs scope with the chosen
//! folder and everything below it (tauri-plugin-dialog `allow_directory(path, true)`, persisted by the
//! persisted-scope plugin), and a deny entry of the permission names a path exactly: `remove(~/Documents,
//! recursive)` after one export into `~/Documents` is inside the scope, is no denied path, and takes the whole
//! projects folder with it. So the window has no plugin permission to remove, and this command refuses what the
//! plugin could not tell apart:
//! - a *root* of the scope: the folder of every allowed pattern (`X` and `X/**`, the way `allow_directory` and
//!   the capability write them; the part of a pattern before its trailing `**` or `*`), which is the projects
//!   folder, the settings folder and every folder chosen in the dialog, however deep;
//! - anything that *holds* a root: an ancestor of one, `~/Documents` of the projects folder included.
//!
//! What lies strictly inside a root goes: a file, a folder with everything in it. The target is the entry itself:
//! a link at the end of the path is removed as a link, whatever it points to. Links in the folders of the path
//! are resolved, so a path through a link that leads to a root is the root. Spellings of one name (trailing slash,
//! `/.`, `//`, other case, the names Windows turns into other names) are one entry: the path is normalized and the
//! names are compared folded (`atomic_write::fold`). That is done for the name of the request and, for what is not a
//! link, for the name the system gives it (`fs::canonicalize`: the long name of a Windows short name `SINGUL~1`, the
//! name as it is stored on macOS). On Unix the entry is also compared by what it is on the disk (device and inode),
//! which catches what neither knows of a file system (a firmlink of macOS, another normalization form on APFS).
//!
//! The command is granted by the app permission `allow-remove-entry` (permissions/app/remove-entry.toml), which
//! capabilities/default.json gives to the `main` window only. The path goes through the same scope check as the
//! atomic write (`Policy`), as a second defence.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use tauri::path::SafePathBuf;
use tauri::{Runtime, Webview};

use crate::atomic_write::{
  FsGrant, Policy, fold, forbidden, io_error, is_windows_alias, resolve_real_path,
};

fn protected(path: &Path) -> String {
  format!(
    "protected path: {} is a root of the fs scope or holds one, it cannot be removed",
    path.display()
  )
}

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
fn pattern_root(pattern: &str) -> PathBuf {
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

/// The roots of both scopes (the one the dialog extends at run time, with what persisted-scope restored, and the
/// one of the capability), each as written and as it really is on the disk.
fn scope_roots(policy: &Policy) -> Vec<PathBuf> {
  let mut roots: Vec<PathBuf> = Vec::new();
  for scope in [&policy.runtime, &policy.granted] {
    for pattern in scope.allowed_patterns() {
      let root = pattern_root(pattern.as_str());
      if root.as_os_str().is_empty() {
        continue;
      }
      if let Ok(real) = resolve_real_path(&root) {
        roots.push(real);
      }
      roots.push(root);
    }
  }
  roots.sort();
  roots.dedup();
  roots
}

fn folded_components(path: &Path, collapse: bool) -> Vec<String> {
  path.components().map(|c| fold(&c.as_os_str().to_string_lossy(), collapse)).collect()
}

/// Whether `root` is `entry` or lies below it, by the names, folded: both ways of `fold`, because a refusal for a
/// false match is allowed and a removal of a root is not.
fn holds_by_name(entry: &Path, root: &Path) -> bool {
  [false, true].into_iter().any(|collapse| {
    let entry = folded_components(entry, collapse);
    let root = folded_components(root, collapse);
    root.starts_with(&entry)
  })
}

/// Whether `entry` is, on the disk, a root or a folder above one (a name the folding does not know of, such as
/// another normalization form of the same letters on APFS, or a path through a firmlink, is still the same file).
/// A root that is gone from the disk has no identity, but the folders above it have: they are asked about too,
/// so that a folder above a root removed from outside is held whatever its spelling. A link is not asked about:
/// it is removed as a link.
#[cfg(unix)]
fn holds_by_identity(entry: &Path, roots: &[PathBuf]) -> bool {
  use std::os::unix::fs::MetadataExt;
  let Ok(meta) = fs::symlink_metadata(entry) else {
    return false;
  };
  if meta.file_type().is_symlink() {
    return false;
  }
  let id = (meta.dev(), meta.ino());
  roots
    .iter()
    .flat_map(|root| root.ancestors())
    .any(|folder| fs::metadata(folder).is_ok_and(|m| (m.dev(), m.ino()) == id))
}

#[cfg(not(unix))]
fn holds_by_identity(_entry: &Path, _roots: &[PathBuf]) -> bool {
  false
}

/// The path of the request. Same refusal of `..` as the plugin's `SafeFilePath`.
fn path_from_arg(raw: &str) -> Result<PathBuf, String> {
  let path =
    SafePathBuf::new(PathBuf::from(raw)).map_err(|reason| format!("forbidden path: {reason}"))?;
  Ok(path.as_ref().to_path_buf())
}

/// A link is removed as a link (never `remove_dir_all`, which would have to be trusted not to follow it); on
/// Windows a link to a folder is removed like a folder.
fn remove_link(path: &Path) -> io::Result<()> {
  fs::remove_file(path).or_else(
    |error| {
      if cfg!(windows) { fs::remove_dir(path) } else { Err(error) }
    },
  )
}

/// What the command does after it has the request, the way the command does it: names are resolved on the disk.
fn remove_checked(policy: &Policy, path: &Path) -> Result<(), String> {
  remove_checked_with(policy, path, &|entry| fs::canonicalize(entry))
}

/// The scope check, the refusal of roots and of what holds them, the removal. `canonical` is what the system calls
/// the entry (`fs::canonicalize`: on Windows the long name of `SINGUL~1`, on macOS the name as it is stored); a
/// parameter, so that a test can stand in for a system that has two names for a file.
fn remove_checked_with(
  policy: &Policy,
  path: &Path,
  canonical: &dyn Fn(&Path) -> io::Result<PathBuf>,
) -> Result<(), String> {
  // `.` and a slash at the end or doubled are no part of the entry: the same path with the components as they are.
  let path: PathBuf = path.components().collect();
  let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
    return Err(format!("no file name in path: {}", path.display()));
  };
  if is_windows_alias(name) {
    return Err(forbidden(&path));
  }
  // The entry: the real folder it is in, then its own name. A link at the end stays a link, so what is checked and
  // what is removed is the link, never what it points to.
  let entry = resolve_real_path(parent).map_err(|_| forbidden(&path))?.join(name);
  policy.decide_entry(&path, &entry)?;

  // The last name is the one of the request, and the system may spell it another way (`SINGUL~1`), so what is not a
  // link is also asked for the name the system gives it, and that name is held to the same rules: the forbidden
  // patterns (`PERSIS~1` is `.persisted-scope`) and the roots. A link has no other name that matters: it is itself
  // what goes, not what it leads to. An entry that is there but cannot be asked is refused, not taken for no root.
  let on_disk = fs::symlink_metadata(&entry);
  let real = if on_disk.as_ref().is_ok_and(|m| m.file_type().is_symlink()) {
    None
  } else {
    match canonical(&entry) {
      Ok(real) => Some(real),
      Err(_) if on_disk.is_ok() => return Err(forbidden(&path)),
      Err(_) => None,
    }
  };
  if real.as_ref().is_some_and(|real| policy.denies(real)) {
    return Err(forbidden(&path));
  }
  let roots = scope_roots(policy);
  let by_name = roots.iter().any(|root| holds_by_name(&entry, root));
  let by_canonical_name =
    real.as_ref().is_some_and(|real| roots.iter().any(|root| holds_by_name(real, root)));
  let by_identity = holds_by_identity(&entry, &roots);
  if by_name || by_canonical_name || by_identity {
    return Err(protected(&path));
  }

  let meta = fs::symlink_metadata(&entry).map_err(|e| io_error("remove", &entry, e))?;
  let removed = if meta.file_type().is_symlink() {
    remove_link(&entry)
  } else if meta.is_dir() {
    fs::remove_dir_all(&entry)
  } else {
    fs::remove_file(&entry)
  };
  removed.map_err(|e| io_error("remove", &entry, e))
}

/// Argument `path`: the file or folder to remove (a folder with everything in it).
#[tauri::command]
pub(crate) async fn remove_entry<R: Runtime>(
  webview: Webview<R>,
  grant: FsGrant,
  path: String,
) -> Result<(), String> {
  let path = path_from_arg(&path)?;
  let policy = Policy::new(&webview, &grant)?;
  remove_checked(&policy, &path)
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::atomic_write::tests::{Home, TestDir};

  fn write(path: &Path) {
    fs::write(path, b"keep").expect("write");
  }

  fn assert_protected(home: &Home, path: &Path) {
    let error =
      remove_checked(&home.policy, path).expect_err(&format!("{} must be refused", path.display()));
    assert!(error.starts_with("protected path"), "{}: {error}", path.display());
  }

  fn assert_forbidden(home: &Home, path: &Path) {
    let error =
      remove_checked(&home.policy, path).expect_err(&format!("{} must be refused", path.display()));
    assert!(error.contains("forbidden path"), "{}: {error}", path.display());
  }

  /// A file in each root folder that a refused removal of the folder must leave alone.
  fn sentinels(home: &Home) -> Vec<PathBuf> {
    let files = vec![home.projects().join("sentinel.txt"), home.appconfig.join("sentinel.txt")];
    files.iter().for_each(|f| write(f));
    files
  }

  fn assert_intact(files: &[PathBuf]) {
    for file in files {
      assert_eq!(fs::read(file).expect("the sentinel is gone"), b"keep", "{}", file.display());
    }
  }

  /// The ways to write the path of a folder that one entry has: as is, with a slash, `/.`, a doubled slash.
  fn spellings(folder: &Path) -> Vec<PathBuf> {
    let text = folder.to_str().expect("utf-8");
    let (parent, name) = text.rsplit_once('/').expect("a path");
    vec![
      folder.to_path_buf(),
      PathBuf::from(format!("{text}/")),
      PathBuf::from(format!("{text}/.")),
      PathBuf::from(format!("{text}//")),
      PathBuf::from(format!("{parent}//{name}")),
      PathBuf::from(format!("{parent}/./{name}")),
      PathBuf::from(format!("{text}/./")),
    ]
  }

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
  fn removes_a_file_and_a_folder_with_everything_in_it_inside_the_roots() {
    let home = Home::new("rm-inside");
    let kept = sentinels(&home);
    let project = home.projects().join("p1");
    fs::create_dir_all(project.join("schemas/deep")).expect("dirs");
    write(&project.join("project.json"));
    write(&project.join("schemas/deep/a.json"));
    write(&home.projects().join("loose.json"));
    write(&home.appconfig.join("settings.json"));
    fs::create_dir_all(home.appconfig.join("sub")).expect("sub");
    write(&home.appconfig.join("sub/a.json"));

    remove_checked(&home.policy, &home.projects().join("loose.json")).expect("a file");
    remove_checked(&home.policy, &project).expect("a folder, recursively");
    remove_checked(&home.policy, &home.appconfig.join("settings.json")).expect("a file");
    remove_checked(&home.policy, &home.appconfig.join("sub")).expect("a folder");

    assert!(!project.exists() && !home.projects().join("loose.json").exists());
    assert!(!home.appconfig.join("sub").exists() && !home.appconfig.join("settings.json").exists());
    assert_intact(&kept);
  }

  #[test]
  fn a_missing_path_is_an_error_and_nothing_is_created() {
    let home = Home::new("rm-missing");
    let error =
      remove_checked(&home.policy, &home.projects().join("nothing")).expect_err("missing");
    assert!(error.contains("No such file"), "{error}");
    assert!(home.dir.names(&home.projects()).is_empty());
  }

  #[test]
  fn refuses_the_projects_folder_and_the_settings_folder_in_every_spelling() {
    let home = Home::new("rm-roots");
    let kept = sentinels(&home);
    for root in [home.projects(), home.appconfig.clone()] {
      for path in spellings(&root) {
        assert_protected(&home, &path);
      }
    }
    assert_intact(&kept);
  }

  #[test]
  fn refuses_the_roots_with_another_case_of_the_name() {
    let home = Home::new("rm-case");
    let kept = sentinels(&home);
    let upper = home.documents.join("SINGULARITY-SYSTEM-DESIGN");
    // The same folder on a file system that does not tell the case apart (macOS, Windows), a name that does not
    // exist on one that does: refused in both, the scope itself answers differently there.
    let error = remove_checked(&home.policy, &upper).expect_err("upper case");
    assert!(error.contains("protected path") || error.contains("forbidden path"), "{error}");
    if cfg!(any(target_os = "macos", windows)) {
      assert!(error.starts_with("protected path"), "{error}");
    }
    let config = home
      .appconfig
      .parent()
      .expect("parent")
      .join(home.appconfig.file_name().expect("name").to_string_lossy().to_uppercase());
    assert!(remove_checked(&home.policy, &config).is_err());
    assert_intact(&kept);
  }

  #[test]
  fn refuses_the_name_of_a_root_in_the_folded_forms() {
    // Folded as `atomic_write::fold` does, on every system: a root with a letter that has more than one spelling.
    assert!(holds_by_name(Path::new("/d/Stra\u{DF}e"), Path::new("/d/STRASSE/x")));
    assert!(holds_by_name(Path::new("/d/\u{17F}ys"), Path::new("/d/sys")));
    assert!(!holds_by_name(Path::new("/d/a"), Path::new("/d/b/x")));
    // A folder above a root, and the root itself, not the folder below it.
    assert!(holds_by_name(Path::new("/d"), Path::new("/d/a/b")));
    assert!(holds_by_name(Path::new("/d/a/b"), Path::new("/d/a/b")));
    assert!(!holds_by_name(Path::new("/d/a/b/c"), Path::new("/d/a/b")));
  }

  #[test]
  fn refuses_what_holds_the_projects_folder_once_it_is_in_the_scope() {
    // The user picks the "home" in the dialog: everything below it is in the scope, so only the roots
    // protect `Documents` and the home itself.
    let home = Home::new("rm-ancestor");
    let kept = sentinels(&home);
    home.policy.runtime.allow_directory(home.dir.path(), true).expect("dialog");
    assert_protected(&home, &home.documents);
    assert_protected(&home, home.appconfig.parent().expect("parent"));
    assert_protected(&home, home.dir.path());
    for path in spellings(&home.documents) {
      assert_protected(&home, &path);
    }
    // What is in the home and holds no root is just a folder in the scope.
    let other = home.dir.path().join("Downloads");
    fs::create_dir(&other).expect("other");
    write(&other.join("a.txt"));
    remove_checked(&home.policy, &other).expect("a folder that holds no root");
    assert_intact(&kept);
  }

  #[test]
  fn refuses_a_chosen_folder_and_what_holds_one_but_removes_what_is_inside() {
    let home = Home::new("rm-chosen");
    let kept = sentinels(&home);
    let chosen = home.dir.path().join("chosen");
    let nested = chosen.join("deep/inner");
    fs::create_dir_all(&nested).expect("nested");
    fs::create_dir_all(chosen.join("deep/other")).expect("other");
    write(&chosen.join("sentinel.txt"));
    write(&nested.join("sentinel.txt"));
    write(&chosen.join("deep/other/a.txt"));
    // Not in the scope before the dialog: refused by the scope.
    assert_forbidden(&home, &chosen);
    assert_forbidden(&home, &chosen.join("deep/other"));

    home.policy.runtime.allow_directory(&chosen, true).expect("dialog");
    for path in spellings(&chosen) {
      assert_protected(&home, &path);
    }
    // Chosen again, deeper: the folder in between holds a root, its neighbour does not.
    home.policy.runtime.allow_directory(&nested, true).expect("dialog");
    assert_protected(&home, &nested);
    assert_protected(&home, &chosen.join("deep"));
    assert_protected(&home, &chosen.join("deep/"));
    assert_protected(&home, &chosen.join("deep/./inner/."));
    remove_checked(&home.policy, &chosen.join("deep/other")).expect("inside the chosen folder");
    remove_checked(&home.policy, &chosen.join("sentinel.txt")).expect("a file inside");
    assert!(!chosen.join("deep/other").exists() && !chosen.join("sentinel.txt").exists());
    assert_eq!(fs::read(nested.join("sentinel.txt")).expect("inner"), b"keep");
    // The folder above the chosen one is not in the scope.
    assert_forbidden(&home, home.dir.path());
    assert_intact(&kept);
  }

  #[test]
  fn a_chosen_folder_that_is_not_recursive_is_a_root_too() {
    let home = Home::new("rm-flat");
    let chosen = home.dir.path().join("flat");
    fs::create_dir_all(chosen.join("child")).expect("child");
    home.policy.runtime.allow_directory(&chosen, false).expect("dialog");
    assert_protected(&home, &chosen);
    remove_checked(&home.policy, &chosen.join("child")).expect("a child");
  }

  #[test]
  fn a_root_of_the_capability_scope_is_refused_without_any_dialog() {
    // The same, from the other scope: `granted` has the two roots, the run-time scope has nothing.
    let home = Home::new("rm-granted");
    let roots = scope_roots(&home.policy);
    assert!(roots.contains(&home.projects()), "{roots:?}");
    assert!(roots.contains(&home.appconfig), "{roots:?}");
    assert!(home.policy.runtime.allowed_patterns().is_empty());
  }

  #[test]
  fn refuses_what_the_scope_does_not_allow_and_what_it_forbids() {
    let home = Home::new("rm-scope");
    let outside = TestDir::new("rm-outside");
    write(&outside.path().join("a.txt"));
    assert_forbidden(&home, &outside.path().join("a.txt"));
    assert_forbidden(&home, outside.path());
    assert_forbidden(&home, &home.documents.join("Other"));
    assert_forbidden(&home, &home.documents.join("singularity-system-design-evil"));
    // The scope's state file is forbidden by name, in a folder that is allowed.
    write(&home.appconfig.join(".persisted-scope"));
    assert_forbidden(&home, &home.appconfig.join(".persisted-scope"));
    assert_forbidden(&home, &home.appconfig.join(".PERSISTED-SCOPE"));
    assert!(home.appconfig.join(".persisted-scope").exists());
    assert!(outside.path().join("a.txt").exists());
  }

  #[test]
  fn refuses_a_parent_component_and_the_names_windows_changes() {
    let home = Home::new("rm-names");
    assert!(path_from_arg("/a/../b").is_err());
    assert!(path_from_arg("..").is_err());
    assert!(path_from_arg("/a/b").is_ok());
    write(&home.projects().join("a.json"));
    assert_forbidden(&home, &home.projects().join("a.json."));
    assert_forbidden(&home, &home.projects().join("a.json:stream"));
    assert!(remove_checked(&home.policy, Path::new("/")).is_err());
    assert!(remove_checked(&home.policy, Path::new("")).is_err());
    assert!(home.projects().join("a.json").exists());
  }

  #[cfg(unix)]
  #[test]
  fn a_path_through_a_link_to_a_root_is_the_root() {
    use std::os::unix::fs::symlink;
    let home = Home::new("rm-link-component");
    let kept = sentinels(&home);
    // Inside the projects folder, a link up to `Documents`; outside any scope, a link to `Documents` too.
    symlink(&home.documents, home.projects().join("up")).expect("link");
    symlink(&home.documents, home.dir.path().join("docs-link")).expect("link");
    symlink(home.appconfig.parent().expect("parent"), home.projects().join("config-parent"))
      .expect("link");
    for path in [
      home.projects().join("up/singularity-system-design"),
      home.projects().join("up/singularity-system-design/"),
      home.projects().join("up/singularity-system-design/."),
      home.projects().join("up/./singularity-system-design"),
      home.dir.path().join("docs-link/singularity-system-design"),
      home.dir.path().join("docs-link//singularity-system-design//"),
      home.projects().join("up/singularity-system-design/up/singularity-system-design"),
      home.projects().join("config-parent").join(home.appconfig.file_name().expect("name")),
    ] {
      assert_protected(&home, &path);
    }
    assert_intact(&kept);
    assert!(home.projects().exists() && home.appconfig.exists());
  }

  #[cfg(unix)]
  #[test]
  fn a_link_at_the_end_is_removed_as_a_link_and_what_it_points_to_stays() {
    use std::os::unix::fs::symlink;
    let home = Home::new("rm-link-end");
    let kept = sentinels(&home);
    let outside = TestDir::new("rm-link-target");
    write(&outside.path().join("a.txt"));
    // A link to the root itself, to its parent, to the settings folder, to a folder and a file outside the scope,
    // to nothing.
    for (name, target) in [
      ("to-root", home.projects()),
      ("to-documents", home.documents.clone()),
      ("to-config", home.appconfig.clone()),
      ("to-outside", outside.path().to_path_buf()),
      ("to-file", outside.path().join("a.txt")),
      ("dangling", home.dir.path().join("no-such-thing")),
    ] {
      symlink(&target, home.projects().join(name)).expect("link");
    }
    for name in ["to-root", "to-documents", "to-config", "to-outside", "to-file", "dangling"] {
      let link = home.projects().join(name);
      remove_checked(&home.policy, &link).unwrap_or_else(|e| panic!("{name}: {e}"));
      assert!(fs::symlink_metadata(&link).is_err(), "{name} is still there");
    }
    // The spelling `link/.` and `link/` are the link too: never the folder it leads to.
    symlink(home.projects(), home.projects().join("again")).expect("link");
    remove_checked(&home.policy, &home.projects().join("again/")).expect("link with a slash");
    symlink(outside.path(), home.projects().join("again")).expect("link");
    remove_checked(&home.policy, &home.projects().join("again/.")).expect("link with a dot");
    assert!(fs::symlink_metadata(home.projects().join("again")).is_err());
    assert_intact(&kept);
    assert_eq!(fs::read(outside.path().join("a.txt")).expect("target"), b"keep");
    assert!(home.documents.exists() && home.appconfig.exists());
  }

  #[cfg(unix)]
  #[test]
  fn a_link_outside_the_scope_is_not_removed_even_when_it_points_inside() {
    use std::os::unix::fs::symlink;
    let home = Home::new("rm-link-out");
    let outside = TestDir::new("rm-link-out-dir");
    let link = outside.path().join("link");
    symlink(home.projects(), &link).expect("link");
    assert_forbidden(&home, &link);
    assert!(fs::symlink_metadata(&link).is_ok());
  }

  #[cfg(unix)]
  #[test]
  fn a_folder_with_a_link_inside_is_removed_without_following_the_link() {
    use std::os::unix::fs::symlink;
    let home = Home::new("rm-link-inside");
    let kept = sentinels(&home);
    let outside = TestDir::new("rm-link-inside-target");
    write(&outside.path().join("a.txt"));
    let folder = home.projects().join("p1");
    fs::create_dir(&folder).expect("p1");
    symlink(outside.path(), folder.join("out")).expect("link");
    symlink(home.projects(), folder.join("root")).expect("link");
    symlink(&home.documents, folder.join("docs")).expect("link");
    remove_checked(&home.policy, &folder).expect("remove");
    assert!(!folder.exists());
    assert_eq!(fs::read(outside.path().join("a.txt")).expect("target"), b"keep");
    assert_intact(&kept);
  }

  #[cfg(unix)]
  #[test]
  fn a_root_is_found_by_what_it_is_on_the_disk_whatever_its_name_says() {
    use std::os::unix::fs::symlink;
    let home = Home::new("rm-identity");
    let kept = sentinels(&home);
    // A name the folding does not know of is still the root when the file system takes it for the root (here: a
    // hard way, a path through the folder that a link in the middle leads to is already resolved, so the
    // identity is asked about directly).
    let roots = scope_roots(&home.policy);
    assert!(holds_by_identity(&home.projects(), &roots));
    assert!(holds_by_identity(&home.documents, &roots));
    assert!(holds_by_identity(home.dir.path(), &roots));
    assert!(!holds_by_identity(&home.projects().join("p1"), &roots));
    fs::create_dir(home.projects().join("p1")).expect("p1");
    assert!(!holds_by_identity(&home.projects().join("p1"), &roots));
    symlink(home.projects(), home.projects().join("link")).expect("link");
    assert!(
      !holds_by_identity(&home.projects().join("link"), &roots),
      "a link is removed as a link"
    );
    assert_intact(&kept);
  }

  /// A system that has two names for one file: `SINGUL~1` is `singularity-system-design` (Windows 8.3). The names are
  /// given by the resolver, the way `fs::canonicalize` gives them on Windows, so the test needs no Windows.
  fn short_names(short: &Path) -> io::Result<PathBuf> {
    let parent = short.parent().expect("a parent");
    match short.file_name().and_then(|name| name.to_str()) {
      Some("SINGUL~1") => Ok(parent.join("singularity-system-design")),
      Some("DOCUME~1") => Ok(parent.join("Documents")),
      Some("COMSIN~1") => Ok(parent.join("com.singularity.systemdesign")),
      Some("OTHER~1") => Ok(parent.join("Other")),
      _ => fs::canonicalize(short),
    }
  }

  #[test]
  fn refuses_a_short_name_of_a_root_or_of_what_holds_one_when_the_system_gives_the_long_name() {
    let home = Home::new("rm-short-name");
    let kept = sentinels(&home);
    // The home folder is chosen in the dialog, so every short name below it is in the scope.
    home.policy.runtime.allow_directory(home.dir.path(), true).expect("dialog");
    let config = home.appconfig.parent().expect("parent");
    for path in [
      home.documents.join("SINGUL~1"),
      home.documents.join("SINGUL~1/"),
      home.documents.join("SINGUL~1/."),
      home.dir.path().join("DOCUME~1"),
      home.dir.path().join("DOCUME~1/"),
      config.join("COMSIN~1"),
    ] {
      let error = remove_checked_with(&home.policy, &path, &short_names)
        .expect_err(&format!("{} must be refused", path.display()));
      assert!(error.starts_with("protected path"), "{}: {error}", path.display());
    }
    // A short name of what holds no root is no root: the removal goes on (and finds nothing under that name here).
    let error = remove_checked_with(&home.policy, &home.documents.join("OTHER~1"), &short_names)
      .expect_err("nothing of that name");
    assert!(error.contains("No such file"), "{error}");
    assert_intact(&kept);
    assert!(home.projects().exists() && home.appconfig.exists());
  }

  #[cfg(unix)]
  #[test]
  fn a_link_that_the_dialog_chose_is_a_root_by_its_own_name_and_so_is_what_it_leads_to() {
    use std::os::unix::fs::symlink;
    let home = Home::new("rm-chosen-link");
    let kept = sentinels(&home);
    let target = home.dir.path().join("target");
    fs::create_dir(&target).expect("target");
    write(&target.join("sentinel.txt"));
    let chosen = home.dir.path().join("chosen-link");
    symlink(&target, &chosen).expect("link");
    home.policy.runtime.allow_directory(&chosen, true).expect("dialog");
    // The link is not asked what it leads to (it is removed as a link), so only its own name can hold it.
    for path in spellings(&chosen) {
      assert_protected(&home, &path);
    }
    assert!(fs::symlink_metadata(&chosen).is_ok());
    assert_protected(&home, &target);
    assert_eq!(fs::read(target.join("sentinel.txt")).expect("target"), b"keep");
    assert_intact(&kept);
  }

  #[test]
  fn a_folder_above_a_root_that_is_gone_from_the_disk_is_still_held() {
    // The folder the dialog chose was removed from outside: its parent holds the root as much as before.
    let home = Home::new("rm-root-gone");
    let kept = sentinels(&home);
    home.policy.runtime.allow_directory(home.dir.path(), true).expect("dialog");
    let above = home.dir.path().join("Caf\u{E9}");
    let chosen = above.join("out");
    fs::create_dir_all(&chosen).expect("chosen");
    fs::create_dir(above.join("other")).expect("other");
    home.policy.runtime.allow_directory(&chosen, true).expect("dialog");
    fs::remove_dir_all(&chosen).expect("removed from outside");
    for path in spellings(&above) {
      assert_protected(&home, &path);
    }
    // The same folder written another way that a file system takes for the same name (macOS: another
    // normalization form, another case): refused like the one that was chosen, not removed.
    if cfg!(target_os = "macos") {
      for name in ["Cafe\u{301}", "CAF\u{C9}", "CAFE\u{301}"] {
        assert_protected(&home, &home.dir.path().join(name));
      }
    }
    assert!(above.is_dir());
    remove_checked(&home.policy, &above.join("other")).expect("what holds no root");
    assert_intact(&kept);
  }

  #[cfg(target_os = "macos")]
  #[test]
  fn a_path_through_a_firmlink_is_found_by_what_it_is_on_the_disk() {
    let home = Home::new("rm-firmlink");
    let kept = sentinels(&home);
    // The same folders under another path that no name and no `canonicalize` ties to the first one.
    let data = Path::new("/System/Volumes/Data");
    assert!(data.is_dir(), "the test needs the data volume of macOS");
    let via = |path: &Path| data.join(path.strip_prefix("/").expect("absolute"));
    home.policy.runtime.allow_directory(via(home.dir.path()), true).expect("dialog");
    assert!(via(&home.projects()).is_dir());
    for path in
      [via(&home.projects()), via(&home.documents), via(home.appconfig.parent().expect("parent"))]
    {
      assert_protected(&home, &path);
    }
    fs::create_dir(home.projects().join("p1")).expect("p1");
    remove_checked(&home.policy, &via(&home.projects().join("p1"))).expect("inside the root");
    assert!(!home.projects().join("p1").exists());
    assert_intact(&kept);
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

  #[cfg(windows)]
  #[test]
  fn a_windows_pattern_in_the_escaped_canonical_form_has_the_root_it_stands_for() {
    assert_eq!(pattern_root(r"\\[?]\C:\X\Y\**"), PathBuf::from(r"\\?\C:\X\Y"));
    assert_eq!(pattern_root(r"C:\X\[?]a\**"), PathBuf::from(r"C:\X\?a"));
  }

  #[test]
  fn refuses_the_short_name_of_a_forbidden_file_and_leaves_the_file() {
    let home = Home::new("rm-short-denied");
    let state = home.appconfig.join(".persisted-scope");
    write(&state);
    let resolver = |entry: &Path| -> io::Result<PathBuf> {
      match entry.file_name().and_then(|name| name.to_str()) {
        Some("PERSIS~1") => Ok(entry.with_file_name(".persisted-scope")),
        _ => fs::canonicalize(entry),
      }
    };
    let short = home.appconfig.join("PERSIS~1");
    let error =
      remove_checked_with(&home.policy, &short, &resolver).expect_err("forbidden by its long name");
    assert!(error.contains("forbidden path"), "{error}");
    assert!(state.exists());
    // The same file under its own name is refused too.
    assert_forbidden(&home, &state);
  }

  #[test]
  fn an_entry_that_is_there_and_cannot_be_asked_for_its_name_is_refused() {
    let home = Home::new("rm-canonical-error");
    let kept = sentinels(&home);
    let folder = home.projects().join("p1");
    fs::create_dir(&folder).expect("p1");
    write(&folder.join("a.json"));
    write(&home.projects().join("f.json"));
    let fails = |_: &Path| -> io::Result<PathBuf> { Err(io::Error::other("no name")) };
    for path in [&folder, &home.projects().join("f.json")] {
      let error = remove_checked_with(&home.policy, path, &fails).expect_err("fail closed");
      assert!(error.contains("forbidden path"), "{}: {error}", path.display());
    }
    assert!(folder.join("a.json").exists() && home.projects().join("f.json").exists());
    // What is not there is not asked about: the removal says so.
    let error = remove_checked_with(&home.policy, &home.projects().join("none"), &fails)
      .expect_err("missing");
    assert!(error.contains("No such file"), "{error}");
    assert_intact(&kept);
  }

  #[test]
  fn the_command_applies_the_scope_of_the_capability_and_protects_its_roots() {
    use tauri::test::{INVOKE_KEY, get_ipc_response, mock_builder, mock_context, noop_assets};
    use tauri::utils::acl::Value;
    use tauri::utils::acl::resolved::{Resolved, ResolvedScope};
    let dir = TestDir::new("rm-ipc");
    let root = dir.path().join("projects");
    let other = dir.path().join("other");
    fs::create_dir_all(root.join("p1")).expect("p1");
    fs::create_dir_all(&other).expect("other");
    write(&root.join("p1/a.json"));
    write(&root.join("sentinel.txt"));
    write(&other.join("a.json"));
    let entries =
      |paths: &[PathBuf]| paths.iter().map(|p| Value::String(p.display().to_string())).collect();
    let resolved = Resolved {
      global_scope: std::collections::BTreeMap::from([(
        "fs".to_string(),
        ResolvedScope { allow: entries(&[root.clone(), root.join("**")]), deny: entries(&[]) },
      )]),
      ..Default::default()
    };
    let mut context = mock_context(noop_assets());
    *context.runtime_authority_mut() = tauri::runtime_authority!(Default::default(), resolved);
    let app = mock_builder()
      .plugin(tauri_plugin_fs::init())
      .invoke_handler(tauri::generate_handler![remove_entry])
      .build(context)
      .expect("mock app");
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
      .build()
      .expect("webview");
    let call = |path: &Path| {
      let request = tauri::webview::InvokeRequest {
        cmd: "remove_entry".into(),
        callback: tauri::ipc::CallbackFn(0),
        error: tauri::ipc::CallbackFn(1),
        url: (if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" })
          .parse()
          .expect("url"),
        body: tauri::ipc::InvokeBody::Json(serde_json::json!({ "path": path })),
        headers: tauri::http::HeaderMap::new(),
        invoke_key: INVOKE_KEY.to_string(),
      };
      get_ipc_response(&webview, request)
        .map(|_| ())
        .map_err(|error| error.as_str().unwrap_or("not a string").to_string())
    };
    let root_slash = PathBuf::from(format!("{}/", root.display()));
    for refused in [&root, &root_slash, &other.join("a.json")] {
      assert!(call(refused).is_err(), "{}", refused.display());
    }
    assert!(call(&root).expect_err("root").starts_with("protected path"));
    assert!(call(&other.join("a.json")).expect_err("outside").contains("forbidden path"));
    assert!(call(&root.join("../other/a.json")).expect_err("parent").contains("forbidden path"));
    call(&root.join("p1")).expect("a folder inside");
    assert!(!root.join("p1").exists());
    assert_eq!(fs::read(root.join("sentinel.txt")).expect("sentinel"), b"keep");
    assert!(other.join("a.json").exists());
  }
}
