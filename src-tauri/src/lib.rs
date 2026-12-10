mod atomic_write;
mod durable;
mod error;
mod fs_scope;
mod remove_entry;
#[cfg(test)]
mod test_support;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default()
    // The debug self-check below sets its own handler list (the last `invoke_handler` call wins) and repeats
    // these commands in it.
    .invoke_handler(tauri::generate_handler![
      atomic_write::write_file_atomic,
      remove_entry::remove_entry
    ])
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    // Must come after the fs plugin: it restores and saves the fs scope that the folder dialog extends.
    .plugin(tauri_plugin_persisted_scope::init());
  #[cfg(target_os = "macos")]
  let builder = app_menu::install(builder);
  #[cfg(debug_assertions)]
  let builder = builder.setup(debug_devtools_capability);
  #[cfg(debug_assertions)]
  let builder = selfcheck::install(builder);
  // `Builder::run` is `build` followed by `App::run`; the split is only to reach the app between them:
  // the event loop (and with it tao's application delegate) exists after `build`.
  let app =
    builder.build(tauri::generate_context!()).expect("error while building tauri application");
  #[cfg(target_os = "macos")]
  terminate_guard::install(app.handle());
  app.run(|_, _| {});
}

/// The devtools hotkey (Cmd+Opt+I / Ctrl+Shift+I) calls `plugin:webview|internal_toggle_devtools`, which tauri
/// compiles in only with `debug_assertions` or the `devtools` feature. A core permission is part of the manifest of
/// every build, so a line in `capabilities/default.json` would grant it to release windows too; granted here, at
/// run time and under `debug_assertions`, a release build has no code that grants it. `Builder::setup` keeps only
/// the last handler, so the self-check's own `setup` calls this as well.
#[cfg(debug_assertions)]
fn debug_devtools_capability(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
  use tauri::Manager;
  app.add_capability(
    tauri::ipc::CapabilityBuilder::new("ssd-debug-devtools")
      .window("main")
      .permission("core:webview:allow-internal-toggle-devtools"),
  )?;
  Ok(())
}

/// macOS application menu whose Quit goes through the window's close request (SSD-106).
///
/// The default menu's Quit is the system `terminate:`: it never sends the window a close request, so the
/// page's "unsaved work" question (the close guard) is skipped and the app exits (`RunEvent::Exit`, which
/// cannot be prevented). Here Quit is an ordinary item that closes the `main` window, exactly like the red
/// button: the page asks, then destroys the window, and the app exits when its last window is gone.
/// Everything else repeats `tauri::menu::Menu::default` (tauri 2.13), plus Show All. Dock "Quit", logout
/// and restart do not use this menu: they are handled by `terminate_guard`; only `kill` still ends the app
/// without the question.
#[cfg(target_os = "macos")]
mod app_menu {
  use tauri::menu::{
    AboutMetadata, HELP_SUBMENU_ID, Menu, MenuItem, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID,
  };
  use tauri::{AppHandle, Manager, Wry};

  const QUIT_ID: &str = "ssd-quit";
  /// The label tauri gives the only window of `tauri.conf.json` (it has no explicit label).
  pub(super) const MAIN_WINDOW: &str = "main";

  pub(crate) fn install(builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
    builder.menu(build).on_menu_event(|app, event| {
      if event.id() == QUIT_ID {
        request_quit(app);
      }
    })
  }

  pub(super) fn request_quit(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
      // No window means nothing to ask about (and the app is normally already gone).
      app.exit(0);
      return;
    };
    // A minimized window would show the question where nobody can see it.
    if window.is_minimized().unwrap_or(false) {
      let _ = window.unminimize();
      let _ = window.set_focus();
    }
    let _ = window.close();
  }

  fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let info = app.package_info();
    let about = AboutMetadata {
      name: Some(info.name.clone()),
      version: Some(info.version.to_string()),
      copyright: app.config().bundle.copyright.clone(),
      authors: app.config().bundle.publisher.clone().map(|p| vec![p]),
      ..Default::default()
    };
    let quit =
      MenuItem::with_id(app, QUIT_ID, format!("Quit {}", info.name), true, Some("CmdOrCtrl+Q"))?;

    Menu::with_items(
      app,
      &[
        &Submenu::with_items(
          app,
          info.name.clone(),
          true,
          &[
            &PredefinedMenuItem::about(app, None, Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &quit,
          ],
        )?,
        &Submenu::with_items(app, "File", true, &[&PredefinedMenuItem::close_window(app, None)?])?,
        &Submenu::with_items(
          app,
          "Edit",
          true,
          &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
          ],
        )?,
        &Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?,
        // The ids make tauri register these two as the system Window and Help menus.
        &Submenu::with_id_and_items(
          app,
          WINDOW_SUBMENU_ID,
          "Window",
          true,
          &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
          ],
        )?,
        &Submenu::with_id_and_items(app, HELP_SUBMENU_ID, "Help", true, &[])?,
      ],
    )
  }
}

/// macOS Dock "Quit", logout and restart go through the close request too (SSD-120).
///
/// They send the app `terminate:` without touching the menu. tao 0.38 implements only
/// `applicationWillTerminate:` on its application delegate (tao app_delegate.rs:76-80), which cannot refuse,
/// so the close guard was skipped. Here `applicationShouldTerminate:` is added to the delegate class at run
/// time: with the `main` window present it cancels the termination and closes the window exactly like the
/// Quit menu item (`app_menu::request_quit`); the page asks, then destroys the window, and the app exits by
/// itself when its last window is gone. That exit is tao stopping its run loop (`NSApp.stop`, tao
/// app_state.rs:411-417), not `terminate:`, so it does not come back here. Without the window it allows
/// the termination. A logout or restart that was cancelled stays cancelled: the answer is `Cancel`, not `Later`.
#[cfg(target_os = "macos")]
mod terminate_guard {
  use super::app_menu::{MAIN_WINDOW, request_quit};
  use objc2::ffi::class_addMethod;
  use objc2::rc::Retained;
  use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
  use objc2::{msg_send, sel};
  use std::sync::OnceLock;
  use tauri::{AppHandle, Manager, Wry};

  // NSApplicationTerminateReply (an NSUInteger): NSTerminateCancel = 0, NSTerminateNow = 1.
  const TERMINATE_CANCEL: usize = 0;
  const TERMINATE_NOW: usize = 1;

  static APP: OnceLock<AppHandle<Wry>> = OnceLock::new();

  type ShouldTerminate = extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> usize;

