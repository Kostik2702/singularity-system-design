//! macOS application menu whose Quit goes through the window's close request (SSD-106).
//!
//! The default menu's Quit is the system `terminate:`: it never sends the window a close request, so the
//! page's "unsaved work" question (the close guard) is skipped and the app exits (`RunEvent::Exit`, which
//! cannot be prevented). Here Quit is an ordinary item that closes the `main` window, exactly like the red
//! button: the page asks, then destroys the window, and the app exits when its last window is gone.
//! Everything else repeats `tauri::menu::Menu::default` (tauri 2.13), plus Show All. Dock "Quit", logout
//! and restart do not use this menu: they are handled by `terminate_guard`; only `kill` still ends the app
//! without the question.

use crate::MAIN_WINDOW;
use tauri::menu::{
  AboutMetadata, HELP_SUBMENU_ID, Menu, MenuItem, PredefinedMenuItem, Submenu, WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Manager, Wry};

const QUIT_ID: &str = "ssd-quit";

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
