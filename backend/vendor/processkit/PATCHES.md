# Local changes to processkit 2.2.5

Source: <https://github.com/ZelAnton/ProcessKit-rs> at
`2adad322f1e3d7c471f3b9c8c625e44f356e416b`, licensed under MIT (see LICENSE).

`Command::kill_on_parent_death` arms `PR_SET_PDEATHSIG` on Android too
(`src/sys/unix.rs`). Upstream builds Android with the generic Unix backend, which
ignores the request, so a killed host left its core running. The `[[bench]]`
target is removed from `Cargo.toml` because the benchmarks are not vendored.

Remove this copy when upstream arms the signal on Android.