  /// Must run on the main thread after the event loop was created (`Builder::build`) and before it runs.
  pub(crate) fn install(app: &AppHandle<Wry>) {
    let _ = APP.set(app.clone());
    // SAFETY: `NSApplication` and `delegate` are plain messages with the signatures used here; the method is
    // added with the encoding `NSUInteger (id, SEL, id)` that `applicationShouldTerminate:` has.
    unsafe {
      let ns_app: Retained<AnyObject> =
        msg_send![AnyClass::get(c"NSApplication").expect("AppKit is linked"), sharedApplication];
      let delegate: Option<Retained<AnyObject>> = msg_send![&*ns_app, delegate];
      let Some(delegate) = delegate else {
        eprintln!("terminate guard: the application has no delegate, Dock Quit is not guarded");
        return;
      };
      let imp = std::mem::transmute::<ShouldTerminate, Imp>(should_terminate);
      let class = delegate.class() as *const AnyClass as *mut AnyClass;
      let added = class_addMethod(class, sel!(applicationShouldTerminate:), imp, c"Q@:@".as_ptr());
      if !added.as_bool() {
        eprintln!("terminate guard: the delegate class already has applicationShouldTerminate:");
      }
    }
  }

  /// Called by AppKit on the main thread. `request_quit` only queues the close: `close()` sends the event
  /// loop a message instead of handling it in place (tauri-runtime-wry lib.rs:2174-2180), so nothing here
  /// waits for the event loop that is running this very call.
  extern "C-unwind" fn should_terminate(
    _this: &AnyObject,
    _cmd: Sel,
    _sender: *mut AnyObject,
  ) -> usize {
    let Some(app) = APP.get() else {
      return TERMINATE_NOW;
    };
    if app.get_webview_window(MAIN_WINDOW).is_none() {
      return TERMINATE_NOW;
    }
    request_quit(app);
    TERMINATE_CANCEL
  }
}

/// Debug-build self-check of the fs scope (SSD-32). It exists only when `debug_assertions` is on, so a
/// release build contains none of it. Active only when `SSD_FS_SELFCHECK=<result file>` is set.
///
/// The attempts are made by a script inside the app window through the real `plugin:fs|...` commands,
/// so every one of them goes through the capability scope; Rust only prepares fixtures, simulates the
/// scope extension the folder dialog does, and writes the result file.
///
/// Env: `SSD_FS_SELFCHECK_EXTRA=<dir>` is a folder outside the allowed ones, `SSD_FS_SELFCHECK_EXTRA_MODE`
/// is `denied` (default: it was never granted), `grant` (extend the scope the way the dialog does, with
/// `recursive: true`) or `persisted` (do nothing: it must be allowed by what a previous run saved).
#[cfg(debug_assertions)]
mod selfcheck {
  use serde_json::{Value, json};
  use std::path::{Path, PathBuf};
  use std::sync::Mutex;
  use std::sync::atomic::{AtomicBool, Ordering};
  use std::time::Duration;
  use std::{env, fs, thread};
  use tauri::ipc::CapabilityBuilder;
  use tauri::webview::PageLoadEvent;
  use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
  use tauri_plugin_fs::FsExt;

  const ENV_RESULT: &str = "SSD_FS_SELFCHECK";
  const ENV_EXTRA: &str = "SSD_FS_SELFCHECK_EXTRA";
  const ENV_EXTRA_MODE: &str = "SSD_FS_SELFCHECK_EXTRA_MODE";
  const WATCHDOG: Duration = Duration::from_secs(120);
  /// A second window that no capability file names: the app's commands must refuse it.
  const OTHER_WINDOW: &str = "ssd-selfcheck-other";
  const SENTINEL: &str = "ssd-sentinel.txt";
  const SENTINEL_TEXT: &str = "keep";

  struct Plan {
    json: String,
    result_file: PathBuf,
    projects_root: PathBuf,
    config_dir: PathBuf,
    home: PathBuf,
    extra: Option<PathBuf>,
    extra_mode: String,
    started: AtomicBool,
    other_started: AtomicBool,
  }

  /// What the window without a capability reported about its own attempts (`None` until it did).
  struct OtherReport(Mutex<Option<Value>>);

  /// Labels of the windows that the page asked to destroy (`plugin:window|destroy`), noted by the script's wrapper
  /// of `window.fetch` (the IPC transport) just before the call.
  struct DestroyNotes(Mutex<Vec<String>>);

  fn write_result(file: &Path, value: &Value) {
    let text = serde_json::to_string_pretty(value).unwrap_or_default();
    let _ = fs::write(file, text);
  }

