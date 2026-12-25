//! What the tests of several modules share (SSD-221): a temporary folder, a "home" with the real scope of the
//! capability, a mock app that runs a command the way the webview calls it, and the snapshot of the error texts
//! that leave the commands.
//!
//! Nothing here belongs to one module's private tests: a test module that other modules take helpers from is
//! what this file replaces.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use tauri::ipc::InvokeBody;
use tauri::utils::acl::Value;
use tauri::utils::config::FsScope;

use crate::fs_scope::Policy;

pub(crate) const CAPABILITY: &str = include_str!("../capabilities/default.json");
pub(crate) const TAURI_CONF: &str = include_str!("../tauri.conf.json");

pub(crate) struct TestDir(PathBuf);

/// A canonical Windows path is `\\?\C:\...`, which no user and no dialog hands the app, and inside which `/` is no
/// separator and `join("..")` takes a name off instead of keeping the `..`: the tests spell their paths the way a
/// request does, `C:\...`. The long names (`RUNNER~1` is `runneradmin`) are the canonical ones. A path without the
/// prefix stays as it is. The prefix is taken off here and not with `error::plain_text`: the expected texts of
/// `error_texts` are built from this path, and they have to notice when the product's rule breaks. Only a folder
/// on a drive has such a spelling: anything else (a network share) stops the tests, before they make folders next
/// to the current one.
fn plain_path(path: PathBuf) -> PathBuf {
  let Some(rest) = path.to_str().and_then(|text| text.strip_prefix(r"\\?\")) else {
    return path;
  };
  assert!(
    matches!(rest.as_bytes(), [letter, b':', b'\\', ..] if letter.is_ascii_alphabetic()),
    "the temporary folder of the tests has to be on a drive, not {}",
    path.display()
  );
  PathBuf::from(rest)
}

impl TestDir {
  pub(crate) fn new(label: &str) -> Self {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let unique =
      format!("ssd109-{label}-{}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed));
    let dir = plain_path(fs::canonicalize(std::env::temp_dir()).expect("temp dir")).join(unique);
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

/// A mock app whose `plugins` section of the config is `plugins` (an object of plugin name → config).
pub(crate) fn mock_app_with_plugins(
  plugins: serde_json::Value,
) -> tauri::App<tauri::test::MockRuntime> {
  use tauri::test::{mock_builder, mock_context, noop_assets};
  let mut context = mock_context(noop_assets());
  context.config_mut().plugins =
    tauri::utils::config::PluginConfig(serde_json::from_value(plugins).expect("plugins"));
  mock_builder().build(context).expect("mock app")
}

/// `plugins.fs.requireLiteralLeadingDot` of tauri.conf.json, as the file says it.
pub(crate) fn conf_literal_dot() -> Option<bool> {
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
  pub(crate) fn with_deny(label: &str, deny: &[&str]) -> Self {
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
    runtime.forbid_file(appconfig.join(".persisted-scope")).expect("forbid the state file");
    let deny = deny.iter().map(|name| appconfig.join(name)).collect();
    let policy = Policy::from_entries(&app, runtime, allow, deny).expect("policy");
    Self { dir, documents, appconfig, policy, _app: app }
  }

  pub(crate) fn projects(&self) -> PathBuf {
    self.documents.join("singularity-system-design")
  }
}

/// A mock app with the `fs` plugin and one window, `main`, whose global `fs` scope has the given `allow` and
/// `deny` entries (a resolved capability), so that a command of the app reads them the way it does in the
/// real app. The `plugins` section of tauri.conf.json is in its config: it says how dot files are matched.
pub(crate) struct IpcApp {
  // The mock app has to outlive the window.
  _app: tauri::App<tauri::test::MockRuntime>,
  webview: tauri::WebviewWindow<tauri::test::MockRuntime>,
}

pub(crate) fn ipc_app<F>(allow: &[PathBuf], deny: &[PathBuf], handler: F) -> IpcApp
where
  F: Fn(tauri::ipc::Invoke<tauri::test::MockRuntime>) -> bool + Send + Sync + 'static,
{
  use tauri::test::{mock_builder, mock_context, noop_assets};
  use tauri::utils::acl::resolved::{Resolved, ResolvedScope};
  let entries =
    |paths: &[PathBuf]| paths.iter().map(|p| Value::String(p.display().to_string())).collect();
  let resolved = Resolved {
    global_scope: std::collections::BTreeMap::from([(
      "fs".to_string(),
      ResolvedScope { allow: entries(allow), deny: entries(deny) },
    )]),
    ..Default::default()
  };
  let mut context = mock_context(noop_assets());
  let conf: serde_json::Value = serde_json::from_str(TAURI_CONF).expect("tauri.conf.json");
  context.config_mut().plugins = tauri::utils::config::PluginConfig(
    serde_json::from_value(conf["plugins"].clone()).expect("plugins"),
  );
  *context.runtime_authority_mut() = tauri::runtime_authority!(Default::default(), resolved);
  let app = mock_builder()
    .plugin(tauri_plugin_fs::init())
    .invoke_handler(handler)
    .build(context)
    .expect("mock app");
  let webview =
    tauri::WebviewWindowBuilder::new(&app, crate::MAIN_WINDOW, tauri::WebviewUrl::default())
      .build()
      .expect("webview");
  IpcApp { _app: app, webview }
}

impl IpcApp {
  /// Calls the command as the webview does. An error is what reaches the page: the string the command
  /// returned, or the text of the JSON value that is not a string (an error with a code, `NotEmpty`).
  pub(crate) fn invoke(
    &self,
    cmd: &str,
    body: InvokeBody,
    headers: tauri::http::HeaderMap,
  ) -> Result<(), String> {
    use tauri::test::{INVOKE_KEY, get_ipc_response};
    let request = tauri::webview::InvokeRequest {
      cmd: cmd.into(),
      callback: tauri::ipc::CallbackFn(0),
      error: tauri::ipc::CallbackFn(1),
      // The address of the app's own pages, where the page of the window comes from.
      url: (if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" })
        .parse()
        .expect("url"),
      body,
      headers,
      invoke_key: INVOKE_KEY.to_string(),
    };
    get_ipc_response(&self.webview, request)
      .map(|_| ())
      .map_err(|error| error.as_str().map_or_else(|| error.to_string(), str::to_string))
  }
}

/// What `encodeURIComponent` makes of a path, as far as the `path` header of `write_file_atomic` needs.
pub(crate) fn percent(path: &Path) -> String {
  path
    .to_str()
    .expect("utf-8")
    .bytes()
    .map(|b| match b {
      b'0'..=b'9' | b'a'..=b'z' | b'A'..=b'Z' | b'-' | b'_' | b'.' | b'/' => {
        (b as char).to_string()
      }
      _ => format!("%{b:02X}"),
    })
    .collect()
}

/// The headers of a request with the `path` header `value` (already encoded).
pub(crate) fn header_for(value: &str) -> tauri::http::HeaderMap {
  let mut headers = tauri::http::HeaderMap::new();
  headers.insert("path", value.parse().expect("header"));
  headers
}

/// The texts of the errors that leave the commands, as the page gets them (SSD-221). A text is a contract:
/// the self-check of the app tells the kinds of error apart by it (`viaOf` in lib.rs), so a change of one
/// character must fail here. Every case goes through the real command in the mock app; the expected text is
/// written out, with only the path (and the system's own words, which differ by system) substituted.
#[cfg(test)]
mod error_texts {
  use super::*;
  use crate::{atomic_write, remove_entry};

  struct Fixture {
    dir: TestDir,
    /// The only allowed folder: `<dir>/projects` and what is below it.
    root: PathBuf,
    app: IpcApp,
  }

  fn fixture(label: &str) -> Fixture {
    let dir = TestDir::new(label);
    let root = dir.path().join("projects");
    fs::create_dir_all(&root).expect("root");
    let app = ipc_app(
      &[root.clone(), root.join("**")],
      &[],
      tauri::generate_handler![atomic_write::write_file_atomic, remove_entry::remove_entry],
    );
    Fixture { dir, root, app }
  }

  /// The error of `write_file_atomic` for a request whose `path` header is `path` (already encoded).
  fn write_error(fixture: &Fixture, path: Option<&str>, body: InvokeBody) -> String {
    let headers = path.map(header_for).unwrap_or_default();
    fixture.app.invoke("write_file_atomic", body, headers).expect_err("the request must be refused")
  }

  fn raw() -> InvokeBody {
    InvokeBody::Raw(b"data".to_vec())
  }

  fn remove_error(fixture: &Fixture, path: &Path) -> String {
    fixture
      .app
      .invoke(
        "remove_entry",
        InvokeBody::Json(serde_json::json!({ "path": path })),
        tauri::http::HeaderMap::new(),
      )
      .expect_err("the request must be refused")
  }

  /// The words the system gives to "no such file" (error 2).
  fn not_found() -> &'static str {
    if cfg!(windows) {
      "The system cannot find the file specified. (os error 2)"
    } else {
      "No such file or directory (os error 2)"
    }
  }

  /// The words the system gives to a missing folder in the path of a file to create: Windows has an error of its
  /// own for it (3, "cannot find the path"), Unix has the same error 2 as for a missing file.
  fn folder_not_found() -> String {
    std::io::Error::from_raw_os_error(if cfg!(windows) { 3 } else { 2 }).to_string()
  }

  /// `CommandError::forbidden` (error.rs) from `Policy::decide` (fs_scope/policy.rs), reached through
  /// `Policy::authorize` from `write_atomic_with` (atomic_write.rs), its `authorize` of the target.
  #[test]
  fn forbidden_path_of_a_write_outside_the_scope() {
    let f = fixture("text-forbidden-write");
    let outside = f.dir.path().join("other").join("a.json");
    let error = write_error(&f, Some(&percent(&outside)), raw());
    assert_eq!(
      error,
      format!("forbidden path: {}, it is not allowed by the fs scope", outside.display())
    );
  }

  /// `CommandError::forbidden` (error.rs) from `Policy::decide_entry` (fs_scope/policy.rs), reached
  /// through `locate_entry` (remove_entry.rs).
  #[test]
  fn forbidden_path_of_a_removal_outside_the_scope() {
    let f = fixture("text-forbidden-remove");
    let outside = f.dir.path().join("other").join("a.json");
    assert_eq!(
      remove_error(&f, &outside),
      format!("forbidden path: {}, it is not allowed by the fs scope", outside.display())
    );
  }

  /// `SafePathBuf` refuses `..` in `safe_path` (fs_scope/safe_path.rs), which makes `CommandError::UnsafePath`
  /// (error.rs, its text in `fmt`); `safe_path` is called from `path_from_header` (atomic_write.rs) and
  /// from `remove_entry` (remove_entry.rs).
  #[test]
  fn forbidden_path_of_a_parent_component_carries_the_reason_of_tauri() {
    let f = fixture("text-forbidden-dotdot");
    let reason = "cannot traverse directory, rewrite the path without the use of `../`";
    let climbing = f.root.join("..").join("a.json");
    assert_eq!(
      write_error(&f, Some(&percent(&climbing)), raw()),
      format!("forbidden path: {reason}")
    );
    assert_eq!(remove_error(&f, &climbing), format!("forbidden path: {reason}"));
  }

  /// `CommandError::protected` (error.rs) from `ensure_holds_no_root` (remove_entry.rs), reached
  /// through `remove_checked_with` (remove_entry.rs).
  #[test]
  fn protected_path_of_a_root_of_the_scope() {
    let f = fixture("text-protected");
    assert_eq!(
      remove_error(&f, &f.root),
      format!(
        "protected path: {} is a root of the fs scope or holds one, it cannot be removed",
        f.root.display()
      )
    );
  }

  /// `CommandError::NotEmpty` (error.rs) from `remove_on_disk` (remove_entry.rs) for `emptyOnly` on a folder with
  /// something in it. The one error the page gets as an object: the adapter tells it by `code`, the words are for
  /// people.
  #[test]
  fn not_empty_of_an_empty_only_removal_of_a_full_folder_has_a_code() {
    let f = fixture("text-not-empty");
    let full = f.root.join("full");
    fs::create_dir_all(&full).expect("full");
    fs::write(full.join("a.json"), b"keep").expect("a.json");
    let error = f
      .app
      .invoke(
        "remove_entry",
        InvokeBody::Json(serde_json::json!({ "path": full, "emptyOnly": true })),
        tauri::http::HeaderMap::new(),
      )
      .expect_err("the folder is not empty");
    assert_eq!(error, r#"{"code":"not_empty","message":"directory is not empty"}"#);
    assert_eq!(fs::read(full.join("a.json")).expect("kept"), b"keep");
  }

  /// `CommandError::io` (error.rs) with `what` = `remove`, from `remove_on_disk` (remove_entry.rs),
  /// the first call that meets the missing entry.
  #[test]
  fn io_error_of_a_removal_of_what_is_not_there() {
    let f = fixture("text-io-remove");
    let missing = f.root.join("missing.json");
    assert_eq!(
      remove_error(&f, &missing),
      format!("failed to remove {}: {}", missing.display(), not_found())
    );
  }

  /// `CommandError::io` (error.rs) with `what` = `create the temporary file`, from `write_atomic_with`
  /// (atomic_write.rs), its `create_new` open. The name of the temporary file carries the process and a counter, so only its place
  /// is fixed.
  #[test]
  fn io_error_of_a_write_into_a_folder_that_is_not_there() {
    let f = fixture("text-io-write");
    let folder = f.root.join("missing");
    let target = folder.join("a.json");
    let error = write_error(&f, Some(&percent(&target)), raw());
    let head = format!("failed to create the temporary file {}", folder.join(".").display());
    let head = head.trim_end_matches('.');
    assert!(error.starts_with(head), "{error}");
    assert!(error.ends_with(&format!(": {}", folder_not_found())), "{error}");
  }

  /// The root folder as a request spells it: on Windows with a drive, a root without one is not absolute.
  fn root_folder() -> PathBuf {
    PathBuf::from(if cfg!(windows) { r"C:\" } else { "/" })
  }

  /// `CommandError::no_file_name` (error.rs) from `locate_entry` (remove_entry.rs): the root has no name.
  #[test]
  fn no_file_name_in_path_of_a_removal_of_the_root_directory() {
    let f = fixture("text-no-name-remove");
    assert_eq!(
      remove_error(&f, &root_folder()),
      format!("no file name in path: {}", root_folder().display())
    );
  }

  /// `CommandError::no_file_name` (error.rs) from `write_atomic_with` (atomic_write.rs), where the name is taken
  /// from the target: the scope check of the target (its `authorize`) comes first, so the root is let through by
  /// the scope of this app.
  #[test]
  fn no_file_name_in_path_of_a_write_to_the_root_directory() {
    let root_dir = root_folder();
    let app = ipc_app(
      std::slice::from_ref(&root_dir),
      &[],
      tauri::generate_handler![atomic_write::write_file_atomic, remove_entry::remove_entry],
    );
    let error = app
      .invoke("write_file_atomic", raw(), header_for(&percent(&root_dir)))
      .expect_err("the request must be refused");
    assert_eq!(error, format!("no file name in path: {}", root_dir.display()));
  }

  /// `CommandError::Replace` (error.rs) from `write_atomic_with` (atomic_write.rs), a rename that fails
  /// because the target is a folder: the target comes first, then the temporary file, which is in the folder of
  /// the target and has the nonce of the process in its name, so only its place and its shape are fixed.
  #[test]
  fn failed_to_replace_the_target_with_the_temporary_file() {
    let f = fixture("text-replace");
    let target = f.root.join("taken");
    fs::create_dir(&target).expect("taken");
    fs::write(target.join("inner.txt"), b"keep").expect("inner");
    let error = write_error(&f, Some(&percent(&target)), raw());
    let head = format!(
      "failed to replace {} with {}{}.taken.",
      target.display(),
      f.root.display(),
      std::path::MAIN_SEPARATOR
    );
    let rest = error.strip_prefix(&head).unwrap_or_else(|| panic!("{error}"));
    let (nonce, words) = rest.split_once(".tmp: ").unwrap_or_else(|| panic!("{error}"));
    assert!(
      !nonce.is_empty() && nonce.chars().all(|c| c.is_ascii_hexdigit() || c == 'g'),
      "{error}"
    );
    // What the system says about a file over a folder differs by system: the words are only there.
    assert!(!words.is_empty(), "{error}");
    if cfg!(unix) {
      assert_eq!(words, "Is a directory (os error 21)");
    }
    // The failed write leaves the folder as it was: no temporary file, the target untouched.
    assert_eq!(f.dir.names(&f.root), ["taken"]);
    assert_eq!(fs::read(target.join("inner.txt")).expect("inner"), b"keep");
  }

  /// `CommandError::Scope` (error.rs) from `Policy::from_entries` (fs_scope/policy.rs), reached through
  /// `Policy::new` in both commands: an entry of the capability that is no glob. The words are tauri's, passed on
  /// as they are.
  #[test]
  fn invalid_glob_pattern_when_the_scope_cannot_be_built() {
    let f = fixture("text-scope");
    let app = ipc_app(
      &[PathBuf::from("/x/[")],
      &[],
      tauri::generate_handler![atomic_write::write_file_atomic, remove_entry::remove_entry],
    );
    let target = f.root.join("a.json");
    let written = app
      .invoke("write_file_atomic", raw(), header_for(&percent(&target)))
      .expect_err("the request must be refused");
    let removed = app
      .invoke(
        "remove_entry",
        InvokeBody::Json(serde_json::json!({ "path": target })),
        tauri::http::HeaderMap::new(),
      )
      .expect_err("the request must be refused");
    assert_eq!(written, removed);
    assert!(written.starts_with("invalid glob pattern: "), "{written}");
    assert_eq!(
      written,
      "invalid glob pattern: Pattern syntax error near position 3: invalid range pattern"
    );
    assert!(!target.exists());
  }

  /// `CommandError::BadRequest` from `write_file_atomic` (atomic_write.rs): the header is absent.
  #[test]
  fn missing_file_path_when_the_header_is_absent() {
    let f = fixture("text-missing-path");
    assert_eq!(write_error(&f, None, raw()), "missing file path");
  }

  /// `CommandError::BadRequest` from `write_file_atomic` (atomic_write.rs): the header is fine, the body is
  /// not raw bytes.
  #[test]
  fn unexpected_invoke_body_when_the_body_is_not_raw() {
    let f = fixture("text-body");
    let target = f.root.join("a.json");
    assert_eq!(
      write_error(&f, Some(&percent(&target)), InvokeBody::Json(serde_json::json!({}))),
      "unexpected invoke body"
    );
    assert!(!target.exists());
  }

  /// `CommandError::BadRequest` from `decode_path` (atomic_write.rs): a `%` without two hex digits after it.
  #[test]
  fn bad_percent_escape_in_the_path() {
    let f = fixture("text-escape");
    for header in ["%zz", "%4", "%", "a%G1"] {
      assert_eq!(
        write_error(&f, Some(header), raw()),
        "bad percent escape in the path",
        "header {header}"
      );
    }
  }

  /// `CommandError::BadRequest` from `decode_path` (atomic_write.rs): the escapes decode to bytes that are
  /// no UTF-8.
  #[test]
  fn path_is_not_a_valid_utf_8() {
    let f = fixture("text-utf8");
    assert_eq!(write_error(&f, Some("%FF%FE"), raw()), "path is not a valid UTF-8");
  }

  /// `CommandError::UnsafePath` from `safe_path` (fs_scope/safe_path.rs) for a path that is not absolute.
  const NOT_ABSOLUTE: &str = "forbidden path: not an absolute path";

  /// What `write_file_atomic` and `remove_entry` answer to the same path, each with a name for the message of a
  /// failure.
  fn answers(app: &IpcApp, path: &str) -> [(&'static str, Result<(), String>); 2] {
    let body = InvokeBody::Json(serde_json::json!({ "path": path }));
    [
      ("write", app.invoke("write_file_atomic", raw(), header_for(&percent(Path::new(path))))),
      ("remove", app.invoke("remove_entry", body, tauri::http::HeaderMap::new())),
    ]
  }

  fn assert_both_refuse(app: &IpcApp, path: &str, text: &str) {
    for (command, answer) in answers(app, path) {
      assert_eq!(answer, Err(text.to_string()), "{command} {path:?}");
    }
  }

  #[test]
  fn both_commands_refuse_a_path_that_is_not_absolute() {
    let f = fixture("text-not-absolute");
    fs::write(f.root.join("keep.json"), b"keep").expect("keep.json");
    for path in
      ["a/b.json", "", "./a.json", "~/a.json", "file:///a.json", " /a.json", "a\0b", "a/b.json."]
    {
      assert_both_refuse(&f.app, path, NOT_ABSOLUTE);
    }
    assert_eq!(f.dir.names(&f.root), ["keep.json"]);
    assert_eq!(fs::read(f.root.join("keep.json")).expect("kept"), b"keep");
  }

  /// A drive without a root leads from the current folder of the drive, a root without a drive to the drive of the
  /// current folder.
  #[cfg(windows)]
  #[test]
  fn both_commands_refuse_a_drive_without_a_root_and_a_root_without_a_drive() {
    let f = fixture("text-half-absolute");
    for path in ["a:b", "C:x", "C:", "/a", r"\a", "/", r"\", "//server"] {
      assert_both_refuse(&f.app, path, NOT_ABSOLUTE);
    }
  }

  const CHILD_ROOT: &str = "SSD_NOT_ABSOLUTE_CHILD_ROOT";

  /// The current folder belongs to the whole process, so it is another process that stands in the allowed folder:
  /// this same test, run once more with `CHILD_ROOT` set.
  #[test]
  fn a_path_that_leads_into_the_scope_from_the_current_folder_is_refused_too() {
    if let Some(root) = std::env::var_os(CHILD_ROOT) {
      return requests_from_inside_the_scope(Path::new(&root));
    }
    let f = fixture("text-current-folder");
    let sub = f.root.join("sub");
    fs::create_dir_all(sub.join("empty")).expect("sub/empty");
    fs::write(sub.join("b.json"), b"keep").expect("b.json");
    let name = "a_path_that_leads_into_the_scope_from_the_current_folder_is_refused_too";
    let output = std::process::Command::new(std::env::current_exe().expect("test binary"))
      .args(["--exact", &format!("test_support::error_texts::{name}"), "--test-threads=1"])
      .env(CHILD_ROOT, &f.root)
      .current_dir(&f.root)
      .output()
      .expect("child process");
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(output.status.success(), "child: {stdout}");
    assert!(stdout.contains("test result: ok. 1 passed;"), "the child did not run: {stdout}");
    assert_eq!(f.dir.names(&f.root), ["sub"]);
    assert_eq!(f.dir.names(&sub), ["b.json", "empty", "ok.json"]);
    assert_eq!(fs::read(sub.join("b.json")).expect("kept"), b"keep");
  }

  fn requests_from_inside_the_scope(root: &Path) {
    let app = ipc_app(
      &[root.to_path_buf(), root.join("**")],
      &[],
      tauri::generate_handler![atomic_write::write_file_atomic, remove_entry::remove_entry],
    );
    // The controls: the path does lead there from here, and the scope does let the folder through.
    assert_eq!(fs::read("sub/b.json").expect("from the current folder"), b"keep");
    let written = root.join("sub").join("ok.json");
    assert_eq!(app.invoke("write_file_atomic", raw(), header_for(&percent(&written))), Ok(()));

    assert_both_refuse(&app, "sub/b.json", NOT_ABSOLUTE);
    let only_if_empty =
      InvokeBody::Json(serde_json::json!({ "path": "sub/empty", "emptyOnly": true }));
    assert_eq!(
      app.invoke("remove_entry", only_if_empty, tauri::http::HeaderMap::new()),
      Err(NOT_ABSOLUTE.to_string())
    );
    if cfg!(windows) {
      let root = root.to_str().expect("utf-8");
      let (drive, rooted) = root.split_at(2);
      assert_both_refuse(&app, &format!("{drive}sub/b.json"), NOT_ABSOLUTE);
      assert_both_refuse(&app, &format!(r"{rooted}\sub\b.json"), NOT_ABSOLUTE);
    }
  }

  /// The scope of this app cannot be built, so an answer of its own words says that it was asked for first.
  #[test]
  fn a_path_that_is_not_absolute_is_refused_before_the_scope_is_built() {
    let f = fixture("text-before-scope");
    let app = ipc_app(
      &[PathBuf::from("/x/[")],
      &[],
      tauri::generate_handler![atomic_write::write_file_atomic, remove_entry::remove_entry],
    );
    assert_both_refuse(&app, "a/b.json", NOT_ABSOLUTE);
    for (command, answer) in answers(&app, f.root.join("a.json").to_str().expect("utf-8")) {
      let error = answer.expect_err(command);
      assert!(error.starts_with("invalid glob pattern"), "{command}: {error}");
    }
  }

  /// Of several reasons to refuse, the page gets the earliest: `..`, then a path that is not absolute, then the body.
  /// A flag of the removal that is not understood comes before the path.
  #[test]
  fn a_path_that_is_not_absolute_has_its_place_among_the_reasons_to_refuse() {
    let f = fixture("text-order");
    for path in ["..", "a/../b", "/a/../b"] {
      let climbs =
        "forbidden path: cannot traverse directory, rewrite the path without the use of `../`";
      assert_both_refuse(&f.app, path, climbs);
    }
    let json = InvokeBody::Json(serde_json::json!({}));
    assert_eq!(write_error(&f, Some("a/b.json"), json), NOT_ABSOLUTE);
    let bad_flag = InvokeBody::Json(serde_json::json!({ "path": "a/b.json", "emptyOnly": "yes" }));
    assert_eq!(
      f.app.invoke("remove_entry", bad_flag, tauri::http::HeaderMap::new()),
      Err("emptyOnly must be a boolean or absent".to_string())
    );
  }

  /// `\\?\C:` has no name to remove, and its text keeps the prefix: `C:` would be another place.
  #[cfg(windows)]
  #[test]
  fn no_file_name_in_path_of_a_removal_of_a_verbatim_drive() {
    let f = fixture("text-verbatim-drive");
    for (path, said) in [(r"\\?\C:", r"\\?\C:"), (r"\\?\C:\", r"C:\")] {
      assert_eq!(remove_error(&f, Path::new(path)), format!("no file name in path: {said}"));
    }
  }
}

/// `plain_path` is what the expected texts above stand on, so it is held to its own table.
#[cfg(test)]
mod plain_paths {
  use super::*;

  #[test]
  fn a_folder_on_a_drive_loses_the_verbatim_prefix_and_a_plain_one_stays() {
    for (path, plain) in [(r"\\?\C:\Temp", r"C:\Temp"), ("/private/tmp", "/private/tmp")] {
      assert_eq!(plain_path(PathBuf::from(path)).to_str(), Some(plain));
    }
  }

  #[test]
  #[should_panic(expected = r"\\?\UNC\server\share\Temp")]
  fn a_network_folder_stops_the_tests() {
    plain_path(PathBuf::from(r"\\?\UNC\server\share\Temp"));
  }

  #[test]
  #[should_panic(expected = r"\\?\C:")]
  fn a_drive_without_a_root_stops_the_tests() {
    plain_path(PathBuf::from(r"\\?\C:"));
  }
}
