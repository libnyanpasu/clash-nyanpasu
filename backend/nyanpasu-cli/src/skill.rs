//! `skill path` and `skill install`: find the shipped agent skill folder and link it
//! into an agent's skill directory.
//!
//! The skill ships as a bundle resource, following the core agent skill precedent: the
//! app reports the folder and agents link it, so an app update refreshes the skill in
//! place. Linking, not copying, is what keeps it fresh. Windows links with a directory
//! junction; a copy, marked with the digest of what it was copied from, is only the
//! fallback where even that is refused, and the next install refreshes it.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use clap::ValueEnum as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use crate::{
    cli::Agent,
    error::CliError,
    placement::{Placed, copy_directory, io_failure, place_link, same_path},
};

/// The skill's folder name, which is also the CLI's executable name.
pub const SKILL_NAME: &str = "nyanpasu-cli";

/// Where each bundle keeps the skill, relative to the directory of the executable:
/// next to it on Windows and in portable archives, in `Contents/Resources` in a macOS app,
/// and in the product's `lib` directory in deb, rpm and AppImage layouts. The first folder
/// holding a `SKILL.md` wins.
fn candidates(executable_dir: &Path) -> Vec<PathBuf> {
    [
        "skills",
        "../Resources/skills",
        "../lib/Clash Nyanpasu/skills",
    ]
    .iter()
    .map(|relative| executable_dir.join(relative).join(SKILL_NAME))
    .collect()
}

/// Finds the skill folder: an explicit override, else next to the executable, else (in
/// development builds) the repository's `skills/` folder.
///
/// # Errors
/// Fails when no candidate holds a `SKILL.md`.
pub fn locate(override_dir: Option<&Path>, executable: Option<&Path>) -> Result<PathBuf, CliError> {
    let mut searched = Vec::new();
    if let Some(dir) = override_dir {
        searched.push(dir.to_owned());
    }
    if let Some(exec) = executable {
        if let Some(dir) = exec.parent() {
            searched.extend(candidates(dir));
        }
        if let Ok(resolved) = exec.canonicalize()
            && resolved != exec
            && let Some(dir) = resolved.parent()
        {
            searched.extend(candidates(dir));
        }
    }
    #[cfg(debug_assertions)]
    searched.push(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../skills")
            .join(SKILL_NAME),
    );
    searched
        .iter()
        .find(|dir| dir.join("SKILL.md").is_file())
        // `dunce` keeps the `\\?\` prefix of a canonical Windows path out of what users and
        // agents read.
        .map(|dir| dunce::canonicalize(dir).unwrap_or_else(|_| dir.clone()))
        .ok_or_else(|| {
            CliError::failed(format!(
                "the agent skill was not found; looked in: {}",
                searched
                    .iter()
                    .map(|dir| dir.display().to_string())
                    .collect::<Vec<_>>()
                    .join(", ")
            ))
        })
}

/// The skill directory of an agent, below the user's home directory.
pub fn agent_directory(home: &Path, agent: Agent) -> PathBuf {
    match agent {
        Agent::Claude => home.join(".claude").join("skills"),
        Agent::Codex => home.join(".codex").join("skills"),
        Agent::Agents => home.join(".agents").join("skills"),
    }
}

/// The marker file a copied skill folder carries, so that `install` recognises its own copy
/// and can replace it.
pub const COPY_MARKER: &str = ".nyanpasu-cli-skill.json";

/// The content of [`COPY_MARKER`].
#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct CopyMarker {
    /// The [`digest`] of the folder the copy was made from.
    pub digest: String,
}

impl CopyMarker {
    /// Reads the marker of `folder`: `None` when it carries none, or one this tool did not
    /// write.
    fn read(folder: &Path) -> Option<Self> {
        let text = fs::read_to_string(folder.join(COPY_MARKER)).ok()?;
        serde_json::from_str(&text).ok()
    }
}

