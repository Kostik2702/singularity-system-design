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
//! names are compared folded (`fs_scope::fold`). That is done for the name of the request and, for what is not a
//! link, for the name the system gives it (`fs::canonicalize`: the long name of a Windows short name `SINGUL~1`, the
//! name as it is stored on macOS). On Unix the entry is also compared by what it is on the disk (device and inode),
//! which catches what neither knows of a file system (a firmlink of macOS, another normalization form on APFS).
//!
//! With `empty_only` (SSD-411) the command removes a folder only if nothing is in it: one `remove_dir` (`rmdir`), which
//! the system refuses for a folder with any entry (`CommandError::NotEmpty`, a code of its own on the page), so there is no gap between the look and the removal in which
//! something written into the folder (another project of the same name, say) would be taken with it. A link and a
//! file are no folder for it and stay. Everything before the removal (the scope, the roots, the links in the path)
//! is the same as for the whole removal.
//!
//! The command is granted by the app permission `allow-remove-entry` (permissions/app/remove-entry.toml), which
//! capabilities/default.json gives to the `main` window only. The path goes through the same scope check as the
//! atomic write (`fs_scope::Policy`), as a second defence.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::ipc::{CommandArg, CommandItem, InvokeBody, InvokeError};
use tauri::{Runtime, Webview};

use crate::error::CommandError;
use crate::fs_scope::{
  FOLDINGS, Folding, FsGrant, Policy, fold, is_windows_alias, pattern_root, resolve_real_path,
  safe_path,
};

/// The roots of both scopes (the one the dialog extends at run time, with what persisted-scope restored, and the
/// one of the capability), each as written and as it really is on the disk.
fn scope_roots(policy: &Policy) -> Vec<PathBuf> {
  let mut roots: Vec<PathBuf> = Vec::new();
  for pattern in policy.allowed_patterns() {
    let root = pattern_root(pattern.as_str());
    if root.as_os_str().is_empty() {
      continue;
    }
    if let Ok(real) = resolve_real_path(&root) {
      roots.push(real);
    }
    roots.push(root);
  }
  roots.sort();
  roots.dedup();
  roots
}

fn folded_components(path: &Path, folding: Folding) -> Vec<String> {
  path.components().map(|c| fold(&c.as_os_str().to_string_lossy(), folding)).collect()
}

