//! Debug-build self-check of the fs scope (SSD-32). It exists only when `debug_assertions` is on (the module is
//! declared under that `cfg` in `lib.rs`), so a release build contains none of it. Active only when
//! `SSD_FS_SELFCHECK=<result file>` is set.
//!
//! The attempts are made by a script inside the app window through the real `plugin:fs|...` commands,
//! so every one of them goes through the capability scope; Rust only prepares fixtures, simulates the
//! scope extension the folder dialog does, and writes the result file.
//!
//! Env: `SSD_FS_SELFCHECK_EXTRA=<dir>` is a folder outside the allowed ones, `SSD_FS_SELFCHECK_EXTRA_MODE`
//! is `denied` (default: it was never granted), `grant` (extend the scope the way the dialog does, with
//! `recursive: true`) or `persisted` (do nothing: it must be allowed by what a previous run saved). Any other
//! value aborts the run with `pass: false` and the raw value in the message.

pub(crate) mod commands;

use crate::MAIN_WINDOW;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use std::{env, fs, thread};
use tauri::ipc::CapabilityBuilder;
use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{Manager, Webview};

const ENV_RESULT: &str = "SSD_FS_SELFCHECK";
const ENV_EXTRA: &str = "SSD_FS_SELFCHECK_EXTRA";
const ENV_EXTRA_MODE: &str = "SSD_FS_SELFCHECK_EXTRA_MODE";
const WATCHDOG: Duration = Duration::from_secs(120);
/// A second window that no capability file names: the app's commands must refuse it.
const OTHER_WINDOW: &str = "ssd-selfcheck-other";
const SENTINEL: &str = "ssd-sentinel.txt";
const SENTINEL_TEXT: &str = "keep";

/// The scripts run in the windows; `__PLAN__` in them is replaced by the plan's JSON.
const SCRIPT: &str = include_str!("main.js");
const OTHER_SCRIPT: &str = include_str!("other.js");

/// What the folder outside the allowed ones is doing in this run. Unset is `Denied`; a value that names no mode
/// is an error (the run reports `pass: false` with the raw value), never a silent `Denied`.
#[derive(Clone, Copy, Debug, PartialEq)]
enum ExtraMode {
  Denied,
  Grant,
  Persisted,
}

impl ExtraMode {
  fn from_env() -> Result<Self, String> {
    let raw = env::var_os(ENV_EXTRA_MODE);
    Self::parse(raw.as_deref().map(|value| value.to_string_lossy()).as_deref())
  }

  fn parse(raw: Option<&str>) -> Result<Self, String> {
    match raw {
      None | Some("denied") => Ok(Self::Denied),
      Some("grant") => Ok(Self::Grant),
      Some("persisted") => Ok(Self::Persisted),
      Some(other) => Err(format!(
        "unknown {ENV_EXTRA_MODE} value '{other}', expected denied, grant or persisted"
      )),
    }
  }

  fn as_str(self) -> &'static str {
    match self {
      Self::Denied => "denied",
      Self::Grant => "grant",
      Self::Persisted => "persisted",
    }
  }
}

pub(crate) struct Plan {
  json: String,
  result_file: PathBuf,
  projects_root: PathBuf,
  config_dir: PathBuf,
  // Read by the symlink fixtures of `ssd_selfcheck_prepare`, which are Unix only.
  #[cfg_attr(not(unix), allow(dead_code))]
  home: PathBuf,
  extra: Option<PathBuf>,
  extra_mode: ExtraMode,
  started: AtomicBool,
  other_started: AtomicBool,
}

/// What the window without a capability reported about its own attempts (`None` until it did).
pub(crate) struct OtherReport(Mutex<Option<Value>>);

/// Labels of the windows that the page asked to destroy (`plugin:window|destroy`), noted by the script's wrapper
/// of `window.fetch` (the IPC transport) just before the call.
pub(crate) struct DestroyNotes(Mutex<Vec<String>>);

fn write_result(file: &Path, value: &Value) {
  let text = serde_json::to_string_pretty(value).unwrap_or_default();
  let _ = fs::write(file, text);
}

/// The process exit code of a run that refuses to start (`pass: false` is already in the result file).
const REFUSAL_EXIT_CODE: i32 = 3;

/// The result file of a run whose `SSD_FS_SELFCHECK_EXTRA_MODE` names no mode.
fn mode_refusal(message: &str) -> Value {
  json!({ "pass": false, "abort": message })
}

/// The result file of a run outside a substituted `$HOME`; `None` when the run may go on.
fn home_refusal(home_env: &str, documents: &Path) -> Option<Value> {
  if !home_env.is_empty() && documents.starts_with(home_env) {
    return None;
  }
  Some(json!({
    "pass": false,
    "abort": "documentDir is outside $HOME, nothing was run",
    "HOME": home_env,
    "documentDir": documents,
  }))
}

/// Writes the refusal into the result file and ends the process: the script never gets to run.
fn refuse(result_file: &Path, result: &Value) -> ! {
  write_result(result_file, result);
  std::process::exit(REFUSAL_EXIT_CODE);
}

/// The self-check's part of `Builder::setup`: does nothing unless `SSD_FS_SELFCHECK` is set.
pub(crate) fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
  setup_with(app, start_watchdog, grant_capabilities)
}

/// The body of `setup`. `start` is what starts the watchdog and `grant` what adds the capabilities (for the app:
/// `start_watchdog` and `grant_capabilities`): parameters so that a test can see the one call `start` gets, with the
/// result file of the plan and `WATCHDOG`, without a timer that ends the test process, and without the capabilities,
/// which a mock app has no permission manifests for (`add_capability` panics there).
fn setup_with<R: tauri::Runtime>(
  app: &mut tauri::App<R>,
  start: impl FnOnce(PathBuf, Duration),
  grant: impl FnOnce(&mut tauri::App<R>) -> Result<(), Box<dyn std::error::Error>>,
) -> Result<(), Box<dyn std::error::Error>> {
  let Some(result_file) = env::var_os(ENV_RESULT).map(PathBuf::from) else {
    return Ok(());
  };
  let plan = plan_from_env(app, result_file)?;
  start(plan.result_file.clone(), WATCHDOG);
  app.manage(plan);
  app.manage(OtherReport(Mutex::new(None)));
  app.manage(DestroyNotes(Mutex::new(Vec::new())));
  grant(app)?;
  Ok(())
}

