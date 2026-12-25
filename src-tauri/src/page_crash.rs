//! The process that draws the page can end (out of memory, a video driver). WebView2 and WebKitGTK then leave the
//! window without our page, and the window cannot be closed: the listener of the dead page still refuses every
//! close. The app loads the page again, and until a load succeeds it destroys the window on the first request to
//! close it (SSD-846). macOS needs none of this: tauri loads a fallen page again itself.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, RunEvent, Runtime, WindowEvent};

use crate::MAIN_WINDOW;

/// The page is loaded again after at most this many falls within `FALL_WINDOW`; the next one is left alone.
const RELOADS_PER_WINDOW: usize = 3;
const FALL_WINDOW: Duration = Duration::from_secs(60);

#[derive(Clone, Copy, Debug, PartialEq)]
enum PageEvent {
  /// The process of the page ended: the page is dead, the engine is not.
  PageGone,
  /// The whole browser engine ended, nothing can be loaded into the window again. Only WebView2 tells.
  #[cfg(any(windows, test))]
  EngineGone,
  /// WebKitGTK says that a load failed, and then that it finished.
  #[cfg(any(target_os = "linux", test))]
  LoadFailed,
  LoadFinished {
    success: bool,
  },
}

#[derive(Debug, PartialEq)]
enum Action {
  Reload,
  Nothing,
}

#[derive(Default)]
struct PageState {
  /// The falls within the last `FALL_WINDOW`.
  falls: Vec<Instant>,
  /// From a fall until a load succeeds.
  gone: bool,
  /// The engine ended or the page fell too often: nothing takes this back.
  for_good: bool,
  /// The load under way has failed, so its end is not a success.
  load_failed: bool,
}

impl PageState {
  fn on(&mut self, event: PageEvent, now: Instant) -> Action {
    match event {
      PageEvent::PageGone => {
        self.falls.retain(|&fall| now.duration_since(fall) < FALL_WINDOW);
        self.falls.push(now);
        self.gone = true;
        // A load cut off by the fall may have failed without finishing.
        self.load_failed = false;
        self.for_good |= self.falls.len() > RELOADS_PER_WINDOW;
        if !self.for_good {
          return Action::Reload;
        }
      }
      #[cfg(any(windows, test))]
      PageEvent::EngineGone => self.for_good = true,
      #[cfg(any(target_os = "linux", test))]
      PageEvent::LoadFailed => self.load_failed = true,
      PageEvent::LoadFinished { success } => {
        if !std::mem::take(&mut self.load_failed) && success {
          self.gone = false;
        }
      }
    }
    Action::Nothing
  }

  /// Whether there is no page to ask about closing the window.
  fn close_without_asking(&self) -> bool {
    self.gone || self.for_good
  }
}

/// The state of the page of the main window, shared by the subscriptions and the handler of the close request.
#[derive(Clone, Default)]
struct MainPage(Arc<Mutex<PageState>>);

impl MainPage {
  fn state(&self) -> MutexGuard<'_, PageState> {
    self.0.lock().unwrap_or_else(PoisonError::into_inner)
  }

  fn on(&self, event: PageEvent) -> Action {
    self.state().on(event, Instant::now())
  }
}

/// Destroys the main window on a request to close it while it has no page. Tauri has already refused the close
/// for the listener of the dead page, and only `destroy` does not ask.
pub(crate) fn on_run_event<R: Runtime>(app: &AppHandle<R>, event: &RunEvent) {
  if let RunEvent::WindowEvent { label, event, .. } = event {
    on_window_event(app, label, event);
  }
}

/// Apart from `on_run_event` for the tests: they can make a `WindowEvent`, but not the `RunEvent` around it.
fn on_window_event<R: Runtime>(app: &AppHandle<R>, label: &str, event: &WindowEvent) {
  if label != MAIN_WINDOW || !matches!(event, WindowEvent::CloseRequested { .. }) {
    return;
  }
  let gone = app.try_state::<MainPage>().is_some_and(|page| page.state().close_without_asking());
  if gone && let Some(window) = app.get_webview_window(MAIN_WINDOW) {
    // An error means the window is going away already.
    let _ = window.destroy();
  }
}

