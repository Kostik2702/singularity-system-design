//! Flushing to the disk (SSD-109): the file before it is renamed over the target, the folder after.
//! What the order is and why is in `atomic_write`; here is how a flush is made on each system, and which
//! answers of a flush mean "this volume cannot do it" (the write goes on) and which mean "it failed" (the
//! write fails).

use std::fs;
use std::io;
use std::path::Path;

// Error numbers a flush answers with when the volume or device cannot flush ("not supported"), per system.
// An allow-list: whatever is not here is a real failure (EIO, ENOSPC, EDQUOT, EROFS, an unknown number),
// and the write fails. The numbers differ between systems (EDQUOT is 69 on macOS and 122 on Linux), so
// there is a table per system, each checkable on any host; `HOST_UNSUPPORTED` picks the one of the
// system the app is built for. What is in a table: the numbers a flush answers with when the volume has no
// support for it (each with its source), and the numbers that mean "not supported / not implemented" by
// definition (ENOTSUP / EOPNOTSUPP, ENOSYS, ERROR_NOT_SUPPORTED, ERROR_CALL_NOT_IMPLEMENTED): a real I/O
// failure is never reported with them, and a volume that answers a flush so is a volume without flush support.

/// macOS (`F_FULLFSYNC` and `fsync`). XNU treats `ENOTTY`, `ENOTSUP` and `EINVAL` from the filesystem's
/// ioctl as "does not support it" (bsd/kern/kern_descrip.c, the `F_BARRIERFSYNC` promotion to
/// `F_FULLFSYNC`); Go falls back on `ENOTSUP` (SMB shares, internal/poll/fd_fsync_darwin.go); fsync(2)
/// documents `EINVAL` for "a file type that does not support this operation"; a device without an ioctl
/// answers `ENODEV` (bsd/dev/mem.c `mmioctl`, what `/dev/null` does). By definition (sys/errno.h of the
/// macOS SDK): `EOPNOTSUPP` 102 and `ENOSYS` 78.
#[cfg(any(target_os = "macos", test))]
const MACOS_UNSUPPORTED: &[i32] = &[
  19,  // ENODEV
  22,  // EINVAL
  25,  // ENOTTY
  45,  // ENOTSUP
  78,  // ENOSYS
  102, // EOPNOTSUPP
];

/// Linux and other Unix (`fsync`). The kernel returns `EINVAL` when the file has no `fsync` operation
/// (fs/sync.c `vfs_fsync_range`), and fsync(2) lists `EINVAL` for a special file that does not support
/// synchronization. By definition (asm-generic/errno.h): `ENOSYS` 38, `EOPNOTSUPP` = `ENOTSUP` 95.
#[cfg(any(not(any(target_os = "macos", windows)), test))]
const LINUX_UNSUPPORTED: &[i32] = &[
  22, // EINVAL
  38, // ENOSYS
  95, // ENOTSUP / EOPNOTSUPP
];

/// Windows (`FlushFileBuffers`, whose `GetLastError` std returns as the raw OS error). A driver without a
/// flush handler completes the request with `STATUS_INVALID_DEVICE_REQUEST`, which `RtlNtStatusToDosError`
/// turns into `ERROR_INVALID_FUNCTION` (1). By definition (Win32 system error codes): `ERROR_NOT_SUPPORTED` 50
/// ("The request is not supported") and `ERROR_CALL_NOT_IMPLEMENTED` 120 ("This function is not supported").
#[cfg(any(windows, test))]
const WINDOWS_UNSUPPORTED: &[i32] = &[
  1,   // ERROR_INVALID_FUNCTION
  50,  // ERROR_NOT_SUPPORTED
  120, // ERROR_CALL_NOT_IMPLEMENTED
];

