//! Stage the reviewed policy even when cross mounts only backend/ at /project.

use std::{env, fs, io, path::PathBuf};

fn main() -> io::Result<()> {
    println!("cargo:rerun-if-env-changed=NYANPASU_CORE_COMPAT_PATH");
    println!("cargo:rerun-if-env-changed=NYANPASU_REPO_ROOT");

    let policy = if let Some(path) = env::var_os("NYANPASU_CORE_COMPAT_PATH") {
        PathBuf::from(path)
    } else if let Some(root) = env::var_os("NYANPASU_REPO_ROOT") {
        PathBuf::from(root).join("core-compat.json")
    } else {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../core-compat.json")
    };
    println!("cargo:rerun-if-changed={}", policy.display());

    let out = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo provides OUT_DIR"));
    fs::copy(&policy, out.join("core-compat.json")).map_err(|error| {
        io::Error::new(
            error.kind(),
            format!("failed to copy {}: {error}", policy.display()),
        )
    })?;
    Ok(())
}
