mod atomic_write;
mod durable;
mod error;
mod fs_scope;
#[cfg(target_os = "macos")]
mod macos;
// macOS needs none of it: tauri loads a fallen page again itself. The tests run on every system.
#[cfg(any(windows, target_os = "linux", test))]
mod page_crash;
mod remove_entry;
#[cfg(debug_assertions)]
mod selfcheck;
mod single_instance;
#[cfg(test)]
mod test_support;

/// The label tauri gives the only window of `tauri.conf.json` (it has no explicit label).
const MAIN_WINDOW: &str = "main";

/// The one list of the app's commands; the debug-only ones are passed in by the caller. A second
/// `invoke_handler` call would replace the first, not extend it.
macro_rules! app_commands {
  ($($extra:path),* $(,)?) => {
    tauri::generate_handler![
      atomic_write::write_file_atomic,
      remove_entry::remove_entry
      $(, $extra)*
    ]
  };
}

/// The config and assets the app is built from. Outside `tauri dev` the browser's own keys are off in every window:
/// on Windows F5 and Ctrl+R would reload the page and drop unsaved work (SSD-840).
fn app_context(dev: bool) -> tauri::Context {
  let mut context = tauri::generate_context!();
  for window in &mut context.config_mut().app.windows {
    window.browser_accelerator_keys = dev;
  }
  context
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default();
  #[cfg(not(debug_assertions))]
  let builder = builder.invoke_handler(app_commands!());
  #[cfg(debug_assertions)]
  let builder = builder.invoke_handler(app_commands!(
    selfcheck::commands::ssd_selfcheck_prepare,
    selfcheck::commands::ssd_selfcheck_report,
    selfcheck::commands::ssd_selfcheck_other_results,
    selfcheck::commands::ssd_selfcheck_other_report,
    selfcheck::commands::ssd_selfcheck_note_destroy,
  ));
  // No lock in a debug build: it runs next to the installed app, which has the same identifier.
  let builder = single_instance::add_plugins(
    builder,
    !cfg!(debug_assertions),
    single_instance::raise_main_window,
  );
  #[cfg(target_os = "macos")]
  let builder = macos::menu::install(builder);
  // `Builder::setup` keeps only the last handler, so everything that runs at setup is called from this one.
  let builder = builder.setup(|_app| {
    #[cfg(any(windows, target_os = "linux"))]
    page_crash::watch(_app);
    #[cfg(debug_assertions)]
    {
      debug_devtools_capability(_app)?;
      selfcheck::setup(_app)?;
    }
    Ok(())
  });
  #[cfg(debug_assertions)]
  let builder = builder.on_page_load(selfcheck::on_page_load);
  // `Builder::run` is `build` followed by `App::run`; the split is only to reach the app between them:
  // the event loop (and with it tao's application delegate) exists after `build`.
  let app =
    builder.build(app_context(tauri::is_dev())).expect("error while building tauri application");
  #[cfg(target_os = "macos")]
  macos::terminate_guard::install(app.handle());
  app.run(|_app, _event| {
    #[cfg(any(windows, target_os = "linux"))]
    page_crash::on_run_event(_app, &_event);
    // The usual second launch on macOS (Finder, Dock, `open`) starts no process: the system asks the running app
    // to open again, and the lock hears nothing of it.
    #[cfg(target_os = "macos")]
    if let tauri::RunEvent::Reopen { .. } = _event {
      single_instance::raise_main_window(_app);
    }
  });
}

/// The devtools hotkey (Cmd+Opt+I / Ctrl+Shift+I) calls `plugin:webview|internal_toggle_devtools`, which tauri
/// compiles in only with `debug_assertions` or the `devtools` feature. A core permission is part of the manifest of
/// every build, so a line in `capabilities/default.json` would grant it to release windows too; granted here, at
/// run time and under `debug_assertions`, a release build has no code that grants it.
#[cfg(debug_assertions)]
fn debug_devtools_capability(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
  use tauri::Manager;
  app.add_capability(
    tauri::ipc::CapabilityBuilder::new("ssd-debug-devtools")
      .window(MAIN_WINDOW)
      .permission("core:webview:allow-internal-toggle-devtools"),
  )?;
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;
  use tauri::utils::config::Config;

  /// The window's own drag and drop takes every drop from the page: a palette node cannot be dragged onto the sheet
  /// (SSD-845). The page refuses foreign files and links itself, see `src/app/foreign-drop.ts`.
  #[test]
  fn no_window_takes_drag_and_drop_from_the_page() {
    for dev in [false, true] {
      let context = app_context(dev);
      let windows = &context.config().app.windows;
      assert!(!windows.is_empty());
      for window in windows {
        assert!(!window.drag_drop_enabled, "window {} for dev = {dev}", window.label);
      }
    }
  }

  /// The tests here see what `app_context` returns; this one holds `run` to it. The needles are split so that
  /// they do not find themselves.
  #[test]
  fn run_builds_from_app_context_only() {
    let code = include_str!("lib.rs");
    let count = |parts: [&str; 2]| code.matches(&parts.concat()).count();
    assert_eq!(count(["generate_", "context!"]), 1, "one place reads the config");
    assert_eq!(count(["app_context(tauri::", "is_dev())"]), 1, "run takes it for the real mode");
  }

  /// The falls of the page are watched in every build (SSD-846): a subscription written under `debug_assertions`
  /// would leave the tests green and the release without it, and a second `setup` call would drop the first.
  #[test]
  fn setup_watches_the_page_in_every_build() {
    let code = include_str!("lib.rs").split("\n#[cfg(test)]\nmod tests {").next().unwrap();
    let count = |needle| code.matches(needle).count();
    let calls = count(".setup(") + count("Builder::setup(");
    assert_eq!(calls, 1, "one handler, the last one wins");
    let (before, _) = code.split_once("builder.setup(").unwrap();
    // The attributes of the statement: the lines above it, past blank ones and comments.
    let above = before.rsplit_once("let ").unwrap().0.lines().rev().map(str::trim);
    let mut attributes = above
      .filter(|line| !line.is_empty() && !line.starts_with("//"))
      .take_while(|line| line.starts_with("#["));
    assert!(!attributes.any(|line| line.starts_with("#[cfg")), "the call has no cfg");
    for (outer, call) in
      [(".setup(", "page_crash::watch("), ("app.run(", "page_crash::on_run_event(")]
    {
      let (_, from) = code.split_once(outer).unwrap();
      let (between, _) = from.split_once(call).expect(call);
      assert!(!between.contains("debug_assertions"), "{call} is in every build");
      let cfg = r#"#[cfg(any(windows, target_os = "linux"))]"#;
      assert!(between.trim_end().ends_with(cfg), "{call} is for the systems that need it");
    }
  }

  /// One test for both modes: `cargo test` is always a `tauri dev` build, so `run` itself cannot show the other.
  #[test]
  fn browser_keys_are_on_only_in_dev_windows_and_security_as_in_the_file() {
    let file: Config = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    assert!(!file.app.windows.is_empty());
    for dev in [false, true] {
      let context = app_context(dev);
      let app = &context.config().app;
      let mut windows = file.app.windows.clone();
      for window in &mut windows {
        window.browser_accelerator_keys = dev;
      }
      assert_eq!(app.windows, windows, "windows for dev = {dev}");
      assert_eq!(app.windows[0].label, MAIN_WINDOW);
      assert_eq!(app.security, file.app.security, "security for dev = {dev}");
    }
  }
}