/// Subscribes to the falls and the loads of the page of the main window. Called from `setup`: the window of the
/// config exists by then and `with_webview` runs at once, so no fall comes before the subscription.
#[cfg(any(windows, target_os = "linux"))]
pub(crate) fn watch(app: &tauri::App) {
  let page = MainPage::default();
  app.manage(page.clone());
  let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
    return;
  };
  #[cfg(windows)]
  let reloaded = window.clone();
  let subscribed = window.with_webview(move |platform| {
    #[cfg(windows)]
    if let Err(error) = subscribe(platform, reloaded, page) {
      eprintln!("the page of the window is not watched: {error}");
    }
    #[cfg(target_os = "linux")]
    subscribe(platform, page);
  });
  if let Err(error) = subscribed {
    eprintln!("the page of the window is not watched: {error}");
  }
}

/// The numbers of `COREWEBVIEW2_PROCESS_FAILED_KIND` that leave the window without a page.
#[cfg(any(windows, test))]
const BROWSER_PROCESS_EXITED: i32 = 0;
#[cfg(any(windows, test))]
const RENDER_PROCESS_EXITED: i32 = 1;

/// `None` for every other kind, known or not: the page is alive (a frame, the video or a service process) or may
/// be ("not responding" is also said of a long script).
#[cfg(any(windows, test))]
fn webview2_event(kind: i32) -> Option<PageEvent> {
  match kind {
    BROWSER_PROCESS_EXITED => Some(PageEvent::EngineGone),
    RENDER_PROCESS_EXITED => Some(PageEvent::PageGone),
    _ => None,
  }
}

#[cfg(windows)]
fn subscribe(
  platform: tauri::webview::PlatformWebview,
  window: tauri::WebviewWindow,
  page: MainPage,
) -> webview2_com::Result<()> {
  use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
  };
  use webview2_com::{NavigationCompletedEventHandler, ProcessFailedEventHandler};

  const _: () = {
    assert!(COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED.0 == BROWSER_PROCESS_EXITED);
    assert!(COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED.0 == RENDER_PROCESS_EXITED);
  };

  // SAFETY: a live controller, on the thread of its window.
  let webview = unsafe { platform.controller().CoreWebView2()? };
  // The handlers live as long as the webview does, so the tokens to remove them are not kept.
  let mut token = 0;

  // The loads first: with the falls alone, a page loaded again would still be closed without a question.
  // Not `Builder::on_page_load`: tauri says "finished" of a failed load too.
  let shown = page.clone();
  let loaded = NavigationCompletedEventHandler::create(Box::new(move |_, args| {
    let Some(args) = args else {
      return Ok(());
    };
    let mut success = Default::default();
    // SAFETY: the arguments of the event being handled.
    unsafe { args.IsSuccess(&mut success)? };
    shown.on(PageEvent::LoadFinished { success: success.as_bool() });
    Ok(())
  }));
  // SAFETY: a live webview and handler.
  unsafe { webview.add_NavigationCompleted(&loaded, &mut token)? };

  let failed = ProcessFailedEventHandler::create(Box::new(move |_, args| {
    let Some(args) = args else {
      return Ok(());
    };
    let mut kind = Default::default();
    // SAFETY: the arguments of the event being handled.
    unsafe { args.ProcessFailedKind(&mut kind)? };
    if let Some(event) = webview2_event(kind.0)
      && page.on(event) == Action::Reload
    {
      let window = window.clone();
      // From another thread, so that the event loop reloads after this handler has returned: on the main thread
      // tauri would call `Reload` right here.
      std::thread::spawn(move || window.reload());
    }
    Ok(())
  }));
  // SAFETY: a live webview and handler.
  unsafe { webview.add_ProcessFailed(&failed, &mut token)? };
  Ok(())
}

#[cfg(target_os = "linux")]
fn subscribe(platform: tauri::webview::PlatformWebview, page: MainPage) {
  use webkit2gtk::{LoadEvent, WebViewExt};

  let webview = platform.inner();

  let fallen = page.clone();
  // Whatever the reason (a crash, the memory limit, a call), the page is dead.
  webview.connect_web_process_terminated(move |webview, _| {
    if fallen.on(PageEvent::PageGone) == Action::Reload {
      webview.reload();
    }
  });

  let failed = page.clone();
  webview.connect_load_failed(move |_, _, _, _| {
    failed.on(PageEvent::LoadFailed);
    // `true` keeps WebKit from loading its own error page. After a fall that load would succeed and pass for
    // our page's, and the window could not be closed again.
    failed.state().close_without_asking()
  });

  webview.connect_load_changed(move |_, event| {
    if event == LoadEvent::Finished {
      page.on(PageEvent::LoadFinished { success: true });
    }
  });
}

