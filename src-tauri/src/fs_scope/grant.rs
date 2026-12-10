use std::io;
use std::path::PathBuf;
use std::sync::Arc;

use tauri::ipc::{CommandArg, CommandItem, GlobalScope, InvokeError, ScopeObject};
use tauri::utils::acl::Value;
use tauri::{AppHandle, Manager, Runtime};

/// One entry of the `fs:scope` permission of the capability, read the way the fs plugin reads it.
#[derive(Debug)]
struct ScopeEntry {
  path: Option<PathBuf>,
}

impl ScopeObject for ScopeEntry {
  type Error = io::Error;

  fn deserialize<R: Runtime>(app: &AppHandle<R>, raw: Value) -> Result<Self, Self::Error> {
    let raw: serde_json::Value = raw.into();
    let path = raw
      .as_str()
      .or_else(|| raw.get("path").and_then(serde_json::Value::as_str))
      .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid fs scope entry"))?;
    match app.path().parse(path) {
      Ok(path) => Ok(Self { path: Some(path) }),
      Err(tauri::Error::UnknownPath) => Ok(Self { path: None }),
      Err(error) => Err(io::Error::other(error)),
    }
  }
}

/// The global scope of the `fs` plugin (what `fs:scope` in the capability grants). A command of the app
/// itself would get the scope of the app (`__app-acl__`), which is empty here, so the plugin's key is
/// asked for explicitly. `ScopeEntry` is a type of its own, so this does not touch the plugin's cache
/// (tauri keeps one cached global scope per scope type, not per key).
pub(crate) struct FsGrant(GlobalScope<ScopeEntry>);

impl FsGrant {
  /// The paths of the `allow` entries; an entry that stands for no path on this system is left out.
  pub(super) fn allow(&self) -> Vec<PathBuf> {
    paths(self.0.allows())
  }

  /// The paths of the `deny` entries, likewise.
  pub(super) fn deny(&self) -> Vec<PathBuf> {
    paths(self.0.denies())
  }
}

fn paths(entries: &[Arc<ScopeEntry>]) -> Vec<PathBuf> {
  entries.iter().filter_map(|e| e.path.clone()).collect()
}

impl<'a, R: Runtime> CommandArg<'a, R> for FsGrant {
  fn from_command(command: CommandItem<'a, R>) -> Result<Self, InvokeError> {
    GlobalScope::from_command(CommandItem {
      plugin: Some("fs"),
      name: command.name,
      key: command.key,
      message: command.message,
      acl: command.acl,
    })
    .map(Self)
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::test_support::mock_app_with_plugins;

  #[test]
  fn a_scope_entry_of_the_capability_is_read_like_the_plugin_reads_it() {
    use tauri::test::{mock_builder, mock_context, noop_assets};
    let app = mock_builder().build(mock_context(noop_assets())).expect("mock app");
    let entry = |raw: &str| {
      ScopeEntry::deserialize(app.handle(), Value::String(raw.to_string())).expect("entry").path
    };
    // `$APPCONFIG` only: `$DOCUMENT` has no folder on a Linux machine without user-dirs.
    let all = entry("$APPCONFIG/**").expect("path");
    assert!(all.ends_with("**"), "{all:?}");
    assert!(entry("$APPCONFIG").is_some());
  }

  #[test]
  fn a_scope_entry_may_be_an_object_with_a_path_like_in_the_capability() {
    // capabilities/default.json writes its `fs:scope` entries as `{ "path": ... }`.
    let app = mock_app_with_plugins(serde_json::json!({}));
    let object = Value::Map(std::collections::BTreeMap::from([(
      "path".to_string(),
      Value::String("$APPCONFIG/**".to_string()),
    )]));
    let from_object = ScopeEntry::deserialize(app.handle(), object).expect("entry").path;
    let from_string = ScopeEntry::deserialize(app.handle(), Value::String("$APPCONFIG/**".into()))
      .expect("entry")
      .path;
    assert!(from_object.as_ref().is_some_and(|p| p.ends_with("**")), "{from_object:?}");
    assert_eq!(from_object, from_string);
    // Neither a string nor an object with a path: an error, not an empty entry.
    let no_path = Value::Map(std::collections::BTreeMap::from([(
      "other".to_string(),
      Value::String("x".to_string()),
    )]));
    assert!(ScopeEntry::deserialize(app.handle(), no_path).is_err());
    assert!(ScopeEntry::deserialize(app.handle(), Value::Bool(true)).is_err());
  }
}
