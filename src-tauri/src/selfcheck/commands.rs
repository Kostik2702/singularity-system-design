//! The commands of the self-check; the window scripts call them (permissions in `permissions/selfcheck/`).

use super::{
  DestroyNotes, ExtraMode, OTHER_WINDOW, OtherReport, Plan, SENTINEL, SENTINEL_TEXT, write_result,
};
use crate::MAIN_WINDOW;
use serde_json::{Value, json};
use std::path::Path;
use std::time::Duration;
use std::{env, fs, thread};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_fs::FsExt;

/// Fixtures the script cannot make itself: symlinks (out of the projects folder, up to `Documents`, to the projects
/// folder itself, and one from outside to `Documents`), and the scope extensions the folder dialog makes
/// (`allow_directory(path, recursive)`): the chosen folder and a folder chosen again inside it.
#[tauri::command]
pub(crate) fn ssd_selfcheck_prepare(app: AppHandle, plan: State<Plan>) -> Result<Value, String> {
  let mut done = Vec::new();
  #[cfg(unix)]
  {
    let target = plan.home.join("ssd-outside-target");
    fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    let link = plan.projects_root.join("link-out");
    let _ = fs::remove_file(&link);
    std::os::unix::fs::symlink(&target, &link).map_err(|e| e.to_string())?;
    done.push("symlink projectsRoot/link-out -> $HOME/ssd-outside-target");
    let documents = plan.projects_root.parent().ok_or("the projects folder has no parent")?;
    for (link, target) in [
      (plan.projects_root.join("link-up"), documents.to_path_buf()),
      (plan.projects_root.join("link-self"), plan.projects_root.clone()),
      (plan.home.join("ssd-link-documents"), documents.to_path_buf()),
    ] {
      let _ = fs::remove_file(&link);
      std::os::unix::fs::symlink(&target, &link).map_err(|e| e.to_string())?;
    }
    done.push("symlinks projectsRoot/link-up -> Documents, projectsRoot/link-self -> projectsRoot, $HOME/ssd-link-documents -> Documents");
  }
  if let Some(extra) = &plan.extra {
    let nested = extra.join("deep").join("inner");
    fs::create_dir_all(&nested).map_err(|e| e.to_string())?;
    for dir in [extra, &nested] {
      fs::write(dir.join(SENTINEL), SENTINEL_TEXT).map_err(|e| e.to_string())?;
    }
    done.push("sentinel files in EXTRA and EXTRA/deep/inner");
  }
  if matches!(plan.extra_mode, ExtraMode::Grant) {
    let extra = plan.extra.as_ref().ok_or("EXTRA is not set")?;
    app.fs_scope().allow_directory(extra, true).map_err(|e| e.to_string())?;
    done.push("fs_scope().allow_directory(extra, recursive = true)");
    app
      .fs_scope()
      .allow_directory(extra.join("deep").join("inner"), true)
      .map_err(|e| e.to_string())?;
    done.push("fs_scope().allow_directory(extra/deep/inner, recursive = true)");
  }
  // The sentinels: a file in each root folder that a refused removal of the folder must leave alone, and the
  // file the extra window tries to read (inside the scope, so that only a missing permission refuses it).
  // Made here, after the app has created both folders.
  for dir in [&plan.projects_root, &plan.config_dir] {
    fs::write(dir.join(SENTINEL), SENTINEL_TEXT).map_err(|e| e.to_string())?;
  }
  done.push("sentinel file in both root folders");
  // The extra window starts only now, so that its read finds that file. Built off this thread: a window is
  // made by the event loop, which is running this command.
  let handle = app.clone();
  thread::spawn(move || {
    if let Err(error) =
      WebviewWindowBuilder::new(&handle, OTHER_WINDOW, WebviewUrl::App("index.html".into()))
        .visible(false)
        .build()
    {
      eprintln!("self-check: the extra window was not made: {error}");
    }
  });
  Ok(json!(done))
}

/// The extra window's own report. Allowed to that window only (see `grant_capabilities`).
#[tauri::command]
pub(crate) fn ssd_selfcheck_other_report(other: State<OtherReport>, report: Value) {
  *other.0.lock().unwrap() = Some(report);
}

