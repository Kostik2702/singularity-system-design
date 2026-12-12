//! Crash-safe file write (SSD-109): the `write_file_atomic` command.
//!
//! The fs plugin writes with `write_all` and never `sync_all` (tauri-plugin-fs 2.8.0 commands.rs:1202), so
//! "write a temporary file, then rename it over the target" can still leave an empty or old file after a
//! power loss: the rename may reach the disk before the data does. Here the order is: create a hidden
//! temporary file next to the target, write, flush it (`durable::sync_file`), rename it over the target, flush the
//! folder.
//!
//! `File::sync_all` is `fcntl(F_FULLFSYNC)` on Apple platforms (std sys/fs/unix.rs `fsync`, `target_vendor =
//! "apple"`) with no fallback when a volume refuses it, so on macOS `sync_file` falls back to a plain `fsync`
//! when the full flush is refused as "not supported"; on other Unix `sync_all` is `fsync`, on Windows
//! `FlushFileBuffers`. A flush refused as "not supported" (an error number of the host's `*_UNSUPPORTED`
//! table: a volume or device that cannot flush) does not fail the write: the file is written without the
//! flush and a line goes to stderr. Any other error (EIO, ENOSPC, EDQUOT, EROFS, a number not in the table)
//! is a failed write, with no second try: after an I/O error a repeated `fsync` often returns 0, and the
//! rename would replace a good old file with data that may never have reached the disk.
//! A Unix folder is flushed by opening it and flushing that. Windows has no such call for a folder (std's
//! `rename` is `MoveFileExW(MOVEFILE_REPLACE_EXISTING)` without write-through, sys/fs/windows.rs `rename`);
//! there the rename relies on the NTFS metadata journal. A failed folder flush after the rename is logged,
//! not returned: the file is already replaced and its content flushed.
//!
//! The command is granted by the app permission `allow-write-file-atomic` (permissions/app/write-file-atomic.toml),
//! which capabilities/default.json gives to the `main` window only. The path is checked again inside the command,
//! as a second defence, against the same scope the fs plugin's commands use (see `fs_scope::Policy`): both the
//! target and the temporary file.

use std::ffi::OsString;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::ipc::{InvokeBody, Request};
use tauri::{Runtime, Webview};

use crate::durable::{HOST_UNSUPPORTED, flush_folder, sync_file, tolerate_unsupported};
use crate::error::CommandError;
use crate::fs_scope::{FsGrant, Policy, is_windows_alias, safe_path};

/// `.<name>.<nonce>.tmp`, the nonce being `<pid>g<start>g<counter>` in hex (`g` cannot be a digit, so the
/// parts never run together): the shape `isTempFileName` (src/storage/adapters/temp-file-name.ts,
/// `[0-9a-z]+`) recognizes, so leftovers of a crash are cleaned up by the app. Two writes of one process
/// differ by the counter; two processes alive together differ by the pid; a process that reuses the pid of
/// a crashed one differs by `start`, a per-process value taken from the clock at the first write. Each part
/// is at most 8 hex digits (`u32`), so the nonce is at most 26 characters.
fn temp_name(name: &std::ffi::OsStr) -> OsString {
  static COUNTER: AtomicU32 = AtomicU32::new(0);
  static START: OnceLock<u32> = OnceLock::new();
  let start = *START.get_or_init(|| {
    // The low 32 bits of the nanosecond clock: only a tie-breaker between processes of one pid.
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u32)
  });
  temp_name_of(name, std::process::id(), start, COUNTER.fetch_add(1, Ordering::Relaxed))
}

fn temp_name_of(name: &std::ffi::OsStr, pid: u32, start: u32, count: u32) -> OsString {
  let mut temp = OsString::from(".");
  temp.push(name);
  temp.push(format!(".{pid:x}g{start:x}g{count:x}.tmp"));
  temp
}

/// Writes `data` to `target` so that a crash leaves either the old file or the new one. A name that
/// Windows turns into another one (`is_windows_alias`) is refused first, then `authorize` is asked about the
/// target and about the temporary file, all before anything is created. On an error before the rename (a
/// real failure of the file flush included) the target is untouched and the temporary file is removed.
fn write_atomic(
  target: &Path,
  data: &[u8],
  authorize: &dyn Fn(&Path) -> Result<(), CommandError>,
) -> Result<(), CommandError> {
  write_atomic_with(target, data, authorize, &sync_file, &flush_folder, &log_to_stderr)
}

/// Where the lines of `write_atomic_with` go in the app.
fn log_to_stderr(line: &str) {
  eprintln!("{line}");
}

/// `write_atomic` with the file flush, the folder flush and the log given, so that a test can see when the
/// file is flushed, make either fail and read the lines that are logged. `flush_file` answers with the raw
/// error of the system; "not supported" is told from a real failure here, by the table of the host.
fn write_atomic_with(
  target: &Path,
  data: &[u8],
  authorize: &dyn Fn(&Path) -> Result<(), CommandError>,
  flush_file: &dyn Fn(&fs::File) -> io::Result<()>,
  flush_dir: &dyn Fn(&Path) -> io::Result<()>,
  log: &dyn Fn(&str),
) -> Result<(), CommandError> {
  if target.file_name().is_some_and(is_windows_alias) {
    return Err(CommandError::forbidden(target));
  }
  authorize(target)?;
  let (Some(dir), Some(name)) = (target.parent(), target.file_name()) else {
    return Err(CommandError::no_file_name(target));
  };
  let temp = dir.join(temp_name(name));
  authorize(&temp)?;

  // `create_new`: never follow or reuse a file that is already there; it is not ours to remove either.
  let mut file = OpenOptions::new()
    .write(true)
    .create_new(true)
    .open(&temp)
    .map_err(|e| CommandError::io("create the temporary file", &temp, e))?;
  let flushed = file
    .write_all(data)
    .and_then(|()| tolerate_unsupported(HOST_UNSUPPORTED, flush_file(&file)))
    .map_err(|e| CommandError::io("write", &temp, e));
  let written = match flushed {
    Ok(None) => Ok(()),
    Ok(Some(error)) => {
      log(&format!(
        "write_file_atomic: {}",
        CommandError::io("flush (not supported here, written without it)", &temp, error)
      ));
      Ok(())
    }
    Err(error) => Err(error),
  };
  // The handle is closed before the rename (Windows cannot rename an open file).
  drop(file);
  let swapped = written.and_then(|()| {
    fs::rename(&temp, target).map_err(|source| CommandError::Replace {
      target: target.to_path_buf(),
      temp: temp.clone(),
      source,
    })
  });
  if let Err(error) = swapped {
    let _ = fs::remove_file(&temp);
    return Err(error);
  }
  // The file is replaced and its content was flushed before the rename, so a failure to flush the folder
  // is not a failed write: the data is in place, only the durability of the rename itself through a power
  // loss is not guaranteed. Reporting it would show "not saved" for a file that is saved.
  if let Err(error) = flush_dir(dir) {
    log(&format!("write_file_atomic: {}", CommandError::io("flush the folder", dir, error)));
  }
  Ok(())
}