#[cfg(test)]
mod tests {
  use super::*;
  use tauri::test::{mock_builder, mock_context, noop_assets};
  use tauri::{PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

  const OTHER_WINDOW: &str = "ssd-selfcheck-other";
  const LOADED: PageEvent = PageEvent::LoadFinished { success: true };

  fn state_after(events: &[PageEvent]) -> PageState {
    let mut state = PageState::default();
    let now = Instant::now();
    for &event in events {
      state.on(event, now);
    }
    state
  }

  // S-1: WebKitGTK has three reasons and the subscription reads none of them; all are `PageGone`.
  #[test]
  fn a_fallen_page_is_loaded_again() {
    assert_eq!(webview2_event(1), Some(PageEvent::PageGone));
    let mut state = PageState::default();
    assert_eq!(state.on(PageEvent::PageGone, Instant::now()), Action::Reload);
    assert!(state.close_without_asking());
  }

  // S-2: not responding (2), a frame, utility, sandbox, video, two Ppapi, unknown, and numbers not in the list.
  #[test]
  fn a_failure_that_leaves_the_page_alive_is_no_event() {
    for kind in [2, 3, 4, 5, 6, 7, 8, 9, 10, 42, -1, i32::MIN, i32::MAX] {
      assert_eq!(webview2_event(kind), None, "kind {kind}");
    }
    assert!(!PageState::default().close_without_asking());
  }

  // S-3.
  #[test]
  fn without_the_engine_nothing_is_loaded_and_nothing_takes_the_leave_back() {
    assert_eq!(webview2_event(0), Some(PageEvent::EngineGone));
    let now = Instant::now();
    for order in [
      &[PageEvent::EngineGone][..],
      &[PageEvent::PageGone, PageEvent::EngineGone],
      &[PageEvent::EngineGone, PageEvent::PageGone],
    ] {
      let mut state = PageState::default();
      let mut engine_gone = false;
      for &event in order {
        engine_gone |= event == PageEvent::EngineGone;
        let action = state.on(event, now);
        if engine_gone {
          assert_eq!(action, Action::Nothing, "{order:?}");
        }
      }
      assert!(state.close_without_asking(), "{order:?}");
      state.on(LOADED, now);
      assert!(state.close_without_asking(), "{order:?}, then a load");
    }
  }

  // S-4 and S-5.
  #[test]
  fn the_leave_to_close_lasts_from_the_fall_to_a_successful_load() {
    assert!(!state_after(&[]).close_without_asking());
    assert!(!state_after(&[LOADED]).close_without_asking());
    assert!(state_after(&[PageEvent::PageGone]).close_without_asking());
    assert!(!state_after(&[PageEvent::PageGone, LOADED]).close_without_asking());
  }

  // S-6: Windows says that the load finished without success, Linux that it failed and then finished.
  #[test]
  fn a_failed_load_is_not_a_page() {
    let gone = PageEvent::PageGone;
    let unsuccessful = PageEvent::LoadFinished { success: false };
    assert!(state_after(&[gone, unsuccessful]).close_without_asking());
    assert!(state_after(&[gone, PageEvent::LoadFailed, LOADED]).close_without_asking());
    // The failure belongs to its own load only, and a fall forgets a failure that had no end.
    assert!(!state_after(&[gone, PageEvent::LoadFailed, LOADED, LOADED]).close_without_asking());
    assert!(!state_after(&[PageEvent::LoadFailed, gone, LOADED]).close_without_asking());
  }

  // S-7: the first fall at 0 s, two more within 10 s, each loaded again, the fourth on both sides of a minute.
  #[test]
  fn a_fourth_fall_within_a_minute_of_the_first_is_left_alone() {
    let start = Instant::now();
    let at = |millis| start + Duration::from_millis(millis);
    for (fourth, action) in [
      (59_000, Action::Nothing),
      (59_999, Action::Nothing),
      (60_000, Action::Reload),
      (61_000, Action::Reload),
    ] {
      let mut state = PageState::default();
      for earlier in [0, 5_000, 10_000] {
        assert_eq!(state.on(PageEvent::PageGone, at(earlier)), Action::Reload);
        state.on(LOADED, at(earlier + 1_000));
      }
      assert_eq!(state.on(PageEvent::PageGone, at(fourth)), action, "fourth at {fourth} ms");
      assert!(state.close_without_asking(), "fourth at {fourth} ms");
      state.on(LOADED, at(fourth + 1_000));
      assert_eq!(
        state.close_without_asking(),
        action == Action::Nothing,
        "a load after {fourth} ms"
      );
    }
  }

  // The limit counts the last minute, not the life of the window, and once over it stays over.
  #[test]
  fn the_limit_forgets_old_falls_but_not_that_it_was_passed() {
    let start = Instant::now();
    let at = |secs| start + Duration::from_secs(secs);
    let mut state = PageState::default();
    for minute in 0..5 {
      assert_eq!(state.on(PageEvent::PageGone, at(minute * 60)), Action::Reload, "{minute}");
    }
    let mut over = state_after(&[PageEvent::PageGone; 4]);
    assert_eq!(over.on(PageEvent::PageGone, at(3600)), Action::Nothing);
  }

  /// The windows still there after `requests` requests to close `asked`. The main window and a second one are
  /// open, and each close is refused first, as tauri does for a listening page: only `destroy` removes a window.
  fn windows_left(events: &[PageEvent], asked: &'static str, requests: usize) -> Vec<&'static str> {
    windows_left_with(events, Vec::new(), asked, requests)
  }

  /// `windows_left` with `others`, events of the main window that reach it before the requests.
  fn windows_left_with(
    events: &[PageEvent],
    others: Vec<WindowEvent>,
    asked: &'static str,
    requests: usize,
  ) -> Vec<&'static str> {
    const WINDOWS: [&str; 2] = [MAIN_WINDOW, OTHER_WINDOW];
    let app = mock_builder().build(mock_context(noop_assets())).unwrap();
    for label in WINDOWS {
      WebviewWindowBuilder::new(&app, label, WebviewUrl::default()).build().unwrap();
    }
    let page = MainPage::default();
    for &event in events {
      page.on(event);
    }
    app.manage(page);

    let left = Arc::new(Mutex::new(Vec::new()));
    let seen = left.clone();
    // The mock loop takes one message a turn: the requests, then what `destroy` sent, then the probes.
    let mut turns = 0;
    app.run(move |app, event| {
      let window = |label| app.get_webview_window(label);
      match &event {
        RunEvent::Ready => {
          others.iter().for_each(|other| on_window_event(app, MAIN_WINDOW, other));
          (0..requests).for_each(|_| window(asked).unwrap().close().unwrap());
        }
        RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. } => {
          api.prevent_close();
          if turns <= requests {
            on_run_event(app, &event);
          } else {
            // A removed window gets no close request, so each one that comes is from a window still there.
            seen.lock().unwrap().extend(WINDOWS.into_iter().filter(|w| w == label));
          }
        }
        RunEvent::MainEventsCleared => {
          turns += 1;
          if turns == requests + 1 {
            WINDOWS.into_iter().filter_map(window).for_each(|w| w.close().unwrap());
          } else if turns == requests + 3 {
            WINDOWS.into_iter().filter_map(window).for_each(|w| w.destroy().unwrap());
          }
        }
        _ => {}
      }
    });
    let left = left.lock().unwrap();
    left.clone()
  }

