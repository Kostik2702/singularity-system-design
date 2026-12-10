//! macOS Dock "Quit", logout and restart go through the close request too (SSD-120).
//!
//! They send the app `terminate:` without touching the menu. tao 0.38 implements only
//! `applicationWillTerminate:` on its application delegate (tao app_delegate.rs:76-80), which cannot refuse,
//! so the close guard was skipped. Here `applicationShouldTerminate:` is added to the delegate class at run
//! time: with the `main` window present it cancels the termination and closes the window exactly like the
//! Quit menu item (`menu::request_quit`); the page asks, then destroys the window, and the app exits by
//! itself when its last window is gone. That exit is tao stopping its run loop (`NSApp.stop`, tao
//! app_state.rs:411-417), not `terminate:`, so it does not come back here. Without the window it allows
//! the termination. A logout or restart that was cancelled stays cancelled: the answer is `Cancel`, not `Later`.

use super::menu::request_quit;
use crate::MAIN_WINDOW;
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
  let ns_application = AnyClass::get(c"NSApplication").expect("AppKit is linked");
  // SAFETY: `sharedApplication` and `delegate` are plain messages with the signatures used here.
  let ns_app: Retained<AnyObject> = unsafe { msg_send![ns_application, sharedApplication] };
  let delegate: Option<Retained<AnyObject>> = unsafe { msg_send![&*ns_app, delegate] };
  let Some(delegate) = delegate else {
    eprintln!("terminate guard: the application has no delegate, Dock Quit is not guarded");
    return;
  };
  // SAFETY: both are `extern "C-unwind"` fn pointers of the same size.
  let imp = unsafe { std::mem::transmute::<ShouldTerminate, Imp>(should_terminate) };
  let class = std::ptr::from_ref(delegate.class()).cast_mut();
  // SAFETY: the method is added with the encoding `NSUInteger (id, SEL, id)` that
  // `applicationShouldTerminate:` has.
  let added =
    unsafe { class_addMethod(class, sel!(applicationShouldTerminate:), imp, c"Q@:@".as_ptr()) };
  if !added.as_bool() {
    eprintln!("terminate guard: the delegate class already has applicationShouldTerminate:");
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

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn terminate_replies_are_the_appkit_values() {
    // NSApplicationTerminateReply: NSTerminateCancel = 0, NSTerminateNow = 1; a swap turns Quit into a no-op or a bypass.
    assert_eq!(TERMINATE_CANCEL, 0);
    assert_eq!(TERMINATE_NOW, 1);
  }

  #[test]
  fn guard_is_installed_under_application_should_terminate() {
    // The only selector the guard registers; tao's own `applicationWillTerminate:` cannot refuse a quit.
    let source = include_str!("terminate_guard.rs");
    let installed = format!("{}(applicationShouldTerminate:)", "sel!");
    let wrong = format!("{}(applicationWillTerminate:)", "sel!");
    assert_eq!(source.matches(&installed).count(), 1);
    assert_eq!(source.matches(&wrong).count(), 0);
  }
}
