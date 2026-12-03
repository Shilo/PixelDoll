use std::process::ExitCode;

fn main() -> ExitCode {
    #[cfg(any(windows, target_os = "macos"))]
    let _install_lease = match pixeldoll_mcp::install_lease(false) {
        Ok(lease) => lease,
        Err(error) => {
            eprintln!(
                "PixelDoll MCP: could not open the desktop installation. Try again after any update completes. {error}"
            );
            return ExitCode::FAILURE;
        }
    };
    let Ok(runtime) = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    else {
        eprintln!("PixelDoll MCP: could not start its runtime.");
        return ExitCode::FAILURE;
    };
    let result = runtime.block_on(pixeldoll_mcp::serve_stdio());
    // The SDK uses Tokio stdin. A blocked console read must not hold up process exit.
    runtime.shutdown_background();
    if let Err(error) = result {
        pixeldoll_mcp::log_error(&error);
        eprintln!("PixelDoll MCP: {error}");
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}
