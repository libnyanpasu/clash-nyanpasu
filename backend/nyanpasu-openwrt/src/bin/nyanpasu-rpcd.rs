//! OpenWrt native async `rpcd` exec binary installed at `/usr/libexec/rpcd/nyanpasu`.

fn main() -> std::process::ExitCode {
    nyanpasu_openwrt::rpcd::run_main()
}