#[cfg(target_os = "macos")]
pub(crate) const HOST_UNSUPPORTED: &[i32] = MACOS_UNSUPPORTED;
#[cfg(windows)]
pub(crate) const HOST_UNSUPPORTED: &[i32] = WINDOWS_UNSUPPORTED;
#[cfg(not(any(target_os = "macos", windows)))]
pub(crate) const HOST_UNSUPPORTED: &[i32] = LINUX_UNSUPPORTED;

/// Whether `error` says "this flush is not supported" in the table of a system.
fn is_unsupported(unsupported: &[i32], error: &io::Error) -> bool {
  error.raw_os_error().is_some_and(|code| unsupported.contains(&code))
}

/// What the write does with the answer of the file flush: `Ok(None)` flushed; `Ok(Some(error))` the flush
/// is not supported here, the write goes on without it; `Err` a real failure, the write fails.
pub(crate) fn tolerate_unsupported(
  unsupported: &[i32],
  flushed: io::Result<()>,
) -> io::Result<Option<io::Error>> {
  match flushed {
    Ok(()) => Ok(None),
    Err(error) if is_unsupported(unsupported, &error) => Ok(Some(error)),
    Err(error) => Err(error),
  }
}

/// Flushes `file` to the disk. `File::sync_all` is `fcntl(F_FULLFSYNC)` on Apple platforms, and std does
/// not fall back to `fsync` when a volume refuses it (some network shares, some external drives), so on
/// macOS the fallback is made here. Elsewhere `sync_all` is `fsync` / `FlushFileBuffers`. The error is
/// the raw one: `write_atomic_with` decides whether it is "not supported".
pub(crate) fn sync_file(file: &fs::File) -> io::Result<()> {
  #[cfg(test)]
  spy::FLUSHED_FILES.with(|files| {
    files.borrow_mut().push(file.metadata().map(|m| (m.is_file(), m.len())).expect("metadata"))
  });
  #[cfg(target_os = "macos")]
  {
    flush_with_fallback(MACOS_UNSUPPORTED, || full_fsync(file), || plain_fsync(file))
  }
  #[cfg(not(target_os = "macos"))]
  {
    file.sync_all()
  }
}

/// The full flush is tried first. When it is refused as "not supported" (`unsupported`), the plain flush is
/// tried and its answer is the result; any other failure of the full flush is the result at once, with no
/// plain flush after it: SQLite, libuv and LevelDB fall back on any error, but after an I/O error (EIO) a
/// repeated `fsync` often returns 0, which would report a lost write as saved. Go falls back on `ENOTSUP` only.
#[cfg(any(target_os = "macos", test))]
fn flush_with_fallback(
  unsupported: &[i32],
  full: impl FnOnce() -> io::Result<()>,
  plain: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
  match full() {
    Err(error) if is_unsupported(unsupported, &error) => plain(),
    other => other,
  }
}

#[cfg(target_os = "macos")]
fn retry_on_interrupt(mut call: impl FnMut() -> libc::c_int) -> io::Result<()> {
  loop {
    if call() != -1 {
      return Ok(());
    }
    let error = io::Error::last_os_error();
    if error.kind() != io::ErrorKind::Interrupted {
      return Err(error);
    }
  }
}

/// What std's `File::sync_all` does on Apple platforms.
#[cfg(target_os = "macos")]
fn full_fsync(file: &fs::File) -> io::Result<()> {
  use std::os::fd::AsRawFd;
  #[cfg(test)]
  spy::FSYNC_CALLS.with(|calls| calls.borrow_mut().push("full"));
  // SAFETY: the descriptor is open for as long as `file` is borrowed.
  retry_on_interrupt(|| unsafe { libc::fcntl(file.as_raw_fd(), libc::F_FULLFSYNC) })
}

#[cfg(target_os = "macos")]
fn plain_fsync(file: &fs::File) -> io::Result<()> {
  use std::os::fd::AsRawFd;
  #[cfg(test)]
  spy::FSYNC_CALLS.with(|calls| calls.borrow_mut().push("plain"));
  // SAFETY: as above.
  retry_on_interrupt(|| unsafe { libc::fsync(file.as_raw_fd()) })
}

