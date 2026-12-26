//! Streaming download and bounded extraction into caller-owned staging files.

use std::{
    collections::BTreeSet,
    fs::File,
    io::{self, Read, Write as _},
    path::Path,
};

use flate2::read::GzDecoder;
use manifest_core::{ArchiveEntry, DownloadPlan};
use manifest_parser::ChecksumAlgorithm;
use reqwest::Client;
use sha2::{Digest as _, Sha256, Sha512};
use snafu::ResultExt as _;
use tokio::io::AsyncWriteExt as _;

use super::{
    ArtifactPlan, TransferError,
    http::{self, IoSnafu, ZipSnafu},
};

const ARCHIVE_LIMIT: u64 = 256 * 1024 * 1024;
const OUTPUT_LIMIT: u64 = 512 * 1024 * 1024;
const ENTRY_LIMIT: usize = 4096;

pub(super) async fn download(
    plan: &ArtifactPlan,
    client: &Client,
    path: &Path,
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<(), TransferError> {
    let mut response = http::open(client, plan.download.request()).await?;
    let total = response.content_length();
    if total.is_some_and(|len| len > ARCHIVE_LIMIT) {
        return Err(TransferError::TooLarge);
    }
    if let (Some(size), Some(directory)) = (total, path.parent()) {
        // Keep three archive sizes free for extraction in addition to the download.
        let name = plan.artifact();
        if name.ends_with(".gz") || name.ends_with(".zip") {
            crate::space::require(directory, size * 4)
                .map_err(io::Error::other)
                .context(IoSnafu)?;
        }
    }
    let digest = plan.checksum.checksum();
    let mut hasher: Box<dyn sha2::digest::DynDigest + Send> = match digest.algorithm() {
        ChecksumAlgorithm::Sha256 => Box::new(Sha256::new()),
        ChecksumAlgorithm::Sha512 => Box::new(Sha512::new()),
        _ => return Err(TransferError::DigestMismatch),
    };
    let mut file = tokio::fs::File::create_new(path).await.context(IoSnafu)?;
    let mut size = 0;
    while let Some(chunk) = response.chunk().await.context(http::RequestSnafu)? {
        size += chunk.len() as u64;
        if size > ARCHIVE_LIMIT {
            return Err(TransferError::TooLarge);
        }
        hasher.update(&chunk);
        file.write_all(&chunk).await.context(IoSnafu)?;
        progress(size, total);
    }
    file.flush().await.context(IoSnafu)?;
    if hex::encode(hasher.finalize()) != digest.value() {
        return Err(TransferError::DigestMismatch);
    }
    Ok(())
}

fn copy_binary(input: impl Read, output: &Path) -> Result<(), TransferError> {
    let mut file = File::create_new(output).context(IoSnafu)?;
    let size = io::copy(&mut input.take(OUTPUT_LIMIT + 1), &mut file).context(IoSnafu)?;
    if size > OUTPUT_LIMIT {
        return Err(TransferError::TooLarge);
    }
    if size == 0 {
        return Err(TransferError::ArchiveEntry);
    }
    file.flush().context(IoSnafu)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        file.set_permissions(std::fs::Permissions::from_mode(0o755))
            .context(IoSnafu)?;
    }
    file.sync_all().context(IoSnafu)
}

fn select(binary: &str, entries: &[(String, bool)]) -> Result<usize, TransferError> {
    let mut names = BTreeSet::new();
    for (path, _) in entries {
        let name = path.strip_suffix('/').unwrap_or(path);
        if name.contains(['\\', ':', '\0'])
            || name.split('/').any(|part| matches!(part, "" | "." | ".."))
            || !names.insert(name)
        {
            return Err(TransferError::ArchiveEntry);
        }
    }
    manifest_core::select_binary(
        binary,
        entries.iter().map(|(name, regular)| {
            if *regular {
                ArchiveEntry::Regular(name)
            } else {
                ArchiveEntry::Other(name)
            }
        }),
    )
    .ok_or(TransferError::ArchiveEntry)
}

fn unzip(file: File, binary: &str, output: &Path) -> Result<(), TransferError> {
    let mut zip = zip::ZipArchive::new(file).context(ZipSnafu)?;
    if zip.len() > ENTRY_LIMIT || zip.has_duplicate_names() {
        return Err(TransferError::ArchiveEntry);
    }
    zip.validate_header_consistency().context(ZipSnafu)?;
    let mut entries = Vec::new();
    for i in 0..zip.len() {
        let entry = zip.by_index_data(i).context(ZipSnafu)?;
        if entry.is_symlink()
            || !matches!(
                entry.unix_mode().unwrap_or_default() & 0o170000,
                0 | 0o040000 | 0o100000
            )
        {
            return Err(TransferError::ArchiveEntry);
        }
        let path = std::str::from_utf8(entry.name_raw()).map_err(|_| TransferError::Encoding)?;
        entries.push((path.to_owned(), entry.is_file()));
    }
    let index = select(binary, &entries)?;
    copy_binary(zip.by_index(index).context(ZipSnafu)?, output)
}

fn untar(path: &Path, binary: &str, output: &Path) -> Result<(), TransferError> {
    let open = || -> io::Result<_> {
        Ok(tar::Archive::new(
            GzDecoder::new(File::open(path)?).take(OUTPUT_LIMIT + 1),
        ))
    };
    let mut tar = open().context(IoSnafu)?;
    let mut entries = Vec::new();
    for entry in tar.entries().context(IoSnafu)? {
        let entry = entry.context(IoSnafu)?;
        let kind = entry.header().entry_type();
        if entries.len() >= ENTRY_LIMIT || !(kind.is_file() || kind.is_dir()) {
            return Err(TransferError::ArchiveEntry);
        }
        let name = String::from_utf8(entry.path_bytes().into_owned())
            .map_err(|_| TransferError::Encoding)?;
        entries.push((name, kind.is_file()));
    }
    if tar.into_inner().limit() == 0 {
        return Err(TransferError::TooLarge);
    }
    let index = select(binary, &entries)?;
    let mut tar = open().context(IoSnafu)?;
    let entry = tar
        .entries()
        .context(IoSnafu)?
        .nth(index)
        .ok_or(TransferError::ArchiveEntry)?
        .context(IoSnafu)?;
    copy_binary(entry, output)
}

pub(super) fn extract(
    plan: &DownloadPlan,
    path: &Path,
    output: &Path,
) -> Result<(), TransferError> {
    let name = plan.artifact();
    if name.ends_with(".tar.gz") {
        return untar(
            path,
            plan.binary().ok_or(TransferError::ArchiveEntry)?,
            output,
        );
    }
    let file = File::open(path).context(IoSnafu)?;
    if name.ends_with(".zip") {
        unzip(
            file,
            plan.binary().ok_or(TransferError::ArchiveEntry)?,
            output,
        )
    } else if name.ends_with(".gz") {
        copy_binary(GzDecoder::new(file), output)
    } else {
        copy_binary(file, output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_ambiguous_and_unsafe_archive_members_even_after_the_target() {
        let entry = ("bin/core".to_string(), true);
        assert_eq!(select("bin/core", std::slice::from_ref(&entry)).unwrap(), 0);
        for name in ["bin/core", "../core", "/unsafe", "unsafe\\path"] {
            assert!(matches!(
                select("bin/core", &[entry.clone(), (name.to_string(), false)]),
                Err(TransferError::ArchiveEntry)
            ));
        }
    }
}