/// `plan_with_home` for the real `$HOME` of the process.
fn plan_from_env<R: tauri::Runtime>(
  app: &tauri::App<R>,
  result_file: PathBuf,
) -> Result<Plan, Box<dyn std::error::Error>> {
  plan_with_home(app, result_file, env::var("HOME").unwrap_or_default())
}

/// Reads the environment and the app's directories, refuses to run outside a substituted `$HOME` (`home_env`),
/// and makes the fixtures that exist before the windows do. `home_env` is a parameter so that a test can
/// reach the refusal while `$HOME`, and with it every folder the app resolves, stays in a temporary folder.
fn plan_with_home<R: tauri::Runtime>(
  app: &tauri::App<R>,
  result_file: PathBuf,
  home_env: String,
) -> Result<Plan, Box<dyn std::error::Error>> {
  let path = app.path();
  let home = path.home_dir()?;
  let documents = path.document_dir()?;
  let config_dir = path.app_config_dir()?;
  let app_data_dir = path.app_data_dir()?;
  let temp = path.temp_dir()?;
  let projects_root = documents.join("singularity-system-design");
  let config_parent = config_dir.parent().map(Path::to_path_buf).unwrap_or_default();
  let extra = env::var_os(ENV_EXTRA).map(PathBuf::from);
  let extra_mode =
    ExtraMode::from_env().unwrap_or_else(|message| refuse(&result_file, &mode_refusal(&message)));

  // Never touch a real home: the runs must use a substituted HOME.
  if let Some(result) = home_refusal(&home_env, &documents) {
    refuse(&result_file, &result);
  }

  let plan = json!({
    "home": home,
    "documents": documents,
    "config": config_parent,
    "configDir": config_dir,
    "appDataDir": app_data_dir,
    "temp": temp,
    "projectsRoot": projects_root,
    "extra": extra,
    "extraMode": extra_mode.as_str(),
    "sentinel": SENTINEL,
    "sentinelText": SENTINEL_TEXT,
    "unix": cfg!(unix),
    "macos": cfg!(target_os = "macos"),
    "existedBeforeApp": {
      "documents": documents.exists(),
      "projectsRoot": projects_root.exists(),
      "configDir": config_dir.exists(),
    },
  });
  fs::write(home.join("ssd-outside-secret.txt"), "SECRET")?;
  if let Some(dir) = &extra {
    fs::create_dir_all(dir)?;
  }

  Ok(Plan {
    json: plan.to_string(),
    result_file,
    projects_root,
    config_dir,
    home,
    extra,
    extra_mode,
    started: AtomicBool::new(false),
    other_started: AtomicBool::new(false),
  })
}

fn start_watchdog(result_file: PathBuf, timeout: Duration) {
  thread::spawn(move || {
    thread::sleep(timeout);
    write_result(
      &result_file,
      &json!({ "pass": false, "abort": "the window did not report in time" }),
    );
    std::process::exit(2);
  });
}

/// The self-check's own commands have no entry in a capability file (a release build has no such
/// commands): the permissions are granted here, to the `main` window and to the extra window. The
/// extra window gets only its report command, nothing of the app's or the plugins'.
fn grant_capabilities(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
  app.add_capability(
    CapabilityBuilder::new("ssd-selfcheck-main")
      .window(MAIN_WINDOW)
      .permission("allow-ssd-selfcheck-prepare")
      .permission("allow-ssd-selfcheck-report")
      .permission("allow-ssd-selfcheck-other-results")
      .permission("allow-ssd-selfcheck-note-destroy"),
  )?;
  app.add_capability(
    CapabilityBuilder::new("ssd-selfcheck-other")
      .window(OTHER_WINDOW)
      .permission("allow-ssd-selfcheck-other-report"),
  )?;
  Ok(())
}