#[cfg(unix)]
fn sync_dir(dir: &Path) -> io::Result<()> {
  sync_file(&fs::File::open(dir)?)
}

#[cfg(not(unix))]
fn sync_dir(_dir: &Path) -> io::Result<()> {
  // A folder cannot be flushed through std on Windows; see the module comment.
  Ok(())
}

/// The folder flush `write_atomic` is wired to.
pub(crate) fn flush_folder(dir: &Path) -> io::Result<()> {
  #[cfg(test)]
  spy::FLUSHED_FOLDERS.with(|folders| folders.borrow_mut().push(dir.to_path_buf()));
  sync_dir(dir)
}

/// What the flushes record in a test build, so that a test can see that the wiring of a write calls the real
/// flush. Per thread: tests run in parallel.
#[cfg(test)]
pub(crate) mod spy {
  thread_local! {
    /// The folders `flush_folder` was asked to flush on this thread.
    pub(crate) static FLUSHED_FOLDERS: std::cell::RefCell<Vec<std::path::PathBuf>> = const { std::cell::RefCell::new(Vec::new()) };
    /// What `sync_file` was given on this thread: (is a regular file, its length).
    pub(crate) static FLUSHED_FILES: std::cell::RefCell<Vec<(bool, u64)>> = const { std::cell::RefCell::new(Vec::new()) };
    /// Which of the two macOS flushes were called on this thread, in order.
    #[cfg(target_os = "macos")]
    pub(super) static FSYNC_CALLS: std::cell::RefCell<Vec<&'static str>> = const { std::cell::RefCell::new(Vec::new()) };
  }
}

/// Error numbers of the three systems that are real failures, and the helpers to make an error of one.
/// Checkable on any host, like the tables of "not supported".
#[cfg(test)]
pub(crate) mod real_errors {
  use std::io;

  #[cfg(target_os = "macos")]
  pub(crate) const HOST_REAL: &[i32] = MACOS_REAL;
  #[cfg(windows)]
  pub(crate) const HOST_REAL: &[i32] = WINDOWS_REAL;
  #[cfg(not(any(target_os = "macos", windows)))]
  pub(crate) const HOST_REAL: &[i32] = LINUX_REAL;

  pub(crate) const MACOS_REAL: &[i32] = &[
    5,  // EIO
    28, // ENOSPC
    69, // EDQUOT
    30, // EROFS
    9999,
  ];
  pub(crate) const LINUX_REAL: &[i32] = &[
    5,   // EIO
    28,  // ENOSPC
    122, // EDQUOT
    30,  // EROFS
    9999,
  ];
  pub(crate) const WINDOWS_REAL: &[i32] = &[
    5,    // ERROR_ACCESS_DENIED
    6,    // ERROR_INVALID_HANDLE
    19,   // ERROR_WRITE_PROTECT
    29,   // ERROR_WRITE_FAULT
    112,  // ERROR_DISK_FULL
    1117, // ERROR_IO_DEVICE
    1295, // ERROR_DISK_QUOTA_EXCEEDED
  ];

  pub(crate) fn os(code: i32) -> io::Error {
    io::Error::from_raw_os_error(code)
  }
}

#[cfg(test)]
mod tests {
  use super::real_errors::*;
  #[cfg(target_os = "macos")]
  use super::spy::FSYNC_CALLS;
  use super::*;
  // Used by the folder flush test and the macOS ones: Unix only.
  #[cfg(unix)]
  use crate::test_support::TestDir;

  #[cfg(unix)]
  #[test]
  fn flushes_a_folder() {
    let dir = TestDir::new("syncdir");
    sync_dir(dir.path()).expect("sync folder");
    assert!(sync_dir(&dir.path().join("missing")).is_err());
  }