/// `sha256:<hex>` over every file below `folder` except a top-level [`COPY_MARKER`], in
/// sorted order of the `/`-separated relative path: the path, a NUL, the bytes, a NUL.
///
/// It depends on the content alone, so a repackaged or newer app with the same skill does
/// not make a copy look stale.
///
/// # Errors
/// Fails when a file cannot be read.
pub fn digest(folder: &Path) -> io::Result<String> {
    let mut files = Vec::new();
    collect_files(folder, "", &mut files)?;
    files.sort();
    let mut hasher = Sha256::new();
    for (relative, path) in files {
        if relative == COPY_MARKER {
            continue;
        }
        hasher.update(relative.as_bytes());
        hasher.update([0]);
        hasher.update(fs::read(path)?);
        hasher.update([0]);
    }
    let hex: String = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Ok(format!("sha256:{hex}"))
}

/// Lists the files below `folder` with their `/`-separated paths relative to the top folder,
/// which `prefix` leads to.
fn collect_files(
    folder: &Path,
    prefix: &str,
    files: &mut Vec<(String, PathBuf)>,
) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let relative = format!("{prefix}{}", entry.file_name().to_string_lossy());
        if entry.file_type()?.is_dir() {
            collect_files(&entry.path(), &format!("{relative}/"), files)?;
        } else {
            files.push((relative, entry.path()));
        }
    }
    Ok(())
}

/// Copies the skill and marks the copy with the digest of its source.
fn copy_skill(source: &Path, destination: &Path) -> io::Result<()> {
    let marker = CopyMarker {
        digest: digest(source)?,
    };
    copy_directory(source, destination)?;
    let text = serde_json::to_string(&marker).map_err(io::Error::other)?;
    fs::write(destination.join(COPY_MARKER), text)
}

/// Whether `path` is a real folder, not a link, that carries this tool's copy marker.
fn is_own_copy(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_dir())
        && CopyMarker::read(path).is_some()
}

/// What an agent's skill directory holds under the skill's name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, strum::IntoStaticStr)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum AgentSkillState {
    /// Nothing.
    NotInstalled,
    /// A link (on Windows, a junction) to the skill folder.
    Linked,
    /// A copy this tool made of the skill as it is now.
    CopyCurrent,
    /// A copy this tool made of an older skill.
    CopyStale,
    /// A link to another folder that exists.
    LinkedElsewhere,
    /// A link whose target is gone: the app was moved or updated.
    Dangling,
    /// A file or folder this tool did not place, which it never replaces.
    Conflict,
}

impl AgentSkillState {
    /// Reads `entry` against the skill folder `skill`, whose [`digest`] is `skill_digest`.
    ///
    /// # Errors
    /// Fails when the entry cannot be inspected.
    fn read(entry: &Path, skill: &Path, skill_digest: &str) -> io::Result<Self> {
        let metadata = match fs::symlink_metadata(entry) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Ok(Self::NotInstalled);
            }
            Err(error) => return Err(error),
        };
        if metadata.file_type().is_symlink() {
            if same_path(&fs::read_link(entry)?, skill) {
                return Ok(Self::Linked);
            }
            if !entry.exists() {
                return Ok(Self::Dangling);
            }
            return Ok(Self::LinkedElsewhere);
        }
        if metadata.is_dir()
            && let Some(marker) = CopyMarker::read(entry)
        {
            if marker.digest == skill_digest {
                return Ok(Self::CopyCurrent);
            }
            return Ok(Self::CopyStale);
        }
        Ok(Self::Conflict)
    }
}

/// One agent's line of `skill status`.
#[derive(Debug, Serialize)]
pub struct AgentSkillReport {
    /// The agent.
    pub agent: Agent,
    /// The skill's entry in the agent's skill directory.
    pub directory: PathBuf,
    /// What the entry is.
    pub state: AgentSkillState,
    /// Where the entry links, when it is a link: the old location of a dangling link, or the
    /// other folder it points at.
    pub target: Option<PathBuf>,
}

/// What `skill status --json` prints.
#[derive(Debug, Serialize)]
pub struct SkillReport {
    /// The skill folder agents link to.
    pub skill: PathBuf,
    /// Its [`digest`].
    pub digest: String,
    /// Every agent, in [`Agent`] order.
    pub agents: Vec<AgentSkillReport>,
}

