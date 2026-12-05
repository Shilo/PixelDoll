fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "desktop_build",
        "desktop_next",
        "desktop_prepare_reload",
        "desktop_close_response",
        "desktop_close_listener",
        "desktop_native_update",
        "desktop_authorize_update_restart",
        "desktop_restart_to_update",
        "desktop_reply",
        "desktop_show",
        "desktop_take_ai_apps_request",
        "desktop_clients",
        "desktop_enabled",
        "desktop_session_active",
        "desktop_spending",
        "desktop_set_enabled",
        "desktop_register_client",
        "desktop_setup",
        "desktop_set_locale",
        "desktop_export_folder_status",
        "desktop_choose_export_folder",
        "desktop_remove_export_folder",
        "desktop_write_export_zip",
        "desktop_recover_export_zip",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("Build PixelDoll desktop command manifest");
}
