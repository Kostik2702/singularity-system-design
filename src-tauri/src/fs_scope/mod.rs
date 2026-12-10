//! What the commands of the app may touch (SSD-109, SSD-153): the scope of the `fs` plugin and the rules about
//! names and paths that sit on top of it. Used by both commands that act on the disk, `write_file_atomic` and
//! `remove_entry`; neither depends on the other.
//!
//! - `grant`: the `fs:scope` entries of the capability, read the way the plugin reads them;
//! - `policy`: `Policy`, the decision "may this path be acted on", and the names Windows turns into others;
//! - `fold`: the spellings of one name that file systems take for one file;
//! - `real_path`: where a path really leads on the disk, links resolved;
//! - `pattern`: the folder a scope pattern stands for.

mod fold;
mod grant;
mod pattern;
mod policy;
mod real_path;

use std::io;
use std::path::Path;

pub(crate) use fold::{FOLDINGS, Folding, fold};
pub(crate) use grant::FsGrant;
pub(crate) use pattern::pattern_root;
pub(crate) use policy::{Policy, forbidden, is_windows_alias};
pub(crate) use real_path::resolve_real_path;

pub(crate) fn io_error(what: &str, path: &Path, error: io::Error) -> String {
  format!("failed to {what} {}: {error}", path.display())
}
