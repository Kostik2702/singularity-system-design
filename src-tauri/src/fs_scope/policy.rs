use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use tauri::utils::config::FsScope;
use tauri::{Manager, Runtime, Webview};
use tauri_plugin_fs::FsExt;

use crate::error::CommandError;

use super::fold::matches_folded;
use super::grant::FsGrant;
use super::real_path::resolve_real_path;

/// What the fs plugin's `resolve_path` (tauri-plugin-fs 2.8.0 commands.rs:1552-1620) decides, built from
/// the same two scopes: the one the folder dialog extends at run time and the one of the capability.
pub(crate) struct Policy {
  runtime: tauri::fs::Scope,
  granted: tauri::fs::Scope,
  /// What the plugin matches the deny patterns with, see `matches_forbidden_pattern`.
  literal_dot: bool,
}

impl Policy {
  pub(crate) fn new<R: Runtime>(
    webview: &Webview<R>,
    grant: &FsGrant,
  ) -> Result<Self, CommandError> {
    Self::from_entries(webview, webview.fs_scope(), grant.allow(), grant.deny())
  }

  /// `new` without the webview: the entries of the capability scope are given as paths.
  pub(crate) fn from_entries<R: Runtime, M: Manager<R>>(
    manager: &M,
    runtime: tauri::fs::Scope,
    allow: Vec<PathBuf>,
    deny: Vec<PathBuf>,
  ) -> Result<Self, CommandError> {
    // `plugins.fs.requireLiteralLeadingDot` of tauri.conf.json, the default of the plugin otherwise.
    let literal_dot = manager
      .config()
      .plugins
      .0
      .get("fs")
      .and_then(|fs| fs.get("requireLiteralLeadingDot"))
      .and_then(serde_json::Value::as_bool)
      .unwrap_or(cfg!(unix));
    let granted = tauri::fs::Scope::new(
      manager,
      &FsScope::Scope { allow, deny, require_literal_leading_dot: Some(literal_dot) },
    )
    .map_err(CommandError::Scope)?;
    Ok(Self { runtime, granted, literal_dot })
  }

  /// The patterns that allow a path, of both scopes: the one the dialog extends at run time (with what
  /// persisted-scope restored) and the one of the capability.
  pub(crate) fn allowed_patterns(&self) -> impl Iterator<Item = glob::Pattern> {
    [&self.runtime, &self.granted].into_iter().flat_map(|scope| scope.allowed_patterns())
  }

  /// The scope the folder dialog extends, which a test extends the way the dialog does.
  #[cfg(test)]
  pub(crate) fn dialog_scope(&self) -> &tauri::fs::Scope {
    &self.runtime
  }

  /// Like the plugin: every symlink in the path is resolved (also in the folders of a file that does not
  /// exist yet) and the real location must be allowed, not forbidden, by either scope. A path that cannot
  /// be resolved is refused. Deny patterns are matched like the plugin matches them and, on top of that,
  /// folded (see `matches_forbidden_pattern`). `write_atomic` asks about the target and the
  /// temporary file, so the folder whose entry gets replaced is checked even when the target is a link
  /// that points elsewhere.
  pub(crate) fn authorize(&self, path: &Path) -> Result<(), CommandError> {
    let real = resolve_real_path(path).map_err(|_| CommandError::forbidden(path))?;
    self.decide(path, &real)
  }

  /// The decision of `authorize` for a path and its real location, which a test can give apart from each
  /// other without a link in the file system.
  pub(crate) fn decide(&self, path: &Path, real: &Path) -> Result<(), CommandError> {
    let is_forbidden = |scope: &tauri::fs::Scope| {
      matches_forbidden_pattern(scope, path, self.literal_dot)
        || matches_forbidden_pattern(scope, real, self.literal_dot)
    };
    if is_forbidden(&self.runtime)
      || is_forbidden(&self.granted)
      || !(self.runtime.is_allowed(real) || self.granted.is_allowed(real))
    {
      return Err(CommandError::forbidden(path));
    }
    Ok(())
  }

