//! The lock between two real processes (SSD-797, S-1…S-6 and S-17).
//!
//! The test binary launches itself: `one_process_of_the_app` is one process of the app, built by the same
//! `add_plugins` as `run`, with the lock on (in a debug build `run` itself leaves it off). Every test has an
//! identifier of its own and a home folder of its own, so nothing here meets the installed app or its settings.
//!
//! A process that is ready lives until it is told to quit. So a second process that ends by itself with code 0
//! has handed over to the first one, and one that says "ready" has not.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Write, stdin, stdout};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, ExitStatus, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};
use std::{env, fs, thread};

use tauri::Manager;
use tauri::test::{mock_builder, mock_context, noop_assets};

use super::add_plugins;
use crate::test_support::TestDir;

const ONE_PROCESS: &str = "single_instance::tests::one_process_of_the_app";
const ID: &str = "SSD797_ID";
const NO_LOCK: &str = "SSD797_NO_LOCK";
const HUNG: &str = "SSD797_HUNG";
/// Tells a line of the process from the lines of the test harness, which may start on the same line.
const MARK: &str = "@ssd797 ";

/// NFR-2: how soon a second process ends when the first one answers.
const HANDED_OVER_WITHIN: Duration = Duration::from_secs(2);
/// NFR-2: the same when the first one handles no messages (the plugin on Windows waits for 10 s).
const HUNG_FIRST_WITHIN: Duration = Duration::from_secs(15);
/// Nothing is measured with it: a step that takes longer is a broken test or a broken app, not a slow one.
const STUCK: Duration = Duration::from_secs(30);

// ---- One process of the app ----

fn say(line: &str) {
  let mut out = stdout().lock();
  writeln!(out, "{MARK}{line}").and_then(|()| out.flush()).expect("the test reads the output");
}

/// Says "here", builds the app when told "go", says "ready" and lives until told "quit". The end of its input
/// (the test process is gone) means "quit" too, so no process outlives the tests.
#[test]
#[ignore = "launched by the other tests of this file"]
fn one_process_of_the_app() {
  let Ok(identifier) = env::var(ID) else { return };
  let (tell, orders) = channel();
  thread::spawn(move || stdin().lines().map_while(Result::ok).try_for_each(|line| tell.send(line)));
  say("here");
  if orders.recv().is_err() {
    return;
  }

  let mut context = mock_context(noop_assets());
  context.config_mut().identifier = identifier;
  let app = add_plugins(mock_builder(), env::var_os(NO_LOCK).is_none(), |_| say("raised"))
    .build(context)
    .expect("the app must build");
  say(&format!("ready {}", app.path().app_data_dir().expect("data folder").display()));

  let hung = env::var_os(HUNG).is_some();
  while orders.recv_timeout(Duration::from_millis(5)) == Err(RecvTimeoutError::Timeout) {
    if !hung {
      handle_messages();
    }
  }
  app.cleanup_before_exit();
  say("bye");
}

/// What the event loop of the app does on Windows: a second process is heard through a window of the thread
/// that built the app. On the other systems it is heard on a thread of its own.
#[cfg(windows)]
fn handle_messages() {
  use windows_sys::Win32::UI::WindowsAndMessaging::{
    DispatchMessageW, MSG, PM_REMOVE, PeekMessageW, TranslateMessage,
  };
  // SAFETY: `MSG` is plain data, valid when zeroed, and lives through the calls that get its address.
  unsafe {
    let mut message: MSG = std::mem::zeroed();
    while PeekMessageW(&mut message, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
      TranslateMessage(&message);
      DispatchMessageW(&message);
    }
  }
}

#[cfg(not(windows))]
fn handle_messages() {}

// ---- The test's side ----

/// One identifier and what the processes with it leave on disk. Declare it before the processes: they are
/// dropped (killed) first, then the files go.
struct Stage {
  identifier: String,
  home: TestDir,
}

impl Stage {
  fn new() -> Self {
    let random = RandomState::new().build_hasher().finish();
    Self {
      identifier: format!("test.ssd797.p{}.r{random:x}", std::process::id()),
      home: TestDir::new("two-processes"),
    }
  }

  /// A process that waits for `go`.
  fn launch(&self, settings: &[(&str, &str)]) -> Process {
    Process::launch(self, settings)
  }

