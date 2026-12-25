//! One running copy of the app (SSD-797): a later launch raises the window that is already open and exits
//! inside `Builder::build`, before a window of its own is created.
//!
//! The lock is `tauri-plugin-single-instance`. It does not reach another user or session of the machine, a
//! Linux without a D-Bus session bus, or a copy of the app from before the lock: there the app just starts.

use tauri::plugin::Plugin;
use tauri::{AppHandle, Builder, Manager, Runtime};

use crate::MAIN_WINDOW;

/// Registers every plugin of the app; `run` and the test of two processes both call it.
///
/// `single_instance` switches the lock on. `on_second_launch` then runs in the first process once for every
/// later launch; it gets neither the arguments nor the folder of that launch, which the app does not use.
pub(crate) fn add_plugins<R: Runtime>(
  builder: Builder<R>,
  single_instance: bool,
  on_second_launch: impl FnMut(&AppHandle<R>) + Send + Sync + 'static,
) -> Builder<R> {
  plugins(single_instance, on_second_launch).into_iter().fold(builder, Builder::plugin_boxed)
}

/// The plugins in the order they start in.
fn plugins<R: Runtime>(
  single_instance: bool,
  mut on_second_launch: impl FnMut(&AppHandle<R>) + Send + Sync + 'static,
) -> Vec<Box<dyn Plugin<R>>> {
  let mut plugins: Vec<Box<dyn Plugin<R>>> = Vec::new();
  // First: a second process exits in this plugin's setup, so it reaches no plugin after it
  // (persisted-scope rewrites its file at every start).
  if single_instance {
    plugins
      .push(Box::new(tauri_plugin_single_instance::init(move |app, _, _| on_second_launch(app))));
  }
  plugins.push(Box::new(tauri_plugin_fs::init()));
  plugins.push(Box::new(tauri_plugin_dialog::init()));
  // Must come after the fs plugin: it restores and saves the fs scope that the folder dialog extends.
  plugins.push(Box::new(tauri_plugin_persisted_scope::init()));
  plugins
}

/// Brings the open window in front: a second launch and, on macOS, the system's request to open the running
/// app again both end here. It asks the window nothing and sends the page nothing: on macOS and Linux a second
/// launch is heard off the main thread, where a question to a hung window would block.
pub(crate) fn raise_main_window<R: Runtime>(app: &AppHandle<R>) {
  // An app hidden with Cmd+H may stay hidden if only its window is shown.
  #[cfg(target_os = "macos")]
  let _ = app.show();
  if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
    // Focus comes last: it does nothing to a minimized or hidden window. An error means the app is going
    // away, and there is nothing to raise.
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
  }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod order_tests {
  use super::*;
  use tauri::test::MockRuntime;

  fn names(single_instance: bool) -> Vec<&'static str> {
    plugins::<MockRuntime>(single_instance, |_| {}).iter().map(|plugin| plugin.name()).collect()
  }

  #[test]
  fn the_lock_is_the_first_plugin() {
    assert_eq!(names(true), ["single-instance", "fs", "dialog", "persisted-scope"]);
  }

  #[test]
  fn without_the_lock_the_other_plugins_are_the_same() {
    assert_eq!(names(false), ["fs", "dialog", "persisted-scope"]);
  }
}