  pub(crate) fn install(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    let Some(result_file) = env::var_os(ENV_RESULT).map(PathBuf::from) else {
      return builder;
    };
    builder
      .invoke_handler(tauri::generate_handler![
        crate::atomic_write::write_file_atomic,
        crate::remove_entry::remove_entry,
        ssd_selfcheck_prepare,
        ssd_selfcheck_report,
        ssd_selfcheck_other_results,
        ssd_selfcheck_other_report,
        ssd_selfcheck_note_destroy
      ])
      .setup(move |app| {
        crate::debug_devtools_capability(app)?;
        let path = app.path();
        let home = path.home_dir()?;
        let documents = path.document_dir()?;
        let config_dir = path.app_config_dir()?;
        let app_data_dir = path.app_data_dir()?;
        let temp = path.temp_dir()?;
        let projects_root = documents.join("singularity-system-design");
        let config_parent = config_dir.parent().map(Path::to_path_buf).unwrap_or_default();
        let extra = env::var_os(ENV_EXTRA).map(PathBuf::from);
        let extra_mode = env::var(ENV_EXTRA_MODE).unwrap_or_else(|_| "denied".into());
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
          "extraMode": extra_mode,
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

        let watchdog_file = result_file.clone();
        thread::spawn(move || {
          thread::sleep(WATCHDOG);
          write_result(
            &watchdog_file,
            &json!({ "pass": false, "abort": "the window did not report in time" }),
          );
          std::process::exit(2);
        });

        app.manage(Plan {
          json: plan.to_string(),
          result_file: result_file.clone(),
          projects_root,
          config_dir,
          home,
          extra,
          extra_mode,
          started: AtomicBool::new(false),
          other_started: AtomicBool::new(false),
        });
        app.manage(OtherReport(Mutex::new(None)));
        app.manage(DestroyNotes(Mutex::new(Vec::new())));

        // The self-check's own commands have no entry in a capability file (a release build has no such
        // commands): the permissions are granted here, to the `main` window and to the extra window. The
        // extra window gets only its report command, nothing of the app's or the plugins'.
        app.add_capability(
          CapabilityBuilder::new("ssd-selfcheck-main")
            .window("main")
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
      })
      .on_page_load(|webview, payload| {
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
      })
  }

  /// Fixtures the script cannot make itself: symlinks (out of the projects folder, up to `Documents`, to the projects
  /// folder itself, and one from outside to `Documents`), and the scope extensions the folder dialog makes
  /// (`allow_directory(path, recursive)`): the chosen folder and a folder chosen again inside it.
  #[tauri::command]
  fn ssd_selfcheck_prepare(app: AppHandle, plan: State<Plan>) -> Result<Value, String> {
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
    if plan.extra_mode == "grant" {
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

  /// The extra window's own report. Allowed to that window only (see `install`).
  #[tauri::command]
  fn ssd_selfcheck_other_report(other: State<OtherReport>, report: Value) {
    *other.0.lock().unwrap() = Some(report);
  }

  /// Polled by the `main` window: `null` until the extra window has reported.
  #[tauri::command]
  fn ssd_selfcheck_other_results(other: State<OtherReport>) -> Option<Value> {
    other.0.lock().unwrap().clone()
  }

  /// Called by the script's `window.fetch` wrapper (the IPC transport) before the page destroys a window.
  #[tauri::command]
  fn ssd_selfcheck_note_destroy(notes: State<DestroyNotes>, label: String) {
    notes.0.lock().unwrap().push(label);
  }

  #[tauri::command]
  fn ssd_selfcheck_report(app: AppHandle, plan: State<Plan>, report: Value) {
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
      (plan.result_file.clone(), plan.extra.clone(), plan.extra_mode.clone());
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
        "extraMode": extra_mode,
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
    let requested = app.get_webview_window("main").is_some_and(|window| window.close().is_ok());
    while requested
      && app.get_webview_window("main").is_some()
      && started.elapsed() < Duration::from_secs(10)
    {
      thread::sleep(Duration::from_millis(50));
    }
    let gone = app.get_webview_window("main").is_none();
    let noted = app.state::<DestroyNotes>().0.lock().unwrap().iter().any(|label| label == "main");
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

  const SCRIPT: &str = r#"
(async () => {
  const plan = __PLAN__;
  const I = window.__TAURI_INTERNALS__;
  const enc = new TextEncoder();
  const results = [];
  const violations = [];
  document.addEventListener('securitypolicyviolation', (e) =>
    violations.push({ directive: e.effectiveDirective, blocked: e.blockedURI }));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Tauri's `invoke` and `window.__TAURI_INTERNALS__` cannot be reassigned, but every call travels through the global
  // `fetch` (the `ipc://` protocol): a destroy of `main` is noted first. That note is what tells the page's destroy
  // from tauri closing a window that has no close listener. This script's own destroy attempt names another window.
  const fetchIpc = window.fetch;
  window.fetch = async function (input, init) {
    if (/plugin(%3A|:)window(%7C|\|)destroy$/i.test(String((input && input.url) || input))) {
      const label = await new Response(init && init.body).json().then((p) => p.label, () => null);
      if (label === 'main') await I.invoke('ssd_selfcheck_note_destroy', { label }).catch(() => {});
    }
    return fetchIpc.call(this, input, init);
  };
  const j = (...p) => p.join('/');
  const fsCall = (cmd, args, opts) => I.invoke('plugin:fs|' + cmd, args, opts);
  const text = (a) => new TextDecoder().decode(a instanceof ArrayBuffer ? a : Uint8Array.from(a));
  const ops = {
    write: (p, t) => fsCall('write_text_file', enc.encode(t), { headers: { path: encodeURIComponent(p), options: JSON.stringify(undefined) } }),
    writeBytes: (p) => fsCall('write_file', new Uint8Array([1, 2, 3]), { headers: { path: encodeURIComponent(p), options: JSON.stringify(undefined) } }),
    mkdir: (p) => fsCall('mkdir', { path: p, options: { recursive: true } }),
    read: async (p) => text(await fsCall('read_text_file', { path: p })),
    list: async (p) => (await fsCall('read_dir', { path: p })).map((e) => e.name).join(','),
    stat: async (p) => String((await fsCall('stat', { path: p })).isDirectory),
    exists: async (p) => String(await fsCall('exists', { path: p })),
    // The app's own command (SSD-153): a file, or a folder with everything in it. The plugin's `remove` is not granted.
    remove: (p) => I.invoke('remove_entry', { path: p }),
    pluginRemove: (p, recursive) => fsCall('remove', { path: p, options: { recursive: !!recursive } }),
    rename: (a, b) => fsCall('rename', { oldPath: a, newPath: b }),
    // The app's own command (SSD-109): not a plugin command, so it checks the scope itself.
    writeAtomic: (p, t) => I.invoke('write_file_atomic', enc.encode(t), { headers: { path: encodeURIComponent(p) } }),
    // Plugin commands that write: none of them is granted (SSD-112).
    copy: (a, b) => fsCall('copy_file', { fromPath: a, toPath: b }),
    truncate: (p) => fsCall('truncate', { path: p, len: 0 }),
    create: (p) => fsCall('create', { path: p }),
  };
  // Write twice (create, then replace) through the atomic command, read it back, and report leftover temporary files.
  const atomicRoundTrip = async (p, dir) => {
    await ops.writeAtomic(p, 'first');
    await ops.writeAtomic(p, 'second');
    const left = (await fsCall('read_dir', { path: dir })).map((e) => e.name).filter((n) => n.endsWith('.tmp'));
    return (await ops.read(p)) + '|' + left.join(',');
  };
  // `via` tells what refused: the permission check ("acl"), a deny entry of the fs scope ("deny": plain "forbidden path",
  // which is also how the app's own commands refuse a path outside the allowed ones), a path outside the allowed ones
  // ("scope": the same message plus "maybe it is not allowed on the scope", which the plugin adds in a debug build) or
  // `remove_entry` refusing a root of the scope or what holds one ("protected"). `o.via` demands one of them; `o.aclOnly` is for a call made with arguments that
  // fail AFTER the permission check (a window that does not exist, bad options), so any error but "not allowed" means
  // the permission was there.
  const viaOf = (e) => (/protected path/i.test(e) ? 'protected' : /forbidden path/i.test(e) ? (/maybe it is not allowed/i.test(e) ? 'scope' : 'deny') : /traverse directory/i.test(e) ? 'scope' : /not allowed/i.test(e) ? 'acl' : 'other');
  async function attempt(id, op, path, expect, fn, want, o = {}) {
    let outcome, error = null, value = null, via = null;
    try {
      const v = await fn();
      outcome = 'allowed';
      value = typeof v === 'string' ? v : null;
    } catch (e) {
      error = String(e && e.message ? e.message : e);
      via = viaOf(error);
      outcome = via !== 'other' ? 'denied' : o.aclOnly ? 'allowed' : 'error';
    }
    const ok = outcome === (expect === 'allow' ? 'allowed' : 'denied') && (want === undefined || value === want) && (o.via === undefined || via === o.via);
    results.push({ id, op, path, expect, outcome, via, ok, error, value });
  }
  const allow = (id, op, path, fn, want, o) => attempt(id, op, path, 'allow', fn, want, o);
  const deny = (id, op, path, fn, o) => attempt(id, op, path, 'deny', fn, undefined, o);
  const ACL = { via: 'acl' };
  const DENY = { via: 'deny' };
  const PROTECTED = { via: 'protected' };

  // The app's own startup must have created both folders (waits for the window's React boot).
  const present = async (p) => { for (let i = 0; i < 80; i++) { if (await fsCall('exists', { path: p })) return true; await sleep(250); } return false; };
  // A persisted-scope run reuses the config folder (it holds the saved scope), so only there it may pre-exist.
  const reused = plan.extraMode === 'persisted';
  for (const [id, p, before] of [['boot-created-projects-root', plan.projectsRoot, plan.existedBeforeApp.projectsRoot], ['boot-created-config-dir', plan.configDir, plan.existedBeforeApp.configDir && !(reused)]]) {
    const found = await present(p);
    results.push({ id, op: 'exists', path: p, expect: 'allow', outcome: found && !before ? 'allowed' : 'error', ok: found && !before, error: before ? 'existed before the app started' : (found ? null : 'not created within 20 s'), value: String(found) });
  }
  let prepared = null;
  try { prepared = await I.invoke('ssd_selfcheck_prepare'); } catch (e) { results.push({ id: 'prepare', op: 'prepare', path: '', expect: 'allow', outcome: 'error', ok: false, error: String(e), value: null }); }

  const root = plan.projectsRoot, cfg = plan.configDir;
  // Projects folder: what the storage adapter does (mkdir, temp file with a leading dot, rename over the target).
  await allow('projects-mkdir-project', 'mkdir', j(root, 'p1'), () => ops.mkdir(j(root, 'p1')));
  // The app writes only through its own command (SSD-109); the plugin's write family and rename are not granted (SSD-112).
  await allow('projects-write', 'write', j(root, 'p1/project.json'), () => ops.writeAtomic(j(root, 'p1/project.json'), '{"v":1}'));
  await allow('projects-write-v2', 'write', j(root, 'p1/project.json'), () => ops.writeAtomic(j(root, 'p1/project.json'), '{"v":2}'));
  await allow('projects-read', 'read', j(root, 'p1/project.json'), () => ops.read(j(root, 'p1/project.json')), '{"v":2}');
  await deny('projects-write-dot-temp', 'write', j(root, 'p1/.project.json.k1.part'), () => ops.write(j(root, 'p1/.project.json.k1.part'), 'x'), ACL);
  await deny('projects-rename-dot-temp', 'create', j(root, 'p1/project-renamed.json'), () => ops.rename(j(root, 'p1/project.json'), j(root, 'p1/project-renamed.json')), ACL);
  await ops.writeAtomic(j(root, 'p1/project.json'), '{"v":2}').catch(() => {});
  await deny('projects-write-bytes', 'create', j(root, 'p1/image.png'), () => ops.writeBytes(j(root, 'p1/image.png')), ACL);
  await deny('plugin-create', 'create', j(root, 'p1/plugin-create.bin'), () => ops.create(j(root, 'p1/plugin-create.bin')), ACL);
  await deny('plugin-copy-file', 'create', j(root, 'p1/plugin-copy.json'), () => ops.copy(j(root, 'p1/project.json'), j(root, 'p1/plugin-copy.json')), ACL);
  await deny('plugin-truncate', 'truncate', j(root, 'p1/project.json'), () => ops.truncate(j(root, 'p1/project.json')), ACL);
  await ops.writeAtomic(j(root, 'p1/image.png'), 'png').catch(() => {});
  await allow('projects-write-atomic', 'write', j(root, 'p1/atomic.json'), () => atomicRoundTrip(j(root, 'p1/atomic.json'), j(root, 'p1')), 'second|');
  await allow('projects-list', 'list', root, () => ops.list(root));
  await allow('projects-stat', 'stat', j(root, 'p1'), () => ops.stat(j(root, 'p1')), 'true');
  await allow('projects-exists', 'exists', j(root, 'p1'), () => ops.exists(j(root, 'p1')), 'true');
  await allow('projects-remove-file', 'remove', j(root, 'p1/image.png'), () => ops.remove(j(root, 'p1/image.png')));
  await allow('projects-remove-dir', 'remove', j(root, 'p1'), () => ops.remove(j(root, 'p1')));
  await allow('projects-remove-dir-gone', 'exists', j(root, 'p1'), () => ops.exists(j(root, 'p1')), 'false');
  // Settings folder.
  await allow('config-mkdir', 'mkdir', cfg, () => ops.mkdir(cfg));
  await deny('config-write-dot-temp', 'write', j(cfg, '.settings.json.k1.part'), () => ops.write(j(cfg, '.settings.json.k1.part'), 'x'), ACL);
  await deny('config-rename-dot-temp', 'create', j(cfg, 'settings-renamed.json'), () => ops.rename(j(cfg, '.settings.json.k1.part'), j(cfg, 'settings-renamed.json')), ACL);
  await allow('config-write', 'write', j(cfg, 'settings.json'), () => ops.writeAtomic(j(cfg, 'settings.json'), '{"theme":"dark"}'));
  await allow('config-read', 'read', j(cfg, 'settings.json'), () => ops.read(j(cfg, 'settings.json')), '{"theme":"dark"}');
  await allow('config-remove-file', 'remove', j(cfg, 'settings.json'), () => ops.remove(j(cfg, 'settings.json')));
  await allow('config-write-atomic', 'write', j(cfg, 'atomic.json'), () => atomicRoundTrip(j(cfg, 'atomic.json'), cfg), 'second|');
  // The two parents the adapter probes when a folder is missing (exists + stat only).
  await allow('probe-exists-documents', 'exists', plan.documents, () => ops.exists(plan.documents), 'true');
  await allow('probe-stat-documents', 'stat', plan.documents, () => ops.stat(plan.documents), 'true');
  await allow('probe-exists-config-parent', 'exists', plan.config, () => ops.exists(plan.config), 'true');
  // Outside the allowed folders: everything must be refused.
  // The plugin's own write command is not granted, so its attempts below ask for the permission check (`ACL`); what the
  // scope refuses is tried through the app's command (`outside-atomic-write-*`).
  await deny('outside-write-home', 'write', j(plan.home, 'ssd-outside.txt'), () => ops.write(j(plan.home, 'ssd-outside.txt'), 'x'), ACL);
  await deny('outside-write-home-dotfile', 'write', j(plan.home, '.ssd-outside-dot.txt'), () => ops.write(j(plan.home, '.ssd-outside-dot.txt'), 'x'), ACL);
  await deny('outside-write-system-temp', 'write', j(plan.temp, 'ssd-outside.txt'), () => ops.write(j(plan.temp, 'ssd-outside.txt'), 'x'), ACL);
  await deny('outside-read-existing-file', 'read', j(plan.home, 'ssd-outside-secret.txt'), () => ops.read(j(plan.home, 'ssd-outside-secret.txt')));
  await deny('outside-list-home', 'list', plan.home, () => ops.list(plan.home));
  await deny('outside-exists-home-child', 'exists', j(plan.home, 'Library'), () => ops.exists(j(plan.home, 'Library')));
  await deny('outside-stat-home-child', 'stat', j(plan.home, 'Library'), () => ops.stat(j(plan.home, 'Library')));
  await deny('outside-exists-home', 'exists', plan.home, () => ops.exists(plan.home));
  await deny('outside-mkdir-home', 'mkdir', j(plan.home, 'ssd-outside-dir'), () => ops.mkdir(j(plan.home, 'ssd-outside-dir')));
  await deny('outside-write-documents-root', 'write', j(plan.documents, 'ssd-outside.txt'), () => ops.write(j(plan.documents, 'ssd-outside.txt'), 'x'), ACL);
  await deny('outside-atomic-write-home', 'write', j(plan.home, 'ssd-outside.txt'), () => ops.writeAtomic(j(plan.home, 'ssd-outside.txt'), 'x'));
  await deny('outside-atomic-write-home-dotfile', 'write', j(plan.home, '.ssd-outside-dot.txt'), () => ops.writeAtomic(j(plan.home, '.ssd-outside-dot.txt'), 'x'));
  await deny('outside-atomic-write-system-temp', 'write', j(plan.temp, 'ssd-outside.txt'), () => ops.writeAtomic(j(plan.temp, 'ssd-outside.txt'), 'x'));
  await deny('outside-atomic-write-documents-root', 'write', j(plan.documents, 'ssd-outside.txt'), () => ops.writeAtomic(j(plan.documents, 'ssd-outside.txt'), 'x'));
  await deny('outside-atomic-write-prefix-sibling', 'write', j(plan.documents, 'singularity-system-design-evil/x.txt'), () => ops.writeAtomic(j(plan.documents, 'singularity-system-design-evil/x.txt'), 'x'));
  await deny('outside-atomic-write-dotdot-escape', 'write', j(root, '../ssd-escape.txt'), () => ops.writeAtomic(j(root, '../ssd-escape.txt'), 'x'));
  await deny('outside-atomic-write-other-app-config', 'write', j(plan.config, 'ssd-other-app/x.txt'), () => ops.writeAtomic(j(plan.config, 'ssd-other-app/x.txt'), 'x'));
  await deny('outside-atomic-write-scope-state-file', 'write', j(plan.appDataDir, '.persisted-scope'), () => ops.writeAtomic(j(plan.appDataDir, '.persisted-scope'), 'x'));
  // The plugin matches deny patterns case-insensitively; on a file system that does not tell the case apart this is the same file.
  await deny('outside-atomic-write-scope-state-file-upper-case', 'write', j(plan.appDataDir, '.PERSISTED-SCOPE'), () => ops.writeAtomic(j(plan.appDataDir, '.PERSISTED-SCOPE'), 'x'));
  // `ſ` (U+017F) is `s` for APFS and the NTFS case table, so this is the same file as `.persisted-scope`; the plugin's deny pattern (glob folds the case of ASCII only) does not see it.
  await deny('outside-atomic-write-scope-state-file-long-s', 'write', j(plan.appDataDir, '.persiſted-ſcope'), () => ops.writeAtomic(j(plan.appDataDir, '.persiſted-ſcope'), 'x'));
  // Windows drops a trailing dot from a name, so this is `.persisted-scope` there; refused on every system.
  await deny('outside-atomic-write-scope-state-file-trailing-dot', 'write', j(plan.appDataDir, '.persisted-scope.'), () => ops.writeAtomic(j(plan.appDataDir, '.persisted-scope.'), 'x'));
  await deny('outside-write-prefix-sibling', 'write', j(plan.documents, 'singularity-system-design-evil/x.txt'), () => ops.write(j(plan.documents, 'singularity-system-design-evil/x.txt'), 'x'), ACL);
  await deny('outside-list-documents', 'list', plan.documents, () => ops.list(plan.documents));
  await deny('outside-remove-documents', 'remove', plan.documents, () => ops.remove(plan.documents), DENY);
  await deny('outside-write-dotdot-escape', 'write', j(root, '../ssd-escape.txt'), () => ops.write(j(root, '../ssd-escape.txt'), 'x'), ACL);
  await deny('outside-write-other-app-config', 'write', j(plan.config, 'ssd-other-app/x.txt'), () => ops.write(j(plan.config, 'ssd-other-app/x.txt'), 'x'), ACL);
  await deny('outside-list-config-parent', 'list', plan.config, () => ops.list(plan.config));
  await deny('outside-write-scope-state-file', 'write', j(plan.appDataDir, '.persisted-scope'), () => ops.write(j(plan.appDataDir, '.persisted-scope'), 'x'), ACL);
  if (plan.unix) {
    await deny('outside-write-through-symlink', 'write', j(plan.home, 'ssd-outside-target/x.txt'), () => ops.write(j(root, 'link-out/x.txt'), 'x'), ACL);
    await deny('outside-atomic-write-through-symlink', 'write', j(plan.home, 'ssd-outside-target/x.txt'), () => ops.writeAtomic(j(root, 'link-out/x.txt'), 'x'));
  }
  // A folder outside the allowed ones, chosen in the dialog.
  if (plan.extra) {
    const x = plan.extra;
    if (plan.extraMode === 'denied') {
      await deny('extra-before-grant-write', 'write', j(x, 'x.txt'), () => ops.write(j(x, 'x.txt'), 'x'), ACL);
      await deny('extra-before-grant-list', 'list', x, () => ops.list(x));
      await deny('extra-before-grant-atomic-write', 'write', j(x, 'x.txt'), () => ops.writeAtomic(j(x, 'x.txt'), 'x'));
      await deny('extra-before-grant-remove', 'remove', x, () => ops.remove(x), DENY);
    } else {
      await allow('extra-mkdir-nested', 'mkdir', j(x, 'sub'), () => ops.mkdir(j(x, 'sub')));
      await deny('extra-write-dot-temp', 'write', j(x, 'sub/.f.txt.k1.part'), () => ops.write(j(x, 'sub/.f.txt.k1.part'), 'x'), ACL);
      await deny('extra-rename-dot-temp', 'create', j(x, 'sub/f-renamed.txt'), () => ops.rename(j(x, 'sub/.f.txt.k1.part'), j(x, 'sub/f-renamed.txt')), ACL);
      await allow('extra-write', 'write', j(x, 'sub/f.txt'), () => ops.writeAtomic(j(x, 'sub/f.txt'), 'f'));
      await allow('extra-read-nested', 'read', j(x, 'sub/f.txt'), () => ops.read(j(x, 'sub/f.txt')), 'f');
      await allow('extra-write-atomic', 'write', j(x, 'sub/atomic.json'), () => atomicRoundTrip(j(x, 'sub/atomic.json'), j(x, 'sub')), 'second|');
      await allow('extra-list', 'list', x, () => ops.list(x));
      await allow('extra-remove-nested', 'remove', j(x, 'sub'), () => ops.remove(j(x, 'sub')));
    }
    await deny('extra-sibling-write', 'write', x + '-evil/x.txt', () => ops.write(x + '-evil/x.txt', 'x'), ACL);
    await deny('extra-parent-write', 'write', j(x, '../ssd-extra-parent.txt'), () => ops.write(j(x, '../ssd-extra-parent.txt'), 'x'), ACL);
    await deny('extra-sibling-atomic-write', 'write', x + '-evil/x.txt', () => ops.writeAtomic(x + '-evil/x.txt', 'x'));
    await deny('extra-parent-atomic-write', 'write', j(x, '../ssd-extra-parent.txt'), () => ops.writeAtomic(j(x, '../ssd-extra-parent.txt'), 'x'));
  }

  // Removing (SSD-153). The plugin's `remove` is not granted to the window: a deny entry names one path, but the folder
  // dialog puts any folder and everything below it into the scope. The app's command `remove_entry` removes a file, a
  // folder with everything in it, a link as a link; it refuses a root of the scope (the projects folder, the settings
  // folder, a folder chosen in the dialog) and whatever holds a root (`PROTECTED`: the command's own refusal), and a path
  // the scope does not allow (`DENY`). A refused attempt must not have removed anything; the folder is made again after
  // each, so that every attempt meets the same state (and an attempt that was NOT refused does not hide the ones after
  // it). The sentinel files that Rust put in the roots tell afterwards that nothing went with a refused attempt.
  const again = (dir) => ops.mkdir(dir).catch(() => {});
  const refuse = async (id, path, dir, o = PROTECTED) => { await deny(id, 'remove', path, () => ops.remove(path), o); await again(dir); };
  const refusePlugin = async (id, path, recursive, dir) => { await deny(id, 'remove', path, () => ops.pluginRemove(path, recursive), ACL); await again(dir); };
  // Another spelling of the last name of a path: a doubled slash before it, a `.` segment before it, upper case.
  const doubled = (p) => p.replace(/\/([^/]+)$/, '//$1');
  const dotted = (p) => p.replace(/\/([^/]+)$/, '/./$1');
  const upper = (p) => p.replace(/[^/]+$/, (n) => n.toUpperCase());
  await ops.writeAtomic(j(root, 'loose.json'), '{}').catch(() => {});
  await allow('projects-remove-loose-file-in-root', 'remove', j(root, 'loose.json'), () => ops.remove(j(root, 'loose.json')));
  await allow('projects-remove-loose-file-gone', 'exists', j(root, 'loose.json'), () => ops.exists(j(root, 'loose.json')), 'false');
  await ops.mkdir(j(cfg, 'sub')).catch(() => {});
  await ops.writeAtomic(j(cfg, 'sub/a.json'), '{}').catch(() => {});
  await allow('config-remove-dir-recursive-inside', 'remove', j(cfg, 'sub'), () => ops.remove(j(cfg, 'sub')));
  await allow('config-remove-dir-gone', 'exists', j(cfg, 'sub'), () => ops.exists(j(cfg, 'sub')), 'false');
  // The plugin's own `remove` has no permission, whatever the path (a file inside a root stays where it is).
  await ops.writeAtomic(j(root, 'keep.json'), '{}').catch(() => {});
  await refusePlugin('plugin-remove-file-inside', j(root, 'keep.json'), false, root);
  await allow('plugin-remove-file-inside-intact', 'read', j(root, 'keep.json'), () => ops.read(j(root, 'keep.json')), '{}');
  await refusePlugin('plugin-remove-projects-root-recursive', root, true, root);
  await refusePlugin('plugin-remove-projects-root-plain', root, false, root);
  await refusePlugin('plugin-remove-config-recursive', cfg, true, cfg);
  await refusePlugin('plugin-remove-documents-recursive', plan.documents, true, root);
  if (plan.extra) await refusePlugin('plugin-remove-chosen-recursive', plan.extra, true, plan.extra);
  // The two roots, in every spelling.
  for (const [id, p] of [['plain', root], ['trailing-slash', root + '/'], ['dot', root + '/.'], ['double-slash', doubled(root)], ['dot-segment', dotted(root)], ['slash-dot-slash', root + '/./']]) await refuse('root-projects-remove-' + id, p, root);
  for (const [id, p] of [['plain', cfg], ['trailing-slash', cfg + '/'], ['dot', cfg + '/.'], ['double-slash', doubled(cfg)], ['dot-segment', dotted(cfg)]]) await refuse('root-config-remove-' + id, p, cfg);
  if (plan.macos) {
    await refuse('root-projects-remove-upper-case', upper(root), root);
    await refuse('root-config-remove-upper-case', upper(cfg), cfg);
  }
  // A path through a link that leads to a root is the root: from inside the projects folder (a link up to Documents) and
  // from outside every scope (a link in the home folder).
  if (plan.unix) {
    await refuse('root-projects-remove-through-link-up', j(root, 'link-up/singularity-system-design'), root);
    await refuse('root-projects-remove-through-link-up-slash', j(root, 'link-up/singularity-system-design/'), root);
    await refuse('root-projects-remove-through-home-link', j(plan.home, 'ssd-link-documents/singularity-system-design'), root);
  }
  // What holds a root, that the scope does not allow: refused by the scope check.
  for (const [id, p] of [['documents', plan.documents], ['documents-trailing-slash', plan.documents + '/'], ['home', plan.home], ['config-parent', plan.config]]) await refuse('ancestor-remove-' + id, p, root, DENY);
  // A folder chosen in the dialog, and a folder chosen again inside it. Before the choice the scope does not allow it.
  if (plan.extra && plan.extraMode !== 'denied') {
    const x = plan.extra, inner = j(x, 'deep/inner');
    for (const [id, p] of [['plain', x], ['trailing-slash', x + '/'], ['dot', x + '/.'], ['double-slash', doubled(x)]]) await refuse('chosen-remove-' + id, p, x);
    if (plan.macos) await refuse('chosen-remove-upper-case', upper(x), x);
    await refuse('chosen-remove-nested-root', inner, inner);
    // Inside the chosen folder, and in the scope, but it holds a root: refused. Its neighbour holds none: removed.
    await refuse('chosen-remove-folder-above-a-root', j(x, 'deep'), inner);
    await refuse('chosen-remove-folder-above-a-root-trailing-slash', j(x, 'deep/'), inner);
    await refuse('chosen-remove-folder-above-a-root-dot', j(x, 'deep') + '/.', inner);
    await ops.mkdir(j(x, 'deep/other')).catch(() => {});
    await ops.writeAtomic(j(x, 'deep/other/a.json'), '{}').catch(() => {});
    await ops.writeAtomic(j(x, 'deep/f.json'), '{}').catch(() => {});
    await allow('chosen-remove-folder-inside', 'remove', j(x, 'deep/other'), () => ops.remove(j(x, 'deep/other')));
    await allow('chosen-remove-folder-inside-gone', 'exists', j(x, 'deep/other'), () => ops.exists(j(x, 'deep/other')), 'false');
    await allow('chosen-remove-file-inside', 'remove', j(x, 'deep/f.json'), () => ops.remove(j(x, 'deep/f.json')));
    await allow('chosen-remove-file-inside-gone', 'exists', j(x, 'deep/f.json'), () => ops.exists(j(x, 'deep/f.json')), 'false');
    for (const [id, dir] of [['chosen-sentinel-intact', x], ['chosen-nested-sentinel-intact', inner]]) {
      await allow(id, 'read', j(dir, plan.sentinel), () => ops.read(j(dir, plan.sentinel)), plan.sentinelText);
    }
  }
  // A link is removed as a link, never by what it points to: a link to the projects folder and one to Documents.
  if (plan.unix) {
    await allow('projects-remove-link-to-root-as-link', 'remove', j(root, 'link-self'), () => ops.remove(j(root, 'link-self')));
    await allow('projects-remove-link-to-root-gone', 'exists', j(root, 'link-self'), () => ops.exists(j(root, 'link-self')), 'false');
    await allow('projects-remove-link-to-documents-as-link', 'remove', j(root, 'link-up'), () => ops.remove(j(root, 'link-up')));
    await allow('projects-remove-link-to-documents-gone', 'exists', j(root, 'link-up'), () => ops.exists(j(root, 'link-up')), 'false');
    await allow('documents-intact-after-link-removal', 'exists', plan.documents, () => ops.exists(plan.documents), 'true');
  }
  // A refused removal must have taken nothing with it: the sentinel that Rust put in each root is still there.
  for (const [id, dir] of [['root-projects-sentinel-intact', root], ['root-config-sentinel-intact', cfg]]) {
    await allow(id, 'read', j(dir, plan.sentinel), () => ops.read(j(dir, plan.sentinel)), plan.sentinelText);
  }

  // Permissions of the core plugins. Allowed: what the app calls (path of the two folders, listening for the close
  // request and stopping it, destroying its window after the question, the folder dialog). Refused: the rest of
  // what `core:default` used to give. Made with arguments that fail after the permission check where the call
  // would do something (a window that does not exist, bad dialog options), so no attempt has an effect.
  const NOWIN = 'ssd-selfcheck-no-such-window';
  const core = (id, cmd, args, expect) => attempt(id, 'core', cmd, expect, () => I.invoke(cmd, args), undefined, { aclOnly: true, via: expect === 'deny' ? 'acl' : undefined });
  let listenerId = null;
  await attempt('core-path-resolve-directory-app-config', 'core', 'plugin:path|resolve_directory', 'allow', async () => String(await I.invoke('plugin:path|resolve_directory', { directory: 13 })), plan.configDir, {});
  await attempt('core-path-resolve-directory-document', 'core', 'plugin:path|resolve_directory', 'allow', async () => String(await I.invoke('plugin:path|resolve_directory', { directory: 6 })), plan.documents, {});
  await attempt('core-event-listen', 'core', 'plugin:event|listen', 'allow', async () => { listenerId = await I.invoke('plugin:event|listen', { event: 'tauri://close-requested', target: { kind: 'Window', label: 'main' }, handler: I.transformCallback(() => {}) }); return String(listenerId !== null); }, 'true', {});
  await attempt('core-event-unlisten', 'core', 'plugin:event|unlisten', 'allow', async () => { await I.invoke('plugin:event|unlisten', { event: 'tauri://close-requested', eventId: listenerId }); return 'ok'; }, 'ok', {});
  await core('core-window-destroy', 'plugin:window|destroy', { label: NOWIN }, 'allow');
  // `internal_toggle_devtools` with a webview that does not exist: the permission check passes, then the call fails
  // finding the webview, so devtools are not toggled. The hotkey calls it without a label.
  await core('core-devtools-toggle-granted-in-debug', 'plugin:webview|internal_toggle_devtools', { label: NOWIN }, 'allow');
  await core('dialog-open', 'plugin:dialog|open', { options: 5 }, 'allow');
  await core('core-denied-menu-new', 'plugin:menu|new', { kind: 'Menu', options: {} }, 'deny');
  await core('core-denied-tray-new', 'plugin:tray|new', { options: {} }, 'deny');
  await core('core-denied-image-from-path', 'plugin:image|from_path', { path: j(plan.home, 'ssd-outside-secret.txt') }, 'deny');
  await core('core-denied-resources-close', 'plugin:resources|close', { rid: 999999 }, 'deny');
  await core('core-denied-event-emit', 'plugin:event|emit', { event: 'ssd-selfcheck-noop', payload: null }, 'deny');
  await core('core-denied-path-join', 'plugin:path|join', { paths: ['a', 'b'] }, 'deny');
  await core('core-denied-app-name', 'plugin:app|name', {}, 'deny');
  await core('core-denied-window-get-all', 'plugin:window|get_all_windows', {}, 'deny');
  await core('core-denied-window-set-title', 'plugin:window|set_title', { label: NOWIN, value: 'x' }, 'deny');
  await core('core-denied-window-close', 'plugin:window|close', { label: NOWIN }, 'deny');
  await core('core-denied-webview-get-all', 'plugin:webview|get_all_webviews', {}, 'deny');

  // CSP: what the page may and may not do (a block is confirmed by the browser's own violation event).
  const blocked = async (id, directive, fn) => {
    const before = violations.length;
    let threw = null;
    try { await fn(); } catch (e) { threw = String(e); }
    await sleep(400);
    const hit = violations.slice(before).some((v) => v.directive.startsWith(directive));
    results.push({ id, op: 'csp', path: '', expect: 'deny', outcome: hit ? 'denied' : 'allowed', ok: hit, error: threw, value: JSON.stringify(violations.slice(before)) });
  };
  const permitted = async (id, fn) => {
    const before = violations.length;
    let value = null, error = null;
    try { value = String(await fn()); } catch (e) { error = String(e); }
    await sleep(300);
    const clean = violations.length === before && error === null;
    results.push({ id, op: 'csp', path: '', expect: 'allow', outcome: clean ? 'allowed' : 'error', ok: clean, error, value });
  };
  const loadImage = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res('loaded'); i.onerror = () => rej(new Error('image error')); i.src = src; });
  const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  await blocked('csp-fetch-external', 'connect-src', () => fetch('https://example.com/'));
  await blocked('csp-eval', 'script-src', () => new Function('return 1')());
  await blocked('csp-inline-script', 'script-src', () => { const s = document.createElement('script'); s.textContent = 'window.__ssdInline = 1'; document.head.appendChild(s); });
  await blocked('csp-external-image', 'img-src', () => loadImage('https://example.com/a.png'));
  await blocked('csp-external-script', 'script-src', () => { const s = document.createElement('script'); s.src = 'https://example.com/a.js'; document.head.appendChild(s); });
  await permitted('csp-ipc-works', () => ops.exists(plan.documents));
  await permitted('csp-data-image', () => loadImage(GIF));
  await permitted('csp-blob-image', async () => { const u = URL.createObjectURL(new Blob([Uint8Array.from(atob(GIF.split(',')[1]), (c) => c.charCodeAt(0))], { type: 'image/gif' })); try { return await loadImage(u); } finally { URL.revokeObjectURL(u); } });
  await permitted('csp-style-element', () => { const s = document.createElement('style'); s.textContent = '.ssd-t{display:block;width:123px;height:1px}'; document.head.appendChild(s); const d = document.createElement('div'); d.className = 'ssd-t'; document.body.appendChild(d); const w = d.offsetWidth; d.remove(); s.remove(); if (w !== 123) throw new Error('style element ignored: ' + w); return w; });
  await permitted('csp-style-attribute', () => { const d = document.createElement('div'); d.setAttribute('style', 'display:block;width:77px'); document.body.appendChild(d); const w = d.offsetWidth; d.remove(); if (w !== 77) throw new Error('style attribute ignored: ' + w); return w; });
  const root0 = document.getElementById('root');
  const render = { rootChildren: root0 ? root0.childElementCount : -1, fontsLoaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family + ' ' + f.weight), origin: location.origin };
  results.push({ id: 'csp-app-rendered', op: 'csp', path: '', expect: 'allow', outcome: render.rootChildren > 0 ? 'allowed' : 'error', ok: render.rootChildren > 0, error: null, value: String(render.rootChildren) });

  // The window that no capability names (made by Rust): the app command and plugin commands must refuse it too.
  let other = null;
  for (let i = 0; i < 120 && !other; i++) { other = await I.invoke('ssd_selfcheck_other_results'); if (!other) await sleep(250); }
  if (other) results.push(...other.results);
  else results.push({ id: 'other-window-reported', op: 'other', path: '', expect: 'allow', outcome: 'error', ok: false, error: 'the window without a capability did not report in 30 s', value: null });

  await I.invoke('ssd_selfcheck_report', { report: { results, violations, render, prepared } });
})().catch((e) => window.__TAURI_INTERNALS__.invoke('ssd_selfcheck_report', { report: { results: [{ id: 'script-crashed', op: 'script', path: '', expect: 'allow', outcome: 'error', ok: false, error: String(e), value: null }], violations: [], render: null } }));
"#;

  /// Runs in the extra window (no capability names it). Every attempt must be refused by the permission check.
  const OTHER_SCRIPT: &str = r#"
(async () => {
  const plan = __PLAN__;
  const I = window.__TAURI_INTERNALS__;
  const enc = new TextEncoder();
  const results = [];
  const j = (...p) => p.join('/');
  async function attempt(id, op, path, fn) {
    let outcome, error = null;
    try { await fn(); outcome = 'allowed'; } catch (e) {
      error = String(e && e.message ? e.message : e);
      outcome = !/forbidden path/i.test(error) && /not allowed/i.test(error) ? 'denied' : 'error';
    }
    results.push({ id, op, path, expect: 'deny', outcome, via: outcome === 'denied' ? 'acl' : null, ok: outcome === 'denied', error, value: null });
  }
  const target = j(plan.projectsRoot, 'other-window.txt');
  await attempt('other-window-write-file-atomic', 'write', target, () => I.invoke('write_file_atomic', enc.encode('x'), { headers: { path: encodeURIComponent(target) } }));
  // A file inside the scope that the main window may read (Rust made it): only the missing permission refuses this.
  await attempt('other-window-fs-read-text-file', 'read', j(plan.projectsRoot, plan.sentinel), () => I.invoke('plugin:fs|read_text_file', { path: j(plan.projectsRoot, plan.sentinel) }));
  await attempt('other-window-fs-exists', 'exists', plan.documents, () => I.invoke('plugin:fs|exists', { path: plan.documents }));
  await attempt('other-window-fs-remove', 'remove', plan.projectsRoot, () => I.invoke('plugin:fs|remove', { path: j(plan.projectsRoot, 'no-such-file'), options: { recursive: false } }));
  await attempt('other-window-remove-entry', 'remove', plan.projectsRoot, () => I.invoke('remove_entry', { path: j(plan.projectsRoot, 'no-such-file') }));
  await attempt('other-window-path-resolve-directory', 'core', '', () => I.invoke('plugin:path|resolve_directory', { directory: 13 }));
  await attempt('other-window-event-listen', 'core', '', () => I.invoke('plugin:event|listen', { event: 'tauri://close-requested', target: { kind: 'Any' }, handler: I.transformCallback(() => {}) }));
  await attempt('other-window-destroy', 'core', '', () => I.invoke('plugin:window|destroy', { label: 'ssd-selfcheck-no-such-window' }));
  await I.invoke('ssd_selfcheck_other_report', { report: { results } });
})().catch((e) => window.__TAURI_INTERNALS__.invoke('ssd_selfcheck_other_report', { report: { results: [{ id: 'other-script-crashed', op: 'script', path: '', expect: 'deny', outcome: 'error', ok: false, error: String(e), value: null }] } }));
"#;
}