  #[test]
  fn the_tables_tell_not_supported_from_a_real_failure_on_every_system() {
    for (table, real) in [
      (MACOS_UNSUPPORTED, MACOS_REAL),
      (LINUX_UNSUPPORTED, LINUX_REAL),
      (WINDOWS_UNSUPPORTED, WINDOWS_REAL),
    ] {
      assert!(!table.is_empty());
      for &code in table {
        assert!(is_unsupported(table, &os(code)), "{code} must be not supported");
        assert!(matches!(tolerate_unsupported(table, Err(os(code))), Ok(Some(_))), "{code}");
      }
      for &code in real {
        assert!(!is_unsupported(table, &os(code)), "{code} must be a real failure");
        let error = tolerate_unsupported(table, Err(os(code))).expect_err("a real failure");
        assert_eq!(error.raw_os_error(), Some(code));
      }
      // A flush that worked, and an error that has no OS number at all.
      assert!(matches!(tolerate_unsupported(table, Ok(())), Ok(None)));
      assert!(tolerate_unsupported(table, Err(io::Error::other("no number"))).is_err());
    }
    // The numbers are the ones of each system: 22 is EINVAL on the two Unix systems, but not a "not
    // supported" answer of Windows; 1 is not one of Unix; 69 is EDQUOT on macOS and nothing on Linux.
    assert_eq!(MACOS_UNSUPPORTED, [19, 22, 25, 45, 78, 102]);
    assert_eq!(LINUX_UNSUPPORTED, [22, 38, 95]);
    assert_eq!(WINDOWS_UNSUPPORTED, [1, 50, 120]);
    // 19 is ENODEV (not supported) on macOS and ERROR_WRITE_PROTECT (a real failure) on Windows; 5 is EIO on
    // Unix and ERROR_ACCESS_DENIED on Windows; 95 and 38 are nothing on Windows, 50 and 120 are other errors on Unix.
    assert!(
      is_unsupported(MACOS_UNSUPPORTED, &os(19)) && !is_unsupported(WINDOWS_UNSUPPORTED, &os(19))
    );
    assert!(!is_unsupported(LINUX_UNSUPPORTED, &os(19)));
    assert!(
      !is_unsupported(LINUX_UNSUPPORTED, &os(50)) && !is_unsupported(MACOS_UNSUPPORTED, &os(120))
    );
    assert!(
      !is_unsupported(WINDOWS_UNSUPPORTED, &os(95))
        && !is_unsupported(WINDOWS_UNSUPPORTED, &os(38))
    );
    assert!(
      !is_unsupported(WINDOWS_UNSUPPORTED, &os(102))
        && !is_unsupported(WINDOWS_UNSUPPORTED, &os(78))
    );
    assert!(
      !is_unsupported(LINUX_UNSUPPORTED, &os(102)) && !is_unsupported(LINUX_UNSUPPORTED, &os(78))
    );
    assert!(
      !is_unsupported(MACOS_UNSUPPORTED, &os(95)) && !is_unsupported(MACOS_UNSUPPORTED, &os(38))
    );
    assert!(!is_unsupported(WINDOWS_UNSUPPORTED, &os(22)));
    assert!(!is_unsupported(LINUX_UNSUPPORTED, &os(1)));
    assert!(!is_unsupported(MACOS_UNSUPPORTED, &os(1)));
  }

  #[test]
  fn the_table_of_the_host_is_the_table_of_this_system() {
    #[cfg(target_os = "macos")]
    assert_eq!(HOST_UNSUPPORTED, MACOS_UNSUPPORTED);
    #[cfg(windows)]
    assert_eq!(HOST_UNSUPPORTED, WINDOWS_UNSUPPORTED);
    #[cfg(not(any(target_os = "macos", windows)))]
    assert_eq!(HOST_UNSUPPORTED, LINUX_UNSUPPORTED);
    assert!(!HOST_UNSUPPORTED.is_empty());
  }