  /// A process that is ready, holds the lock and hears the later ones.
  fn first(&self, settings: &[(&str, &str)]) -> Process {
    let mut first = self.launch(settings);
    first.go();
    match first.outcome(STUCK) {
      Outcome::Ready => {}
      Outcome::Ended(status) => {
        panic!("the first process must get ready at the first attempt, it ended: {status}")
      }
    }
    #[cfg(target_os = "macos")]
    self.wait_for_the_socket(&first);
    first
  }

  /// Launches one more process and checks that it hands over to `first` and ends (S-1).
  fn hands_over(&self, first: &Process, which: &str) {
    self.ends_without_getting_ready(which, HANDED_OVER_WITHIN);
    assert_eq!(first.next_line(STUCK), "raised", "{which}: the first process must hear of it");
  }

  fn ends_without_getting_ready(&self, which: &str, limit: Duration) {
    let mut later = self.launch(&[]);
    later.go();
    match later.outcome(limit) {
      Outcome::Ready => panic!("{which}: it got ready next to a running one. {}", why_no_lock()),
      Outcome::Ended(status) => assert_eq!(status.code(), Some(0), "{which}: a wrong exit code"),
    }
  }

  /// The plugin binds its socket some time after `build`. A connection is the sign that it listens (a file alone
  /// may be left from a killed process); the plugin takes the empty message for a launch, and that call is eaten here.
  #[cfg(target_os = "macos")]
  fn wait_for_the_socket(&self, first: &Process) {
    let since = Instant::now();
    while let Err(error) = std::os::unix::net::UnixStream::connect(self.socket()) {
      assert!(since.elapsed() < STUCK, "no one listens on the socket: {error}. {}", why_no_lock());
      thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(first.next_line(STUCK), "raised", "the first process must hear the test's own call");
  }

  #[cfg(target_os = "macos")]
  fn socket(&self) -> PathBuf {
    PathBuf::from(format!("/tmp/{}_si.sock", self.identifier.replace('.', "_")))
  }
}

impl Drop for Stage {
  fn drop(&mut self) {
    #[cfg(target_os = "macos")]
    let _ = fs::remove_file(self.socket());
  }
}

enum Outcome {
  Ready,
  /// By itself.
  Ended(ExitStatus),
}

struct Process {
  child: Child,
  orders: ChildStdin,
  lines: Receiver<String>,
  told_to_go: Instant,
  /// The folder of the app's settings and saved folder rights; known when the process is ready.
  data: Option<PathBuf>,
  identifier: String,
}

impl Process {
  fn launch(stage: &Stage, settings: &[(&str, &str)]) -> Self {
    let mut child = Command::new(env::current_exe().expect("the test binary"))
      .args(["--exact", ONE_PROCESS, "--include-ignored", "--nocapture"])
      .env(ID, &stage.identifier)
      // The data folder of the test goes to a temporary home. Windows asks the system instead of the environment:
      // there it is `%APPDATA%\<identifier>`, removed when the process is dropped.
      .env("HOME", stage.home.path())
      .env_remove("XDG_DATA_HOME")
      .envs(settings.iter().copied())
      .stdin(Stdio::piped())
      .stdout(Stdio::piped())
      .spawn()
      .expect("the test binary must start");
    let output = BufReader::new(child.stdout.take().expect("piped"));
    let (pass, lines) = channel();
    thread::spawn(move || {
      for line in output.lines().map_while(Result::ok) {
        if let Some((_, said)) = line.split_once(MARK) {
          let _ = pass.send(said.to_owned());
        }
      }
    });
    let process = Self {
      orders: child.stdin.take().expect("piped"),
      child,
      lines,
      told_to_go: Instant::now(),
      data: None,
      identifier: stage.identifier.clone(),
    };
    assert_eq!(process.next_line(STUCK), "here", "the process must run {ONE_PROCESS}");
    process
  }

  fn go(&mut self) {
    self.told_to_go = Instant::now();
    writeln!(self.orders, "go").expect("the process waits for it");
  }

  /// The next thing the process says.
  fn next_line(&self, limit: Duration) -> String {
    match self.lines.recv_timeout(limit) {
      Ok(line) => line,
      Err(RecvTimeoutError::Timeout) => format!("nothing in {limit:?}"),
      Err(RecvTimeoutError::Disconnected) => "nothing: the process has ended".to_owned(),
    }
  }

