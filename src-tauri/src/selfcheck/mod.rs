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
//! `recursive: true`) or `persisted` (do nothing: it must be allowed by what a previous run saved).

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

/// What the folder outside the allowed ones is doing in this run. An unknown value in the environment is `Denied`.
#[derive(Clone, Copy)]
enum ExtraMode {
  Denied,
  Grant,
  Persisted,
}

impl ExtraMode {
  fn from_env() -> Self {
    match env::var(ENV_EXTRA_MODE).as_deref() {
      Ok("grant") => Self::Grant,
      Ok("persisted") => Self::Persisted,
      _ => Self::Denied,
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

/// The self-check's part of `Builder::setup`: does nothing unless `SSD_FS_SELFCHECK` is set.
pub(crate) fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
  let Some(result_file) = env::var_os(ENV_RESULT).map(PathBuf::from) else {
    return Ok(());
  };
  let plan = plan_from_env(app, result_file)?;
  start_watchdog(plan.result_file.clone());
  app.manage(plan);
  app.manage(OtherReport(Mutex::new(None)));
  app.manage(DestroyNotes(Mutex::new(Vec::new())));
  grant_capabilities(app)?;
  Ok(())
}

/// Reads the environment and the app's directories, refuses to run outside a substituted `$HOME`, and makes the
/// fixtures that exist before the windows do.
fn plan_from_env(
  app: &tauri::App,
  result_file: PathBuf,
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
  let extra_mode = ExtraMode::from_env();
  let home_env = env::var("HOME").unwrap_or_default();

  // Never touch a real home: the runs must use a substituted HOME.
  if home_env.is_empty() || !documents.starts_with(&home_env) {
    write_result(
      &result_file,
      &json!({
        "pass": false,
        "abort": "documentDir is outside $HOME, nothing was run",
        "HOME": home_env,
        "documentDir": documents,
      }),
    );
    std::process::exit(3);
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

fn start_watchdog(result_file: PathBuf) {
  thread::spawn(move || {
    thread::sleep(WATCHDOG);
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