/// Reports, for every agent below `home`, whether it has the skill folder `skill`.
///
/// # Errors
/// Fails when the skill or an agent's entry cannot be read.
pub fn status(skill: &Path, home: &Path) -> Result<SkillReport, CliError> {
    let skill_digest = digest(skill).map_err(|error| io_failure("read", skill, error))?;
    let agents = Agent::value_variants()
        .iter()
        .map(|&agent| {
            let directory = agent_directory(home, agent).join(SKILL_NAME);
            let state = AgentSkillState::read(&directory, skill, &skill_digest)
                .map_err(|error| io_failure("inspect", &directory, error))?;
            let target = fs::read_link(&directory)
                .ok()
                .map(|target| dunce::simplified(&target).to_owned());
            Ok(AgentSkillReport {
                agent,
                directory,
                state,
                target,
            })
        })
        .collect::<Result<_, CliError>>()?;
    Ok(SkillReport {
        skill: skill.to_owned(),
        digest: skill_digest,
        agents,
    })
}

/// What `install` did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallOutcome {
    /// A new link (on Windows, a junction) now points at the skill folder.
    Linked,
    /// The link already pointed there.
    AlreadyLinked,
    /// Links are not permitted, so the folder was copied; it does not follow app updates
    /// until the next install refreshes it.
    Copied,
}

/// What `skill install --json` prints.
#[derive(Debug, Serialize)]
pub struct SkillInstallation {
    /// The agent the skill was installed for.
    pub agent: Agent,
    /// The skill's entry in the agent's skill directory.
    pub directory: PathBuf,
    /// What `install` did.
    pub outcome: InstallOutcome,
}