  #[test]
  fn the_full_flush_falls_back_to_the_plain_one_only_when_it_is_not_supported() {
    use std::cell::Cell;
    let plain_calls = Cell::new(0);
    let plain = || {
      plain_calls.set(plain_calls.get() + 1);
      Ok(())
    };

    // ENOTSUP (what SMB shares answer) -> the plain flush, whose answer is the result.
    assert!(flush_with_fallback(MACOS_UNSUPPORTED, || Err(os(45)), plain).is_ok());
    assert_eq!(plain_calls.get(), 1);
    // EOPNOTSUPP and ENOSYS are "not supported" by definition.
    for code in [102, 78] {
      plain_calls.set(0);
      assert!(flush_with_fallback(MACOS_UNSUPPORTED, || Err(os(code)), plain).is_ok());
      assert_eq!(plain_calls.get(), 1, "{code}");
    }
    let error = flush_with_fallback(MACOS_UNSUPPORTED, || Err(os(45)), || Err(os(5)))
      .expect_err("the plain flush failed");
    assert_eq!(error.raw_os_error(), Some(5));
    let error = flush_with_fallback(MACOS_UNSUPPORTED, || Err(os(45)), || Err(os(22)))
      .expect_err("the plain flush is not supported either");
    assert_eq!(error.raw_os_error(), Some(22));

    // No plain flush when the full flush works.
    plain_calls.set(0);
    assert!(flush_with_fallback(MACOS_UNSUPPORTED, || Ok(()), plain).is_ok());
    assert_eq!(plain_calls.get(), 0);

    // No plain flush after a real failure, however the plain one would answer: EIO, ENOSPC, EDQUOT, EROFS
    // and a number nobody knows are the result as they are.
    for &code in MACOS_REAL {
      plain_calls.set(0);
      let error = flush_with_fallback(MACOS_UNSUPPORTED, || Err(os(code)), plain)
        .expect_err("a real failure");
      assert_eq!(error.raw_os_error(), Some(code));
      assert_eq!(plain_calls.get(), 0, "{code}: the plain flush must not be tried");
    }
  }

  #[cfg(target_os = "macos")]
  #[test]
  fn a_file_that_refuses_the_full_flush_is_flushed_with_the_plain_one() {
    // /dev/null answers F_FULLFSYNC with ENODEV and fsync with success: a stand-in for a volume that does
    // not support the full flush, which std's `sync_all` (F_FULLFSYNC only) turns into an error.
    let file = fs::File::open("/dev/null").expect("open");
    assert!(full_fsync(&file).is_err());
    assert!(file.sync_all().is_err());
    sync_file(&file).expect("falls back to fsync");
  }

  #[cfg(target_os = "macos")]
  #[test]
  fn sync_file_tries_the_full_flush_first_and_the_plain_one_only_after_a_refusal() {
    let dir = TestDir::new("fsync-order");
    let file = fs::File::create(dir.path().join("a.txt")).expect("file");
    FSYNC_CALLS.with(|calls| calls.borrow_mut().clear());
    sync_file(&file).expect("sync_file");
    assert_eq!(FSYNC_CALLS.with(|calls| calls.borrow().clone()), ["full"]);
    let null = fs::File::open("/dev/null").expect("open");
    FSYNC_CALLS.with(|calls| calls.borrow_mut().clear());
    sync_file(&null).expect("falls back");
    assert_eq!(FSYNC_CALLS.with(|calls| calls.borrow().clone()), ["full", "plain"]);
  }

  #[cfg(target_os = "macos")]
  #[test]
  fn both_flushes_work_on_a_real_file_and_a_real_folder() {
    let dir = TestDir::new("realsync");
    let file = fs::File::create(dir.path().join("a.txt")).expect("file");
    full_fsync(&file).expect("full");
    plain_fsync(&file).expect("plain");
    sync_file(&file).expect("sync_file");
    sync_dir(dir.path()).expect("folder");
  }
}