/// Whether `root` is `entry` or lies below it, by the names, folded: both ways of `fold`, because a refusal for a
/// false match is allowed and a removal of a root is not.
fn holds_by_name(entry: &Path, root: &Path) -> bool {
  FOLDINGS.into_iter().any(|folding| {
    let entry = folded_components(entry, folding);
    let root = folded_components(root, folding);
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
fn remove_checked(policy: &Policy, path: &Path) -> Result<(), CommandError> {
  remove_checked_with(policy, path, &|entry| fs::canonicalize(entry))
}

/// Whether the entry goes whole, or only if it is a folder with nothing in it.
#[derive(Clone, Copy)]
enum Removal {
  Whole,
  EmptyDirOnly,
}

/// The removal of a folder that is empty, and only of that: a full folder stays whole.
fn remove_empty_dir_checked(policy: &Policy, path: &Path) -> Result<(), CommandError> {
  remove_checked_in(policy, path, &|entry| fs::canonicalize(entry), Removal::EmptyDirOnly)
}

fn remove_checked_with(
  policy: &Policy,
  path: &Path,
  canonical: &dyn Fn(&Path) -> io::Result<PathBuf>,
) -> Result<(), CommandError> {
  remove_checked_in(policy, path, canonical, Removal::Whole)
}

/// The scope check, the refusal of roots and of what holds them, the removal, one stage after the other (the
/// order is the order of the refusals: of two reasons to refuse, the earlier one is the text the page gets).
/// `canonical` is what the system calls the entry (`fs::canonicalize`: on Windows the long name of `SINGUL~1`, on
/// macOS the name as it is stored); a parameter, so that a test can stand in for a system that has two names for a
/// file.
fn remove_checked_in(
  policy: &Policy,
  path: &Path,
  canonical: &dyn Fn(&Path) -> io::Result<PathBuf>,
  removal: Removal,
) -> Result<(), CommandError> {
  // `.` and a slash at the end or doubled are no part of the entry: the same path with the components as they are.
  let path: PathBuf = path.components().collect();
  let entry = locate_entry(policy, &path)?;
  let real = system_name(policy, &path, &entry, canonical)?;
  ensure_holds_no_root(policy, &path, &entry, real.as_deref())?;
  remove_on_disk(&entry, removal)
}

/// The entry the normalized `path` stands for: the real folder it is in, then its own name, after the names Windows
/// turns into others are refused and the scope has been asked. A link at the end stays a link, so what is checked
/// and what is removed is the link, never what it points to.
fn locate_entry(policy: &Policy, path: &Path) -> Result<PathBuf, CommandError> {
  let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
    return Err(CommandError::no_file_name(path));
  };
  if is_windows_alias(name) {
    return Err(CommandError::forbidden(path));
  }
  let entry = resolve_real_path(parent).map_err(|_| CommandError::forbidden(path))?.join(name);
  policy.decide_entry(path, &entry)?;
  Ok(entry)
}

/// The last name is the one of the request, and the system may spell it another way (`SINGUL~1`), so what is not a
/// link is also asked for the name the system gives it, and that name is held to the forbidden patterns
/// (`PERSIS~1` is `.persisted-scope`). A link has no other name that matters: it is itself what goes, not what it
/// leads to, so it answers `None`, and so does an entry that is not there. An entry that is there but cannot be
/// asked is refused, not taken for no root.
fn system_name(
  policy: &Policy,
  path: &Path,
  entry: &Path,
  canonical: &dyn Fn(&Path) -> io::Result<PathBuf>,
) -> Result<Option<PathBuf>, CommandError> {
  let on_disk = fs::symlink_metadata(entry);
  let real = if on_disk.as_ref().is_ok_and(|m| m.file_type().is_symlink()) {
    None
  } else {
    match canonical(entry) {
      Ok(real) => Some(real),
      Err(_) if on_disk.is_ok() => return Err(CommandError::forbidden(path)),
      Err(_) => None,
    }
  };
  if real.as_ref().is_some_and(|real| policy.denies(real)) {
    return Err(CommandError::forbidden(path));
  }
  Ok(real)
}

/// The entry, and the name the system gives it, are held to the roots of the scope: neither is one, nor holds one,
/// by name or by what it is on the disk.
fn ensure_holds_no_root(
  policy: &Policy,
  path: &Path,
  entry: &Path,
  system_name: Option<&Path>,
) -> Result<(), CommandError> {
  let roots = scope_roots(policy);
  let by_name = roots.iter().any(|root| holds_by_name(entry, root));
  let by_system_name =
    system_name.is_some_and(|real| roots.iter().any(|root| holds_by_name(real, root)));
  let by_identity = holds_by_identity(entry, &roots);
  if by_name || by_system_name || by_identity {
    return Err(CommandError::protected(path));
  }
  Ok(())
}

/// What the entry is is asked again, as late as possible: it is what decides how it goes.
fn remove_on_disk(entry: &Path, removal: Removal) -> Result<(), CommandError> {
  let meta = fs::symlink_metadata(entry).map_err(|e| CommandError::io("remove", entry, e))?;
  if matches!(removal, Removal::EmptyDirOnly) {
    // A link is no folder here (symlink_metadata does not follow it, and `remove_dir` on a link is not asked).
    if !meta.is_dir() {
      let error = io::Error::from(io::ErrorKind::NotADirectory);
      return Err(CommandError::io("remove", entry, error));
    }
    return fs::remove_dir(entry).map_err(|e| match e.kind() {
      io::ErrorKind::DirectoryNotEmpty => CommandError::NotEmpty,
      _ => CommandError::io("remove", entry, e),
    });
  }
  let removed = if meta.file_type().is_symlink() {
    remove_link(entry)
  } else if meta.is_dir() {
    fs::remove_dir_all(entry)
  } else {
    fs::remove_file(entry)
  };
  removed.map_err(|e| CommandError::io("remove", entry, e))
}

/// Whether `key` is `name` in another spelling: equal once ASCII case and the separators `_` and `-` are ignored, but
/// not the same string (SSD-430). Only these: other look-alikes (full-width or accented letters, spaces, dots) are not
/// ignored, so they are a key the command does not know.
fn misspells(key: &str, name: &str) -> bool {
  let plain = |text: &str| {
    text
      .chars()
      .filter(|c| !matches!(c, '_' | '-'))
      .map(|c| c.to_ascii_lowercase())
      .collect::<String>()
  };
  key != name && plain(key) == plain(name)
}

/// The argument `emptyOnly` (SSD-412): a boolean, and `false` when it is absent, which is the removal as it was
/// before SSD-411. Anything else, `null` included, is refused at the parse: a flag that is not understood must not
/// turn into a removal of a whole folder. (`Option<bool>` would take `null` for absent, and a command argument takes
/// no `#[serde(default)]`.) A raw body (SSD-419) has no flag to read, and a flag that cannot be read is not an absent
/// one: it is refused too. So is a key that is the flag in another spelling (SSD-430, `EmptyOnly`, `empty_only`): the
/// flag was meant and not read, and reading it as absent would be the whole removal. The page always sends JSON to
/// this command. The name compared is `command.key`, the key the macro made from the argument, so the rule follows
/// a rename of the argument and no second copy of the name is kept here.
pub(crate) struct EmptyOnly(bool);

impl<'a, R: Runtime> CommandArg<'a, R> for EmptyOnly {
  fn from_command(command: CommandItem<'a, R>) -> Result<Self, InvokeError> {
    let flag = match command.message.payload() {
      InvokeBody::Json(body) => {
        if body.as_object().is_some_and(|keys| keys.keys().any(|key| misspells(key, command.key))) {
          return Err(
            CommandError::BadRequest("emptyOnly must be spelled exactly emptyOnly").into(),
          );
        }
        body.get(command.key)
      }
      InvokeBody::Raw(_) => {
        return Err(CommandError::BadRequest("emptyOnly needs a JSON body").into());
      }
    };
    match flag {
      None => Ok(Self(false)),
      Some(Value::Bool(flag)) => Ok(Self(*flag)),
      Some(_) => Err(CommandError::BadRequest("emptyOnly must be a boolean or absent").into()),
    }
  }
}

/// Argument `path`: the file or folder to remove (a folder with everything in it). Argument `empty_only` (`emptyOnly`
/// on the page, absent or `false` for the removal above): the folder is removed only if it is empty, a full folder
/// answers `NotEmpty` and stays, a file or a link is refused.
#[tauri::command]
pub(crate) async fn remove_entry<R: Runtime>(
  webview: Webview<R>,
  grant: FsGrant,
  path: String,
  empty_only: EmptyOnly,
) -> Result<(), CommandError> {
  let path = safe_path(path)?;
  let policy = Policy::new(&webview, &grant)?;
  if empty_only.0 {
    remove_empty_dir_checked(&policy, &path)
  } else {
    remove_checked(&policy, &path)
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::test_support::{Home, TestDir, ipc_app};

  fn write(path: &Path) {
    fs::write(path, b"keep").expect("write");
  }

  fn assert_protected(home: &Home, path: &Path) {
    let error = remove_checked(&home.policy, path)
      .expect_err(&format!("{} must be refused", path.display()))
      .to_string();
    assert!(error.starts_with("protected path"), "{}: {error}", path.display());
  }

  fn assert_forbidden(home: &Home, path: &Path) {
    let error = remove_checked(&home.policy, path)
      .expect_err(&format!("{} must be refused", path.display()))
      .to_string();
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

  /// The words of the system for error 2, "no such file", as `CommandError::io` prints them (Windows says
  /// "The system cannot find the file specified.", Unix "No such file or directory").
  fn not_found() -> String {
    io::Error::from_raw_os_error(2).to_string()
  }

  /// The ways to write the path of a folder that one entry has: as is, with a separator, `<sep>.`, a doubled
  /// separator. The separator of the system, not `/`: the temporary folder is canonical, which on Windows is a
  /// `\\?\` path, and inside one `/` is no separator, so `/` would spell another name there.
  fn spellings(folder: &Path) -> Vec<PathBuf> {
    let sep = std::path::MAIN_SEPARATOR;
    let text = folder.to_str().expect("utf-8");
    let (parent, name) = text.rsplit_once(sep).expect("a path");
    vec![
      folder.to_path_buf(),
      PathBuf::from(format!("{text}{sep}")),
      PathBuf::from(format!("{text}{sep}.")),
      PathBuf::from(format!("{text}{sep}{sep}")),
      PathBuf::from(format!("{parent}{sep}{sep}{name}")),
      PathBuf::from(format!("{parent}{sep}.{sep}{name}")),
      PathBuf::from(format!("{text}{sep}.{sep}")),
    ]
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
    let error = remove_checked(&home.policy, &home.projects().join("nothing"))
      .expect_err("missing")
      .to_string();
    assert!(error.contains(&not_found()), "{error}");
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
    let error = remove_checked(&home.policy, &upper).expect_err("upper case").to_string();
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
    // Folded as `fs_scope::fold` does, on every system: a root with a letter that has more than one spelling.
    assert!(holds_by_name(Path::new("/d/Stra\u{DF}e"), Path::new("/d/STRASSE/x")));
    assert!(holds_by_name(Path::new("/d/\u{17F}ys"), Path::new("/d/sys")));
    assert!(!holds_by_name(Path::new("/d/a"), Path::new("/d/b/x")));
    // A folder above a root, and the root itself, not the folder below it.
    assert!(holds_by_name(Path::new("/d"), Path::new("/d/a/b")));
    assert!(holds_by_name(Path::new("/d/a/b"), Path::new("/d/a/b")));
    assert!(!holds_by_name(Path::new("/d/a/b/c"), Path::new("/d/a/b")));
  }

  #[test]
  fn the_names_are_compared_collapsed_as_well_as_exact() {
    // One letter in two forms (`й`, and `и` + a combining breve): the exact folding tells them apart, the
    // collapsed one does not, and a root must not be removed because only the first one was asked.
    let (short, long) = ("\u{439}", "\u{438}\u{306}");
    assert_ne!(fold(short, Folding::Exact), fold(long, Folding::Exact));
    assert_eq!(fold(short, Folding::Collapsed), fold(long, Folding::Collapsed));
    assert!(holds_by_name(Path::new(&format!("/d/{short}")), Path::new(&format!("/d/{long}/x"))));
    assert!(holds_by_name(Path::new(&format!("/d/{long}")), Path::new(&format!("/d/{short}"))));
    assert!(!holds_by_name(Path::new(&format!("/d/{short}")), Path::new("/e/x")));
  }

  #[test]
  fn refuses_what_holds_the_projects_folder_once_it_is_in_the_scope() {
    // The user picks the "home" in the dialog: everything below it is in the scope, so only the roots
    // protect `Documents` and the home itself.
    let home = Home::new("rm-ancestor");
    let kept = sentinels(&home);
    home.policy.dialog_scope().allow_directory(home.dir.path(), true).expect("dialog");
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

    home.policy.dialog_scope().allow_directory(&chosen, true).expect("dialog");
    for path in spellings(&chosen) {
      assert_protected(&home, &path);
    }
    // Chosen again, deeper: the folder in between holds a root, its neighbour does not.
    home.policy.dialog_scope().allow_directory(&nested, true).expect("dialog");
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
    home.policy.dialog_scope().allow_directory(&chosen, false).expect("dialog");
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
    assert!(home.policy.dialog_scope().allowed_patterns().is_empty());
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
    assert!(safe_path("/a/../b".to_string()).is_err());
    assert!(safe_path("..".to_string()).is_err());
    assert!(safe_path(if cfg!(windows) { "C:/a/b" } else { "/a/b" }.to_string()).is_ok());
    write(&home.projects().join("a.json"));
    assert_forbidden(&home, &home.projects().join("a.json."));
    assert_forbidden(&home, &home.projects().join("a.json:stream"));
    assert!(remove_checked(&home.policy, Path::new("/")).is_err());
    assert!(remove_checked(&home.policy, Path::new("")).is_err());
    assert!(home.projects().join("a.json").exists());
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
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

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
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

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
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

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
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

  // cfg(unix): `holds_by_identity` (device and inode) exists on Unix only, and the test makes a symlink.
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
    home.policy.dialog_scope().allow_directory(home.dir.path(), true).expect("dialog");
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
        .expect_err(&format!("{} must be refused", path.display()))
        .to_string();
      assert!(error.starts_with("protected path"), "{}: {error}", path.display());
    }
    // A short name of what holds no root is no root: the removal goes on (and finds nothing under that name here).
    let error = remove_checked_with(&home.policy, &home.documents.join("OTHER~1"), &short_names)
      .expect_err("nothing of that name")
      .to_string();
    assert!(error.contains(&not_found()), "{error}");
    assert_intact(&kept);
    assert!(home.projects().exists() && home.appconfig.exists());
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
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
    home.policy.dialog_scope().allow_directory(&chosen, true).expect("dialog");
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
    home.policy.dialog_scope().allow_directory(home.dir.path(), true).expect("dialog");
    let above = home.dir.path().join("Caf\u{E9}");
    let chosen = above.join("out");
    fs::create_dir_all(&chosen).expect("chosen");
    fs::create_dir(above.join("other")).expect("other");
    home.policy.dialog_scope().allow_directory(&chosen, true).expect("dialog");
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

  // cfg(macos): firmlinks and `/System/Volumes/Data` are a macOS volume layout.
  #[cfg(target_os = "macos")]
  #[test]
  fn a_path_through_a_firmlink_is_found_by_what_it_is_on_the_disk() {
    let home = Home::new("rm-firmlink");
    let kept = sentinels(&home);
    // The same folders under another path that no name and no `canonicalize` ties to the first one.
    let data = Path::new("/System/Volumes/Data");
    assert!(data.is_dir(), "the test needs the data volume of macOS");
    let via = |path: &Path| data.join(path.strip_prefix("/").expect("absolute"));
    home.policy.dialog_scope().allow_directory(via(home.dir.path()), true).expect("dialog");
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
    let error = remove_checked_with(&home.policy, &short, &resolver)
      .expect_err("forbidden by its long name")
      .to_string();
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
      let error =
        remove_checked_with(&home.policy, path, &fails).expect_err("fail closed").to_string();
      assert!(error.contains("forbidden path"), "{}: {error}", path.display());
    }
    assert!(folder.join("a.json").exists() && home.projects().join("f.json").exists());
    // What is not there is not asked about: the removal says so.
    let error = remove_checked_with(&home.policy, &home.projects().join("none"), &fails)
      .expect_err("missing")
      .to_string();
    assert!(error.contains(&not_found()), "{error}");
    assert_intact(&kept);
  }

  #[test]
  fn of_two_reasons_to_refuse_the_forbidden_system_name_is_told_and_not_the_root() {
    // `SUB~1` is, for the system, the folder the dialog chose, and that folder may be forbidden by name too: then it
    // is a root and it is forbidden, and the page gets the second reason, because the system name is asked first.
    let refusal = |home: &Home| -> (PathBuf, String) {
      let chosen = home.appconfig.join("sub");
      fs::create_dir_all(&chosen).expect("sub");
      home.policy.dialog_scope().allow_directory(&chosen, true).expect("dialog");
      let short = home.projects().join("SUB~1");
      fs::create_dir_all(&short).expect("short");
      let long = chosen.clone();
      let resolver = move |entry: &Path| -> io::Result<PathBuf> {
        if entry.ends_with("SUB~1") { Ok(long.clone()) } else { fs::canonicalize(entry) }
      };
      let error =
        remove_checked_with(&home.policy, &short, &resolver).expect_err("refused").to_string();
      assert!(short.exists() && chosen.exists());
      (short, error)
    };
    let home = Home::with_deny("rm-order", &["sub"]);
    let (short, error) = refusal(&home);
    assert_eq!(error, CommandError::forbidden(&short).to_string());

    // The control: with nothing forbidden the same names are a root and nothing else.
    let home = Home::new("rm-order-control");
    let (short, error) = refusal(&home);
    assert_eq!(error, CommandError::protected(&short).to_string());
  }

  #[test]
  fn an_entry_that_is_a_root_itself_is_refused_as_forbidden_when_its_system_name_is() {
    // The other way round: the entry is the folder the dialog chose, whatever the system calls it, and the system
    // calls it by a forbidden name. Its own name already makes it a root, so only the order of the two checks
    // tells the page which reason it gets: the forbidden name, asked first.
    let refusal = |home: &Home| -> (PathBuf, String) {
      let root = home.projects().join("ROOT~1");
      fs::create_dir_all(&root).expect("root");
      home.policy.dialog_scope().allow_directory(&root, true).expect("dialog");
      let long = home.appconfig.join("sub");
      let resolver = move |entry: &Path| -> io::Result<PathBuf> {
        if entry.ends_with("ROOT~1") { Ok(long.clone()) } else { fs::canonicalize(entry) }
      };
      let error =
        remove_checked_with(&home.policy, &root, &resolver).expect_err("refused").to_string();
      assert!(root.exists());
      (root, error)
    };
    let home = Home::with_deny("rm-order-root", &["sub"]);
    let (root, error) = refusal(&home);
    assert_eq!(error, CommandError::forbidden(&root).to_string());

    // The control: with nothing forbidden the same entry is a root and nothing else.
    let home = Home::new("rm-order-root-control");
    let (root, error) = refusal(&home);
    assert_eq!(error, CommandError::protected(&root).to_string());
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn a_refusal_by_the_scope_names_the_path_of_the_request_and_not_the_entry() {
    use std::os::unix::fs::symlink;
    let home = Home::new("rm-text-forbidden");
    let outside = TestDir::new("rm-text-forbidden-target");
    write(&outside.path().join("a.txt"));
    symlink(outside.path(), home.projects().join("out")).expect("link");
    // The folder of the path is a link, so the entry (the real folder and the name) is another path than the
    // request: the one that reaches the page is the one it asked for.
    let path = home.projects().join("out").join("a.txt");
    let entry = outside.path().join("a.txt");
    let error = remove_checked(&home.policy, &path).expect_err("outside the scope").to_string();
    assert_eq!(
      error,
      format!("forbidden path: {}, it is not allowed by the fs scope", path.display())
    );
    assert!(!error.contains(entry.to_str().expect("utf-8")), "{error}");
    assert!(entry.exists());
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn a_refusal_of_a_root_names_the_path_of_the_request_and_not_the_entry() {
    use std::os::unix::fs::symlink;
    let home = Home::new("rm-text-protected");
    symlink(&home.documents, home.projects().join("up")).expect("link");
    let path = home.projects().join("up").join("singularity-system-design");
    let error = remove_checked(&home.policy, &path).expect_err("a root").to_string();
    assert_eq!(
      error,
      format!(
        "protected path: {} is a root of the fs scope or holds one, it cannot be removed",
        path.display()
      )
    );
    assert!(home.projects().exists());
  }

  #[test]
  fn the_path_the_page_gets_back_is_the_normalized_one() {
    // `.`, a slash at the end and a doubled slash are no part of the path: the text of the refusal has the
    // components only, whatever way the request spelled them.
    let home = Home::new("rm-text-normalized");
    let kept = sentinels(&home);
    let protected = format!(
      "protected path: {} is a root of the fs scope or holds one, it cannot be removed",
      home.projects().display()
    );
    for path in spellings(&home.projects()) {
      let error = remove_checked(&home.policy, &path).expect_err("a root").to_string();
      assert_eq!(error, protected, "{}", path.display());
    }
    let outside = TestDir::new("rm-text-normalized-outside");
    let normalized = outside.path().join("sub").join("a.txt");
    let forbidden =
      format!("forbidden path: {}, it is not allowed by the fs scope", normalized.display());
    let text = outside.path().to_str().expect("utf-8");
    let sep = std::path::MAIN_SEPARATOR;
    for spelled in [
      format!("{text}{sep}sub{sep}.{sep}a.txt"),
      format!("{text}{sep}{sep}sub{sep}{sep}a.txt"),
      format!("{text}{sep}.{sep}sub{sep}a.txt{sep}"),
      format!("{text}{sep}sub{sep}a.txt{sep}."),
    ] {
      let error = remove_checked(&home.policy, Path::new(&spelled)).expect_err("outside");
      assert_eq!(error.to_string(), forbidden, "{spelled}");
    }
    assert_intact(&kept);
  }

  // SSD-411: `empty_only` removes a folder only when it is empty, in one call of the system (`rmdir`).
  #[test]
  fn empty_only_removes_an_empty_folder_and_keeps_a_folder_with_anything_in_it() {
    let home = Home::new("rm-empty-only");
    let kept = sentinels(&home);
    let empty = home.projects().join("empty");
    let with_file = home.projects().join("with-file");
    let with_folder = home.projects().join("with-folder");
    fs::create_dir(&empty).expect("empty");
    fs::create_dir(&with_file).expect("with-file");
    write(&with_file.join("project.json"));
    fs::create_dir_all(with_folder.join("inner")).expect("with-folder");

    remove_empty_dir_checked(&home.policy, &empty).expect("an empty folder");
    assert!(!empty.exists());
    for folder in [&with_file, &with_folder] {
      let error =
        remove_empty_dir_checked(&home.policy, folder).expect_err("not empty").to_string();
      assert_eq!(error, "directory is not empty", "{}", folder.display());
    }
    assert_eq!(fs::read(with_file.join("project.json")).expect("kept"), b"keep");
    assert!(with_folder.join("inner").is_dir());
    assert_intact(&kept);
  }

  #[test]
  fn empty_only_refuses_a_file_and_a_missing_path_and_leaves_them() {
    let home = Home::new("rm-empty-only-kinds");
    let kept = sentinels(&home);
    let file = home.projects().join("a.json");
    write(&file);
    let error = remove_empty_dir_checked(&home.policy, &file).expect_err("a file").to_string();
    assert!(error.starts_with("failed to remove"), "{error}");
    assert_eq!(fs::read(&file).expect("kept"), b"keep");
    let error = remove_empty_dir_checked(&home.policy, &home.projects().join("nothing"))
      .expect_err("missing")
      .to_string();
    assert!(error.contains(&not_found()), "{error}");
    assert_intact(&kept);
  }

  #[test]
  fn empty_only_keeps_the_protection_of_the_roots_and_of_the_scope() {
    let home = Home::new("rm-empty-only-roots");
    let kept = sentinels(&home);
    // An empty root is as protected as a full one: the projects folder of a fresh install is empty.
    let fresh = Home::new("rm-empty-only-fresh");
    for path in spellings(&fresh.projects()) {
      let error = remove_empty_dir_checked(&fresh.policy, &path).expect_err("root").to_string();
      assert!(error.starts_with("protected path"), "{}: {error}", path.display());
    }
    assert!(fresh.projects().is_dir());
    // What holds a root, and the folder of the dialog, with the flag too.
    let chosen = home.dir.path().join("chosen");
    fs::create_dir_all(chosen.join("deep/inner")).expect("chosen");
    home.policy.dialog_scope().allow_directory(&chosen, true).expect("dialog");
    home.policy.dialog_scope().allow_directory(chosen.join("deep/inner"), true).expect("dialog");
    for path in [chosen.clone(), chosen.join("deep"), chosen.join("deep/inner")] {
      let error = remove_empty_dir_checked(&home.policy, &path).expect_err("root").to_string();
      assert!(error.starts_with("protected path"), "{}: {error}", path.display());
    }
    // Outside the scope and what the scope forbids.
    let outside = TestDir::new("rm-empty-only-outside");
    let error = remove_empty_dir_checked(&home.policy, outside.path()).expect_err("outside");
    assert!(error.to_string().contains("forbidden path"), "{error}");
    assert!(outside.path().is_dir());
    assert_intact(&kept);
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn empty_only_does_not_follow_a_link_and_does_not_remove_it_as_a_folder() {
    use std::os::unix::fs::symlink;
    let home = Home::new("rm-empty-only-link");
    let kept = sentinels(&home);
    let empty_target = home.projects().join("empty-target");
    fs::create_dir(&empty_target).expect("target");
    let outside = TestDir::new("rm-empty-only-link-target");
    symlink(&empty_target, home.projects().join("to-empty")).expect("link");
    symlink(outside.path(), home.projects().join("to-outside")).expect("link");
    symlink(home.projects(), home.projects().join("to-root")).expect("link");
    for name in ["to-empty", "to-outside", "to-root"] {
      let link = home.projects().join(name);
      let error = remove_empty_dir_checked(&home.policy, &link)
        .expect_err(&format!("{name} is no folder"))
        .to_string();
      assert!(error.starts_with("failed to remove"), "{name}: {error}");
      assert!(fs::symlink_metadata(&link).is_ok(), "{name} is gone");
    }
    // A path through a link to a root is still the root.
    let up = home.projects().join("up");
    symlink(&home.documents, &up).expect("link");
    assert_protected_empty(&home, &up.join("singularity-system-design"));
    assert!(empty_target.is_dir() && outside.path().is_dir());
    assert_intact(&kept);
  }

  #[test]
  fn without_empty_only_a_folder_with_anything_in_it_still_goes() {
    let home = Home::new("rm-empty-only-off");
    let folder = home.projects().join("p1");
    fs::create_dir_all(folder.join("inner")).expect("p1");
    write(&folder.join("inner/a.json"));
    remove_checked(&home.policy, &folder).expect("recursive, as before");
    assert!(!folder.exists());
  }

  #[cfg(unix)]
  fn assert_protected_empty(home: &Home, path: &Path) {
    let error = remove_empty_dir_checked(&home.policy, path)
      .expect_err(&format!("{} must be refused", path.display()))
      .to_string();
    assert!(error.starts_with("protected path"), "{}: {error}", path.display());
  }

  #[test]
  fn the_command_takes_empty_only_through_the_ipc() {
    let dir = TestDir::new("rm-ipc-empty-only");
    let root = dir.path().join("projects");
    fs::create_dir_all(root.join("full")).expect("full");
    fs::create_dir_all(root.join("empty")).expect("empty");
    write(&root.join("full/a.json"));
    let app =
      ipc_app(&[root.clone(), root.join("**")], &[], tauri::generate_handler![remove_entry]);
    let call = |body: serde_json::Value| {
      app.invoke("remove_entry", tauri::ipc::InvokeBody::Json(body), tauri::http::HeaderMap::new())
    };
    let error = call(serde_json::json!({ "path": root.join("full"), "emptyOnly": true }))
      .expect_err("not empty");
    assert_eq!(error, r#"{"code":"not_empty","message":"directory is not empty"}"#);
    assert!(root.join("full/a.json").exists());
    assert!(
      call(serde_json::json!({ "path": root, "emptyOnly": true }))
        .expect_err("root")
        .starts_with("protected path")
    );
    call(serde_json::json!({ "path": root.join("empty"), "emptyOnly": true })).expect("empty");
    assert!(!root.join("empty").exists());
    // `false` and no flag at all are the removal as it was.
    call(serde_json::json!({ "path": root.join("full"), "emptyOnly": false })).expect("whole");
    assert!(!root.join("full").exists());
  }

  /// What the rounds of `race_rounds` found.
  struct Race {
    /// A file the other thread made (its `create_new` answered `Ok`) and that is not on the disk after the removal.
    lost: usize,
    removed: usize,
    kept: usize,
  }

  /// `rounds` times: an empty folder, a thread that makes a file in it, and `remove` of the folder at the same
  /// moment. The thread waits a random time (up to twice the median time of one `remove`, measured first, so the
  /// file lands before, inside and after the removal alike, whatever the machine's speed). A removal may take the
  /// folder or answer `NotEmpty`; it may never take a file that the thread made, however late.
  fn race_rounds(
    home: &Home,
    rounds: usize,
    remove: &dyn Fn(&Path) -> Result<(), CommandError>,
  ) -> Race {
    use std::sync::Barrier;
    use std::time::{Duration, Instant};
    let mut times: Vec<Duration> = (0..21)
      .map(|n| {
        let folder = home.projects().join(format!("warm-{n}"));
        fs::create_dir(&folder).expect("warm");
        let start = Instant::now();
        remove(&folder).expect("an empty folder");
        start.elapsed()
      })
      .collect();
    let mut span = 0;
    let mut seed: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut race = Race { lost: 0, removed: 0, kept: 0 };
    for round in 0..rounds {
      if round % 16 == 0 {
        // What a removal takes while the other thread is running is longer than what it took alone: the
        // times of the rounds so far are the ones to go by.
        let mut sorted = times.clone();
        sorted.sort();
        span = u64::try_from(sorted[sorted.len() / 2].as_nanos()).expect("small").max(1_000) * 2;
      }
      // xorshift64: the delays are the same on every run, only the machine's timing differs.
      seed ^= seed << 13;
      seed ^= seed >> 7;
      seed ^= seed << 17;
      let delay = Duration::from_nanos(seed % span);
      let folder = home.projects().join(format!("race-{round}"));
      let file = folder.join("late.json");
      fs::create_dir(&folder).expect("folder");
      let barrier = Barrier::new(2);
      let (created, result) = std::thread::scope(|scope| {
        let writer = scope.spawn(|| {
          barrier.wait();
          let start = Instant::now();
          while start.elapsed() < delay {
            std::hint::spin_loop();
          }
          fs::OpenOptions::new().write(true).create_new(true).open(&file).is_ok()
        });
        barrier.wait();
        let start = Instant::now();
        let result = remove(&folder);
        times.push(start.elapsed());
        (writer.join().expect("the writer thread"), result)
      });
      if created && !file.exists() {
        race.lost += 1;
      }
      match result {
        Ok(()) => {
          assert!(!folder.exists(), "round {round}: removed, and still there");
          race.removed += 1;
        }
        Err(CommandError::NotEmpty) => {
          assert!(created, "round {round}: not empty, and nothing was made in it");
          race.kept += 1;
        }
        Err(error) => panic!("round {round}: {error}"),
      }
    }
    race
  }

  // SSD-419 (F1, from the tester of SSD-415): `empty_only` is one `rmdir`, so a file made at any moment between the
  // start of the command and its end is either kept with its folder (`NotEmpty`) or the folder went before the file
  // could be made. A look at the folder followed by `remove_dir_all` (what the control below is) takes the file that
  // came after the look.
  #[test]
  fn empty_only_race_never_takes_a_file_that_is_made_at_the_same_time() {
    let home = Home::new("rm-empty-only-race");
    let race = race_rounds(&home, 1500, &|path| remove_empty_dir_checked(&home.policy, path));
    assert_eq!(race.lost, 0, "a file made in the folder went with it");
    // The rounds must have been a race: the file came both before the removal and after it.
    assert!(race.removed > 0 && race.kept > 0, "removed {}, kept {}", race.removed, race.kept);
  }

  // The control of the test above: the same rounds against the removal that looks and then removes everything. It
  // has to lose a file, or the rounds are no proof of the real one.
  #[test]
  fn the_race_rounds_catch_a_look_followed_by_remove_all() {
    let home = Home::new("rm-empty-only-race-control");
    let look_then_remove_all = |path: &Path| -> Result<(), CommandError> {
      let mut entries = fs::read_dir(path).map_err(|e| CommandError::io("remove", path, e))?;
      if entries.next().is_some() {
        return Err(CommandError::NotEmpty);
      }
      // A file made after `remove_dir_all` has listed the folder stops its last `rmdir`: kept, not lost.
      fs::remove_dir_all(path).map_err(|e| match e.kind() {
        io::ErrorKind::DirectoryNotEmpty => CommandError::NotEmpty,
        _ => CommandError::io("remove", path, e),
      })
    };
    let race = race_rounds(&home, 400, &look_then_remove_all);
    assert!(race.lost > 0, "no file was lost in 400 rounds: the rounds do not see the race");
  }

  // SSD-412 (from the acceptance of SSD-411): an empty root is refused in the other spellings of its name too.
  #[test]
  fn empty_only_refuses_an_empty_root_in_other_spellings() {
    let fresh = Home::new("rm-empty-only-spell");
    assert_eq!(fs::read_dir(fresh.projects()).expect("read").count(), 0, "the root is empty");
    fs::create_dir(fresh.projects().join("sub")).expect("sub");
    let upper = fresh.documents.join("SINGULARITY-SYSTEM-DESIGN");
    let through_parent = fresh.projects().join("sub").join("..");
    for path in [upper, through_parent] {
      let error = remove_empty_dir_checked(&fresh.policy, &path).expect_err("root").to_string();
      assert!(
        error.starts_with("protected path")
          || error.contains("forbidden path")
          || error.contains("no file name"),
        "{}: {error}",
        path.display()
      );
    }
    fs::remove_dir(fresh.projects().join("sub")).expect("sub");
    assert!(fresh.projects().is_dir(), "the empty projects root is gone");
    // The dialog folder, empty, in NFD and upper case (macOS takes them for the same name).
    fresh.policy.dialog_scope().allow_directory(fresh.dir.path(), true).expect("dialog");
    let chosen = fresh.dir.path().join("Caf\u{E9}");
    fs::create_dir(&chosen).expect("chosen");
    fresh.policy.dialog_scope().allow_directory(&chosen, true).expect("dialog");
    if cfg!(target_os = "macos") {
      for name in ["Caf\u{E9}", "Cafe\u{301}", "CAF\u{C9}", "CAFE\u{301}"] {
        let error = remove_empty_dir_checked(&fresh.policy, &fresh.dir.path().join(name))
          .expect_err("dialog root")
          .to_string();
        assert!(error.starts_with("protected path"), "{name}: {error}");
      }
    }
    assert!(chosen.is_dir(), "the empty dialog folder is gone");
    // The empty folder of the app's config, upper case.
    let config = fresh
      .appconfig
      .parent()
      .expect("parent")
      .join(fresh.appconfig.file_name().expect("name").to_string_lossy().to_uppercase());
    assert!(remove_empty_dir_checked(&fresh.policy, &config).is_err());
    assert!(remove_empty_dir_checked(&fresh.policy, &fresh.appconfig).is_err());
    assert!(fresh.appconfig.is_dir(), "the empty config root is gone");
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn empty_only_keeps_a_folder_with_only_a_dangling_link_or_a_hidden_file() {
    use std::os::unix::fs::symlink;
    let home = Home::new("rm-empty-only-hidden");
    let kept = sentinels(&home);
    let with_link = home.projects().join("with-link");
    let with_hidden = home.projects().join("with-hidden");
    fs::create_dir(&with_link).expect("with-link");
    fs::create_dir(&with_hidden).expect("with-hidden");
    symlink(home.projects().join("nowhere"), with_link.join("dangling")).expect("link");
    write(&with_hidden.join(".DS_Store"));
    for folder in [&with_link, &with_hidden] {
      let error =
        remove_empty_dir_checked(&home.policy, folder).expect_err("not empty").to_string();
      assert_eq!(error, "directory is not empty", "{}", folder.display());
    }
    assert!(fs::symlink_metadata(with_link.join("dangling")).is_ok());
    assert_eq!(fs::read(with_hidden.join(".DS_Store")).expect("kept"), b"keep");
    // A path through a link that leads out of the scope.
    let outside = TestDir::new("rm-empty-only-hidden-out");
    fs::create_dir(outside.path().join("empty")).expect("empty");
    symlink(outside.path(), home.projects().join("out")).expect("link");
    let error = remove_empty_dir_checked(&home.policy, &home.projects().join("out").join("empty"))
      .expect_err("outside");
    assert!(error.to_string().contains("forbidden path"), "{error}");
    assert!(outside.path().join("empty").is_dir());
    assert_intact(&kept);
  }

  // SSD-412 (Q1): the flag is a boolean or absent; anything else, `null` included, is refused at the parse and
  // removes nothing, and absent is the removal as it was before SSD-411.
  #[test]
  fn the_ipc_takes_empty_only_as_a_boolean_or_not_at_all() {
    let dir = TestDir::new("rm-ipc-flag-forms");
    let root = dir.path().join("projects");
    let folders = ["null", "string", "number", "array", "absent", "off", "on-full", "on-empty"];
    for name in folders {
      fs::create_dir_all(root.join(name)).expect("folder");
    }
    for name in folders.iter().filter(|name| **name != "on-empty") {
      write(&root.join(name).join("a.json"));
    }
    let app =
      ipc_app(&[root.clone(), root.join("**")], &[], tauri::generate_handler![remove_entry]);
    let call = |body: serde_json::Value| {
      app.invoke("remove_entry", tauri::ipc::InvokeBody::Json(body), tauri::http::HeaderMap::new())
    };
    for (name, flag) in [
      ("null", serde_json::Value::Null),
      ("string", serde_json::json!("true")),
      ("number", serde_json::json!(1)),
      ("array", serde_json::json!([true])),
    ] {
      let error = call(serde_json::json!({ "path": root.join(name), "emptyOnly": flag }))
        .expect_err(&format!("{name} is no boolean"));
      assert!(error.contains("emptyOnly"), "{name}: {error}");
      assert!(root.join(name).join("a.json").exists(), "{name}: a full folder was removed");
    }
    // `true`: a full folder stays (and says why), an empty one goes.
    let error = call(serde_json::json!({ "path": root.join("on-full"), "emptyOnly": true }))
      .expect_err("not empty");
    assert!(error.contains("not_empty"), "{error}");
    assert!(root.join("on-full/a.json").exists());
    call(serde_json::json!({ "path": root.join("on-empty"), "emptyOnly": true })).expect("empty");
    assert!(!root.join("on-empty").exists());
    // No flag, and `false`: the whole removal.
    call(serde_json::json!({ "path": root.join("absent") })).expect("whole");
    assert!(!root.join("absent").exists());
    call(serde_json::json!({ "path": root.join("off"), "emptyOnly": false })).expect("whole");
    assert!(!root.join("off").exists());
  }

  // SSD-430: a key that is `emptyOnly` in another spelling (case, `_`, `-`) is a flag that was meant and not read, and
  // reading it as absent would turn it into the whole removal: the call is refused and nothing is removed. Exactly
  // `emptyOnly` (`true`, `false`, absent) is as before, and a key that is some other word is not the flag.
  #[test]
  fn another_spelling_of_empty_only_is_refused_and_never_turns_into_the_whole_removal() {
    let dir = TestDir::new("rm-ipc-flag-spellings");
    let root = dir.path().join("projects");
    let folder = root.join("full");
    fs::create_dir_all(&folder).expect("folder");
    write(&folder.join("a.json"));
    let app =
      ipc_app(&[root.clone(), root.join("**")], &[], tauri::generate_handler![remove_entry]);
    let call = |body: serde_json::Value| {
      app.invoke("remove_entry", tauri::ipc::InvokeBody::Json(body), tauri::http::HeaderMap::new())
    };
    let spellings = [
      "EmptyOnly",
      "emptyonly",
      "EMPTYONLY",
      "empty_only",
      "empty-only",
      "Empty_Only",
      "EMPTY_ONLY",
      "empty_Only",
      "Empty-Only",
      "_emptyOnly",
      "empty__only",
      "emptyOnly_",
    ];
    for spelling in spellings {
      for flag in [serde_json::json!(true), serde_json::json!(false), serde_json::json!("yes")] {
        let error = call(serde_json::json!({ "path": &folder, spelling: flag }))
          .expect_err(&format!("{spelling}: {flag}"));
        assert!(error.contains("emptyOnly"), "{spelling}: {error}");
        assert!(folder.join("a.json").exists(), "{spelling}: {flag}: the folder was removed");
      }
      // Next to the exact key the other spelling is still a flag that is not read.
      let both = call(serde_json::json!({ "path": &folder, "emptyOnly": true, spelling: true }))
        .expect_err(&format!("{spelling} next to emptyOnly"));
      assert!(both.contains("emptyOnly"), "{spelling}: {both}");
      assert!(folder.join("a.json").exists(), "{spelling} + emptyOnly: the folder was removed");
    }
    // A key that is not the flag in any spelling is as unknown as it was.
    for other in ["empty", "only", "emptyOnlyy", "empty only", "emptyOnly2"] {
      let name = format!("other-{}", other.replace(' ', "_"));
      let own = root.join(&name);
      fs::create_dir_all(&own).expect("own");
      write(&own.join("a.json"));
      call(serde_json::json!({ "path": &own, other: true })).expect(other);
      assert!(!own.exists(), "{other}: not the flag, the removal as before");
    }
    // The exact key: `true` keeps the full folder, `false` and absent remove it.
    let error = call(serde_json::json!({ "path": &folder, "emptyOnly": true })).expect_err("full");
    assert!(error.contains("not_empty"), "{error}");
    assert!(folder.join("a.json").exists());
    call(serde_json::json!({ "path": &folder, "emptyOnly": false })).expect("whole");
    assert!(!folder.exists());
    fs::create_dir_all(&folder).expect("again");
    write(&folder.join("a.json"));
    call(serde_json::json!({ "path": &folder })).expect("absent");
    assert!(!folder.exists());
  }

  // SSD-434 (from the tester of SSD-430): the other spelling next to the exact key, `false` included (the case where a
  // flag that is not read would be the whole removal), every value type of the other spelling, and the exact words
  // of the refusal. A key order that puts the exact key first (`emptyOnly` < `emptyonly` in a sorted map) is here.
  #[test]
  fn another_spelling_next_to_the_exact_key_or_with_any_value_is_refused() {
    let dir = TestDir::new("rm-acc-430-next");
    let root = dir.path().join("projects");
    let folder = root.join("full");
    fs::create_dir_all(&folder).expect("folder");
    write(&folder.join("a.json"));
    let app =
      ipc_app(&[root.clone(), root.join("**")], &[], tauri::generate_handler![remove_entry]);
    let call = |body: serde_json::Value| {
      app.invoke("remove_entry", tauri::ipc::InvokeBody::Json(body), tauri::http::HeaderMap::new())
    };
    let refusal = "emptyOnly must be spelled exactly emptyOnly";
    for spelling in [
      "emptyonly",
      "EmptyOnly",
      "empty_only",
      "empty-only",
      "EMPTY-ONLY",
      "eMpTy_-OnLy",
      "emptyOnly-",
    ] {
      for (exact, other) in [(false, true), (false, false), (true, false)] {
        let error =
          call(serde_json::json!({ "path": &folder, "emptyOnly": exact, spelling: other }))
            .expect_err(&format!("{spelling}={other} next to emptyOnly={exact}"));
        assert_eq!(error, refusal, "{spelling}={other} next to emptyOnly={exact}");
        assert!(folder.join("a.json").exists(), "{spelling} next to emptyOnly={exact}: removed");
      }
      for value in [
        serde_json::Value::Null,
        serde_json::json!(1),
        serde_json::json!({}),
        serde_json::json!([true]),
      ] {
        let error = call(serde_json::json!({ "path": &folder, spelling: value }))
          .expect_err(&format!("{spelling}: {value}"));
        assert_eq!(error, refusal, "{spelling}: {value}");
        assert!(folder.join("a.json").exists(), "{spelling}: {value}: removed");
      }
    }
    // The refusal is the flag's own: the probe takes the flag and nothing else (no `path` to refuse first).
    let probe =
      ipc_app(&[root.clone(), root.join("**")], &[], tauri::generate_handler![probe_empty_only]);
    let flag = |body: serde_json::Value| {
      probe.invoke(
        "probe_empty_only",
        tauri::ipc::InvokeBody::Json(body),
        tauri::http::HeaderMap::new(),
      )
    };
    flag(serde_json::json!({ "emptyOnly": false })).expect("the exact key, the control");
    assert_eq!(flag(serde_json::json!({ "Empty-Only": false })).expect_err("probe"), refusal);
  }

  // SSD-434 (from the tester of SSD-430), catalogue items 5 and 6: prototype names and a key that differs from the flag by more
  // than case and `_`/`-` are not the flag; the removal is as on BASE (regression, green before the fix).
  #[test]
  fn prototype_names_and_other_words_are_not_the_flag() {
    let dir = TestDir::new("rm-acc-430-proto");
    let root = dir.path().join("projects");
    let app =
      ipc_app(&[root.clone(), root.join("**")], &[], tauri::generate_handler![remove_entry]);
    let call = |body: serde_json::Value| {
      app.invoke("remove_entry", tauri::ipc::InvokeBody::Json(body), tauri::http::HeaderMap::new())
    };
    for (n, key) in [
      "__proto__",
      "constructor",
      "toString",
      "prototype",
      "emptyOnlyX",
      "xemptyOnly",
      "emptyOn_ly_y",
    ]
    .iter()
    .enumerate()
    {
      let own = root.join(format!("k{n}"));
      fs::create_dir_all(&own).expect("own");
      write(&own.join("a.json"));
      call(serde_json::json!({ "path": &own, *key: true })).expect(key);
      assert!(!own.exists(), "{key}: not the flag, the removal as before");
    }
  }

  /// A command with the flag and nothing else, so that the refusal of the flag is the only thing a call can meet.
  #[tauri::command]
  fn probe_empty_only(_empty_only: EmptyOnly) {}

  // SSD-419 (F3, from the tester of SSD-415): a raw body has no flag to read, and that is not "absent" (the whole
  // removal): the flag is refused. Only the probe proves it: `remove_entry` takes `path` before the flag, so a raw
  // body to it is refused on `path` and never reaches `EmptyOnly` (SSD-424), and that refusal says nothing of the flag.
  #[test]
  fn a_raw_body_is_refused_and_never_turns_into_the_whole_removal() {
    let dir = TestDir::new("rm-ipc-raw");
    let root = dir.path().join("projects");
    let app =
      ipc_app(&[root.clone(), root.join("**")], &[], tauri::generate_handler![probe_empty_only]);
    let call = |body: tauri::ipc::InvokeBody| {
      app.invoke("probe_empty_only", body, tauri::http::HeaderMap::new())
    };
    // The control: the same flag in a JSON body, and no flag, are read.
    call(tauri::ipc::InvokeBody::Json(serde_json::json!({ "emptyOnly": true }))).expect("a flag");
    call(tauri::ipc::InvokeBody::Json(serde_json::json!({}))).expect("absent");
    let error =
      call(tauri::ipc::InvokeBody::Raw(b"{\"emptyOnly\":true}".to_vec())).expect_err("raw");
    assert!(error.contains("emptyOnly needs a JSON body"), "{error}");
  }

  #[test]
  fn the_command_applies_the_scope_of_the_capability_and_protects_its_roots() {
    let dir = TestDir::new("rm-ipc");
    let root = dir.path().join("projects");
    let other = dir.path().join("other");
    fs::create_dir_all(root.join("p1")).expect("p1");
    fs::create_dir_all(&other).expect("other");
    write(&root.join("p1/a.json"));
    write(&root.join("sentinel.txt"));
    write(&other.join("a.json"));
    let app =
      ipc_app(&[root.clone(), root.join("**")], &[], tauri::generate_handler![remove_entry]);
    let call = |path: &Path| {
      app.invoke(
        "remove_entry",
        tauri::ipc::InvokeBody::Json(serde_json::json!({ "path": path })),
        tauri::http::HeaderMap::new(),
      )
    };
    // The separator of the system and a `..` that stays a component: `join("..")` on a canonical Windows path
    // (`\\?\`) takes the last name off instead, and `/` is no separator inside it.
    let sep = std::path::MAIN_SEPARATOR;
    let root_slash = PathBuf::from(format!("{}{sep}", root.display()));
    let climbing = PathBuf::from(format!("{}{sep}..{sep}other{sep}a.json", root.display()));
    for refused in [&root, &root_slash, &other.join("a.json")] {
      assert!(call(refused).is_err(), "{}", refused.display());
    }
    assert!(call(&root).expect_err("root").starts_with("protected path"));
    assert!(call(&other.join("a.json")).expect_err("outside").contains("forbidden path"));
    assert!(call(&climbing).expect_err("parent").contains("forbidden path"));
    call(&root.join("p1")).expect("a folder inside");
    assert!(!root.join("p1").exists());
    assert_eq!(fs::read(root.join("sentinel.txt")).expect("sentinel"), b"keep");
    assert!(other.join("a.json").exists());
  }
}