  /// Which comes first after `go`: the process is ready or it ends.
  fn outcome(&mut self, limit: Duration) -> Outcome {
    loop {
      if let Ok(line) = self.lines.try_recv() {
        // Of two processes launched at once the winner may hear of the other one before it says "ready".
        if line == "raised" {
          continue;
        }
        let data = line.strip_prefix("ready ").unwrap_or_else(|| panic!("ready, not {line:?}"));
        self.data = Some(PathBuf::from(data));
        return Outcome::Ready;
      }
      if let Some(status) = self.child.try_wait().expect("the state of the process") {
        return Outcome::Ended(status);
      }
      let took = self.told_to_go.elapsed();
      assert!(took < limit, "the process neither got ready nor ended in {limit:?}: it hangs");
      thread::sleep(Duration::from_millis(5));
    }
  }

  /// The usual end of the app. Gives how many calls it got that no one asked about.
  fn quit(mut self) -> usize {
    writeln!(self.orders, "quit").expect("the process must still run");
    let mut calls = 0;
    loop {
      match self.next_line(STUCK).as_str() {
        "raised" => calls += 1,
        "bye" => break,
        other => panic!("the process must end the usual way, it said: {other}"),
      }
    }
    let status = self.child.wait().expect("the end of the process");
    assert_eq!(status.code(), Some(0), "the usual end of the first process");
    calls
  }

