fn main() {
    // The crate is empty off Unix, where tauri-build would still demand the
    // platform's resources, such as a Windows icon.
    if std::env::var_os("CARGO_CFG_UNIX").is_some() {
        tauri_build::build();
    }
}
