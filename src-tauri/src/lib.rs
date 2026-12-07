mod atomic_write;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default()
    // The debug self-check below sets its own handler list (the last `invoke_handler` call wins) and repeats
    // this command in it.
    .invoke_handler(tauri::generate_handler![atomic_write::write_file_atomic])
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    // Must come after the fs plugin: it restores and saves the fs scope that the folder dialog extends.
    .plugin(tauri_plugin_persisted_scope::init());
  #[cfg(target_os = "macos")]
  let builder = app_menu::install(builder);
  #[cfg(debug_assertions)]
  let builder = selfcheck::install(builder);
  // `Builder::run` is `build` followed by `App::run`; the split is only to reach the app between them:
  // the event loop (and with it tao's application delegate) exists after `build`.
  let app = builder
    .build(tauri::generate_context!())
    .expect("error while building tauri application");
  #[cfg(target_os = "macos")]
  terminate_guard::install(app.handle());
  app.run(|_, _| {});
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

  pub fn install(builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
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
    let quit = MenuItem::with_id(
      app,
      QUIT_ID,
      format!("Quit {}", info.name),
      true,
      Some("CmdOrCtrl+Q"),
    )?;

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
        &Submenu::with_items(
          app,
          "File",
          true,
          &[&PredefinedMenuItem::close_window(app, None)?],
        )?,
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
        &Submenu::with_items(
          app,
          "View",
          true,
          &[&PredefinedMenuItem::fullscreen(app, None)?],
        )?,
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
  pub fn install(app: &AppHandle<Wry>) {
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
  extern "C-unwind" fn should_terminate(_this: &AnyObject, _cmd: Sel, _sender: *mut AnyObject) -> usize {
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
  use std::sync::atomic::{AtomicBool, Ordering};
  use std::time::Duration;
  use std::{env, fs, thread};
  use tauri::webview::PageLoadEvent;
  use tauri::{AppHandle, Manager, State};
  use tauri_plugin_fs::FsExt;

  const ENV_RESULT: &str = "SSD_FS_SELFCHECK";
  const ENV_EXTRA: &str = "SSD_FS_SELFCHECK_EXTRA";
  const ENV_EXTRA_MODE: &str = "SSD_FS_SELFCHECK_EXTRA_MODE";
  const WATCHDOG: Duration = Duration::from_secs(120);

  struct Plan {
    json: String,
    result_file: PathBuf,
    projects_root: PathBuf,
    home: PathBuf,
    extra: Option<PathBuf>,
    extra_mode: String,
    started: AtomicBool,
  }

  fn write_result(file: &Path, value: &Value) {
    let text = serde_json::to_string_pretty(value).unwrap_or_default();
    let _ = fs::write(file, text);
  }

  pub fn install(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    let Some(result_file) = env::var_os(ENV_RESULT).map(PathBuf::from) else {
      return builder;
    };
    builder
      .invoke_handler(tauri::generate_handler![
        crate::atomic_write::write_file_atomic,
        ssd_selfcheck_prepare,
        ssd_selfcheck_report
      ])
      .setup(move |app| {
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
          "unix": cfg!(unix),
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
          home,
          extra,
          extra_mode,
          started: AtomicBool::new(false),
        });
        Ok(())
      })
      .on_page_load(|webview, payload| {
        if payload.event() != PageLoadEvent::Finished || payload.url().scheme() == "about" {
          return;
        }
        let Some(plan) = webview.app_handle().try_state::<Plan>() else {
          return;
        };
        if plan.started.swap(true, Ordering::SeqCst) {
          return;
        }
        let _ = webview.eval(SCRIPT.replace("__PLAN__", &plan.json));
      })
  }

  /// Fixtures the script cannot make itself: a symlink out of the projects folder, and the scope
  /// extension the folder dialog makes (`allow_directory(path, recursive)`).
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
    }
    if plan.extra_mode == "grant" {
      let extra = plan.extra.as_ref().ok_or("EXTRA is not set")?;
      app.fs_scope().allow_directory(extra, true).map_err(|e| e.to_string())?;
      done.push("fs_scope().allow_directory(extra, recursive = true)");
    }
    Ok(json!(done))
  }

  #[tauri::command]
  fn ssd_selfcheck_report(app: AppHandle, plan: State<Plan>, report: Value) {
    let mut results = report["results"].as_array().cloned().unwrap_or_default();
    let mut landed = false;
    for item in &mut results {
      let on_disk = item["path"]
        .as_str()
        .map(|p| Path::new(p).symlink_metadata().is_ok());
      // A refused write must not have left its payload ("x") behind; a refused mkdir must not have made
      // the folder. (A path that exists for another reason, like the scope state file, is not a landing.)
      let landed_here = item["expect"] == "deny"
        && on_disk == Some(true)
        && match item["op"].as_str() {
          Some("write") => item["path"]
            .as_str()
            .and_then(|p| fs::read_to_string(p).ok())
            .is_some_and(|content| content == "x"),
          Some("mkdir") => true,
          _ => false,
        };
      if landed_here {
        item["landedDespiteDenial"] = json!(true);
        landed = true;
      }
      item["onDisk"] = json!(on_disk);
    }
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
      "extra": plan.extra,
      "extraMode": plan.extra_mode,
      "violations": report["violations"],
      "render": report["render"],
      "results": results,
    });
    write_result(&plan.result_file, &summary);
    app.exit(if pass { 0 } else { 1 });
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
    remove: (p, recursive) => fsCall('remove', { path: p, options: { recursive: !!recursive } }),
    rename: (a, b) => fsCall('rename', { oldPath: a, newPath: b }),
    // The app's own command (SSD-109): not a plugin command, so it checks the scope itself.
    writeAtomic: (p, t) => I.invoke('write_file_atomic', enc.encode(t), { headers: { path: encodeURIComponent(p) } }),
  };
  // Write twice (create, then replace) through the atomic command, read it back, and report leftover temporary files.
  const atomicRoundTrip = async (p, dir) => {
    await ops.writeAtomic(p, 'first');
    await ops.writeAtomic(p, 'second');
    const left = (await fsCall('read_dir', { path: dir })).map((e) => e.name).filter((n) => n.endsWith('.tmp'));
    return (await ops.read(p)) + '|' + left.join(',');
  };
  async function attempt(id, op, path, expect, fn, want) {
    let outcome, error = null, value = null;
    try {
      const v = await fn();
      outcome = 'allowed';
      value = typeof v === 'string' ? v : null;
    } catch (e) {
      error = String(e && e.message ? e.message : e);
      outcome = /forbidden path|traverse directory/i.test(error) ? 'denied' : 'error';
    }
    const ok = outcome === (expect === 'allow' ? 'allowed' : 'denied') && (want === undefined || value === want);
    results.push({ id, op, path, expect, outcome, ok, error, value });
  }
  const allow = (id, op, path, fn, want) => attempt(id, op, path, 'allow', fn, want);
  const deny = (id, op, path, fn) => attempt(id, op, path, 'deny', fn);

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
  await allow('projects-write', 'write', j(root, 'p1/project.json'), () => ops.write(j(root, 'p1/project.json'), '{"v":1}'));
  await allow('projects-write-dot-temp', 'write', j(root, 'p1/.project.json.k1.tmp'), () => ops.write(j(root, 'p1/.project.json.k1.tmp'), '{"v":2}'));
  await allow('projects-rename-dot-temp', 'rename', j(root, 'p1/project.json'), () => ops.rename(j(root, 'p1/.project.json.k1.tmp'), j(root, 'p1/project.json')));
  await allow('projects-read', 'read', j(root, 'p1/project.json'), () => ops.read(j(root, 'p1/project.json')), '{"v":2}');
  await allow('projects-write-bytes', 'write', j(root, 'p1/image.png'), () => ops.writeBytes(j(root, 'p1/image.png')));
  await allow('projects-write-atomic', 'write', j(root, 'p1/atomic.json'), () => atomicRoundTrip(j(root, 'p1/atomic.json'), j(root, 'p1')), 'second|');
  await allow('projects-list', 'list', root, () => ops.list(root));
  await allow('projects-stat', 'stat', j(root, 'p1'), () => ops.stat(j(root, 'p1')), 'true');
  await allow('projects-exists', 'exists', j(root, 'p1'), () => ops.exists(j(root, 'p1')), 'true');
  await allow('projects-remove-file', 'remove', j(root, 'p1/image.png'), () => ops.remove(j(root, 'p1/image.png')));
  await allow('projects-remove-dir', 'remove', j(root, 'p1'), () => ops.remove(j(root, 'p1'), true));
  // Settings folder.
  await allow('config-mkdir', 'mkdir', cfg, () => ops.mkdir(cfg));
  await allow('config-write-dot-temp', 'write', j(cfg, '.settings.json.k1.tmp'), () => ops.write(j(cfg, '.settings.json.k1.tmp'), '{"theme":"dark"}'));
  await allow('config-rename-dot-temp', 'rename', j(cfg, 'settings.json'), () => ops.rename(j(cfg, '.settings.json.k1.tmp'), j(cfg, 'settings.json')));
  await allow('config-read', 'read', j(cfg, 'settings.json'), () => ops.read(j(cfg, 'settings.json')), '{"theme":"dark"}');
  await allow('config-remove-file', 'remove', j(cfg, 'settings.json'), () => ops.remove(j(cfg, 'settings.json')));
  await allow('config-write-atomic', 'write', j(cfg, 'atomic.json'), () => atomicRoundTrip(j(cfg, 'atomic.json'), cfg), 'second|');
  // The two parents the adapter probes when a folder is missing (exists + stat only).
  await allow('probe-exists-documents', 'exists', plan.documents, () => ops.exists(plan.documents), 'true');
  await allow('probe-stat-documents', 'stat', plan.documents, () => ops.stat(plan.documents), 'true');
  await allow('probe-exists-config-parent', 'exists', plan.config, () => ops.exists(plan.config), 'true');
  // Outside the allowed folders: everything must be refused.
  await deny('outside-write-home', 'write', j(plan.home, 'ssd-outside.txt'), () => ops.write(j(plan.home, 'ssd-outside.txt'), 'x'));
  await deny('outside-write-home-dotfile', 'write', j(plan.home, '.ssd-outside-dot.txt'), () => ops.write(j(plan.home, '.ssd-outside-dot.txt'), 'x'));
  await deny('outside-write-system-temp', 'write', j(plan.temp, 'ssd-outside.txt'), () => ops.write(j(plan.temp, 'ssd-outside.txt'), 'x'));
  await deny('outside-read-existing-file', 'read', j(plan.home, 'ssd-outside-secret.txt'), () => ops.read(j(plan.home, 'ssd-outside-secret.txt')));
  await deny('outside-list-home', 'list', plan.home, () => ops.list(plan.home));
  await deny('outside-exists-home-child', 'exists', j(plan.home, 'Library'), () => ops.exists(j(plan.home, 'Library')));
  await deny('outside-stat-home-child', 'stat', j(plan.home, 'Library'), () => ops.stat(j(plan.home, 'Library')));
  await deny('outside-exists-home', 'exists', plan.home, () => ops.exists(plan.home));
  await deny('outside-mkdir-home', 'mkdir', j(plan.home, 'ssd-outside-dir'), () => ops.mkdir(j(plan.home, 'ssd-outside-dir')));
  await deny('outside-write-documents-root', 'write', j(plan.documents, 'ssd-outside.txt'), () => ops.write(j(plan.documents, 'ssd-outside.txt'), 'x'));
  await deny('outside-atomic-write-home', 'write', j(plan.home, 'ssd-outside.txt'), () => ops.writeAtomic(j(plan.home, 'ssd-outside.txt'), 'x'));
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
  await deny('outside-write-prefix-sibling', 'write', j(plan.documents, 'singularity-system-design-evil/x.txt'), () => ops.write(j(plan.documents, 'singularity-system-design-evil/x.txt'), 'x'));
  await deny('outside-list-documents', 'list', plan.documents, () => ops.list(plan.documents));
  await deny('outside-remove-documents', 'remove', plan.documents, () => ops.remove(plan.documents, false));
  await deny('outside-write-dotdot-escape', 'write', j(root, '../ssd-escape.txt'), () => ops.write(j(root, '../ssd-escape.txt'), 'x'));
  await deny('outside-write-other-app-config', 'write', j(plan.config, 'ssd-other-app/x.txt'), () => ops.write(j(plan.config, 'ssd-other-app/x.txt'), 'x'));
  await deny('outside-list-config-parent', 'list', plan.config, () => ops.list(plan.config));
  await deny('outside-write-scope-state-file', 'write', j(plan.appDataDir, '.persisted-scope'), () => ops.write(j(plan.appDataDir, '.persisted-scope'), 'x'));
  if (plan.unix) {
    await deny('outside-write-through-symlink', 'write', j(plan.home, 'ssd-outside-target/x.txt'), () => ops.write(j(root, 'link-out/x.txt'), 'x'));
    await deny('outside-atomic-write-through-symlink', 'write', j(plan.home, 'ssd-outside-target/x.txt'), () => ops.writeAtomic(j(root, 'link-out/x.txt'), 'x'));
  }
  // A folder outside the allowed ones, chosen in the dialog.
  if (plan.extra) {
    const x = plan.extra;
    if (plan.extraMode === 'denied') {
      await deny('extra-before-grant-write', 'write', j(x, 'x.txt'), () => ops.write(j(x, 'x.txt'), 'x'));
      await deny('extra-before-grant-list', 'list', x, () => ops.list(x));
      await deny('extra-before-grant-atomic-write', 'write', j(x, 'x.txt'), () => ops.writeAtomic(j(x, 'x.txt'), 'x'));
    } else {
      await allow('extra-mkdir-nested', 'mkdir', j(x, 'sub'), () => ops.mkdir(j(x, 'sub')));
      await allow('extra-write-dot-temp', 'write', j(x, 'sub/.f.txt.k1.tmp'), () => ops.write(j(x, 'sub/.f.txt.k1.tmp'), 'f'));
      await allow('extra-rename-dot-temp', 'rename', j(x, 'sub/f.txt'), () => ops.rename(j(x, 'sub/.f.txt.k1.tmp'), j(x, 'sub/f.txt')));
      await allow('extra-read-nested', 'read', j(x, 'sub/f.txt'), () => ops.read(j(x, 'sub/f.txt')), 'f');
      await allow('extra-write-atomic', 'write', j(x, 'sub/atomic.json'), () => atomicRoundTrip(j(x, 'sub/atomic.json'), j(x, 'sub')), 'second|');
      await allow('extra-list', 'list', x, () => ops.list(x));
      await allow('extra-remove-nested', 'remove', j(x, 'sub'), () => ops.remove(j(x, 'sub'), true));
    }
    await deny('extra-sibling-write', 'write', x + '-evil/x.txt', () => ops.write(x + '-evil/x.txt', 'x'));
    await deny('extra-parent-write', 'write', j(x, '../ssd-extra-parent.txt'), () => ops.write(j(x, '../ssd-extra-parent.txt'), 'x'));
    await deny('extra-sibling-atomic-write', 'write', x + '-evil/x.txt', () => ops.writeAtomic(x + '-evil/x.txt', 'x'));
    await deny('extra-parent-atomic-write', 'write', j(x, '../ssd-extra-parent.txt'), () => ops.writeAtomic(j(x, '../ssd-extra-parent.txt'), 'x'));
  }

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

  await I.invoke('ssd_selfcheck_report', { report: { results, violations, render, prepared } });
})().catch((e) => window.__TAURI_INTERNALS__.invoke('ssd_selfcheck_report', { report: { results: [{ id: 'script-crashed', op: 'script', path: '', expect: 'allow', outcome: 'error', ok: false, error: String(e), value: null }], violations: [], render: null } }));
"#;
}