  fn saved_scope(&self) -> PathBuf {
    self.data.as_ref().expect("the process is ready").join(".persisted-scope")
  }
}

impl Drop for Process {
  fn drop(&mut self) {
    let _ = self.child.kill();
    let _ = self.child.wait();
    // Only a folder named after the random identifier of the test is ever removed.
    if let Some(data) = self.data.take().filter(|data| data.ends_with(&self.identifier)) {
      let _ = fs::remove_dir_all(data);
    }
  }
}

/// Tells a machine without the lock's means from a broken lock (S-19).
#[cfg(target_os = "linux")]
fn why_no_lock() -> String {
  use std::os::unix::fs::MetadataExt;
  let set = env::var("DBUS_SESSION_BUS_ADDRESS").ok();
  // The same place the plugin looks at (zbus, address/mod.rs).
  let address = set.clone().unwrap_or_else(|| {
    let uid = fs::metadata("/proc/self").map_or(0, |me| me.uid());
    let folder = env::var("XDG_RUNTIME_DIR").unwrap_or_else(|_| format!("/run/user/{uid}"));
    format!("unix:path={folder}/bus")
  });
  let path = address.split([':', ',']).find_map(|part| part.strip_prefix("path="));
  let bus = match path.map(std::os::unix::net::UnixStream::connect) {
    Some(Ok(_)) => "a bus answers there, so the lock itself does not work".to_owned(),
    Some(Err(error)) => {
      format!("NO D-BUS SESSION BUS there ({error}): run `dbus-run-session -- cargo test`")
    }
    None => "not a socket path, not checked".to_owned(),
  };
  format!(
    "The lock is a name on the D-Bus session bus. DBUS_SESSION_BUS_ADDRESS={set:?}, {address}: {bus}"
  )
}

#[cfg(not(target_os = "linux"))]
fn why_no_lock() -> String {
  "The lock does not work".to_owned()
}

// ---- The scenarios ----

/// S-1.
#[test]
fn a_later_process_hands_over_and_ends() {
  let stage = Stage::new();
  let first = stage.first(&[]);
  stage.hands_over(&first, "the second process");
  stage.hands_over(&first, "the third process");
  assert_eq!(first.quit(), 0, "calls over one for each launch");
}

/// S-2, the usual end.
#[test]
fn after_a_usual_end_the_next_process_starts_and_locks_again() {
  let stage = Stage::new();
  stage.first(&[]).quit();
  let next = stage.first(&[]);
  stage.hands_over(&next, "a launch next to the new process");
}

/// S-2, the end of a crash or of a forced quit.
#[test]
fn after_a_kill_the_next_process_starts_and_locks_again() {
  let stage = Stage::new();
  drop(stage.first(&[]));
  let next = stage.first(&[]);
  stage.hands_over(&next, "a launch next to the new process");
}

/// S-3. The hand-over at the end is the control: the first process does hear calls, in the order they are made.
#[test]
fn the_lock_stops_neither_a_process_without_it_nor_another_app() {
  let stage = Stage::new();
  let other = Stage::new();
  let first = stage.first(&[]);
  let mut debug_build = stage.launch(&[(NO_LOCK, "1")]);
  debug_build.go();
  assert!(matches!(debug_build.outcome(STUCK), Outcome::Ready), "the lock is off: it must start");
  let mut other_app = other.launch(&[]);
  other_app.go();
  assert!(matches!(other_app.outcome(STUCK), Outcome::Ready), "another identifier: it must start");
  stage.hands_over(&first, "a process with the lock and the same identifier");
  assert_eq!(first.quit(), 0, "calls from the processes the lock is not for");
}

/// S-4. persisted-scope rewrites its file at every start, so the file shows how far a process got.
#[test]
fn a_later_process_does_not_reach_the_saved_folder_rights() {
  const FOREIGN: &[u8] = b"not a saved scope";
  let kept = |saved: &Path| fs::read(saved).expect("the file stays") == FOREIGN;
  let stage = Stage::new();
  let first = stage.first(&[]);
  let saved = first.saved_scope();
  fs::create_dir_all(saved.parent().expect("data folder")).expect("create the data folder");
  fs::write(&saved, FOREIGN).expect("write the foreign bytes");

  stage.hands_over(&first, "the second process");
  assert!(kept(&saved), "the second process reached persisted-scope: the file is rewritten");

  assert_eq!(first.quit(), 0, "calls over one for the launch");
  fs::create_dir_all(saved.parent().expect("data folder")).expect("create the data folder");
  fs::write(&saved, FOREIGN).expect("write the foreign bytes");
  let _alone = stage.first(&[]);
  assert!(!kept(&saved), "control: a process that starts must rewrite the file");
}

/// S-5. The hand-over at the end is the control: only the obstacle kept the second process from the first one.
#[cfg(any(target_os = "linux", target_os = "macos"))]
#[test]
fn a_process_that_cannot_ask_starts_as_usual() {
  let stage = Stage::new();
  let first = stage.first(&[]);
  #[cfg(target_os = "linux")]
  let obstacle = [("DBUS_SESSION_BUS_ADDRESS", "unix:path=/nonexistent/ssd797-bus")];
  #[cfg(target_os = "macos")]
  let obstacle = [];
  #[cfg(target_os = "macos")]
  let rights = |mode| {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(stage.socket(), fs::Permissions::from_mode(mode)).expect("socket rights");
  };

  #[cfg(target_os = "macos")]
  rights(0o000);
  let mut second = stage.launch(&obstacle);
  second.go();
  assert!(matches!(second.outcome(STUCK), Outcome::Ready), "it cannot ask, so it must start");

  #[cfg(target_os = "macos")]
  rights(0o700);
  stage.hands_over(&first, "a process that can ask");
  assert_eq!(first.quit(), 0, "calls from the process that could not ask");
}

/// S-6. On macOS two winners are a known limit (G-6): the socket is bound after the check.
#[test]
fn of_two_processes_launched_at_once_one_starts() {
  for round in 1..=10 {
    let stage = Stage::new();
    let mut pair = [stage.launch(&[]), stage.launch(&[])];
    for process in &mut pair {
      process.go();
    }
    let mut ready = 0;
    for process in &mut pair {
      match process.outcome(STUCK) {
        Outcome::Ready => ready += 1,
        Outcome::Ended(status) => {
          assert_eq!(status.code(), Some(0), "round {round}: the one that gives way");
        }
      }
    }
    assert!(ready >= 1, "round {round}: no process started");
    if !cfg!(target_os = "macos") {
      assert_eq!(ready, 1, "round {round}: both started. {}", why_no_lock());
    }
  }
}

/// S-17. The first process holds the lock and its main thread handles nothing. Only on Windows does the second one wait
/// for it; elsewhere the call is taken on another thread, and the second process ends as soon as ever.
#[test]
fn a_hung_first_process_does_not_hang_the_second() {
  let stage = Stage::new();
  let first = stage.first(&[(HUNG, "1")]);
  stage.ends_without_getting_ready("next to a hung process", HUNG_FIRST_WITHIN);
  if cfg!(windows) {
    let heard = first.lines.try_recv();
    assert!(heard.is_err(), "the test is broken, the first process was not hung: {heard:?}");
  }
}
