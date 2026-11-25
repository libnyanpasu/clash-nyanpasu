//! Lean privileged OpenWrt transparent proxy & DNS helper daemon (`/usr/bin/nyanpasu-netd`).

fn main() -> std::process::ExitCode {
    nyanpasu_openwrt::tproxy::netd::run_main()
}
