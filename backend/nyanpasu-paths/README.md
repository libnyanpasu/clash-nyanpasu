# nyanpasu-paths

Frontend-independent application directory and binary resolution.

`PathResolver` is the one path value an application passes around. It holds the resolved config and data roots and the install-dir outcome; every other path is a pure function of that context, and cloning shares it. Frontends supply their application identity, the executable's directory, a portable flag, development binary candidates and the storage environment variables they read (`StorageEnvironment::from_process`) as `HostInputs`.

- `PathResolver::discover(HostInputs)` is the only discovery step. It creates nothing and fails with a `DiscoverError` when a root has no platform default, is not valid UTF-8, a portable layout has no install dir, or an explicit storage location cannot be used (`DiscoverError::StorageLocation`).
- Each root resolves on its own, in priority order: the portable layout (Windows, both roots), the environment variable (`<APP_NAME>_CONFIG_DIR` / `_DATA_DIR`, upper snake case), the field of the location file `storage-location.yaml` in the default config dir, the registry's legacy custom config dir (Windows, config only; unreadable counts as unset), then the OS default. `config_location()` / `data_location()` report the path, its `DirSource`, the default and the lower sources it shadows. A location-file directory that does not exist is `StorageLocationError::DirUnavailable`, never replaced by an empty default. Directory names are title-cased on Windows and macOS.
- `location::{read, write}` parse and atomically write the location file, the single commit point of a storage relocation; writing an empty value removes it.
- `with_base_dirs` supplies explicit roots without a host, for tests and tools; its install dir is `InstallDirError::Unknown`. The `test-support` feature adds `test_support::resolve`, which runs the source resolution on injected defaults, environment and registry values.
- Roots are borrowed from the context as `&Utf8Path`. Paths derived from them (profiles, config files, storage, logs, cache, backups) are pure joins returning `Utf8PathBuf`. A path that is not UTF-8 is rejected once, in `discover` and `installation_dir`, so later joins cannot fail.
- `create_base_dirs` is the explicit IO step: the config dir, then the data dir, both propagating errors, then the profiles, logs and cache dirs best-effort. `create_dir_all` replaces a file standing where a directory belongs.
- Binary lookup stays dynamic and uncached, because a binary may be downloaded after startup. `find_binary_path` searches the data dir, the install dir, then the supplied development candidate. `data_or_sidecar_path` returns the data dir itself on a data hit and the install-dir path otherwise; the two operations are intentionally not merged.
- `registry` (Windows) reads and clears the custom config dir older versions wrote. A relocation absorbs it into the location file, then clears it.
- Errors are snafu domain errors: `InstallDirError`, `DiscoverError`, `StorageLocationError`, `CreateDirError` and, on Windows, `RegistryError`. `InstallDirError` is `Clone` because the resolver stores it.

There is no global resolver, GUI dependency, frontend callback, process owner or service locator. Service identity and command templates, the single-instance name, Tauri resource discovery, the portable marker and development sidecar naming belong to the frontend.
