mod atomic_write;
mod durable;
mod error;
mod fs_scope;
#[cfg(target_os = "macos")]
mod macos;
mod remove_entry;
#[cfg(debug_assertions)]
mod selfcheck;
#[cfg(test)]
mod test_support;

/// The label tauri gives the only window of `tauri.conf.json` (it has no explicit label).
#[cfg(any(target_os = "macos", debug_assertions))]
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
  let builder = builder
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    // Must come after the fs plugin: it restores and saves the fs scope that the folder dialog extends.
    .plugin(tauri_plugin_persisted_scope::init());
  #[cfg(target_os = "macos")]
  let builder = macos::menu::install(builder);
  // `Builder::setup` keeps only the last handler, so everything that runs at setup is called from this one.
  #[cfg(debug_assertions)]
  let builder = builder.setup(|app| {
    debug_devtools_capability(app)?;
    selfcheck::setup(app)
  });
  #[cfg(debug_assertions)]
  let builder = builder.on_page_load(selfcheck::on_page_load);
  // `Builder::run` is `build` followed by `App::run`; the split is only to reach the app between them:
  // the event loop (and with it tao's application delegate) exists after `build`.
  let app =
    builder.build(tauri::generate_context!()).expect("error while building tauri application");
  #[cfg(target_os = "macos")]
  macos::terminate_guard::install(app.handle());
  app.run(|_, _| {});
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