  // S-8 and AC-2: without a fall Rust leaves the question to the page.
  #[test]
  fn a_window_with_its_page_is_not_destroyed() {
    assert_eq!(windows_left(&[], MAIN_WINDOW, 1), [MAIN_WINDOW, OTHER_WINDOW]);
  }

  // S-8: the leave is the main window's alone.
  #[test]
  fn another_window_is_not_destroyed_after_the_main_page_fell() {
    let left = windows_left(&[PageEvent::PageGone], OTHER_WINDOW, 1);
    assert_eq!(left, [MAIN_WINDOW, OTHER_WINDOW]);
  }

  // S-3, S-4 and the control of S-8: the first request destroys, and a second one right after it breaks nothing.
  #[test]
  fn the_main_window_without_its_page_is_destroyed_on_request() {
    assert_eq!(windows_left(&[PageEvent::PageGone], MAIN_WINDOW, 2), [OTHER_WINDOW]);
  }

  // Only a request to close takes the window away: after a fall it stays through every other event.
  #[test]
  fn the_main_window_without_its_page_stays_until_asked_to_close() {
    let others = vec![
      WindowEvent::Focused(true),
      WindowEvent::Focused(false),
      WindowEvent::Resized(PhysicalSize::new(800, 600)),
      WindowEvent::Moved(PhysicalPosition::new(10, 10)),
    ];
    let left = windows_left_with(&[PageEvent::PageGone], others, MAIN_WINDOW, 0);
    assert_eq!(left, [MAIN_WINDOW, OTHER_WINDOW]);
  }

  // S-5 and AC-2.
  #[test]
  fn a_loaded_again_page_is_asked_again() {
    let left = windows_left(&[PageEvent::PageGone, LOADED], MAIN_WINDOW, 1);
    assert_eq!(left, [MAIN_WINDOW, OTHER_WINDOW]);
  }
}