/// Links `source` into `agent_directory` under the skill's name.
///
/// An existing entry is never overwritten, except that `force` replaces a link and a copy
/// this tool made is always replaced: by a link where links now work, else by a new copy.
///
/// # Errors
/// Fails on a conflicting entry or a filesystem error.
pub fn install(
    source: &Path,
    agent_directory: &Path,
    force: bool,
) -> Result<InstallOutcome, CliError> {
    fs::create_dir_all(agent_directory)
        .map_err(|error| io_failure("create", agent_directory, error))?;
    let destination = agent_directory.join(SKILL_NAME);
    if is_own_copy(&destination) {
        fs::remove_dir_all(&destination)
            .map_err(|error| io_failure("replace", &destination, error))?;
    }
    match place_link(source, &destination, force)? {
        Placed::Linked => Ok(InstallOutcome::Linked),
        Placed::AlreadyLinked => Ok(InstallOutcome::AlreadyLinked),
        Placed::Refused(_) if cfg!(windows) => {
            copy_skill(source, &destination)
                .map_err(|error| io_failure("copy the skill to", &destination, error))?;
            Ok(InstallOutcome::Copied)
        }
        Placed::Refused(error) => Err(io_failure("link", &destination, error)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SKILL_FILES: [(&str, &str); 3] = [
        (
            "SKILL.md",
            include_str!("../../../skills/nyanpasu-cli/SKILL.md"),
        ),
        (
            "references/commands.md",
            include_str!("../../../skills/nyanpasu-cli/references/commands.md"),
        ),
        (
            "references/troubleshooting.md",
            include_str!("../../../skills/nyanpasu-cli/references/troubleshooting.md"),
        ),
    ];

    /// Inline code spans that start with the CLI's name.
    fn command_spans(markdown: &str) -> Vec<&str> {
        markdown
            .split('`')
            .skip(1)
            .step_by(2)
            .filter(|span| {
                let mut words = span.split_whitespace();
                words.next() == Some(SKILL_NAME) && words.next().is_some()
            })
            .collect()
    }

    /// Splits a shell-style command example, preserving single-quoted tokens and
    /// unescaping Markdown table `\|` pipes.
    fn tokenize_command(span: &str) -> Result<Vec<String>, String> {
        let mut tokens = Vec::new();
        let mut current = String::new();
        let mut in_single_quotes = false;
        let mut chars = span.chars().peekable();
        while let Some(ch) = chars.next() {
            match ch {
                '\'' => in_single_quotes = !in_single_quotes,
                '\\' if chars.peek() == Some(&'|') => {
                    chars.next();
                    current.push('|');
                }
                c if c.is_whitespace() && !in_single_quotes => {
                    if !current.is_empty() {
                        tokens.push(std::mem::take(&mut current));
                    }
                }
                c => current.push(c),
            }
        }
        if in_single_quotes {
            return Err(format!("`{span}`: unterminated single quote"));
        }
        if !current.is_empty() {
            tokens.push(current);
        }
        Ok(tokens)
    }

    fn expand_token(token: &str) -> Vec<String> {
        if let Some(inner) = token.strip_prefix('<').and_then(|s| s.strip_suffix('>')) {
            if inner.contains('|') {
                return inner.split('|').map(str::to_owned).collect();
            }
            if inner.to_ascii_lowercase().contains("json") {
                return vec!["{}".to_owned()];
            }
            return vec!["placeholder".to_owned()];
        }
        vec![token.to_owned()]
    }

    /// Parses a documented command with the real `clap` grammar and `Command::plan`.
    fn check_command(span: &str) -> Result<(), String> {
        use clap::Parser as _;

        let tokens = tokenize_command(span)?;
        let Some((program, args)) = tokens.split_first() else {
            return Err(format!("`{span}`: empty command"));
        };
        if program != SKILL_NAME {
            return Err(format!(
                "`{span}`: expected `{SKILL_NAME}`, found `{program}`"
            ));
        }

        let mut invocations = vec![vec![program.clone()]];
        for token in args {
            let choices = expand_token(token);
            let mut next = Vec::with_capacity(invocations.len() * choices.len());
            for prefix in &invocations {
                for choice in &choices {
                    let mut candidate = prefix.clone();
                    candidate.push(choice.clone());
                    next.push(candidate);
                }
            }
            invocations = next;
        }

        for argv in invocations {
            let parsed = crate::cli::Cli::try_parse_from(&argv)
                .map_err(|error| format!("`{span}` ({argv:?}): {error}"))?;
            parsed
                .command
                .plan()
                .map_err(|error| format!("`{span}` ({argv:?}): {error}"))?;
        }
        Ok(())
    }

    #[test]
    fn every_command_the_skill_names_exists_in_the_cli() {
        let mut checked = 0;
        for (file, text) in SKILL_FILES {
            for span in command_spans(text) {
                check_command(span).unwrap_or_else(|error| panic!("{file}: {error}"));
                checked += 1;
            }
        }
        assert!(checked >= 25, "the skill documents only {checked} commands");
        assert!(check_command("nyanpasu-cli logs tail --nonexistent").is_err());
        assert!(check_command("nyanpasu-cli mode set invalid").is_err());
        assert!(check_command("nyanpasu-cli mode").is_err());
    }

    /// The rows of the command table in `commands.md`: the command and its permission
    /// column, with Markdown's `\|` turned back into `|`.
    fn command_rows(markdown: &str) -> Vec<(String, String)> {
        markdown
            .lines()
            .filter(|line| line.starts_with(&format!("| `{SKILL_NAME}")))
            .map(|line| {
                let cells: Vec<String> = line
                    .replace("\\|", "\u{0}")
                    .split('|')
                    .map(|cell| cell.trim().replace('\u{0}', "|"))
                    .collect();
                (
                    cells[1].trim_matches('`').to_owned(),
                    cells[2].trim_matches('`').to_owned(),
                )
            })
            .collect()
    }

    #[test]
    fn the_command_reference_names_each_commands_permission() {
        use clap::Parser as _;

        let rows = command_rows(SKILL_FILES[1].1);
        assert!(rows.len() >= 30, "only {} rows", rows.len());
        for (command, permission) in rows {
            let argv: Vec<String> = tokenize_command(&command)
                .unwrap()
                .iter()
                .map(|token| expand_token(token).swap_remove(0))
                .collect();
            let plan = crate::cli::Cli::try_parse_from(&argv)
                .unwrap()
                .command
                .plan()
                .unwrap();
            let expected = match plan {
                Some(plan) => crate::commands::find(plan.name)
                    .unwrap_or_else(|| panic!("`{command}` is not curated"))
                    .permission
                    .to_string(),
                None if command.contains(" call ") => "per method".to_owned(),
                None => "none".to_owned(),
            };
            assert_eq!(permission, expected, "`{command}`");
        }
    }

    #[test]
    fn the_skill_covers_every_top_level_command_group() {
        use clap::CommandFactory as _;

        let text: String = SKILL_FILES.iter().map(|(_, text)| *text).collect();
        for command in crate::cli::Cli::command().get_subcommands() {
            let name = command.get_name();
            if matches!(
                name,
                "help" | "context" | "install" | "skill" | "completion"
            ) {
                continue;
            }
            assert!(
                text.contains(&format!("{SKILL_NAME} {name}"))
                    || text.contains(&format!("{SKILL_NAME} --json {name}")),
                "the skill never mentions `{name}`"
            );
        }
    }

    #[test]
    fn the_skill_has_its_front_matter_and_the_rules_agents_need() {
        let skill = SKILL_FILES[0].1;
        let lower = skill.to_lowercase();
        assert!(skill.starts_with("---\nname: nyanpasu-cli\ndescription: "));
        for rule in [
            "--json",
            "status",
            "methods",
            "confirm",
            "exit code 6",
            "never create tokens",
            "remote-access settings",
            "never put a token",
        ] {
            assert!(lower.contains(rule), "SKILL.md lacks the `{rule}` rule");
        }
        for (file, text) in SKILL_FILES {
            for code in 0..=6 {
                if file == "SKILL.md" {
                    assert!(
                        text.contains(&format!("| {code}    |")),
                        "exit code {code} is not documented"
                    );
                }
            }
        }
    }

    #[test]
    fn the_skill_folder_is_the_one_a_debug_build_finds() {
        let folder = locate(None, None).expect("the repository ships the skill");
        assert!(folder.join("SKILL.md").is_file());
        assert!(folder.join("references").is_dir());
    }

    fn skill_folder(root: &Path) -> PathBuf {
        let folder = root.join("bundle").join("skills").join(SKILL_NAME);
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("SKILL.md"), "skill").unwrap();
        folder
    }

    #[test]
    fn locate_prefers_the_override_then_the_bundle_next_to_the_executable() {
        let root = tempfile::tempdir().unwrap();
        let folder = skill_folder(root.path());
        let executable = root.path().join("bundle").join("nyanpasu-cli");

        assert_eq!(
            locate(None, Some(&executable)).unwrap(),
            dunce::canonicalize(&folder).unwrap()
        );
        assert_eq!(
            locate(Some(&folder), None).unwrap(),
            dunce::canonicalize(&folder).unwrap()
        );
    }

    #[cfg(windows)]
    #[test]
    fn the_located_folder_has_no_verbatim_prefix() {
        let root = tempfile::tempdir().unwrap();
        let folder = skill_folder(root.path());
        let verbatim = PathBuf::from(format!(r"\\?\{}", folder.display()));

        let located = locate(Some(&verbatim), None).unwrap();
        assert!(
            !located.to_string_lossy().starts_with(r"\\?\"),
            "{}",
            located.display()
        );
        assert_eq!(located, dunce::canonicalize(&folder).unwrap());
    }

    #[test]
    fn locate_finds_macos_linux_and_windows_bundle_layouts() {
        let root = tempfile::tempdir().unwrap();

        let mac_root = root.path().join("mac/Clash Nyanpasu.app/Contents");
        let mac_skill = mac_root.join("Resources/skills").join(SKILL_NAME);
        fs::create_dir_all(mac_root.join("MacOS")).unwrap();
        fs::create_dir_all(&mac_skill).unwrap();
        fs::write(mac_skill.join("SKILL.md"), "mac").unwrap();
        assert_eq!(
            locate(None, Some(&mac_root.join("MacOS/nyanpasu-cli"))).unwrap(),
            dunce::canonicalize(&mac_skill).unwrap()
        );

        let linux_root = root.path().join("linux/usr");
        let linux_skill = linux_root
            .join("lib/Clash Nyanpasu/skills")
            .join(SKILL_NAME);
        fs::create_dir_all(linux_root.join("bin")).unwrap();
        fs::create_dir_all(&linux_skill).unwrap();
        fs::write(linux_skill.join("SKILL.md"), "linux").unwrap();
        assert_eq!(
            locate(None, Some(&linux_root.join("bin/nyanpasu-cli"))).unwrap(),
            dunce::canonicalize(&linux_skill).unwrap()
        );

        let win_root = root.path().join("win");
        let win_skill = win_root.join("skills").join(SKILL_NAME);
        fs::create_dir_all(&win_skill).unwrap();
        fs::write(win_skill.join("SKILL.md"), "win").unwrap();
        assert_eq!(
            locate(None, Some(&win_root.join("nyanpasu-cli.exe"))).unwrap(),
            dunce::canonicalize(&win_skill).unwrap()
        );
    }

    #[test]
    fn locate_reports_every_place_it_looked() {
        let root = tempfile::tempdir().unwrap();
        let missing = root.path().join("nowhere");
        let error = locate(Some(&missing), Some(&root.path().join("bin/nyanpasu-cli")));
        // Development builds also find the repository's own skill folder.
        if cfg!(debug_assertions) {
            assert!(
                error.is_ok(),
                "the repository skill is found in debug builds"
            );
        } else {
            assert!(error.unwrap_err().to_string().contains("nowhere"));
        }
    }

    #[test]
    fn agent_directories_live_under_home() {
        let home = Path::new("/home/u");
        assert_eq!(
            agent_directory(home, Agent::Claude),
            Path::new("/home/u/.claude/skills")
        );
        assert_eq!(
            agent_directory(home, Agent::Codex),
            Path::new("/home/u/.codex/skills")
        );
    }

    /// Links `destination` to `source` the way `install` does on this platform.
    fn make_link(source: &Path, destination: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(source, destination).unwrap();
        #[cfg(windows)]
        junction::create(source, destination).unwrap();
    }

    fn remove_link(path: &Path) {
        #[cfg(unix)]
        fs::remove_file(path).unwrap();
        // A junction is removed as a directory, which leaves its target alone.
        #[cfg(windows)]
        fs::remove_dir(path).unwrap();
    }

    /// Where `path` links, without the prefix Windows reads a junction back with.
    fn link_target(path: &Path) -> PathBuf {
        dunce::simplified(&fs::read_link(path).unwrap()).to_owned()
    }

    #[test]
    fn the_digest_depends_on_the_content_alone() {
        let root = tempfile::tempdir().unwrap();
        let write = |folder: &Path, files: &[(&str, &str)]| {
            for (relative, text) in files {
                let path = folder.join(relative);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(path, text).unwrap();
            }
        };
        let first = root.path().join("first");
        let second = root.path().join("second");
        write(&first, &[("SKILL.md", "skill"), ("references/a.md", "a")]);
        write(&second, &[("references/a.md", "a"), ("SKILL.md", "skill")]);

        let reference = digest(&first).unwrap();
        assert!(reference.starts_with("sha256:"), "{reference}");
        assert_eq!(reference.len(), "sha256:".len() + 64);
        assert_eq!(
            digest(&second).unwrap(),
            reference,
            "creation order is ignored"
        );

        write(&second, &[(COPY_MARKER, r#"{"digest":"sha256:0"}"#)]);
        assert_eq!(digest(&second).unwrap(), reference, "the marker is ignored");

        write(&second, &[("references/a.md", "changed")]);
        assert_ne!(digest(&second).unwrap(), reference, "content counts");

        let renamed = root.path().join("renamed");
        write(&renamed, &[("SKILL.md", "skill"), ("references/b.md", "a")]);
        assert_ne!(digest(&renamed).unwrap(), reference, "names count");
    }

    #[test]
    fn a_copy_carries_the_whole_folder_and_the_digest_of_its_source() {
        let root = tempfile::tempdir().unwrap();
        let source = skill_folder(root.path());
        fs::create_dir_all(source.join("references")).unwrap();
        fs::write(source.join("references/commands.md"), "commands").unwrap();

        let destination = root.path().join("agent/nyanpasu-cli");
        copy_skill(&source, &destination).unwrap();
        assert_eq!(
            fs::read_to_string(destination.join("SKILL.md")).unwrap(),
            "skill"
        );
        assert_eq!(
            fs::read_to_string(destination.join("references/commands.md")).unwrap(),
            "commands"
        );
        assert_eq!(
            CopyMarker::read(&destination),
            Some(CopyMarker {
                digest: digest(&source).unwrap()
            })
        );
        assert_eq!(digest(&destination).unwrap(), digest(&source).unwrap());
    }

    #[test]
    fn install_links_once_and_never_overwrites_foreign_entries() {
        let root = tempfile::tempdir().unwrap();
        let source = skill_folder(root.path());
        let agent = root.path().join("home").join(".claude").join("skills");
        let destination = agent.join(SKILL_NAME);

        assert_eq!(
            install(&source, &agent, false).unwrap(),
            InstallOutcome::Linked
        );
        assert_eq!(link_target(&destination), source);
        assert_eq!(
            fs::read_to_string(destination.join("SKILL.md")).unwrap(),
            "skill",
            "the link resolves"
        );
        assert_eq!(
            install(&source, &agent, false).unwrap(),
            InstallOutcome::AlreadyLinked
        );

        let other = root.path().join("other");
        fs::create_dir_all(&other).unwrap();
        remove_link(&destination);
        make_link(&other, &destination);
        assert!(install(&source, &agent, false).is_err());
        assert_eq!(link_target(&destination), other, "nothing changed");
        assert_eq!(
            install(&source, &agent, true).unwrap(),
            InstallOutcome::Linked
        );
        assert_eq!(link_target(&destination), source);

        remove_link(&destination);
        fs::create_dir(&destination).unwrap();
        fs::write(destination.join("SKILL.md"), "someone else's").unwrap();
        assert!(
            install(&source, &agent, true).is_err(),
            "a folder without the marker is never replaced, even with --force"
        );
        assert_eq!(
            fs::read_to_string(destination.join("SKILL.md")).unwrap(),
            "someone else's"
        );

        fs::remove_dir_all(&destination).unwrap();
        fs::write(&destination, "a file").unwrap();
        assert!(install(&source, &agent, true).is_err());
        assert_eq!(fs::read_to_string(&destination).unwrap(), "a file");
    }

    #[test]
    fn a_link_whose_app_is_gone_is_replaced_without_force() {
        let root = tempfile::tempdir().unwrap();
        let source = skill_folder(root.path());
        let agent = root.path().join("home/.codex/skills");
        fs::create_dir_all(&agent).unwrap();
        let destination = agent.join(SKILL_NAME);
        let moved = root.path().join("moved/skills/nyanpasu-cli");
        fs::create_dir_all(&moved).unwrap();
        make_link(&moved, &destination);
        fs::remove_dir_all(root.path().join("moved")).unwrap();

        assert_eq!(
            install(&source, &agent, false).unwrap(),
            InstallOutcome::Linked
        );
        assert_eq!(link_target(&destination), source);
    }

    #[test]
    fn a_copy_this_tool_made_is_replaced_by_a_link() {
        let root = tempfile::tempdir().unwrap();
        let source = skill_folder(root.path());
        let agent = root.path().join("home/.agents/skills");
        let destination = agent.join(SKILL_NAME);
        fs::create_dir_all(&agent).unwrap();
        copy_skill(&source, &destination).unwrap();
        fs::write(destination.join("SKILL.md"), "an older skill").unwrap();

        assert_eq!(
            install(&source, &agent, false).unwrap(),
            InstallOutcome::Linked
        );
        assert_eq!(link_target(&destination), source);
        assert!(source.join("SKILL.md").is_file(), "the source is intact");
    }

    /// The state `status` reports for Claude Code once `prepare` has set up its entry.
    fn claude_state(prepare: impl FnOnce(&Path, &Path, &Path)) -> (AgentSkillState, SkillReport) {
        let root = tempfile::tempdir().unwrap();
        let source = skill_folder(root.path());
        let home = root.path().join("home");
        let agent = agent_directory(&home, Agent::Claude);
        fs::create_dir_all(&agent).unwrap();
        prepare(root.path(), &source, &agent.join(SKILL_NAME));
        let report = status(&source, &home).unwrap();
        (report.agents[0].state, report)
    }

    #[test]
    fn status_reports_every_agent_in_order_with_the_skill_digest() {
        let (state, report) = claude_state(|_, _, _| {});
        assert_eq!(state, AgentSkillState::NotInstalled);
        assert_eq!(
            report
                .agents
                .iter()
                .map(|line| line.agent)
                .collect::<Vec<_>>(),
            [Agent::Claude, Agent::Codex, Agent::Agents]
        );
        assert!(report.digest.starts_with("sha256:"), "{}", report.digest);
        assert!(
            report.agents[1]
                .directory
                .ends_with(Path::new(".codex").join("skills").join(SKILL_NAME))
        );
        assert!(report.agents.iter().all(|line| line.target.is_none()));
    }

    #[test]
    fn status_tells_a_link_to_the_skill_from_one_elsewhere_or_dangling() {
        let (state, report) = claude_state(|_, source, entry| make_link(source, entry));
        assert_eq!(state, AgentSkillState::Linked);
        assert_eq!(
            report.agents[0].target.as_deref(),
            Some(report.skill.as_path())
        );

        let (state, report) = claude_state(|root, _, entry| {
            let other = root.join("other");
            fs::create_dir_all(&other).unwrap();
            make_link(&other, entry);
        });
        assert_eq!(state, AgentSkillState::LinkedElsewhere);
        assert!(report.agents[0].target.as_ref().unwrap().ends_with("other"));

        let (state, _) = claude_state(|root, _, entry| {
            let moved = root.join("moved");
            fs::create_dir_all(&moved).unwrap();
            make_link(&moved, entry);
            fs::remove_dir(&moved).unwrap();
        });
        assert_eq!(state, AgentSkillState::Dangling);
    }

    #[test]
    fn status_compares_a_copy_with_the_skill() {
        let (state, _) = claude_state(|_, source, entry| copy_skill(source, entry).unwrap());
        assert_eq!(state, AgentSkillState::CopyCurrent);

        let (state, _) = claude_state(|_, source, entry| {
            copy_skill(source, entry).unwrap();
            fs::write(source.join("SKILL.md"), "a newer skill").unwrap();
        });
        assert_eq!(state, AgentSkillState::CopyStale);
    }

    #[test]
    fn status_reports_anything_else_as_a_conflict() {
        let (state, _) = claude_state(|_, source, entry| {
            copy_directory(source, entry).unwrap();
        });
        assert_eq!(
            state,
            AgentSkillState::Conflict,
            "a folder without the marker"
        );

        let (state, _) = claude_state(|_, _, entry| fs::write(entry, "a file").unwrap());
        assert_eq!(state, AgentSkillState::Conflict);
    }

    #[test]
    fn a_state_has_one_name_for_json_and_text() {
        for (state, name) in [
            (AgentSkillState::NotInstalled, "not_installed"),
            (AgentSkillState::CopyStale, "copy_stale"),
            (AgentSkillState::LinkedElsewhere, "linked_elsewhere"),
        ] {
            assert_eq!(serde_json::to_value(state).unwrap(), name);
            assert_eq!(<&str>::from(state), name);
        }
    }

    #[cfg(windows)]
    #[test]
    fn windows_links_the_skill_with_a_junction() {
        let root = tempfile::tempdir().unwrap();
        let source = skill_folder(root.path());
        let agent = root.path().join("home/.claude/skills");
        let destination = agent.join(SKILL_NAME);

        assert_eq!(
            install(&source, &agent, false).unwrap(),
            InstallOutcome::Linked
        );
        assert!(junction::exists(&destination).unwrap());
        assert!(
            fs::symlink_metadata(&destination)
                .unwrap()
                .file_type()
                .is_symlink(),
            "std reads a junction as a link"
        );
        assert_eq!(link_target(&destination), source);
        assert_eq!(
            install(&source, &agent, false).unwrap(),
            InstallOutcome::AlreadyLinked
        );
    }

    #[cfg(unix)]
    #[test]
    fn locate_follows_symlinked_executable() {
        let root = tempfile::tempdir().unwrap();
        let mac_root = root.path().join("Clash Nyanpasu.app/Contents");
        let mac_bin = mac_root.join("MacOS/nyanpasu-cli");
        let mac_skill = mac_root.join("Resources/skills").join(SKILL_NAME);
        fs::create_dir_all(mac_bin.parent().unwrap()).unwrap();
        fs::create_dir_all(&mac_skill).unwrap();
        fs::write(&mac_bin, "bin").unwrap();
        fs::write(mac_skill.join("SKILL.md"), "mac").unwrap();

        let usr_bin = root.path().join("usr/local/bin/nyanpasu-cli");
        fs::create_dir_all(usr_bin.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&mac_bin, &usr_bin).unwrap();

        assert_eq!(
            locate(None, Some(&usr_bin)).unwrap(),
            dunce::canonicalize(&mac_skill).unwrap()
        );
    }
}
