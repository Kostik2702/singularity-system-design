/// Permissions of the app's own commands, hand-written in `permissions/`. A manifest with permissions makes the
/// ACL guard those commands too: without one every window and webview can call them with no permission at all
/// (tauri `has_app_manifest`). A command is then callable only by a window whose capability grants its permission
/// (`allow-write-file-atomic` in `capabilities/default.json`).
const APP_PERMISSIONS: &str = "./permissions/app/*.toml";

/// The debug self-check (`src-tauri/src/selfcheck/`, commands in `commands.rs`) has commands of its own, which only a debug build
/// has: it reads `permissions/selfcheck/` too and grants those permissions at run time, never by a capability
/// file. A release build neither declares nor grants them.
const ALL_PERMISSIONS: &str = "./permissions/**/*.toml";

fn main() {
  println!("cargo:rerun-if-changed=permissions");
  // `CARGO_CFG_DEBUG_ASSERTIONS` is set when this crate is built with debug assertions, which is what compiles the
  // self-check module in (`#[cfg(debug_assertions)]` in `src-tauri/src/lib.rs`, the module is `src-tauri/src/selfcheck/mod.rs`). `PROFILE` would not do: it is only `debug` or
  // `release`, and a custom profile may set debug assertions against its parent. `cfg!(debug_assertions)` would
  // describe the build script's own profile instead.
  let debug = std::env::var_os("CARGO_CFG_DEBUG_ASSERTIONS").is_some();
  let permissions = if debug { ALL_PERMISSIONS } else { APP_PERMISSIONS };
  let attributes = tauri_build::Attributes::new()
    .app_manifest(tauri_build::AppManifest::new().permissions_path_pattern(permissions));
  tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