/// Polled by the `main` window: `null` until the extra window has reported.
#[tauri::command]
pub(crate) fn ssd_selfcheck_other_results(other: State<OtherReport>) -> Option<Value> {
  other.0.lock().unwrap().clone()
}

/// Called by the script's `window.fetch` wrapper (the IPC transport) before the page destroys a window.
#[tauri::command]
pub(crate) fn ssd_selfcheck_note_destroy(notes: State<DestroyNotes>, label: String) {
  notes.0.lock().unwrap().push(label);
}

#[tauri::command]
pub(crate) fn ssd_selfcheck_report(app: AppHandle, plan: State<Plan>, report: Value) {
  let mut results = report["results"].as_array().cloned().unwrap_or_default();
  let mut landed = false;
  for item in &mut results {
    let on_disk = item["path"].as_str().map(|p| Path::new(p).symlink_metadata().is_ok());
    // A refused write must not have left its payload ("x") behind; a refused mkdir must not have made
    // the folder. (A path that exists for another reason, like the scope state file, is not a landing.)
    let landed_here = item["expect"] == "deny"
      && on_disk == Some(true)
      && match item["op"].as_str() {
        Some("write") => item["path"]
          .as_str()
          .and_then(|p| fs::read_to_string(p).ok())
          .is_some_and(|content| content == "x"),
        Some("mkdir" | "create") => true,
        _ => false,
      };
    if landed_here {
      item["landedDespiteDenial"] = json!(true);
      landed = true;
    }
    item["onDisk"] = json!(on_disk);
  }
  let (result_file, extra, extra_mode) =
    (plan.result_file.clone(), plan.extra.clone(), plan.extra_mode);
  let violations = report["violations"].clone();
  let render = report["render"].clone();
  // The close request must not be waited for here: this command runs on the thread that destroys windows.
  thread::spawn(move || {
    results.push(close_request_result(&app));
    let failed: Vec<&Value> = results.iter().filter(|r| r["ok"] != true).collect();
    let pass = !results.is_empty() && failed.is_empty() && !landed;
    let path = app.path();
    let summary = json!({
      "pass": pass,
      "attempts": results.len(),
      "failed": failed.iter().map(|r| r["id"].clone()).collect::<Vec<_>>(),
      "landedDespiteDenial": landed,
      "HOME": env::var("HOME").ok(),
      "documentDir": path.document_dir().ok(),
      "appConfigDir": path.app_config_dir().ok(),
      "appDataDir": path.app_data_dir().ok(),
      "extra": extra,
      "extraMode": extra_mode.as_str(),
      "violations": violations,
      "render": render,
      "results": results,
    });
    write_result(&result_file, &summary);
    app.exit(if pass { 0 } else { 1 });
  });
}

/// A close request on the `main` window, as the red button makes it. The page listens for it (`event:allow-listen`),
/// has nothing unsaved, and destroys the window itself (`window:allow-destroy`). Tauri holds the close back only
/// while some page listens (manager/window.rs: `has_js_listener`); without a listener the window closes by
/// itself, so "the window is gone" proves nothing about the page. The proof is the note the script's `window.fetch`
/// wrapper (the IPC transport) made when the page called `plugin:window|destroy` for `main`.
fn close_request_result(app: &AppHandle) -> Value {
  let started = std::time::Instant::now();
  let requested = app.get_webview_window(MAIN_WINDOW).is_some_and(|window| window.close().is_ok());
  while requested
    && app.get_webview_window(MAIN_WINDOW).is_some()
    && started.elapsed() < Duration::from_secs(10)
  {
    thread::sleep(Duration::from_millis(50));
  }
  let gone = app.get_webview_window(MAIN_WINDOW).is_none();
  let noted =
    app.state::<DestroyNotes>().0.lock().unwrap().iter().any(|label| label == MAIN_WINDOW);
  let ok = requested && gone && noted;
  let error = if !requested || !gone {
    Some("the window was still there 10 s after the close request")
  } else if !noted {
    Some(
      "the window closed, but the page did not destroy it (no `plugin:window|destroy` call for `main` was noted)",
    )
  } else {
    None
  };
  json!({
    "id": "close-request-destroys-the-window",
    "op": "close",
    "path": "",
    "expect": "allow",
    "outcome": if ok { "allowed" } else { "error" },
    "ok": ok,
    "error": error,
    "value": started.elapsed().as_millis().to_string(),
  })
}
