fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "desktop_next",
        "desktop_reply",
        "desktop_show",
        "desktop_clients",
        "desktop_enabled",
        "desktop_session_active",
        "desktop_connect",
        "desktop_disconnect",
        "desktop_setup",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("Build PixelDoll desktop command manifest");
}
