use std::process::ExitCode;

/// `--profile <name>` (or `--profile=compact`): which tools this AI app lists, by a profile name the site defines (`full`
/// and `compact` today). A manual override: setup writes none, so Studio's registered table decides by the app's
/// reported name, and a name the registered catalog does not define lists its default.
fn launch_profile() -> Result<Option<pixeldoll_mcp::Profile>, String> {
    let mut args = std::env::args().skip(1);
    let mut profile = None;
    while let Some(arg) = args.next() {
        let value = match arg.strip_prefix("--profile") {
            Some("") => args.next().unwrap_or_default(),
            Some(rest) if rest.starts_with('=') => rest[1..].to_owned(),
            _ => return Err(format!("unknown argument {arg:?}")),
        };
        profile = Some(pixeldoll_mcp::Profile::parse(&value).ok_or_else(|| {
            format!("--profile takes a profile name such as full or compact, not {value:?}")
        })?);
    }
    Ok(profile)
}

fn main() -> ExitCode {
    let profile = match launch_profile() {
        Ok(profile) => profile,
        Err(error) => {
            eprintln!("PixelDoll MCP: {error}.");
            return ExitCode::FAILURE;
        }
    };
    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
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
    let result = runtime.block_on(pixeldoll_mcp::serve_stdio(profile));
    // The SDK uses Tokio stdin. A blocked console read must not hold up process exit.
    runtime.shutdown_background();
    if let Err(error) = result {
        pixeldoll_mcp::log_error(&error);
        eprintln!("PixelDoll MCP: {error}");
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}