/// `%XX` escapes of a header value (what JS `encodeURIComponent` made) back to the path.
fn decode_path(raw: &[u8]) -> Result<String, CommandError> {
  let mut bytes = Vec::with_capacity(raw.len());
  let mut rest = raw.iter();
  while let Some(&byte) = rest.next() {
    if byte != b'%' {
      bytes.push(byte);
      continue;
    }
    let hex = |b: Option<&u8>| {
      b.and_then(|b| (*b as char).to_digit(16))
        .ok_or(CommandError::BadRequest("bad percent escape in the path"))
    };
    let high = hex(rest.next())?;
    let low = hex(rest.next())?;
    // Two hex digits: at most 0xFF.
    bytes.push((high * 16 + low) as u8);
  }
  String::from_utf8(bytes).map_err(|_| CommandError::BadRequest("path is not a valid UTF-8"))
}

/// The path of the request header.
fn path_from_header(raw: &[u8]) -> Result<PathBuf, CommandError> {
  safe_path(decode_path(raw)?)
}

/// Request: raw body = the bytes, header `path` = the percent-encoded path (like the plugin's `write_file`).
#[tauri::command]
pub(crate) async fn write_file_atomic<R: Runtime>(
  webview: Webview<R>,
  grant: FsGrant,
  request: Request<'_>,
) -> Result<(), CommandError> {
  let raw = request.headers().get("path").ok_or(CommandError::BadRequest("missing file path"))?;
  let path = path_from_header(raw.as_bytes())?;
  let InvokeBody::Raw(data) = request.body() else {
    return Err(CommandError::BadRequest("unexpected invoke body"));
  };
  let policy = Policy::new(&webview, &grant)?;
  write_atomic(&path, data, &|p| policy.authorize(p))
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::durable::real_errors::{HOST_REAL, os};
  use crate::durable::spy::{FLUSHED_FILES, FLUSHED_FOLDERS};
  use crate::fs_scope::resolve_real_path;
  use crate::test_support::{Home, TestDir, header_for, ipc_app, percent};
  use tauri::path::SafePathBuf;

  /// Allows everything that really lies below `root`, resolving links like `Policy::authorize` does.
  fn below(root: &Path) -> impl Fn(&Path) -> Result<(), CommandError> {
    let root = fs::canonicalize(root).expect("root");
    move |path| {
      let real = resolve_real_path(path).map_err(|_| CommandError::forbidden(path))?;
      if real.starts_with(&root) { Ok(()) } else { Err(CommandError::forbidden(path)) }
    }
  }

  const LOG_CHILD_LINE: &str = "SSD_LOG_TO_STDERR_CHILD_LINE";

  /// Does something only as the child process of `log_to_stderr_writes_the_line_and_a_newline_to_stderr_only`:
  /// logs the line from the variable. Without it (the normal run) it does nothing and writes nothing.
  #[test]
  fn log_to_stderr_child_process() {
    if let Some(line) = std::env::var_os(LOG_CHILD_LINE) {
      log_to_stderr(line.to_str().expect("utf-8 line"));
    }
  }

  /// libtest captures the stderr of a test in the same process, so the line is read from a child that runs with
  /// `--nocapture`: stderr is exactly `<line>\n` (nothing added, nothing cut), and stdout has no part of the line.
  #[test]
  fn log_to_stderr_writes_the_line_and_a_newline_to_stderr_only() {
    let line = "atomic write: flush of «a.json» failed (code 5)\t end  ";
    let output = std::process::Command::new(std::env::current_exe().expect("test binary"))
      .args([
        "--exact",
        "atomic_write::tests::log_to_stderr_child_process",
        "--nocapture",
        "--test-threads=1",
      ])
      .env(LOG_CHILD_LINE, line)
      .output()
      .expect("child process");
    assert!(output.status.success(), "child: {output:?}");
    assert_eq!(String::from_utf8(output.stderr).expect("utf-8 stderr"), format!("{line}\n"));
    let stdout = String::from_utf8(output.stdout).expect("utf-8 stdout");
    assert!(stdout.contains("running 1 test"), "the child did not run: {stdout:?}");
    assert!(!stdout.contains("atomic write"), "the line went to stdout: {stdout:?}");
  }

  #[test]
  fn writes_a_new_file() {
    let dir = TestDir::new("new");
    let target = dir.path().join("a.json");
    write_atomic(&target, b"{\"v\":1}", &below(dir.path())).expect("write");
    assert_eq!(fs::read(&target).expect("read"), b"{\"v\":1}");
    assert_eq!(dir.names(dir.path()), ["a.json"]);
  }

  #[test]
  fn replaces_an_existing_file_and_binary_content() {
    let dir = TestDir::new("replace");
    let target = dir.path().join("a.png");
    fs::write(&target, b"old content that is longer").expect("seed");
    let png = [0x89, b'P', b'N', b'G', 0, 0xff, 0x1a, 0];
    write_atomic(&target, &png, &below(dir.path())).expect("write");
    assert_eq!(fs::read(&target).expect("read"), png);
    assert_eq!(dir.names(dir.path()), ["a.png"]);
  }

  #[test]
  fn an_empty_body_makes_an_empty_file() {
    let dir = TestDir::new("empty");
    let target = dir.path().join("a.txt");
    fs::write(&target, b"old").expect("seed");
    write_atomic(&target, b"", &below(dir.path())).expect("write");
    assert_eq!(fs::read(&target).expect("read"), b"");
  }

  #[test]
  fn refuses_a_target_outside_the_allowed_folder_and_creates_nothing() {
    let root = TestDir::new("allowed");
    let outside = TestDir::new("outside");
    let target = outside.path().join("a.json");
    let error =
      write_atomic(&target, b"x", &below(root.path())).expect_err("must refuse").to_string();
    assert!(error.contains("forbidden path"), "{error}");
    assert!(outside.names(outside.path()).is_empty());
    assert!(root.names(root.path()).is_empty());
  }

  #[test]
  fn refuses_when_only_the_temporary_file_is_outside_the_scope() {
    let dir = TestDir::new("tempscope");
    let target = dir.path().join("a.json");
    fs::write(&target, b"old").expect("seed");
    // A scope that, like a literal-leading-dot scope, lets the target through but not a hidden sibling.
    let no_hidden = |path: &Path| {
      let hidden = path.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.'));
      if hidden { Err(CommandError::forbidden(path)) } else { Ok(()) }
    };
    let error = write_atomic(&target, b"new", &no_hidden).expect_err("must refuse").to_string();
    assert!(error.contains("forbidden path"), "{error}");
    assert_eq!(fs::read(&target).expect("read"), b"old");
    assert_eq!(dir.names(dir.path()), ["a.json"]);
  }

  #[test]
  fn an_error_leaves_no_temporary_file_and_the_target_untouched() {
    let dir = TestDir::new("fail");
    // A directory cannot be replaced by a file: the rename fails after the temporary file was written.
    let target = dir.path().join("taken");
    fs::create_dir(&target).expect("dir");
    fs::write(target.join("inner.txt"), b"keep").expect("seed");
    let error =
      write_atomic(&target, b"new", &below(dir.path())).expect_err("rename must fail").to_string();
    assert!(error.contains("failed to replace"), "{error}");
    assert_eq!(dir.names(dir.path()), ["taken"]);
    assert_eq!(fs::read(target.join("inner.txt")).expect("read"), b"keep");
  }

  #[test]
  fn a_missing_folder_is_an_error_and_creates_nothing() {
    let dir = TestDir::new("nofolder");
    let target = dir.path().join("missing").join("a.json");
    let error = write_atomic(&target, b"x", &below(dir.path())).expect_err("must fail").to_string();
    assert!(error.contains("failed to create the temporary file"), "{error}");
    assert!(dir.names(dir.path()).is_empty());
  }

  #[test]
  fn a_path_without_a_file_name_is_refused() {
    let dir = TestDir::new("noname");
    let error = write_atomic(Path::new("/"), b"x", &|_| Ok(())).expect_err("must fail").to_string();
    assert!(error.contains("no file name"), "{error}");
    assert!(dir.names(dir.path()).is_empty());
  }

  #[test]
  fn the_temporary_name_has_the_shape_the_app_cleans_up() {
    // src/storage/adapters/temp-file-name.ts: /^\..+\.[0-9a-z]+\.tmp$/
    let name = temp_name(std::ffi::OsStr::new("project.json")).into_string().expect("utf-8");
    let inner = name
      .strip_prefix(".project.json.")
      .and_then(|rest| rest.strip_suffix(".tmp"))
      .expect("shape");
    // pid, start and counter, each in hex, apart by `g`: [0-9a-z]+ as a whole.
    let parts: Vec<&str> = inner.split('g').collect();
    assert_eq!(parts.len(), 3, "{inner}");
    for part in parts {
      assert!(!part.is_empty() && part.chars().all(|c| c.is_ascii_hexdigit()), "{inner}");
      assert!(!part.chars().any(|c| c.is_ascii_uppercase()), "{inner}");
    }
    // Two writes in a row in this process.
    assert_ne!(OsString::from(name), temp_name(std::ffi::OsStr::new("project.json")));
  }

  #[test]
  fn the_temporary_name_tail_is_at_most_26_characters_and_differs_by_process_and_by_write() {
    let name = std::ffi::OsStr::new("a.json");
    let tail = |name: OsString| {
      let name = name.into_string().expect("utf-8");
      name
        .strip_prefix(".a.json.")
        .and_then(|rest| rest.strip_suffix(".tmp"))
        .expect("shape")
        .to_string()
    };
    // The longest a nonce can be: every part is a `u32` at its largest.
    let longest = tail(temp_name_of(name, u32::MAX, u32::MAX, u32::MAX));
    assert_eq!(longest, "ffffffffgffffffffgffffffff");
    assert_eq!(longest.len(), 26);
    // The real one, with a real counter and pid, is shorter still.
    assert!(tail(temp_name(name)).len() <= 26);
    // Same everything but one part: all different.
    let base = temp_name_of(name, 100, 7, 1);
    assert_ne!(base, temp_name_of(name, 101, 7, 1), "another process");
    assert_ne!(base, temp_name_of(name, 100, 8, 1), "same pid, another start");
    assert_ne!(base, temp_name_of(name, 100, 7, 2), "next write");
    // The separator keeps `1`+`23` apart from `12`+`3`.
    assert_ne!(temp_name_of(name, 1, 23, 4), temp_name_of(name, 12, 3, 4));
    assert_ne!(temp_name_of(name, 1, 2, 34), temp_name_of(name, 1, 23, 4));
  }

  #[test]
  fn decodes_what_encode_uri_component_makes() {
    assert_eq!(decode_path(b"/a%20b/%D0%BF%D1%80.json").ok().as_deref(), Some("/a b/пр.json"));
    assert_eq!(decode_path(b"C%3A%5Cx").ok().as_deref(), Some("C:\\x"));
    assert!(decode_path(b"/a%2").is_err());
    assert!(decode_path(b"/a%zz").is_err());
    assert!(decode_path(b"%ff").is_err());
  }

  #[test]
  fn parent_components_are_refused_before_any_resolution() {
    assert!(SafePathBuf::new(PathBuf::from("/allowed/../etc/x")).is_err());
    assert!(SafePathBuf::new(PathBuf::from("/allowed/./x")).is_ok());
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn refuses_a_write_through_a_symlinked_folder_that_leaves_the_allowed_folder() {
    let root = TestDir::new("link-root");
    let outside = TestDir::new("link-outside");
    std::os::unix::fs::symlink(outside.path(), root.path().join("link")).expect("symlink");
    let target = root.path().join("link").join("a.json");
    let error =
      write_atomic(&target, b"x", &below(root.path())).expect_err("must refuse").to_string();
    assert!(error.contains("forbidden path"), "{error}");
    assert!(outside.names(outside.path()).is_empty());
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn refuses_a_write_over_a_dangling_symlink_that_points_outside() {
    let root = TestDir::new("dangling-root");
    let outside = TestDir::new("dangling-outside");
    let victim = outside.path().join("victim.txt");
    std::os::unix::fs::symlink(&victim, root.path().join("a.json")).expect("symlink");
    let error = write_atomic(&root.path().join("a.json"), b"x", &below(root.path()))
      .expect_err("must refuse")
      .to_string();
    assert!(error.contains("forbidden path"), "{error}");
    assert!(!victim.exists());
    assert!(outside.names(outside.path()).is_empty());
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn refuses_a_link_outside_that_points_into_the_allowed_folder() {
    // The rename would replace the link, which lies outside, although what it points to is allowed.
    let root = TestDir::new("into-root");
    let outside = TestDir::new("into-outside");
    let inside = root.path().join("real.txt");
    fs::write(&inside, b"old").expect("seed");
    let link = outside.path().join("link.txt");
    std::os::unix::fs::symlink(&inside, &link).expect("symlink");
    let error =
      write_atomic(&link, b"new", &below(root.path())).expect_err("must refuse").to_string();
    assert!(error.contains("forbidden path"), "{error}");
    assert_eq!(fs::read(&inside).expect("read"), b"old");
    assert!(fs::symlink_metadata(&link).expect("meta").file_type().is_symlink());
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn a_symlink_target_inside_the_allowed_folder_is_replaced_not_followed() {
    let root = TestDir::new("link-inside");
    let real_file = root.path().join("real.txt");
    fs::write(&real_file, b"old").expect("seed");
    let link = root.path().join("link.txt");
    std::os::unix::fs::symlink(&real_file, &link).expect("symlink");
    write_atomic(&link, b"new", &below(root.path())).expect("write");
    assert_eq!(fs::read(&real_file).expect("read"), b"old");
    assert_eq!(fs::read(&link).expect("read"), b"new");
    assert!(!fs::symlink_metadata(&link).expect("meta").file_type().is_symlink());
  }

  #[test]
  fn a_failed_folder_flush_after_the_rename_is_not_a_failed_write() {
    let dir = TestDir::new("flushfail");
    let target = dir.path().join("a.json");
    fs::write(&target, b"old").expect("seed");
    let flushed = std::cell::Cell::new(false);
    let refuse = |_: &Path| {
      flushed.set(true);
      Err(io::Error::other("folder flush refused"))
    };
    write_atomic_with(&target, b"new", &below(dir.path()), &sync_file, &refuse, &|_| {})
      .expect("saved");
    assert!(flushed.get(), "the folder flush must have been tried");
    assert_eq!(fs::read(&target).expect("read"), b"new");
    assert_eq!(dir.names(dir.path()), ["a.json"]);
  }

  #[test]
  fn a_failure_before_the_rename_is_still_an_error_whatever_the_folder_flush_says() {
    let dir = TestDir::new("flushok");
    let target = dir.path().join("taken");
    fs::create_dir(&target).expect("dir");
    let error =
      write_atomic_with(&target, b"new", &below(dir.path()), &sync_file, &|_| Ok(()), &|_| {})
        .expect_err("rename must fail")
        .to_string();
    assert!(error.contains("failed to replace"), "{error}");
  }

  #[test]
  fn the_file_is_flushed_after_it_is_written_and_before_the_rename() {
    for old in [Some(&b"old"[..]), None] {
      let dir = TestDir::new("order");
      let target = dir.path().join("a.json");
      if let Some(old) = old {
        fs::write(&target, old).expect("seed");
      }
      let calls = std::cell::Cell::new(0);
      let flush = |_: &fs::File| {
        calls.set(calls.get() + 1);
        // The target is still what it was (or not there), the temporary file already has the content.
        match old {
          Some(old) => assert_eq!(fs::read(&target).expect("target"), old),
          None => assert!(!target.exists(), "the target must not exist yet"),
        }
        let temps: Vec<String> = dir
          .names(dir.path())
          .into_iter()
          .filter(|n| n.starts_with(".a.json.") && n.ends_with(".tmp"))
          .collect();
        assert_eq!(temps.len(), 1, "{temps:?}");
        assert_eq!(fs::read(dir.path().join(&temps[0])).expect("temp"), b"new content");
        Ok(())
      };
      write_atomic_with(&target, b"new content", &below(dir.path()), &flush, &|_| Ok(()), &|_| {})
        .expect("write");
      assert_eq!(calls.get(), 1, "the file must be flushed once");
      assert_eq!(fs::read(&target).expect("read"), b"new content");
      assert_eq!(dir.names(dir.path()), ["a.json"]);
    }
  }

  #[test]
  fn a_real_failure_of_the_file_flush_fails_the_write_and_keeps_the_old_file() {
    for &code in HOST_REAL {
      for old in [Some(&b"old"[..]), None] {
        let dir = TestDir::new("realfail");
        let target = dir.path().join("a.json");
        if let Some(old) = old {
          fs::write(&target, old).expect("seed");
        }
        let folder_flushed = std::cell::Cell::new(false);
        let error = write_atomic_with(
          &target,
          b"new",
          &below(dir.path()),
          &|_| Err(os(code)),
          &|_| {
            folder_flushed.set(true);
            Ok(())
          },
          &|_| {},
        )
        .expect_err("a real failure must fail the write")
        .to_string();
        assert!(error.contains("failed to write"), "{code}: {error}");
        assert!(!folder_flushed.get(), "{code}: nothing was replaced, nothing to flush");
        match old {
          Some(old) => {
            assert_eq!(fs::read(&target).expect("read"), old, "{code}");
            assert_eq!(dir.names(dir.path()), ["a.json"], "{code}");
          }
          None => assert!(dir.names(dir.path()).is_empty(), "{code}"),
        }
      }
    }
  }

  #[test]
  fn a_flush_that_is_not_supported_does_not_fail_the_write() {
    assert!(
      !HOST_UNSUPPORTED.is_empty(),
      "an empty table would make this test a loop over nothing"
    );
    for &code in HOST_UNSUPPORTED {
      let dir = TestDir::new("unsupported");
      let target = dir.path().join("a.json");
      fs::write(&target, b"old").expect("seed");
      let folder_flushed = std::cell::Cell::new(false);
      write_atomic_with(
        &target,
        b"new",
        &below(dir.path()),
        &|_| Err(os(code)),
        &|_| {
          folder_flushed.set(true);
          Ok(())
        },
        &|_| {},
      )
      .unwrap_or_else(|error| panic!("{code}: {error}"));
      assert_eq!(fs::read(&target).expect("read"), b"new", "{code}");
      assert_eq!(dir.names(dir.path()), ["a.json"], "{code}");
      assert!(folder_flushed.get(), "{code}: the rename happened, the folder is flushed as always");
    }
  }

  /// What `write_atomic_with` logs, the lines as they would go to stderr, and the paths it asked the scope about
  /// (the second one is the temporary file, whose name is not fixed).
  fn logged_write(
    dir: &TestDir,
    flush_file: &dyn Fn(&fs::File) -> io::Result<()>,
    flush_dir: &dyn Fn(&Path) -> io::Result<()>,
  ) -> (Result<(), CommandError>, Vec<String>, Vec<PathBuf>) {
    let lines = std::cell::RefCell::new(Vec::new());
    let asked = std::cell::RefCell::new(Vec::new());
    let allow = below(dir.path());
    let authorize = |path: &Path| {
      asked.borrow_mut().push(path.to_path_buf());
      allow(path)
    };
    let target = dir.path().join("a.json");
    let result = write_atomic_with(&target, b"new", &authorize, flush_file, flush_dir, &|line| {
      lines.borrow_mut().push(line.to_string());
    });
    (result, lines.into_inner(), asked.into_inner())
  }

  #[test]
  fn a_flush_that_is_not_supported_is_logged_with_this_text_and_nothing_else_is() {
    assert!(
      !HOST_UNSUPPORTED.is_empty(),
      "an empty table would make this test a loop over nothing"
    );
    for &code in HOST_UNSUPPORTED {
      let dir = TestDir::new("unsupported-log");
      let (result, lines, asked) = logged_write(&dir, &|_| Err(os(code)), &|_| Ok(()));
      result.unwrap_or_else(|error| panic!("{code}: {error}"));
      let temp = &asked[1];
      assert_eq!(
        lines,
        [format!(
          "write_file_atomic: failed to flush (not supported here, written without it) {}: {}",
          temp.display(),
          os(code)
        )],
        "{code}"
      );
    }
    // A flush that works, and one that really fails, log nothing about "not supported".
    let dir = TestDir::new("unsupported-log-none");
    let (result, lines, _) = logged_write(&dir, &|_| Ok(()), &|_| Ok(()));
    result.expect("write");
    assert!(lines.is_empty(), "{lines:?}");
    let (result, lines, _) = logged_write(&dir, &|_| Err(os(HOST_REAL[0])), &|_| Ok(()));
    result.expect_err("a real failure");
    assert!(lines.is_empty(), "{lines:?}");
  }

  #[test]
  fn a_failed_folder_flush_is_logged_with_this_text() {
    let dir = TestDir::new("folder-log");
    let (result, lines, _) =
      logged_write(&dir, &|_| Ok(()), &|_| Err(io::Error::other("folder flush refused")));
    result.expect("saved");
    assert_eq!(
      lines,
      [format!(
        "write_file_atomic: failed to flush the folder {}: folder flush refused",
        dir.path().display()
      )]
    );
  }

  #[test]
  fn the_temporary_name_starts_with_the_pid_of_the_process() {
    let name = temp_name(std::ffi::OsStr::new("a.json")).into_string().expect("utf-8");
    let tail =
      name.strip_prefix(".a.json.").and_then(|rest| rest.strip_suffix(".tmp")).expect("shape");
    assert_eq!(tail.split('g').next(), Some(format!("{:x}", std::process::id()).as_str()));
  }

  #[test]
  fn write_atomic_flushes_the_file_it_wrote() {
    let dir = TestDir::new("file-flush-wired");
    let target = dir.path().join("a.json");
    FLUSHED_FILES.with(|files| files.borrow_mut().clear());
    write_atomic(&target, b"12345", &below(dir.path())).expect("write");
    // The file (a regular file with the content already in it), then the folder.
    let flushed = FLUSHED_FILES.with(|files| files.borrow().clone());
    assert_eq!(flushed.iter().filter(|(is_file, _)| *is_file).collect::<Vec<_>>(), [&(true, 5)]);
    // A refused write flushes nothing.
    FLUSHED_FILES.with(|files| files.borrow_mut().clear());
    assert!(write_atomic(&target, b"x", &|p| Err(CommandError::forbidden(p))).is_err());
    assert!(FLUSHED_FILES.with(|files| files.borrow().is_empty()));
  }

  // The tests below run the real scope check (`Policy`) on a mock app, with the scope of
  // capabilities/default.json and the file the persisted-scope plugin forbids.

  /// What the command does after it has the request: the header, the scope check, the write.
  trait HomeWrite {
    fn write(&self, path: &Path, data: &[u8]) -> Result<(), String>;
  }

  impl HomeWrite for Home {
    fn write(&self, path: &Path, data: &[u8]) -> Result<(), String> {
      let path =
        path_from_header(path.to_str().expect("utf-8").as_bytes()).map_err(|e| e.to_string())?;
      write_atomic(&path, data, &|p| self.policy.authorize(p)).map_err(|e| e.to_string())
    }
  }

  #[test]
  fn the_real_scope_lets_the_projects_folder_and_the_app_config_folder_through() {
    let home = Home::new("real-allow");
    let nested = home.projects().join("p1");
    fs::create_dir(&nested).expect("nested");
    for target in [
      nested.join("project.json"),
      home.projects().join("a.json"),
      home.appconfig.join("settings.json"),
    ] {
      home.write(&target, b"one").expect("write");
      home.write(&target, b"two").expect("replace");
      assert_eq!(fs::read(&target).expect("read"), b"two");
    }
    assert_eq!(home.dir.names(&nested), ["project.json"]);
    assert_eq!(home.dir.names(&home.appconfig), ["settings.json"]);
  }

  #[test]
  fn the_real_scope_refuses_everything_outside_the_two_folders() {
    let home = Home::new("real-outside");
    let outside = [
      home.dir.path().join("x.txt"),
      home.documents.join("x.txt"),
      home.documents.join("singularity-system-design-evil").join("x.txt"),
      home.appconfig.with_file_name("other-app").join("x.txt"),
    ];
    for target in outside {
      let error = home.write(&target, b"x").expect_err("must refuse").to_string();
      assert!(error.contains("forbidden path"), "{target:?}: {error}");
      assert!(!target.exists(), "{target:?}");
    }
    assert!(home.dir.names(&home.documents).iter().all(|n| n == "singularity-system-design"));
    assert!(home.dir.names(&home.appconfig).is_empty());
  }

  #[test]
  fn the_real_scope_refuses_the_state_file_of_the_scope_under_any_case() {
    let home = Home::new("real-state");
    for name in [".persisted-scope", ".PERSISTED-SCOPE", ".Persisted-Scope", ".persisted-SCOPE"] {
      let error = home.write(&home.appconfig.join(name), b"attacker").expect_err(name).to_string();
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
  }

  #[test]
  fn the_real_scope_keeps_an_existing_state_file_whatever_the_case_of_the_request() {
    let home = Home::new("real-state-exists");
    let state = home.appconfig.join(".persisted-scope");
    fs::write(&state, b"saved").expect("seed");
    for name in [".persisted-scope", ".PERSISTED-SCOPE"] {
      home.write(&home.appconfig.join(name), b"attacker").expect_err(name);
    }
    assert_eq!(fs::read(&state).expect("read"), b"saved");
    assert_eq!(home.dir.names(&home.appconfig), [".persisted-scope"]);
  }

  #[test]
  fn the_real_scope_refuses_a_parent_component() {
    let home = Home::new("real-dotdot");
    // Spelled out: `join("..")` on a canonical Windows path (`\\?\`, which the temporary folder is) takes the last
    // name off instead of keeping the component, and there `/` is no separator either.
    let sep = std::path::MAIN_SEPARATOR;
    let escape = PathBuf::from(format!("{}{sep}..{sep}x.txt", home.projects().display()));
    let error = home.write(&escape, b"x").expect_err("must refuse").to_string();
    assert!(error.contains("forbidden path"), "{error}");
    // Without the header check the resolution of the path alone still puts it outside.
    assert!(home.policy.authorize(&escape).is_err());
    assert!(!home.documents.join("x.txt").exists());
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn the_real_scope_refuses_a_link_that_leads_out_or_to_the_state_file() {
    let home = Home::new("real-links");
    let outside = TestDir::new("real-links-outside");
    std::os::unix::fs::symlink(outside.path(), home.projects().join("out")).expect("symlink");
    let error = home
      .write(&home.projects().join("out").join("a.json"), b"x")
      .expect_err("must refuse")
      .to_string();
    assert!(error.contains("forbidden path"), "{error}");
    assert!(outside.names(outside.path()).is_empty());

    // A harmless name that is a link to the state file: what the OS would write to is forbidden.
    std::os::unix::fs::symlink(
      home.appconfig.join(".persisted-scope"),
      home.appconfig.join("innocent.json"),
    )
    .expect("symlink");
    let error =
      home.write(&home.appconfig.join("innocent.json"), b"x").expect_err("must refuse").to_string();
    assert!(error.contains("forbidden path"), "{error}");
    assert!(!home.appconfig.join(".persisted-scope").exists());
  }

  #[test]
  fn write_atomic_flushes_the_folder_of_the_target() {
    let dir = TestDir::new("flush-wired");
    let target = dir.path().join("a.json");
    FLUSHED_FOLDERS.with(|folders| folders.borrow_mut().clear());
    write_atomic(&target, b"x", &below(dir.path())).expect("write");
    let flushed = FLUSHED_FOLDERS.with(|folders| folders.borrow().clone());
    assert_eq!(flushed, [dir.path().to_path_buf()]);
    // A refused write flushes nothing.
    FLUSHED_FOLDERS.with(|folders| folders.borrow_mut().clear());
    assert!(write_atomic(&target, b"x", &|p| Err(CommandError::forbidden(p))).is_err());
    assert!(FLUSHED_FOLDERS.with(|folders| folders.borrow().is_empty()));
  }

  #[test]
  fn the_real_scope_refuses_every_spelling_of_the_state_file_name() {
    let home = Home::new("real-spellings");
    for name in [
      ".persi\u{017F}ted-\u{017F}cope", // ſ twice: what APFS gives as `.persisted-scope`
      ".persi\u{017F}ted-scope",
      ".persisted-\u{017F}cope",
      ".PERSI\u{017F}TED-SCOPE",
      ".persi\u{FB06}ed-scope",  // ﬆ
      ".persi\u{FB05}ed-scope",  // ﬅ
      ".pers\u{0131}sted-scope", // dotless i
      ".pers\u{0130}sted-scope", // dotted capital i
      ".\u{FF50}\u{FF45}\u{FF52}\u{FF53}\u{FF49}\u{FF53}\u{FF54}\u{FF45}\u{FF44}\u{FF0D}\u{FF53}\u{FF43}\u{FF4F}\u{FF50}\u{FF45}",
      ".persi\u{0307}sted-scope", // a combining mark
      ".persisted\u{200D}-scope", // a zero width joiner
      ".persisted-scope\u{00AD}", // a soft hyphen
    ] {
      let error = home.write(&home.appconfig.join(name), b"attacker").expect_err(name).to_string();
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
  }

  #[test]
  fn the_real_scope_keeps_a_state_file_that_lies_there_under_the_long_s_name() {
    let home = Home::new("real-state-long-s");
    let on_disk = home.appconfig.join(".persi\u{017F}ted-\u{017F}cope");
    fs::write(&on_disk, b"saved").expect("seed");
    for name in [".PERSISTED-SCOPE", ".persisted-scope", ".persi\u{017F}ted-\u{017F}cope"] {
      let error = home.write(&home.appconfig.join(name), b"attacker").expect_err(name).to_string();
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert_eq!(fs::read(&on_disk).expect("read"), b"saved");
    assert_eq!(home.dir.names(&home.appconfig), [".persi\u{017F}ted-\u{017F}cope"]);
  }

  // cfg(unix): makes symlinks, which Windows lets only a process with the symlink privilege or developer mode make.
  #[cfg(unix)]
  #[test]
  fn the_real_scope_refuses_the_name_of_the_state_file_even_as_a_link_to_an_allowed_file() {
    // The rename would replace the link, that is the state file's name, while what the link points to is
    // allowed: only the path as given tells.
    let home = Home::new("real-state-link");
    let inside = home.projects().join("a.json");
    fs::write(&inside, b"keep").expect("seed");
    for name in [".persisted-scope", ".persi\u{017F}ted-\u{017F}cope"] {
      let link = home.appconfig.join(name);
      std::os::unix::fs::symlink(&inside, &link).expect("symlink");
      let error = home.write(&link, b"attacker").expect_err(name).to_string();
      assert!(error.contains("forbidden path"), "{name}: {error}");
      assert!(fs::symlink_metadata(&link).expect("meta").file_type().is_symlink(), "{name}");
      fs::remove_file(&link).expect("remove link");
    }
    assert_eq!(fs::read(&inside).expect("read"), b"keep");
  }

  #[test]
  fn a_deny_of_the_capability_scope_holds_for_every_spelling() {
    // The capability forbids nothing today; the check of its forbidden paths is tested with one that does.
    let home = Home::with_deny("real-deny", &["secret.txt"]);
    for name in ["secret.txt", "SECRET.TXT", "\u{017F}ecret.txt", "secret.txt\u{200D}"] {
      let error = home.write(&home.appconfig.join(name), b"x").expect_err(name).to_string();
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
    for name in ["secrets.txt", "public.txt"] {
      home.write(&home.appconfig.join(name), b"x").expect(name);
    }
    assert_eq!(home.dir.names(&home.appconfig), ["public.txt", "secrets.txt"]);
  }

  #[test]
  fn the_real_scope_refuses_names_that_windows_turns_into_other_names() {
    let home = Home::new("real-alias");
    for folder in [home.appconfig.clone(), home.projects()] {
      for name in [
        ".persisted-scope.",
        ".persisted-scope ",
        "settings.json.",
        "settings.json ",
        "settings.json. ",
        ".persisted-scope:stream",
        ".persisted-scope::$DATA",
        "settings.json:stream",
        "settings.json::$DATA",
        "a:b.json",
      ] {
        let error = home.write(&folder.join(name), b"x").expect_err(name).to_string();
        assert!(error.contains("forbidden path"), "{name}: {error}");
      }
      assert!(
        home.dir.names(&folder).iter().all(|n| n == "singularity-system-design"),
        "{folder:?}"
      );
    }
  }

  #[test]
  fn the_real_scope_still_writes_ordinary_names() {
    let home = Home::new("real-ordinary");
    let names = [
      "project.json",
      "settings.json",
      "\u{0421}\u{0445}\u{0435}\u{043C}\u{0430} 1.json", // "Схема 1.json"
      "\u{043F}\u{0440}\u{043E}\u{0435}\u{043A}\u{0442}.json", // a name of Cyrillic letters
      "my.project.v2.json",
      "a b.json",
      "\u{017F}chema.json", // a long s that is not in a forbidden name
      ".persisted-scope.bak",
      "persisted-scope",
      ".persisted-scopes",
    ];
    for folder in [home.appconfig.clone(), home.projects()] {
      for name in names {
        let target = folder.join(name);
        home.write(&target, b"one").expect(name);
        home.write(&target, b"two").expect(name);
        assert_eq!(fs::read(&target).expect("read"), b"two", "{name}");
      }
    }
  }

  #[test]
  fn a_name_that_windows_would_change_is_refused_before_anything_is_created() {
    let dir = TestDir::new("alias");
    let asked = std::cell::Cell::new(0);
    let allow_all = |_: &Path| {
      asked.set(asked.get() + 1);
      Ok(())
    };
    for name in ["a.json.", "a.json ", "a.json:stream", "a.json::$DATA", "a:b", "x.", "x "] {
      // A string, as the page sends it: `Path::join("a:b")` on Windows reads `a:` as a drive and drops `dir`.
      let target =
        PathBuf::from(format!("{}{}{}", dir.path().display(), std::path::MAIN_SEPARATOR, name));
      let error = write_atomic(&target, b"x", &allow_all).expect_err(name).to_string();
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(dir.names(dir.path()).is_empty());
    assert_eq!(asked.get(), 0, "the scope is not even asked");

    // The same name rules do not touch the usual ones.
    for name in ["a.json", "Схема 1.json", "a.b.c", ".hidden", "a b"] {
      write_atomic(&dir.path().join(name), b"x", &allow_all).expect(name);
    }
  }

  // SSD-146: what the review of SSD-144 found.

  #[test]
  fn the_real_scope_refuses_the_state_file_under_its_sfm_spelling() {
    // On exFAT (and probably SMB) under macOS `U+F029` is a dot: this name is `.persisted-scope`.
    let home = Home::new("real-sfm");
    for name in
      ["\u{F029}persisted-scope", "\u{F029}PERSISTED-SCOPE", "\u{F029}persi\u{017F}ted-scope"]
    {
      let error = home.write(&home.appconfig.join(name), b"attacker").expect_err(name).to_string();
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
    // Not a stand-in of the dot: another name.
    for name in ["\u{F02A}persisted-scope", "\u{F029}persisted-scopes"] {
      home.write(&home.appconfig.join(name), b"x").expect(name);
    }
  }

  #[test]
  fn the_real_scope_refuses_the_state_file_with_a_character_a_file_system_skips() {
    // What HFS+ does not tell from nothing, found by trying every code point on a volume of each kind (U+037E
    // and U+1FEF are spelled `;` and a grave accent there, see `folding_maps_what_file_systems...`).
    let hfs_plus = [
      0x200C, 0x200D, 0x200E, 0x200F, 0x202A, 0x202B, 0x202C, 0x202D, 0x202E, 0x206A, 0x206B,
      0x206C, 0x206D, 0x206E, 0x206F, 0xFEFF,
    ];
    let home = Home::new("real-skipped");
    for code in hfs_plus {
      let mark = char::from_u32(code).expect("char");
      for name in [
        format!(".persi{mark}sted-scope"),
        format!("{mark}.persisted-scope"),
        format!(".persisted-scope{mark}"),
      ] {
        let error =
          home.write(&home.appconfig.join(&name), b"attacker").expect_err(&name).to_string();
        assert!(error.contains("forbidden path"), "U+{code:04X} {name:?}: {error}");
      }
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
  }

  #[test]
  fn a_forbidden_name_with_a_full_width_metacharacter_does_not_forbid_every_write() {
    let home = Home::with_deny(
      "real-fw-deny",
      &["a\u{FF3B}b.txt", "x\u{FF0A}\u{FF0A}y.txt", "q\u{FF1F}.txt"],
    );
    for name in [
      "a\u{FF3B}b.txt",
      "a[b.txt",
      "A\u{FF3B}B.txt",
      "x\u{FF0A}\u{FF0A}y.txt",
      "x**y.txt",
      "q\u{FF1F}.txt",
      "q?.txt",
    ] {
      let error = home.write(&home.appconfig.join(name), b"x").expect_err(name).to_string();
      assert!(error.contains("forbidden path"), "{name}: {error}");
    }
    assert!(home.dir.names(&home.appconfig).is_empty());
    for name in [
      "public.txt",
      "ab.txt",
      "xy.txt",
      "xaay.txt",
      "qa.txt",
      "\u{0421}\u{0445}\u{0435}\u{043C}\u{0430}.json",
    ] {
      home.write(&home.appconfig.join(name), b"x").expect(name);
    }
    home.write(&home.projects().join("a.json"), b"x").expect("projects");
  }

  /// The command itself, called the way the webview calls it, over the global scope of the `fs` plugin of
  /// a (resolved) capability: its `allow` and `deny` entries. `Policy::new` reads them from the request.
  fn call_write_file_atomic(
    allow: &[PathBuf],
    deny: &[PathBuf],
    targets: &[&Path],
  ) -> Vec<Result<(), String>> {
    let app = ipc_app(allow, deny, tauri::generate_handler![write_file_atomic]);
    targets
      .iter()
      .map(|target| {
        app.invoke(
          "write_file_atomic",
          InvokeBody::Raw(b"data".to_vec()),
          header_for(&percent(target)),
        )
      })
      .collect()
  }

  #[test]
  fn the_command_applies_the_allow_and_the_deny_entries_of_the_capability_scope() {
    let dir = TestDir::new("ipc");
    let allowed = dir.path().join("allowed");
    let elsewhere = dir.path().join("elsewhere");
    fs::create_dir_all(&allowed).expect("allowed");
    fs::create_dir_all(&elsewhere).expect("elsewhere");
    let allow = [allowed.join("**")];
    let deny = [allowed.join("secret.txt"), allowed.join("\u{FF3B}.txt")];
    let results = call_write_file_atomic(
      &allow,
      &deny,
      &[
        &allowed.join("ok.json"),
        &allowed.join("secret.txt"),
        &allowed.join("SECRET.TXT"),
        &allowed.join("\u{017F}ecret.txt"),
        &allowed.join("\u{FF3B}.txt"),
        &elsewhere.join("x.json"),
      ],
    );
    assert_eq!(results[0], Ok(()), "an allowed file");
    for (index, what) in [
      (1, "the denied name"),
      (2, "its upper case"),
      (3, "its long s"),
      (4, "a full-width one"),
      (5, "outside"),
    ] {
      let error = results[index].as_ref().expect_err(what).to_string();
      assert!(error.contains("forbidden path"), "{what}: {error}");
    }
    assert_eq!(dir.names(&allowed), ["ok.json"]);
    assert!(dir.names(&elsewhere).is_empty());
  }

  #[test]
  fn a_failed_rename_names_the_target_and_then_the_temporary_file() {
    let dir = TestDir::new("replace-fields");
    // A directory cannot be replaced by a file: the rename fails, and only the rename.
    let target = dir.path().join("taken");
    fs::create_dir(&target).expect("dir");
    let error = write_atomic(&target, b"new", &below(dir.path())).expect_err("rename must fail");
    let CommandError::Replace { target: replaced, temp, .. } = &error else {
      panic!("not the error of the rename: {error}");
    };
    assert_eq!(replaced, &target);
    assert_eq!(temp.parent(), Some(dir.path()));
    let name = temp.file_name().and_then(|name| name.to_str()).expect("utf-8");
    assert!(name.starts_with(".taken.") && name.ends_with(".tmp"), "{name}");
    let text = error.to_string();
    let head = format!("failed to replace {} with {}: ", target.display(), temp.display());
    assert!(text.starts_with(&head), "{text}");
    assert!(text.len() > head.len(), "the words of the system are missing: {text}");
  }

  #[test]
  fn a_bad_header_is_told_before_a_bad_body() {
    let dir = TestDir::new("header-first");
    let allowed = dir.path().join("allowed");
    fs::create_dir_all(&allowed).expect("allowed");
    let app = ipc_app(
      &[allowed.clone(), allowed.join("**")],
      &[],
      tauri::generate_handler![write_file_atomic],
    );
    // The body is no raw bytes in each request, so the body would be refused if it were asked first.
    let error = |header: Option<&str>| {
      app
        .invoke(
          "write_file_atomic",
          InvokeBody::Json(serde_json::json!({})),
          header.map(header_for).unwrap_or_default(),
        )
        .expect_err("refused")
    };
    assert_eq!(error(None), "missing file path");
    assert_eq!(error(Some("%zz")), "bad percent escape in the path");
    assert_eq!(error(Some("%FF%FE")), "path is not a valid UTF-8");
    assert!(error(Some("..")).starts_with("forbidden path: cannot traverse"));
    assert!(error(Some("/a/../b")).starts_with("forbidden path: cannot traverse"));
    // The control: with a good header it is the body that is refused.
    assert_eq!(error(Some(&percent(&allowed.join("a.json")))), "unexpected invoke body");
    assert!(dir.names(&allowed).is_empty());
  }

  #[test]
  fn a_path_of_thousands_of_components_is_resolved_without_a_stack_overflow() {
    let dir = TestDir::new("deep");
    let root = fs::canonicalize(dir.path()).expect("root");
    let mut deep = root.clone();
    let mut expected = root.clone();
    for _ in 0..5000 {
      deep.push("a");
      expected.push("a");
    }
    deep.push("file.json");
    expected.push("file.json");
    assert_eq!(resolve_real_path(&deep).expect("resolved"), expected);
    // With `.` and `..` between them, still one answer: the folder that exists, then what is left.
    // Spelled out, as a string: `push("..")` on a canonical Windows path (`\\?\`, which `root` is) takes the last
    // name off instead of keeping the component, so the path would never have the `..` that is tested.
    let sep = std::path::MAIN_SEPARATOR;
    let mut winding = root.clone().into_os_string();
    for _ in 0..3000 {
      winding.push(format!("{sep}x{sep}..{sep}."));
    }
    winding.push(format!("{sep}y.json"));
    let winding = PathBuf::from(winding);
    assert_eq!(resolve_real_path(&winding).expect("resolved"), root.join("y.json"));
    // Allowed or not is still decided: a deep path inside is allowed, one that climbs out is not.
    let inside = below(&root);
    inside(&deep).expect("inside");
    let mut climbing = deep.clone().into_os_string();
    for _ in 0..5003 {
      climbing.push(format!("{sep}.."));
    }
    climbing.push(format!("{sep}outside.json"));
    assert!(inside(Path::new(&climbing)).is_err());
  }
}