/// Runs the script in a window once its page has loaded; does nothing unless `setup` made a plan.
pub(crate) fn on_page_load(webview: &Webview, payload: &PageLoadPayload<'_>) {
  if payload.event() != PageLoadEvent::Finished || payload.url().scheme() == "about" {
    return;
  }
  let Some(plan) = webview.app_handle().try_state::<Plan>() else {
    return;
  };
  let (script, started) = if webview.label() == OTHER_WINDOW {
    (OTHER_SCRIPT, &plan.other_started)
  } else {
    (SCRIPT, &plan.started)
  };
  if started.swap(true, Ordering::SeqCst) {
    return;
  }
  let _ = webview.eval(script.replace("__PLAN__", &plan.json));
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::ffi::OsString;
  use std::sync::{MutexGuard, PoisonError};

  /// Plain SHA-256 (FIPS 180-4), so the pins below need no crate that Cargo.toml does not list.
  fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
      0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
      0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
      0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
      0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
      0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
      0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
      0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
      0xc67178f2,
    ];
    let mut h: [u32; 8] = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
      0x5be0cd19,
    ];
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
      msg.push(0);
    }
    msg.extend_from_slice(&((data.len() as u64) * 8).to_be_bytes());
    for block in msg.chunks(64) {
      let mut w = [0u32; 64];
      for (i, word) in block.chunks(4).enumerate() {
        w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
      }
      for i in 16..64 {
        let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
        let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
      }
      let mut v = h;
      for i in 0..64 {
        let s1 = v[4].rotate_right(6) ^ v[4].rotate_right(11) ^ v[4].rotate_right(25);
        let ch = (v[4] & v[5]) ^ (!v[4] & v[6]);
        let t1 = v[7].wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
        let s0 = v[0].rotate_right(2) ^ v[0].rotate_right(13) ^ v[0].rotate_right(22);
        let maj = (v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]);
        let t2 = s0.wrapping_add(maj);
        v = [t1.wrapping_add(t2), v[0], v[1], v[2], v[3].wrapping_add(t1), v[4], v[5], v[6]];
      }
      for (state, add) in h.iter_mut().zip(v) {
        *state = state.wrapping_add(add);
      }
    }
    h.iter().map(|word| format!("{word:08x}")).collect()
  }

  #[test]
  fn sha256_helper_matches_known_vectors() {
    assert_eq!(sha256_hex(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    assert_eq!(
      sha256_hex(b"abc"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  }

  // Pinned on purpose: an edit of a script must be a conscious one, so it has to touch the hash here too.
  #[test]
  fn main_script_bytes_are_pinned() {
    assert_eq!(
      sha256_hex(SCRIPT.as_bytes()),
      "0030970a02e83428a8f216ebf86bab7a5c6dd3d7ec99e17aec0ac8ae6dcaf35f"
    );
  }

  #[test]
  fn other_script_bytes_are_pinned() {
    assert_eq!(
      sha256_hex(OTHER_SCRIPT.as_bytes()),
      "b248ce4e0e969d4cb5b3b1c01f15511763119d36eba3102df9996aff7111df92"
    );
  }

  #[test]
  fn extra_mode_table() {
    let table = [
      (Some("denied"), Ok(ExtraMode::Denied), "denied"),
      (Some("grant"), Ok(ExtraMode::Grant), "grant"),
      (Some("persisted"), Ok(ExtraMode::Persisted), "persisted"),
      (None, Ok(ExtraMode::Denied), "denied"),
    ];
    for (raw, expected, name) in table {
      let mode = ExtraMode::parse(raw);
      assert_eq!(mode, expected, "{raw:?}");
      assert_eq!(mode.unwrap().as_str(), name, "{raw:?}");
    }
  }

  #[test]
  fn extra_mode_unknown_value_is_an_error_with_the_raw_value() {
    for raw in ["grnat", "GRANT", "", " grant", "persisted\n"] {
      let message = ExtraMode::parse(Some(raw)).expect_err(raw);
      assert!(message.contains(&format!("'{raw}'")), "{message}");
      assert!(message.contains(ENV_EXTRA_MODE), "{message}");
    }
  }

  #[test]
  fn extra_mode_as_str_round_trips_through_parse() {
    for mode in [ExtraMode::Denied, ExtraMode::Grant, ExtraMode::Persisted] {
      assert_eq!(ExtraMode::parse(Some(mode.as_str())), Ok(mode));
    }
  }

  /// The process environment is shared by the tests that run in parallel: a test that changes it holds this lock
  /// for as long as its `EnvScope` lives.
  static ENV_LOCK: Mutex<()> = Mutex::new(());

  /// Sets (`Some`) or removes (`None`) the variables under `ENV_LOCK` and puts the old values back on drop,
  /// also when the test panics.
  struct EnvScope {
    saved: Vec<(&'static str, Option<OsString>)>,
    _lock: MutexGuard<'static, ()>,
  }

  impl EnvScope {
    fn new(vars: &[(&'static str, Option<&str>)]) -> Self {
      let lock = ENV_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
      let saved = vars.iter().map(|(name, _)| (*name, env::var_os(name))).collect();
      for (name, value) in vars {
        // SAFETY: every test that touches the environment holds ENV_LOCK.
        unsafe {
          match value {
            Some(value) => env::set_var(name, value),
            None => env::remove_var(name),
          }
        }
      }
      Self { saved, _lock: lock }
    }
  }

  impl Drop for EnvScope {
    fn drop(&mut self) {
      for (name, value) in &self.saved {
        // SAFETY: ENV_LOCK is still held, fields drop after this.
        unsafe {
          match value {
            Some(value) => env::set_var(name, value),
            None => env::remove_var(name),
          }
        }
      }
    }
  }

  #[test]
  fn from_env_reads_only_the_extra_mode_variable() {
    let table = [
      (Some("grant"), ExtraMode::Grant),
      (Some("persisted"), ExtraMode::Persisted),
      (Some("denied"), ExtraMode::Denied),
      (None, ExtraMode::Denied),
    ];
    for (value, expected) in table {
      // The two neighbouring variables carry a valid mode that differs from every expectation but one: a read
      // of the wrong variable does not go unnoticed.
      let neighbour = Some(if expected == ExtraMode::Grant { "persisted" } else { "grant" });
      let _env =
        EnvScope::new(&[(ENV_EXTRA_MODE, value), (ENV_EXTRA, neighbour), (ENV_RESULT, neighbour)]);
      assert_eq!(ExtraMode::from_env(), Ok(expected), "{value:?}");
    }
  }

  #[test]
  fn from_env_unknown_value_is_an_error_with_the_raw_value() {
    let _env = EnvScope::new(&[
      (ENV_EXTRA_MODE, Some("grnat")),
      (ENV_EXTRA, Some("grant")),
      (ENV_RESULT, Some("grant")),
    ]);
    let message = ExtraMode::from_env().expect_err("grnat");
    assert!(message.contains("'grnat'"), "{message}");
  }

  // The text is in docs/test-plan.md §7.3 and is what the user reads in the result file: pinned whole, as a literal.
  #[test]
  fn extra_mode_refusal_text_is_pinned() {
    assert_eq!(
      ExtraMode::parse(Some("grnat")),
      Err(
        "unknown SSD_FS_SELFCHECK_EXTRA_MODE value 'grnat', expected denied, grant or persisted"
          .to_owned()
      )
    );
  }

  // The name is the contract with the scripts that start the run; the other tests reach it through the constant.
  #[test]
  fn extra_mode_is_read_from_the_variable_with_this_exact_name() {
    {
      let _env = EnvScope::new(&[("SSD_FS_SELFCHECK_EXTRA_MODE", Some("grant"))]);
      assert_eq!(ExtraMode::from_env(), Ok(ExtraMode::Grant));
    }
    let _env = EnvScope::new(&[("SSD_FS_SELFCHECK_EXTRA_MODE", Some("grnat"))]);
    assert_eq!(
      ExtraMode::from_env(),
      Err(
        "unknown SSD_FS_SELFCHECK_EXTRA_MODE value 'grnat', expected denied, grant or persisted"
          .to_owned()
      )
    );
  }

  #[test]
  fn mode_refusal_is_a_failed_result_with_the_message_and_no_other_key() {
    let result = mode_refusal("unknown mode 'x'");
    assert_eq!(result["pass"], json!(false));
    assert_eq!(result["abort"], json!("unknown mode 'x'"));
    assert_eq!(result.as_object().expect("object").len(), 2);
    // The bytes the result file has always had.
    assert_eq!(
      serde_json::to_string_pretty(&result).unwrap(),
      "{\n  \"abort\": \"unknown mode 'x'\",\n  \"pass\": false\n}"
    );
  }

  #[test]
  fn home_refusal_is_a_failed_result_that_names_home_and_documents() {
    let documents = Path::new("/real/Documents");
    for home in ["", "/other", "/real/Docs"] {
      let result = home_refusal(home, documents).unwrap_or_else(|| panic!("{home:?} must refuse"));
      assert_eq!(result["pass"], json!(false), "{home:?}");
      assert_eq!(result["HOME"], json!(home), "{home:?}");
      assert_eq!(result["documentDir"], json!("/real/Documents"), "{home:?}");
      assert_eq!(result["abort"], json!("documentDir is outside $HOME, nothing was run"));
      assert_eq!(result.as_object().expect("object").len(), 4, "{home:?}");
    }
    assert_eq!(
      serde_json::to_string_pretty(&home_refusal("/other", documents).unwrap()).unwrap(),
      "{\n  \"HOME\": \"/other\",\n  \"abort\": \"documentDir is outside $HOME, nothing was run\",\n  \
       \"documentDir\": \"/real/Documents\",\n  \"pass\": false\n}"
    );
  }

  #[test]
  fn home_refusal_lets_a_run_inside_a_substituted_home_go_on() {
    let documents = Path::new("/sandbox/home/Documents");
    assert_eq!(home_refusal("/sandbox/home", documents), None);
    assert_eq!(home_refusal("/sandbox/home/", documents), None);
  }

  // `Path::starts_with` compares whole components: `/a/b` is not a parent of `/a/bc/Documents`, which a comparison of
  // the strings would take for one.
  #[test]
  fn home_refusal_compares_whole_path_components_not_the_text() {
    let table = [
      ("/a/b", "/a/bc/Documents"),
      ("/a/b/Doc", "/a/b/Documents"),
      ("/a/bc", "/a/b/Documents"),
      ("/a/b/Documents/x", "/a/b/Documents"),
    ];
    for (home, documents) in table {
      let result = home_refusal(home, Path::new(documents))
        .unwrap_or_else(|| panic!("{home:?} is not a parent of {documents:?}"));
      assert_eq!(result["HOME"], json!(home));
      assert_eq!(result["documentDir"], json!(documents));
    }
    assert_eq!(home_refusal("/a/b", Path::new("/a/b/Documents")), None);
    assert_eq!(home_refusal("/a/bc", Path::new("/a/bc/Documents")), None);
  }

  const REFUSE_CHILD_FILE: &str = "SSD_SELFCHECK_TEST_REFUSE_FILE";

  /// Does something only as the child process of `refuse_writes_the_result_and_exits_with_code_3`; on its own
  /// it passes without doing anything.
  #[test]
  fn refuse_child_process() {
    if let Some(file) = env::var_os(REFUSE_CHILD_FILE) {
      refuse(Path::new(&file), &mode_refusal("refused in the child"));
    }
  }

  /// `refuse` ends the process, so it runs in a child: this very test binary, filtered to the test above.
  #[test]
  fn refuse_writes_the_result_and_exits_with_code_3() {
    let dir = env::temp_dir().join(format!("ssd-selfcheck-refuse-{}", std::process::id()));
    fs::create_dir_all(&dir).expect("temp dir");
    let file = dir.join("result.json");
    let status = std::process::Command::new(env::current_exe().expect("test binary"))
      .args(["--exact", "selfcheck::tests::refuse_child_process", "--test-threads=1"])
      .env(REFUSE_CHILD_FILE, &file)
      .output()
      .expect("child process");
    let written = fs::read_to_string(&file);
    let _ = fs::remove_dir_all(&dir);
    assert_eq!(status.status.code(), Some(REFUSAL_EXIT_CODE), "{status:?}");
    assert_eq!(REFUSAL_EXIT_CODE, 3);
    assert_eq!(
      written.expect("the child wrote the result file"),
      "{\n  \"abort\": \"refused in the child\",\n  \"pass\": false\n}"
    );
  }

  const WATCHDOG_CHILD_FILE: &str = "SSD_SELFCHECK_TEST_WATCHDOG_FILE";

  /// Does something only as the child process of `watchdog_writes_the_result_and_exits_with_code_2`.
  #[test]
  fn watchdog_child_process() {
    if let Some(file) = env::var_os(WATCHDOG_CHILD_FILE) {
      start_watchdog(PathBuf::from(file), Duration::from_millis(50));
      // Far longer than the watchdog: only its `exit` ends this process before the test could return.
      thread::sleep(Duration::from_secs(30));
    }
  }

  /// The watchdog ends the process, so it runs in a child; no window is needed, only a timer that expires.
  #[test]
  fn watchdog_writes_the_result_and_exits_with_code_2() {
    let dir = crate::test_support::TestDir::new("watchdog");
    let file = dir.path().join("result.json");
    let output = std::process::Command::new(env::current_exe().expect("test binary"))
      .args(["--exact", "selfcheck::tests::watchdog_child_process", "--test-threads=1"])
      .env(WATCHDOG_CHILD_FILE, &file)
      .output()
      .expect("child process");
    assert_eq!(output.status.code(), Some(2), "{output:?}");
    assert_eq!(
      fs::read_to_string(&file).expect("the child wrote the result file"),
      "{\n  \"abort\": \"the window did not report in time\",\n  \"pass\": false\n}"
    );
  }

  #[test]
  fn watchdog_is_120_seconds() {
    assert_eq!(WATCHDOG, Duration::from_secs(120));
    assert_eq!(WATCHDOG.as_secs(), 120);
    assert_eq!(WATCHDOG.subsec_nanos(), 0);
  }

  // The glue tests substitute `$HOME` and `$TMPDIR` for a child process and need the app to resolve its folders from
  // them, which only Unix does (`dirs` asks Windows for the profile folders and ignores the environment, so a
  // child there resolves the real ones and stops with 99). cfg(unix) for the whole group.
  #[cfg(unix)]
  mod glue {
    use super::*;

    const GLUE_CHILD_DIR: &str = "SSD_SELFCHECK_TEST_GLUE_DIR";
    const GLUE_CHILD_HOME_ENV: &str = "SSD_SELFCHECK_TEST_GLUE_HOME_ENV";
    const GLUE_CHILD_EXISTING: &str = "SSD_SELFCHECK_TEST_GLUE_EXISTING";

    /// The app config and data folders of the child's mock app: two different folders inside the test folder (on
    /// macOS the defaults are one and the same folder, so a plan field taken from the wrong one would go unnoticed).
    fn glue_config_dir(dir: &Path) -> PathBuf {
      dir.join("config-root").join("app")
    }

    fn glue_data_dir(dir: &Path) -> PathBuf {
      dir.join("data-root").join("app")
    }

    /// The mock app of the glue children: its config and data folders are the two folders above.
    fn glue_mock_app(dir: &Path) -> tauri::App<tauri::test::MockRuntime> {
      use tauri::utils::config::{AppDirectoriesOverride, AppDirectoryOverrides};
      let mut context = tauri::test::mock_context(tauri::test::noop_assets());
      context.config_mut().app.app_directories_override =
        Some(AppDirectoriesOverride::Directories(AppDirectoryOverrides {
          config: Some(glue_config_dir(dir)),
          data: Some(glue_data_dir(dir)),
          ..AppDirectoryOverrides::default()
        }));
      tauri::test::mock_builder().build(context).expect("mock app")
    }

    /// `[home, documents, config dir, app data dir, temp]` of the mock app; the child stops (code 99) before any
    /// call that could write if one of them is outside `dir`.
    fn glue_resolved_inside(
      app: &tauri::App<tauri::test::MockRuntime>,
      dir: &Path,
    ) -> [PathBuf; 5] {
      let resolved = [
        app.path().home_dir().expect("home"),
        app.path().document_dir().expect("documents"),
        app.path().app_config_dir().expect("config dir"),
        app.path().app_data_dir().expect("app data dir"),
        app.path().temp_dir().expect("temp"),
      ];
      if resolved.iter().any(|folder| !folder.starts_with(dir)) {
        eprintln!("the mock app resolved {resolved:?}, outside {dir:?}");
        std::process::exit(99);
      }
      resolved
    }

    /// Does something only as the child process of the `plan_from_env` tests. The child's `$HOME` is a folder inside
    /// `GLUE_CHILD_DIR`, and it stops before any call that could write if the mock app resolves a folder outside it.
    /// `GLUE_CHILD_EXISTING` lists (comma separated) the folders that are made before the plan is: `documents`,
    /// `projectsRoot` (with `documents`) and `configDir`.
    #[test]
    fn plan_glue_child_process() {
      let Some(dir) = env::var_os(GLUE_CHILD_DIR).map(PathBuf::from) else {
        return;
      };
      let app = glue_mock_app(&dir);
      let resolved = glue_resolved_inside(&app, &dir);
      let documents = resolved[1].clone();
      for name in env::var(GLUE_CHILD_EXISTING).unwrap_or_default().split(',') {
        let folder = match name {
          "" => continue,
          "documents" => documents.clone(),
          "projectsRoot" => documents.join("singularity-system-design"),
          "configDir" => resolved[2].clone(),
          other => panic!("unknown folder {other}"),
        };
        fs::create_dir_all(folder).expect("fixture folder");
      }
      let result_file = dir.join("result.json");
      let plan = match env::var(GLUE_CHILD_HOME_ENV) {
        Ok(home_env) => plan_with_home(&app, result_file, home_env),
        Err(_) => plan_from_env(&app, result_file),
      };
      fs::write(dir.join("plan.json"), plan.expect("plan").json).expect("plan.json");
    }

    struct GlueRun {
      dir: crate::test_support::TestDir,
      output: std::process::Output,
    }

    impl GlueRun {
      fn home(&self) -> PathBuf {
        self.dir.path().join("home")
      }

      fn result_file(&self) -> PathBuf {
        self.dir.path().join("result.json")
      }

      /// The plan the script reads, written out whole: every field a literal or a path built from the test folder.
      /// `existing` is `existedBeforeApp` as `[documents, projectsRoot, configDir]`.
      fn expected_plan(&self, mode: &str, with_extra: bool, existing: [bool; 3]) -> Value {
        let dir = self.dir.path();
        let documents = self.home().join("Documents");
        json!({
          "home": self.home(),
          "documents": documents,
          "config": dir.join("config-root"),
          "configDir": dir.join("config-root").join("app"),
          "appDataDir": dir.join("data-root").join("app"),
          "temp": dir.join("tmp"),
          "projectsRoot": documents.join("singularity-system-design"),
          "extra": if with_extra { json!(dir.join("extra")) } else { Value::Null },
          "extraMode": mode,
          "sentinel": "ssd-sentinel.txt",
          "sentinelText": "keep",
          "unix": cfg!(unix),
          "macos": cfg!(target_os = "macos"),
          "existedBeforeApp": {
            "documents": existing[0],
            "projectsRoot": existing[1],
            "configDir": existing[2],
          },
        })
      }

      fn written(&self, name: &str) -> Value {
        let text = fs::read_to_string(self.dir.path().join(name)).unwrap_or_else(|error| {
          panic!("{name}: {error}; child: {:?}", self.output);
        });
        serde_json::from_str(&text).expect("json")
      }
    }

    /// The folder of a glue child (with `<dir>/home` and `<dir>/tmp` made) and the command that runs the test binary
    /// filtered to `child`, with `$HOME` and `TMPDIR` inside the folder and the variables of the self-check removed.
    /// The variable names are written out here on purpose.
    fn glue_command(
      label: &str,
      child: &str,
    ) -> (crate::test_support::TestDir, std::process::Command) {
      let dir = crate::test_support::TestDir::new(label);
      fs::create_dir_all(dir.path().join("home")).expect("home");
      fs::create_dir_all(dir.path().join("tmp")).expect("tmp");
      // On Linux `dirs` reads the Documents folder from `$XDG_CONFIG_HOME/user-dirs.dirs` (`$HOME/.config` by default),
      // and a new home has no such file: the app could not resolve `Documents` at all (`UnknownPath`). macOS ignores it.
      fs::create_dir_all(dir.path().join("home/.config")).expect("config");
      fs::write(
        dir.path().join("home/.config/user-dirs.dirs"),
        "XDG_DOCUMENTS_DIR=\"$HOME/Documents\"\n",
      )
      .expect("user-dirs.dirs");
      let mut command = std::process::Command::new(env::current_exe().expect("test binary"));
      command
        .args(["--exact", child, "--test-threads=1"])
        .env(GLUE_CHILD_DIR, dir.path())
        .env("HOME", dir.path().join("home"))
        .env("TMPDIR", dir.path().join("tmp"))
        .env_remove("XDG_CONFIG_HOME")
        .env_remove("SSD_FS_SELFCHECK")
        .env_remove("SSD_FS_SELFCHECK_EXTRA_MODE")
        .env_remove("SSD_FS_SELFCHECK_EXTRA")
        .env_remove(GLUE_CHILD_HOME_ENV);
      (dir, command)
    }

    /// Runs `plan_from_env` (or `plan_with_home` with `home_env`) in a child whose `$HOME` is `<dir>/home`, with the
    /// extra mode and the extra folder (`<dir>/extra`) as asked, and with the folders of `existing` (see
    /// `plan_glue_child_process`) made before the plan. `TMPDIR` is `<dir>/tmp`.
    fn run_plan_glue(
      label: &str,
      mode: Option<&str>,
      with_extra: bool,
      home_env: Option<&str>,
      existing: &str,
    ) -> GlueRun {
      let (dir, mut command) =
        glue_command(label, "selfcheck::tests::glue::plan_glue_child_process");
      command.env(GLUE_CHILD_EXISTING, existing);
      if let Some(mode) = mode {
        command.env("SSD_FS_SELFCHECK_EXTRA_MODE", mode);
      }
      if with_extra {
        command.env("SSD_FS_SELFCHECK_EXTRA", dir.path().join("extra"));
      }
      if let Some(home_env) = home_env {
        command.env(GLUE_CHILD_HOME_ENV, home_env);
      }
      let output = command.output().expect("child process");
      GlueRun { dir, output }
    }

    #[test]
    fn plan_from_env_refuses_an_unknown_mode_with_the_text_and_code_3() {
      let run = run_plan_glue("glue-mode", Some("grnat"), true, None, "");
      assert_eq!(run.output.status.code(), Some(3), "{:?}", run.output);
      assert_eq!(
        fs::read_to_string(run.result_file()).expect("result file"),
        "{\n  \"abort\": \"unknown SSD_FS_SELFCHECK_EXTRA_MODE value 'grnat', expected denied, grant or persisted\",\n  \
       \"pass\": false\n}"
      );
      // The refusal comes before the fixtures: nothing was written, not even the extra folder.
      assert!(!run.home().join("ssd-outside-secret.txt").exists());
      assert!(!run.dir.path().join("extra").exists());
    }

    #[test]
    fn plan_from_env_refuses_a_home_that_is_not_a_prefix_of_documents_with_code_3() {
      let run = run_plan_glue("glue-home", Some("grant"), true, Some("/elsewhere"), "");
      assert_eq!(run.output.status.code(), Some(3), "{:?}", run.output);
      let result = run.written("result.json");
      let documents = run.home().join("Documents");
      assert_eq!(
        result,
        json!({
          "pass": false,
          "abort": "documentDir is outside $HOME, nothing was run",
          "HOME": "/elsewhere",
          "documentDir": documents,
        })
      );
      assert!(!run.home().join("ssd-outside-secret.txt").exists());
      assert!(!run.dir.path().join("extra").exists());
    }

    #[test]
    fn plan_from_env_checks_the_mode_before_home() {
      let run = run_plan_glue("glue-both", Some("grnat"), false, Some("/elsewhere"), "");
      assert_eq!(run.output.status.code(), Some(3), "{:?}", run.output);
      let result = run.written("result.json");
      assert_eq!(
        result["abort"],
        json!(
          "unknown SSD_FS_SELFCHECK_EXTRA_MODE value 'grnat', expected denied, grant or persisted"
        )
      );
      assert_eq!(result.as_object().expect("object").len(), 2);
    }

    #[test]
    fn plan_from_env_with_a_substituted_home_and_a_valid_mode_makes_the_plan_and_does_not_refuse() {
      let run = run_plan_glue("glue-ok", Some("grant"), true, None, "");
      assert_eq!(run.output.status.code(), Some(0), "{:?}", run.output);
      assert!(!run.result_file().exists(), "a run that goes on writes no result file");
      let plan = run.written("plan.json");
      let home = run.home();
      assert_eq!(plan["extraMode"], json!("grant"));
      assert_eq!(plan["extra"], json!(run.dir.path().join("extra")));
      assert_eq!(plan["home"], json!(home));
      assert_eq!(plan["documents"], json!(home.join("Documents")));
      assert_eq!(
        plan["projectsRoot"],
        json!(home.join("Documents").join("singularity-system-design"))
      );
      assert_eq!(
        fs::read_to_string(home.join("ssd-outside-secret.txt")).expect("secret"),
        "SECRET"
      );
      assert!(run.dir.path().join("extra").is_dir());
    }

    // main.js reads every field of the plan (appDataDir for the persisted-scope check, sentinel, the platform flags,
    // ...): the whole object is compared, so a field taken from the wrong source or left out is red.
    #[test]
    fn plan_from_env_makes_the_plan_with_every_field_the_script_reads() {
      let run = run_plan_glue("glue-plan", Some("grant"), true, None, "");
      assert_eq!(run.output.status.code(), Some(0), "{:?}", run.output);
      assert_eq!(run.written("plan.json"), run.expected_plan("grant", true, [false; 3]));
    }

    #[test]
    fn plan_from_env_without_extra_and_mode_has_a_null_extra_and_the_denied_mode() {
      let run = run_plan_glue("glue-plan-bare", None, false, None, "");
      assert_eq!(run.output.status.code(), Some(0), "{:?}", run.output);
      let plan = run.written("plan.json");
      assert_eq!(plan, run.expected_plan("denied", false, [false; 3]));
      assert!(plan["extra"].is_null());
      assert!(!run.dir.path().join("extra").exists());
    }

    // Each flag is true in a run of its own (`projectsRoot` brings `documents` with it), so a flag read from another
    // folder's `exists()` gives a different plan in at least one of the runs.
    #[test]
    fn plan_from_env_reports_which_folders_existed_before_the_app() {
      let table = [
        ("", [false, false, false]),
        ("documents", [true, false, false]),
        ("projectsRoot", [true, true, false]),
        ("configDir", [false, false, true]),
      ];
      for (existing, flags) in table {
        let run = run_plan_glue("glue-existed", Some("denied"), false, None, existing);
        assert_eq!(run.output.status.code(), Some(0), "{existing:?}: {:?}", run.output);
        assert_eq!(
          run.written("plan.json"),
          run.expected_plan("denied", false, flags),
          "{existing:?}"
        );
      }
    }

    const SETUP_CHILD_CALLS: &str = "watchdog-calls.txt";
    const SETUP_CHILD_MANAGED: &str = "managed-state.txt";
    const SETUP_CHILD_ERROR: &str = "setup-error.txt";
    const SETUP_CHILD_GRANT_FAILS: &str = "SSD_SELFCHECK_TEST_GRANT_FAILS";
    const SETUP_CHILD_GRANT_ERROR: &str = "grant refused by the test";
    const SETUP_CHILD_FAILED_EXIT: i32 = 98;

    /// Does something only as the child process of the `setup_*` tests: runs `setup_with` in the mock app with a
    /// `start` that records its arguments (one line per call: `<result file>\t<secs>\t<nanos>`) instead of a timer,
    /// and a `grant` that succeeds, or, with `SETUP_CHILD_GRANT_FAILS` set, returns an error. After a successful
    /// `setup_with` the child writes which of `Plan`, `OtherReport` and `DestroyNotes` the app manages
    /// (`<bool>\t<bool>\t<bool>`); after a failed one it writes the error to `SETUP_CHILD_ERROR` and exits with `SETUP_CHILD_FAILED_EXIT`.
    #[test]
    fn setup_glue_child_process() {
      use std::io::Write;
      let Some(dir) = env::var_os(GLUE_CHILD_DIR).map(PathBuf::from) else {
        return;
      };
      let mut app = glue_mock_app(&dir);
      glue_resolved_inside(&app, &dir);
      let calls = dir.join(SETUP_CHILD_CALLS);
      let grant_fails = env::var_os(SETUP_CHILD_GRANT_FAILS).is_some();
      let result = setup_with(
        &mut app,
        |file, timeout| {
          let mut out =
            fs::OpenOptions::new().create(true).append(true).open(&calls).expect("calls file");
          writeln!(out, "{}\t{}\t{}", file.display(), timeout.as_secs(), timeout.subsec_nanos())
            .expect("record the call");
        },
        |_| if grant_fails { Err(SETUP_CHILD_GRANT_ERROR.into()) } else { Ok(()) },
      );
      if let Err(error) = result {
        fs::write(dir.join(SETUP_CHILD_ERROR), error.to_string()).expect("error file");
        std::process::exit(SETUP_CHILD_FAILED_EXIT);
      }
      let managed = format!(
        "{}\t{}\t{}",
        app.try_state::<Plan>().is_some(),
        app.try_state::<OtherReport>().is_some(),
        app.try_state::<DestroyNotes>().is_some()
      );
      fs::write(dir.join(SETUP_CHILD_MANAGED), managed).expect("managed state file");
    }

    /// `setup_with` in a child (see `setup_glue_child_process`), with `SSD_FS_SELFCHECK` set to `<dir>/result.json`
    /// when `with_result`, and a `grant` that fails when `grant_fails` (the child then exits with
    /// `SETUP_CHILD_FAILED_EXIT`, otherwise with 0). The lines the child's `start` recorded come back as
    /// `[file, secs, nanos]`.
    fn run_setup_glue(
      label: &str,
      with_result: bool,
      grant_fails: bool,
    ) -> (GlueRun, Vec<[String; 3]>) {
      let (dir, mut command) =
        glue_command(label, "selfcheck::tests::glue::setup_glue_child_process");
      if with_result {
        command.env("SSD_FS_SELFCHECK", dir.path().join("result.json"));
      }
      if grant_fails {
        command.env(SETUP_CHILD_GRANT_FAILS, "1");
      }
      let output = command.output().expect("child process");
      let run = GlueRun { dir, output };
      let expected_code = if grant_fails { SETUP_CHILD_FAILED_EXIT } else { 0 };
      assert_eq!(run.output.status.code(), Some(expected_code), "{:?}", run.output);
      let recorded = fs::read_to_string(run.dir.path().join(SETUP_CHILD_CALLS)).unwrap_or_default();
      let calls = recorded
        .lines()
        .map(|line| {
          let fields: Vec<&str> = line.split('\t').collect();
          [fields[0].to_owned(), fields[1].to_owned(), fields[2].to_owned()]
        })
        .collect();
      (run, calls)
    }

    // `setup_with` runs for real in a mock app (the plan and the managed state); the start of the timer and the
    // capabilities (a mock app has no permission manifests for them) are replaced, so what the test sees is the one
    // call `setup_with` makes to `start`: whatever way the call is written in the source, a call that is skipped,
    // or made with another file or timeout is red. A second call is not a case: `start` is an `FnOnce`, and the
    // compiler refuses it.
    #[test]
    fn setup_starts_the_watchdog_once_with_the_result_file_of_the_env_and_120_seconds() {
      let (run, calls) = run_setup_glue("glue-setup", true, false);
      let expected = [run.result_file().display().to_string(), "120".to_owned(), "0".to_owned()];
      assert_eq!(calls, [expected], "{:?}", run.output);
    }

    #[test]
    fn setup_manages_the_plan_the_other_report_and_the_destroy_notes() {
      let (run, _) = run_setup_glue("glue-setup-managed", true, false);
      let managed = fs::read_to_string(run.dir.path().join(SETUP_CHILD_MANAGED)).expect("managed");
      assert_eq!(managed, "true\ttrue\ttrue", "{:?}", run.output);
    }

    #[test]
    fn setup_returns_the_error_of_the_capabilities() {
      let (run, _) = run_setup_glue("glue-setup-grant-err", true, true);
      let error = fs::read_to_string(run.dir.path().join(SETUP_CHILD_ERROR)).expect("error file");
      assert_eq!(error, SETUP_CHILD_GRANT_ERROR, "{:?}", run.output);
      assert!(!run.dir.path().join(SETUP_CHILD_MANAGED).exists(), "setup_with returned Ok");
    }

    #[test]
    fn setup_without_the_result_variable_starts_no_watchdog() {
      let (run, calls) = run_setup_glue("glue-setup-off", false, false);
      assert!(calls.is_empty(), "{calls:?}");
      assert!(!run.result_file().exists());
      assert!(!run.home().join("ssd-outside-secret.txt").exists(), "no plan was made");
      let managed = fs::read_to_string(run.dir.path().join(SETUP_CHILD_MANAGED)).expect("managed");
      assert_eq!(managed, "false\tfalse\tfalse", "nothing is managed when the self-check is off");
    }
  }

  /// The source of `setup`, whitespace removed. The needles are assembled so that this file does not contain them
  /// literally outside the function under test.
  fn setup_wrapper_body() -> String {
    let start = MOD_SOURCE.find(&format!("pub(crate) fn {}(app", "setup")).expect("setup fn");
    let body = &MOD_SOURCE[start..];
    let body = &body[body.find('{').expect("body")..body.find("\n}\n").expect("end of setup")];
    body.split_whitespace().collect()
  }

  // `setup` is the one expression that hands the real `start_watchdog` and `grant_capabilities` to `setup_with`;
  // the tests above run `setup_with` with stand-ins, so a wrapper that passes other functions is red only here.
  #[test]
  fn setup_passes_start_watchdog_and_grant_capabilities_to_setup_with() {
    let expected = format!("{{{}_with(app,{}_watchdog,{}_capabilities)", "setup", "start", "grant");
    assert_eq!(setup_wrapper_body(), expected);
  }

  #[test]
  fn main_window_is_the_label_of_the_window_in_tauri_conf() {
    let conf: Value =
      serde_json::from_str(crate::test_support::TAURI_CONF).expect("tauri.conf.json");
    let windows = conf["app"]["windows"].as_array().expect("app.windows");
    assert_eq!(windows.len(), 1, "one configured window");
    // Tauri names a configured window without a label "main".
    let label = windows[0].get("label").map_or("main", |label| label.as_str().expect("label"));
    assert_eq!(label, MAIN_WINDOW);
  }

  const MOD_SOURCE: &str = include_str!("mod.rs");
  const COMMANDS_SOURCE: &str = include_str!("commands.rs");
  const PERMISSIONS: &str = include_str!("../../permissions/selfcheck/selfcheck.toml");

  /// `(identifier, allowed command)` of each `[[permission]]` entry of selfcheck.toml.
  fn toml_permissions() -> Vec<(String, String)> {
    let quoted = |line: &str| line.split('"').nth(1).map(str::to_owned);
    let mut found = Vec::new();
    let mut identifier = None;
    for line in PERMISSIONS.lines() {
      if line.starts_with("identifier") {
        identifier = quoted(line);
      } else if line.starts_with("commands.allow") {
        found.push((
          identifier.take().expect("identifier before commands.allow"),
          quoted(line).expect("command"),
        ));
      }
    }
    found
  }

  /// The permission names `grant_capabilities` passes to the builder, in the order of the source. The needles are
  /// assembled so this file does not contain them literally outside the function under test.
  fn granted_permissions() -> Vec<String> {
    let start = MOD_SOURCE.find(&format!("fn {}_capabilities", "grant")).expect("grant fn");
    let body = &MOD_SOURCE[start..];
    let body = &body[..body.find("\n}\n").expect("end of grant fn")];
    let needle = format!(".{}(\"", "permission");
    body
      .split(&needle)
      .skip(1)
      .map(|rest| rest[..rest.find('"').expect("closing quote")].to_owned())
      .collect()
  }

  #[test]
  fn granted_permissions_are_defined_in_selfcheck_toml() {
    let granted = granted_permissions();
    assert_eq!(granted.len(), 5, "{granted:?}");
    let defined: Vec<String> = toml_permissions().into_iter().map(|(id, _)| id).collect();
    for permission in &granted {
      assert!(defined.contains(permission), "{permission} is not in selfcheck.toml");
    }
  }

  /// Names of the `ssd_selfcheck_*` functions that `source` declares `pub(crate)`, sync or `async`, at any indent.
  fn selfcheck_commands(source: &str) -> Vec<&str> {
    source
      .lines()
      .map(str::trim_start)
      .filter_map(|line| {
        line.strip_prefix("pub(crate) fn ").or_else(|| line.strip_prefix("pub(crate) async fn "))
      })
      .filter_map(|rest| rest.split(['(', '<']).next())
      .filter(|name| name.starts_with("ssd_selfcheck_"))
      .collect()
  }

  #[test]
  fn command_scanner_sees_async_and_indented_commands() {
    let sample = "\
pub(crate) fn ssd_selfcheck_plain(a: u8) {}
pub(crate) async fn ssd_selfcheck_async(a: u8) {}
    pub(crate) fn ssd_selfcheck_indented() {}
\tpub(crate) async fn ssd_selfcheck_async_indented<R: Runtime>() {}
pub(crate) fn helper() {}
fn ssd_selfcheck_private() {}
// pub(crate) fn ssd_selfcheck_commented() {}
";
    assert_eq!(
      selfcheck_commands(sample),
      [
        "ssd_selfcheck_plain",
        "ssd_selfcheck_async",
        "ssd_selfcheck_indented",
        "ssd_selfcheck_async_indented"
      ]
    );
    // None of them is in selfcheck.toml, so the permission check of the real test would name each one.
    let defined = toml_permissions();
    for command in selfcheck_commands(sample) {
      assert!(!defined.iter().any(|(_, allowed)| allowed == command), "{command}");
    }
  }

  #[test]
  fn every_selfcheck_command_has_a_permission_and_a_grant() {
    let definitions = toml_permissions();
    let granted = granted_permissions();
    let commands = selfcheck_commands(COMMANDS_SOURCE);
    assert_eq!(commands.len(), 5, "{commands:?}");
    for command in commands {
      let (identifier, _) = definitions
        .iter()
        .find(|(_, allowed)| allowed == command)
        .unwrap_or_else(|| panic!("{command} has no permission in selfcheck.toml"));
      assert_eq!(identifier, &format!("allow-{}", command.replace('_', "-")));
      assert!(granted.contains(identifier), "{identifier} is not granted by grant_capabilities");
    }
  }
}
