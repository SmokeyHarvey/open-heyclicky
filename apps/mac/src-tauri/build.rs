fn main() {
    // The page is served by the heyclicky server (a remote URL to Tauri),
    // so each command it may call is named here and allowed in
    // capabilities/default.json.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["look_picture", "look_card_rect", "look_board", "look_keys", "look_close", "look_log"]))).expect("the Tauri build step");
}
