use jiff::Timestamp;
use rustc_version::version_meta;
use serde::Deserialize;
use std::{
    env,
    fs::{exists, read},
    process::Command,
};
#[derive(Deserialize)]
struct PackageJson {
    version: String, // we only need the version
}

#[derive(Deserialize)]
struct GitInfo {
    hash: String,
    author: String,
    time: String,
}

#[derive(Deserialize)]
struct CargoLock {
    package: Vec<LockedPackage>,
}

#[derive(Deserialize)]
struct LockedPackage {
    name: String,
    version: String,
}

// Release N can migrate only exact programs prepared for this build. Stamps are
// build inputs. No file next to a user's executable can authorize a migration.
fn bundle_stamps() {
    let target = env::var("TARGET").expect("Cargo target");
    let suffix = if target.contains("windows") {
        ".exe"
    } else {
        ""
    };
    let ending = format!("-{target}{suffix}.manifest.json");
    let mut stamps = std::collections::BTreeMap::new();
    println!("cargo:rerun-if-changed=sidecar");
    if let Ok(files) = std::fs::read_dir("sidecar") {
        for file in files {
            let file = file.expect("sidecar directory entry");
            let name = file.file_name();
            let Some(slot) = name.to_str().and_then(|name| name.strip_suffix(&ending)) else {
                continue;
            };
            let stamp: serde_json::Value =
                serde_json::from_slice(&read(file.path()).expect("sidecar stamp"))
                    .expect("prepared core metadata");
            assert_eq!(stamp["resource"], slot);
            stamps.insert(slot.to_owned(), stamp);
        }
    }
    let out = std::path::PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"));
    std::fs::write(
        out.join("core-bundle.json"),
        serde_json::to_vec(&stamps).expect("serialize core metadata"),
    )
    .expect("write core metadata");
}

fn main() {
    bundle_stamps();
    println!("cargo:rerun-if-changed=../Cargo.lock");
    let wry_version = std::fs::read_to_string("../Cargo.lock")
        .ok()
        .and_then(|source| toml::from_str::<CargoLock>(&source).ok())
        .and_then(|lock| {
            lock.package
                .into_iter()
                .find(|package| package.name == "wry")
        })
        .map(|package| package.version)
        .unwrap_or_else(|| "unknown".to_owned());
    println!("cargo:rustc-env=WRY_VERSION={wry_version}");

    let version: String = if let Ok(true) = exists("../../package.json") {
        let raw = read("../../package.json").unwrap();
        let pkg_json: PackageJson = serde_json::from_slice(&raw).unwrap();
        pkg_json.version
    } else {
        let raw = read("./tauri.conf.json").unwrap(); // TODO: fix it when windows arm64 need it
        let tauri_json: PackageJson = serde_json::from_slice(&raw).unwrap();
        tauri_json.version
    };
    let version = semver::Version::parse(&version).unwrap();
    let is_prerelase = !version.pre.is_empty();
    println!("cargo:rustc-env=NYANPASU_VERSION={version}");
    // Git Information
    let (commit_hash, commit_author, commit_date) = if let Ok(true) = exists("./tmp/git-info.json")
    {
        let git_info = read("./tmp/git-info.json").unwrap();
        let git_info: GitInfo = serde_json::from_slice(&git_info).unwrap();
        (git_info.hash, git_info.author, git_info.time)
    } else {
        let output = Command::new("git")
            .args([
                "show",
                "--pretty=format:'%H,%cn,%cI'",
                "--no-patch",
                "--no-notes",
            ])
            .output()
            .expect("Failed to execute git command");
        // println!("{}", String::from_utf8(output.stderr.clone()).unwrap());
        let command_args: Vec<String> = String::from_utf8(output.stdout)
            .unwrap()
            .replace('\'', "")
            .split(',')
            .map(String::from)
            .collect();
        (
            command_args[0].clone(),
            command_args[1].clone(),
            command_args[2].clone(),
        )
    };
    println!("cargo:rustc-env=COMMIT_HASH={commit_hash}");
    println!("cargo:rustc-env=COMMIT_AUTHOR={commit_author}");
    let commit_date = format!("{:.3}", commit_date.parse::<Timestamp>().unwrap());
    println!("cargo:rustc-env=COMMIT_DATE={commit_date}");

    // Build Date
    let build_date = format!("{:.3}", Timestamp::now());
    println!("cargo:rustc-env=BUILD_DATE={build_date}");

    // Build Profile
    println!(
        "cargo:rustc-env=BUILD_PROFILE={}",
        if is_prerelase {
            "Nightly"
        } else {
            match env::var("PROFILE").unwrap().as_str() {
                "release" => "Release",
                "debug" => "Debug",
                _ => "Unknown",
            }
        }
    );
    // Build Platform
    println!(
        "cargo:rustc-env=BUILD_PLATFORM={}",
        env::var("TARGET").unwrap()
    );
    // Rustc Version & LLVM Version
    let rustc_version = version_meta().unwrap();
    println!(
        "cargo:rustc-env=RUSTC_VERSION={}",
        rustc_version.short_version_string
    );
    println!(
        "cargo:rustc-env=LLVM_VERSION={}",
        match rustc_version.llvm_version {
            Some(v) => v.to_string(),
            None => "Unknown".to_string(),
        }
    );

    // On Windows (MSVC), tauri-build embeds the application manifest via
    // `rustc-link-arg-bins`, so the Common-Controls v6 dependency required by our
    // dialog stack (rfd `common-controls-v6`) is linked into the binaries only,
    // never into the test executables. Without that manifest the loader resolves
    // ComCtl5 instead of ComCtl6 and the test process aborts at load time with
    // `STATUS_ENTRYPOINT_NOT_FOUND` (0xc0000139) before any test code runs.
    //
    // Work around it by disabling tauri's manifest injection and embedding the
    // manifest ourselves with `/MANIFEST:EMBED`, which is a plain `rustc-link-arg`
    // and therefore applies to every artifact — binaries, tests and benches alike.
    // See https://github.com/tauri-apps/tauri/issues/13419
    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if target_os == "windows" && target_env == "msvc" {
        let manifest = env::current_dir()
            .expect("failed to resolve build script working directory")
            .join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg=/MANIFESTINPUT:{}",
            manifest
                .to_str()
                .expect("windows-app-manifest.xml path is not valid UTF-8")
        );

        let attributes = tauri_build::Attributes::new()
            .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        tauri_build::try_build(attributes).expect("failed to run tauri-build");
    } else {
        let attributes = tauri_build::Attributes::new();
        tauri_build::try_build(attributes).expect("failed to run tauri-build");
    }
}