  /// `decide` for an entry that is acted on itself (`remove_entry`): `entry` is the real folder it lies in and its
  /// own name, and it is matched with the allowed patterns as it is. `decide` asks `Scope::is_allowed`, which
  /// resolves a link at the end first, so a link would be judged by what it points to; here it is judged by where
  /// the link itself is, which is what is removed.
  pub(crate) fn decide_entry(&self, path: &Path, entry: &Path) -> Result<(), CommandError> {
    let options = match_options(self.literal_dot);
    let entry: PathBuf = entry.components().collect();
    let is_allowed = |scope: &tauri::fs::Scope| {
      scope.allowed_patterns().iter().any(|pattern| pattern.matches_path_with(&entry, options))
    };
    if self.denies(path)
      || self.denies(&entry)
      || !(is_allowed(&self.runtime) || is_allowed(&self.granted))
    {
      return Err(CommandError::forbidden(path));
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

/// How the plugin matches its patterns: the same options for the allowed and for the forbidden ones, so that
/// they cannot drift apart. `Default` of `glob::MatchOptions` is case-INsensitive, but only for ASCII (glob
/// 0.3.4 `chars_eq`).
fn match_options(require_literal_leading_dot: bool) -> glob::MatchOptions {
  glob::MatchOptions {
    require_literal_separator: true,
    require_literal_leading_dot,
    ..Default::default()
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
  let options = match_options(require_literal_leading_dot);
  let patterns = scope.forbidden_patterns();
  patterns.iter().any(|p| p.matches_path_with(&path, options))
    || matches_folded(&patterns, &path, options)
}

/// Whether Windows would take the name for another one: a trailing dot or space is dropped (`a.json.` is
/// `a.json`), a colon starts an alternate data stream (`a.json:stream`, `a.json::$DATA`). Refused on every
/// system, so that the answer does not depend on the machine the file is moved to.
pub(crate) fn is_windows_alias(name: &OsStr) -> bool {
  let bytes = name.as_encoded_bytes();
  matches!(bytes.last(), Some(b'.' | b' ')) || bytes.contains(&b':')
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::test_support::{Home, conf_literal_dot, mock_app_with_plugins};
  use std::fs;

  #[test]
  fn the_leading_dot_rule_comes_from_the_plugins_section_of_the_config() {
    // The file says `false`; the real policy of `Home` has to say the same.
    assert_eq!(conf_literal_dot(), Some(false));
    assert!(!Home::new("dot-conf").policy.literal_dot);

    let from_config = |plugins: serde_json::Value| {
      let app = mock_app_with_plugins(plugins);
      let runtime = tauri::fs::Scope::new(
        &app,
        &FsScope::Scope { allow: Vec::new(), deny: Vec::new(), require_literal_leading_dot: None },
      )
      .expect("scope");
      Policy::from_entries(&app, runtime, Vec::new(), Vec::new()).expect("policy").literal_dot
    };
    assert!(from_config(serde_json::json!({ "fs": { "requireLiteralLeadingDot": true } })));
    assert!(!from_config(serde_json::json!({ "fs": { "requireLiteralLeadingDot": false } })));
    // Not set: the plugin's default.
    assert_eq!(from_config(serde_json::json!({})), cfg!(unix));
    assert_eq!(from_config(serde_json::json!({ "fs": {} })), cfg!(unix));
  }

  #[test]
  fn the_decision_looks_at_the_path_as_given_and_at_its_real_location() {
    // Without a link in the file system (so also where links cannot be made): `real` is what a link, a
    // junction or an 8.3 name would resolve the path to.
    let home = Home::new("real-decide");
    let state = home.appconfig.join(".persisted-scope");
    let innocent = home.projects().join("a.json");
    home.policy.decide(&innocent, &innocent).expect("an allowed file");
    home
      .policy
      .decide(&home.appconfig.join("b.json"), &home.appconfig.join("b.json"))
      .expect("an allowed file");
    // The path as given is the state file, what it leads to is allowed: the rename replaces the name.
    let error = home.policy.decide(&state, &innocent).expect_err("as given").to_string();
    assert!(error.contains("forbidden path"), "{error}");
    // The path as given is innocent, what it leads to is the state file.
    let error = home.policy.decide(&innocent, &state).expect_err("real location").to_string();
    assert!(error.contains("forbidden path"), "{error}");
    // Outside of the scope is refused by the real location alone.
    let error = home
      .policy
      .decide(&innocent, &home.dir.path().join("x.txt"))
      .expect_err("outside")
      .to_string();
    assert!(error.contains("forbidden path"), "{error}");
  }

  #[test]
  fn the_refusal_names_the_path_of_the_request_and_not_its_real_location() {
    let home = Home::new("real-decide-text");
    let state = home.appconfig.join(".persisted-scope");
    let innocent = home.projects().join("a.json");
    let outside = home.dir.path().join("x.txt");
    let text = |path: &Path| {
      format!("forbidden path: {}, it is not allowed by the fs scope", path.display())
    };
    // The path is the state file, what it leads to is allowed; the other way round; and outside the scope.
    let error = home.policy.decide(&state, &innocent).expect_err("as given").to_string();
    assert_eq!(error, text(&state));
    let error = home.policy.decide(&innocent, &state).expect_err("real location").to_string();
    assert_eq!(error, text(&innocent));
    let error = home.policy.decide(&innocent, &outside).expect_err("outside").to_string();
    assert_eq!(error, text(&innocent));
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn a_path_through_a_link_is_refused_in_the_words_of_the_path_not_of_where_it_leads() {
    use std::os::unix::fs::symlink;
    let home = Home::new("real-link-text");
    let outside = crate::test_support::TestDir::new("real-link-text-target");
    let state = home.appconfig.join(".persisted-scope");
    fs::write(&state, b"{}").expect("state");
    symlink(outside.path(), home.projects().join("out")).expect("link");
    symlink(&state, home.projects().join("state")).expect("link");
    let text = |path: &Path| {
      format!("forbidden path: {}, it is not allowed by the fs scope", path.display())
    };
    for path in [home.projects().join("out").join("a.json"), home.projects().join("state")] {
      let error = home.policy.authorize(&path).expect_err("refused").to_string();
      assert_eq!(error, text(&path));
    }
  }

  #[test]
  fn a_scope_that_cannot_be_built_is_the_scope_error_with_the_words_of_tauri() {
    let conf: serde_json::Value =
      serde_json::from_str(crate::test_support::TAURI_CONF).expect("conf");
    let app = mock_app_with_plugins(conf["plugins"].clone());
    for bad in ["/x/[", "/x/**/[a"] {
      let runtime = tauri::fs::Scope::new(
        &app,
        &FsScope::Scope { allow: Vec::new(), deny: Vec::new(), require_literal_leading_dot: None },
      )
      .expect("runtime");
      let Err(error) = Policy::from_entries(&app, runtime, vec![PathBuf::from(bad)], Vec::new())
      else {
        panic!("{bad} must not make a scope");
      };
      let CommandError::Scope(source) = &error else {
        panic!("{bad}: not the scope error: {error}");
      };
      // What the page reads is what tauri says, character for character, and it is no word of ours.
      assert_eq!(error.to_string(), source.to_string(), "{bad}");
      assert!(error.to_string().starts_with("invalid glob pattern: "), "{bad}: {error}");
    }
  }

  #[test]
  fn an_entry_is_refused_when_the_entry_itself_is_forbidden_though_the_path_is_not() {
    // `decide_entry` asks the deny patterns about the entry as well as about the path of the request.
    let home = Home::new("entry-deny-entry");
    let state = home.appconfig.join(".persisted-scope");
    let innocent = home.projects().join("a.json");
    let entry = home.appconfig.join("b.json");
    home.policy.decide_entry(&innocent, &entry).expect("a control: nothing forbidden");
    let error = home.policy.decide_entry(&innocent, &state).expect_err("the entry").to_string();
    assert!(error.contains("forbidden path"), "{error}");
  }

  #[test]
  fn an_entry_is_refused_when_the_path_is_forbidden_though_the_entry_is_not() {
    let home = Home::new("entry-deny-path");
    let state = home.appconfig.join(".persisted-scope");
    let innocent = home.projects().join("a.json");
    let error = home.policy.decide_entry(&state, &innocent).expect_err("the path").to_string();
    assert!(error.contains("forbidden path"), "{error}");
  }

  #[test]
  fn a_star_does_not_cross_a_folder_boundary_in_the_allowed_and_in_the_forbidden_patterns() {
    // A folder chosen without "recursive" allows `flat/*`: its children, not what is below them.
    let home = Home::new("literal-separator");
    let flat = home.dir.path().join("flat");
    fs::create_dir_all(flat.join("child")).expect("child");
    home.policy.dialog_scope().allow_directory(&flat, false).expect("dialog");
    home.policy.decide_entry(&flat.join("child"), &flat.join("child")).expect("a child");
    let deep = flat.join("child").join("grandchild");
    let error = home.policy.decide_entry(&deep, &deep).expect_err("a grandchild").to_string();
    assert!(error.contains("forbidden path"), "{error}");

    // The same options for a forbidden `*.json`: the file in the folder, not the one in a folder below it.
    let home = Home::with_deny("literal-separator-deny", &["*.json"]);
    assert!(home.policy.denies(&home.appconfig.join("a.json")));
    assert!(!home.policy.denies(&home.appconfig.join("sub").join("a.json")));
  }
}
