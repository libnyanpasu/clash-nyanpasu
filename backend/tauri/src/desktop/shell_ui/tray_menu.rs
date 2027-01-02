//! What the native tray menu lists and what its entries do. Everything here is
//! computed from plain values.

use std::collections::{BTreeSet, HashSet};

use clash_api::{DelayHistory, Proxy, ProxyName};
use nyanpasu_config::{clash::config::overrides::Mode, profile::ProxyGroupLayout};
use nyanpasu_core::{
    clash::proxies::{DEFAULT_TEST_URL_KEY, Proxies, ProxyGroup},
    client::effects::plan::TrayView,
};
use nyanpasu_material::menu::{
    ChoiceDetail, DetailTone, EntryId, MenuIcon, MenuItem, MenuPage, Segment, Tile, TileAccent,
};
use rust_i18n::t;
use serde::{Deserialize, Serialize};

use crate::{
    core::tray::{has_transparent_proxy, proxies::listed_groups},
    utils::proxy_env::CopyEnvOption,
};

const ROOT_WIDTH: u16 = 272;
const LIST_WIDTH: u16 = 272;
const SHORT_LIST_WIDTH: u16 = 176;
/// How wide a level gets for the labels of a language that needs more.
const MAX_WIDTH: u16 = 384;

/// The slowest delay, in milliseconds, that counts as good.
const GOOD_DELAY: i64 = 100;
/// The slowest delay, in milliseconds, that counts as merely slow.
const SLOW_DELAY: i64 = 300;

/// What choosing an entry does. The menu carries it as the entry's id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TrayMenuCommand {
    ToggleSystemProxy,
    ToggleTunMode,
    ToggleTransparentProxy,
    SetMode(Mode),
    SelectNode { group: String, node: String },
    ClearFixed { group: String },
    TestDelay { group: String },
    CopyEnv(CopyEnvOption),
    OpenDirectory(AppDirectory),
    RestartCore,
    RestartApp,
    OpenMainWindow,
    Quit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum AppDirectory {
    Config,
    Data,
    Core,
    Logs,
}

impl TrayMenuCommand {
    pub(super) fn from_id(id: &str) -> Option<Self> {
        serde_json::from_str(id).ok()
    }

    pub(super) fn id(&self) -> EntryId {
        serde_json::to_string(self).expect("a command is plain data")
    }

    /// Whether a shutdown waits for the command. One that takes long and
    /// leaves nothing half done ends with the application instead.
    pub(super) fn outlives_shutdown(&self) -> bool {
        !matches!(self, Self::TestDelay { .. } | Self::RestartCore)
    }

    /// Whether the menu stays open after the entry is chosen.
    pub(super) fn keeps_menu_open(&self) -> bool {
        match self {
            Self::ToggleSystemProxy
            | Self::ToggleTunMode
            | Self::ToggleTransparentProxy
            | Self::SetMode(_)
            | Self::TestDelay { .. } => true,
            Self::SelectNode { .. }
            | Self::ClearFixed { .. }
            | Self::CopyEnv(_)
            | Self::OpenDirectory(_)
            | Self::RestartCore
            | Self::RestartApp
            | Self::OpenMainWindow
            | Self::Quit => false,
        }
    }
}

/// What the user chose that did not work. The cause is logged where it is
/// known.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayMenuFailure {
    SystemProxy,
    TunMode,
    TransparentProxy,
    Mode,
    SelectNode,
    ClearFixed,
    TestDelay,
    CopyEnv,
    OpenDirectory,
    RestartCore,
    Window,
    /// The menu itself could not be shown.
    Menu,
}

impl TrayMenuFailure {
    /// The sentence the user reads.
    pub fn text(self, language: &str) -> String {
        let key = match self {
            Self::SystemProxy => "widget.failed.system_proxy",
            Self::TunMode => "widget.failed.tun_mode",
            Self::Mode => "widget.failed.mode",
            Self::Window => "widget.failed.window",
            Self::TransparentProxy => "tray_menu.failed.transparent_proxy",
            Self::SelectNode => "tray_menu.failed.select_node",
            Self::ClearFixed => "tray_menu.failed.clear_fixed",
            Self::TestDelay => "tray_menu.failed.test_latency",
            Self::CopyEnv => "tray_menu.failed.copy_env",
            Self::OpenDirectory => "tray_menu.failed.open_dir",
            Self::RestartCore => "tray_menu.failed.restart_core",
            Self::Menu => "tray_menu.failed.menu",
        };
        t!(key, locale = language).into_owned()
    }
}

/// What the menu shows besides the committed state.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct MenuProgress {
    /// The groups whose delays are being tested.
    pub testing: BTreeSet<String>,
    pub failure: Option<ShownFailure>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShownFailure {
    pub failure: TrayMenuFailure,
    /// The group whose list shows it; `None` for the root.
    pub group: Option<String>,
}

/// The committed state a menu is made from.
pub struct TrayMenuState<'a> {
    pub view: &'a TrayView,
    pub proxies: &'a Proxies,
    pub layout: Option<&'a ProxyGroupLayout>,
    /// The application's language tag.
    pub language: &'a str,
}

impl TrayMenuState<'_> {
    pub fn page(&self, progress: &MenuProgress) -> MenuPage {
        let mut rows = vec![self.switches()];
        if has_transparent_proxy(self.view.menu.core) {
            let part = &self.view.part;
            rows.push(MenuItem::Toggle {
                id: TrayMenuCommand::ToggleTransparentProxy.id(),
                label: self.text("tray.transparent_proxy"),
                icon: MenuIcon::AltRoute,
                checked: part.transparent_proxy,
                enabled: part.transparent_proxy || (part.service_mode && !part.tun),
            });
        }
        rows.extend([
            self.modes(),
            self.proxies(progress),
            MenuItem::Separator,
            self.submenu(
                "env",
                "tray_menu.copy_env",
                MenuIcon::Terminal,
                [
                    ("tray_menu.shell", CopyEnvOption::Shell),
                    ("tray_menu.cmd", CopyEnvOption::Cmd),
                    ("tray_menu.pwsh", CopyEnvOption::Pwsh),
                ]
                .map(|(label, option)| (label, TrayMenuCommand::CopyEnv(option))),
            ),
            self.submenu(
                "directories",
                "tray.open_dir.menu",
                MenuIcon::FolderCode,
                [
                    ("tray.open_dir.app_config_dir", AppDirectory::Config),
                    ("tray.open_dir.app_data_dir", AppDirectory::Data),
                    ("tray.open_dir.core_dir", AppDirectory::Core),
                    ("tray.open_dir.log_dir", AppDirectory::Logs),
                ]
                .map(|(label, directory)| (label, TrayMenuCommand::OpenDirectory(directory))),
            ),
            self.submenu(
                "restart",
                "tray_menu.restart",
                MenuIcon::RestartAlt,
                [
                    ("tray.more.restart_core", TrayMenuCommand::RestartCore),
                    ("tray.more.restart_app", TrayMenuCommand::RestartApp),
                ],
            ),
            MenuItem::Separator,
            self.action(
                "tray.dashboard",
                MenuIcon::Dashboard,
                &TrayMenuCommand::OpenMainWindow,
            ),
            self.action("tray.quit", MenuIcon::ExitToApp, &TrayMenuCommand::Quit),
        ]);
        rows.extend(self.failure(progress, None));
        MenuPage {
            width: ROOT_WIDTH,
            fixed: rows,
            scroll: Vec::new(),
        }
        .widened(MAX_WIDTH)
    }

    fn text(&self, key: &str) -> String {
        t!(key, locale = self.language).into_owned()
    }

    fn switches(&self) -> MenuItem {
        let part = &self.view.part;
        let tile = |command: TrayMenuCommand, label, icon, checked, enabled, accent| Tile {
            id: command.id(),
            label: self.text(label),
            detail: self.text(if checked {
                "tray.proxy_action.enabled"
            } else {
                "tray.proxy_action.disabled"
            }),
            icon,
            checked,
            enabled,
            accent,
        };
        MenuItem::Tiles(vec![
            tile(
                TrayMenuCommand::ToggleSystemProxy,
                "tray.system_proxy",
                MenuIcon::NetworkPing,
                part.system_proxy,
                true,
                TileAccent::Primary,
            ),
            tile(
                TrayMenuCommand::ToggleTunMode,
                "tray.tun_mode",
                MenuIcon::SettingsEthernet,
                part.tun,
                part.tun || !part.transparent_proxy,
                TileAccent::Tertiary,
            ),
        ])
    }

    fn modes(&self) -> MenuItem {
        let modes = [
            (Mode::Rule, "widget.rule"),
            (Mode::Global, "widget.global"),
            (Mode::Direct, "widget.direct"),
        ];
        MenuItem::Segments(
            modes
                .into_iter()
                .map(|(mode, label)| Segment {
                    id: TrayMenuCommand::SetMode(mode).id(),
                    label: self.text(label),
                    selected: self.view.part.mode == mode,
                })
                .collect(),
        )
    }

    fn proxies(&self, progress: &MenuProgress) -> MenuItem {
        let mode = self.view.part.mode;
        let groups = listed_groups(mode, self.proxies, self.layout);
        let note = match (mode, groups.is_empty()) {
            (Mode::Direct, _) => Some("tray_menu.direct_note"),
            (_, true) => Some("tray.no_proxies"),
            (_, false) => None,
        };
        MenuItem::Submenu {
            id: "proxies".to_owned(),
            label: self.text("tray.select_proxy"),
            icon: MenuIcon::Public,
            value: groups
                .first()
                .map(|group| selected(group))
                .unwrap_or_default(),
            pinned: false,
            page: MenuPage {
                width: LIST_WIDTH,
                fixed: note
                    .map(|note| MenuItem::Note(self.text(note)))
                    .into_iter()
                    .collect(),
                scroll: groups
                    .into_iter()
                    .map(|group| MenuItem::Submenu {
                        id: format!("group:{}", group.name.as_str()),
                        label: group.name.as_str().to_owned(),
                        icon: MenuIcon::None,
                        value: selected(group),
                        pinned: group.fixed.is_some(),
                        page: self.group(group, progress),
                    })
                    .collect(),
            }
            .widened(MAX_WIDTH),
        }
    }

    fn group(&self, group: &ProxyGroup, progress: &MenuProgress) -> MenuPage {
        let name = group.name.as_str();
        let mut fixed = Vec::new();
        if group.all.is_empty() {
            fixed.push(MenuItem::Note(self.text("tray.no_proxies")));
        } else {
            fixed.push(MenuItem::Action {
                id: TrayMenuCommand::TestDelay { group: name.into() }.id(),
                label: self.text("tray_menu.test_latency"),
                icon: MenuIcon::Bolt,
                keeps_open: true,
                enabled: !progress.testing.contains(name),
            });
            if group.capabilities.clear_fixed && group.fixed.is_some() {
                fixed.push(self.action(
                    "tray.restore_auto_selection",
                    MenuIcon::KeepOff,
                    &TrayMenuCommand::ClearFixed { group: name.into() },
                ));
            }
            fixed.extend(self.failure(progress, Some(name)));
            fixed.push(MenuItem::Separator);
        }
        MenuPage {
            width: LIST_WIDTH,
            fixed,
            scroll: group
                .all
                .iter()
                .map(|node| MenuItem::Choice {
                    id: TrayMenuCommand::SelectNode {
                        group: name.into(),
                        node: node.as_str().into(),
                    }
                    .id(),
                    label: node.as_str().to_owned(),
                    selected: group.now.as_ref() == Some(node),
                    pinned: group.fixed.as_ref() == Some(node),
                    detail: self.delay(delay(self.proxies, group, node)),
                    enabled: group.capabilities.select,
                })
                .collect(),
        }
        .widened(MAX_WIDTH)
    }

    fn delay(&self, delay: Option<i64>) -> ChoiceDetail {
        match delay {
            None => ChoiceDetail::Unknown,
            Some(..=0) => ChoiceDetail::Text {
                text: self.text("tray_menu.timeout"),
                tone: DetailTone::Bad,
            },
            Some(delay) => ChoiceDetail::Text {
                text: format!("{delay} ms"),
                tone: match delay {
                    _ if delay <= GOOD_DELAY => DetailTone::Good,
                    _ if delay <= SLOW_DELAY => DetailTone::Slow,
                    _ => DetailTone::Bad,
                },
            },
        }
    }

    fn failure(&self, progress: &MenuProgress, group: Option<&str>) -> Option<MenuItem> {
        progress
            .failure
            .as_ref()
            .filter(|shown| shown.group.as_deref() == group)
            .map(|shown| MenuItem::Error(shown.failure.text(self.language)))
    }

    /// An entry that closes the menu.
    fn action(&self, label: &str, icon: MenuIcon, command: &TrayMenuCommand) -> MenuItem {
        MenuItem::Action {
            id: command.id(),
            label: self.text(label),
            icon,
            keeps_open: command.keeps_menu_open(),
            enabled: true,
        }
    }

    fn submenu<const N: usize>(
        &self,
        id: &str,
        label: &str,
        icon: MenuIcon,
        entries: [(&str, TrayMenuCommand); N],
    ) -> MenuItem {
        MenuItem::Submenu {
            id: id.to_owned(),
            label: self.text(label),
            icon,
            value: String::new(),
            pinned: false,
            page: MenuPage {
                width: SHORT_LIST_WIDTH,
                fixed: Vec::new(),
                scroll: entries
                    .iter()
                    .map(|(label, command)| self.action(label, MenuIcon::None, command))
                    .collect(),
            }
            .widened(MAX_WIDTH),
        }
    }
}

fn selected(group: &ProxyGroup) -> String {
    group
        .now
        .as_ref()
        .map(|name| name.as_str().to_owned())
        .unwrap_or_default()
}

/// Whether a user, not the core, chose the group's current member.
fn is_manual_selection(group: &Proxy) -> bool {
    group.proxy_type == "Selector"
        || group
            .fixed
            .as_ref()
            .is_some_and(|fixed| !fixed.as_str().is_empty())
}

/// The latest delay `group` sees for its `member`: `None` untested, `0` or
/// less failed. A nested group reports the newest sample along its chain:
/// the core records a health check on the leaf, but a test of a nested group
/// on that group itself. Samples of a selector or a pinned group, and of any
/// group above it, are ignored because they may belong to a previous selection.
fn delay(proxies: &Proxies, group: &ProxyGroup, member: &ProxyName) -> Option<i64> {
    let node = proxies.nodes.get(member)?;
    if node.all.is_none() {
        return latest_sample(node, &group.delay_key).map(|sample| sample.delay);
    }
    let key_of = |name: &ProxyName| {
        proxies
            .global
            .iter()
            .chain(&proxies.groups)
            .find(|group| group.name == *name)
            .map_or(DEFAULT_TEST_URL_KEY, |group| group.delay_key.as_str())
    };
    let mut chain = vec![member];
    let mut visited = HashSet::from([&group.name, member]);
    let mut current = node;
    while let Some(next_name) = current.now.as_ref() {
        if !visited.insert(next_name) {
            break;
        }
        let Some(next_node) = proxies.nodes.get(next_name) else {
            break;
        };
        chain.push(next_name);
        if next_node.all.is_none() {
            break;
        }
        current = next_node;
    }

    let mut best: Option<&DelayHistory> = None;
    for index in (0..chain.len()).rev() {
        let current = &proxies.nodes[chain[index]];
        if is_manual_selection(current) {
            break;
        }
        let key = if index == 0 {
            group.delay_key.as_str()
        } else {
            key_of(chain[index - 1])
        };
        if let Some(sample) = latest_sample(current, key)
            && best.is_none_or(|best| sample.time > best.time)
        {
            best = Some(sample);
        }
    }
    best.map(|sample| sample.delay)
}

fn latest_sample<'a>(node: &'a Proxy, key: &str) -> Option<&'a DelayHistory> {
    node.extra
        .as_ref()
        .and_then(|extra| extra.get(key))
        .map_or(&node.history, |extra| &extra.history)
        .last()
}

#[cfg(test)]
pub(super) mod test_support {
    use clash_api::ProxyExtra;
    use nyanpasu_config::application::{
        ClashCore, ProxiesSelectorMode, TrayLeftClickAction, TrayMenuMode, TrayNormalIconTone,
    };
    use nyanpasu_core::{
        clash::proxies::{ProxyGroupCapabilities, ProxyGroupKind},
        client::effects::plan::{TrayMenuDesired, TrayPartDesired},
    };

    use super::*;

    pub fn view(mode: Mode) -> TrayView {
        TrayView {
            menu: TrayMenuDesired {
                menu_mode: TrayMenuMode::Slint,
                keeps_process: false,
                selector_mode: ProxiesSelectorMode::Normal,
                core: ClashCore::ClashRs,
            },
            part: TrayPartDesired {
                mode,
                system_proxy: true,
                tun: false,
                transparent_proxy: false,
                service_mode: true,
                text: false,
                traffic: false,
                left_click_action: TrayLeftClickAction::OpenMenu,
                normal_icon_tone: TrayNormalIconTone::Auto,
            },
        }
    }

    pub fn group(name: &str, all: &[&str], now: &str) -> ProxyGroup {
        ProxyGroup {
            name: name.into(),
            kind: ProxyGroupKind::Selector,
            all: all.iter().map(|&member| member.into()).collect(),
            now: Some(now.into()),
            fixed: None,
            delay_key: DEFAULT_TEST_URL_KEY.to_owned(),
            expected_status: None,
            hidden: false,
            icon_configured: false,
            capabilities: ProxyGroupCapabilities {
                select: true,
                clear_fixed: false,
            },
        }
    }

    /// The record of a node with `history` and with samples per key.
    pub fn node(name: &str, history: &[i64], extra: &[(&str, &[i64])]) -> Proxy {
        let samples = |delays: &[i64]| {
            serde_json::from_value(
                delays
                    .iter()
                    .map(
                        |delay| serde_json::json!({"time": "2026-01-01T00:00:00Z", "delay": delay}),
                    )
                    .collect(),
            )
            .unwrap()
        };
        let mut node: Proxy = serde_json::from_value(serde_json::json!({
            "name": name, "type": "Shadowsocks", "history": [], "udp": true,
        }))
        .unwrap();
        node.history = samples(history);
        node.extra = Some(
            extra
                .iter()
                .map(|(key, delays)| {
                    let extra = ProxyExtra {
                        alive: true,
                        history: samples(delays),
                    };
                    ((*key).to_owned(), extra)
                })
                .collect(),
        );
        node
    }

    /// The groups and the nodes, with a record per group as the core has it.
    pub fn proxies(groups: Vec<ProxyGroup>, nodes: Vec<Proxy>) -> Proxies {
        let records = groups.iter().map(|group| {
            let mut record = node(group.name.as_str(), &[], &[]);
            record.proxy_type = match &group.kind {
                ProxyGroupKind::Selector => "Selector".to_owned(),
                ProxyGroupKind::UrlTest => "URLTest".to_owned(),
                ProxyGroupKind::Fallback => "Fallback".to_owned(),
                ProxyGroupKind::LoadBalance => "LoadBalance".to_owned(),
                ProxyGroupKind::Relay => "Relay".to_owned(),
                ProxyGroupKind::Smart => "Smart".to_owned(),
                ProxyGroupKind::Unknown(other) => other.clone(),
            };
            record.all = Some(group.all.clone());
            record.now = group.now.clone();
            record.fixed = group.fixed.clone();
            record
        });
        let nodes = records
            .chain(nodes)
            .map(|node| (node.name.clone(), node))
            .collect();
        Proxies {
            global: None,
            groups,
            nodes,
        }
    }
}

#[cfg(test)]
mod tests {
    use nyanpasu_config::application::{ClashCore, I18nLanguage};

    use super::{
        test_support::{group, node, proxies, view},
        *,
    };

    fn page(view: &TrayView, proxies: &Proxies, progress: &MenuProgress) -> MenuPage {
        TrayMenuState {
            view,
            proxies,
            layout: None,
            language: "en",
        }
        .page(progress)
    }

    fn submenu<'a>(page: &'a MenuPage, wanted: &str) -> &'a MenuPage {
        page.fixed
            .iter()
            .chain(&page.scroll)
            .find_map(|item| match item {
                MenuItem::Submenu { id, page, .. } if id == wanted => Some(page),
                _ => None,
            })
            .unwrap_or_else(|| panic!("no submenu {wanted}"))
    }

    fn ids(page: &MenuPage) -> Vec<&EntryId> {
        let mut ids = Vec::new();
        for item in page.fixed.iter().chain(&page.scroll) {
            match item {
                MenuItem::Tiles(tiles) => ids.extend(tiles.iter().map(|tile| &tile.id)),
                MenuItem::Segments(segments) => {
                    ids.extend(segments.iter().map(|segment| &segment.id));
                }
                MenuItem::Action { id, .. }
                | MenuItem::Toggle { id, .. }
                | MenuItem::Choice { id, .. } => ids.push(id),
                MenuItem::Submenu { page, .. } => ids.extend(self::ids(page)),
                MenuItem::Separator | MenuItem::Note(_) | MenuItem::Error(_) => {}
            }
        }
        ids
    }

    #[test]
    fn every_entry_names_one_command() {
        let mut pinned = group("Auto", &["a", "b"], "a");
        pinned.fixed = Some("a".into());
        pinned.capabilities.clear_fixed = true;
        let proxies = proxies(vec![pinned, group("Proxy \"1\"", &["a"], "a")], vec![]);
        let page = page(&view(Mode::Rule), &proxies, &MenuProgress::default());

        let ids = ids(&page);
        for id in &ids {
            let command = TrayMenuCommand::from_id(id).unwrap_or_else(|| panic!("{id}"));
            assert_eq!(&command.id(), *id);
        }
        assert_eq!(ids.iter().collect::<HashSet<_>>().len(), ids.len());
    }

    #[test]
    fn an_entry_keeps_the_menu_open_when_its_command_does() {
        fn check(page: &MenuPage) {
            for item in page.fixed.iter().chain(&page.scroll) {
                match item {
                    MenuItem::Action { id, keeps_open, .. } => {
                        let command = TrayMenuCommand::from_id(id).unwrap();
                        assert_eq!(command.keeps_menu_open(), *keeps_open, "{command:?}");
                    }
                    MenuItem::Submenu { page, .. } => check(page),
                    _ => {}
                }
            }
        }
        let proxies = proxies(vec![group("Proxy", &["a"], "a")], vec![]);
        check(&page(&view(Mode::Rule), &proxies, &MenuProgress::default()));
    }

    #[test]
    fn tun_and_the_transparent_proxy_exclude_each_other() {
        let states = |tun, transparent_proxy, service_mode| {
            let mut view = view(Mode::Rule);
            view.menu.core = ClashCore::Mihomo;
            view.part.tun = tun;
            view.part.transparent_proxy = transparent_proxy;
            view.part.service_mode = service_mode;
            let page = page(&view, &Proxies::default(), &MenuProgress::default());
            let MenuItem::Tiles(tiles) = &page.fixed[0] else {
                panic!("the switches come first");
            };
            let transparent = page.fixed.iter().find_map(|item| match item {
                MenuItem::Toggle { enabled, .. } => Some(*enabled),
                _ => None,
            });
            (tiles[1].enabled, transparent)
        };
        let on_linux = |enabled| cfg!(target_os = "linux").then_some(enabled);
        assert_eq!(states(false, false, true), (true, on_linux(true)));
        assert_eq!(states(false, false, false), (true, on_linux(false)));
        assert_eq!(states(true, false, true), (true, on_linux(false)));
        assert_eq!(states(false, true, true), (false, on_linux(true)));
    }

    #[test]
    fn direct_mode_and_a_profile_without_groups_say_why_the_list_is_empty() {
        let some = proxies(vec![group("Proxy", &["a"], "a")], vec![]);
        let note = |mode, proxies: &Proxies| {
            let page = page(&view(mode), proxies, &MenuProgress::default());
            let list = submenu(&page, "proxies");
            assert!(list.scroll.is_empty());
            list.fixed.clone()
        };
        let text = |key: &str| MenuItem::Note(t!(key, locale = "en").into_owned());
        assert_eq!(note(Mode::Direct, &some), [text("tray_menu.direct_note")]);
        assert_eq!(
            note(Mode::Rule, &Proxies::default()),
            [text("tray.no_proxies")]
        );
    }

    #[test]
    fn a_group_offers_only_what_the_core_accepts() {
        let mut fixed = group("Auto", &["a", "b"], "a");
        fixed.capabilities.select = false;
        fixed.capabilities.clear_fixed = true;
        let restores = |group: ProxyGroup| {
            let proxies = proxies(vec![group], vec![]);
            let page = page(&view(Mode::Rule), &proxies, &MenuProgress::default());
            let list = submenu(submenu(&page, "proxies"), "group:Auto");
            let enabled = list
                .scroll
                .iter()
                .all(|item| matches!(item, MenuItem::Choice { enabled: true, .. }));
            let restore = TrayMenuCommand::ClearFixed {
                group: "Auto".into(),
            };
            (enabled, ids(list).contains(&&restore.id()))
        };
        assert_eq!(restores(fixed.clone()), (false, false));
        fixed.fixed = Some("a".into());
        assert_eq!(restores(fixed), (false, true));
    }

    #[test]
    fn a_test_and_its_failure_show_only_in_their_group() {
        let proxies = proxies(
            vec![group("One", &["a"], "a"), group("Two", &["a"], "a")],
            vec![],
        );
        let progress = MenuProgress {
            testing: BTreeSet::from(["One".to_owned()]),
            failure: Some(ShownFailure {
                failure: TrayMenuFailure::TestDelay,
                group: Some("Two".to_owned()),
            }),
        };
        let page = page(&view(Mode::Rule), &proxies, &progress);
        let state = |group: &str| {
            let list = submenu(submenu(&page, "proxies"), group);
            (
                matches!(list.fixed[0], MenuItem::Action { enabled: true, .. }),
                list.fixed
                    .iter()
                    .any(|item| matches!(item, MenuItem::Error(_))),
            )
        };
        assert_eq!(state("group:One"), (false, false));
        assert_eq!(state("group:Two"), (true, true));
        assert!(
            !page
                .fixed
                .iter()
                .any(|item| matches!(item, MenuItem::Error(_)))
        );
    }

    #[test]
    fn a_group_marks_only_its_pinned_node() {
        let mut pinned = group("Auto", &["a", "b"], "a");
        pinned.fixed = Some("a".into());
        let proxies = proxies(vec![pinned], vec![]);
        let page = page(&view(Mode::Rule), &proxies, &MenuProgress::default());
        let list = submenu(submenu(&page, "proxies"), "group:Auto");
        let pins: Vec<_> = list
            .scroll
            .iter()
            .map(|item| match item {
                MenuItem::Choice { label, pinned, .. } => (label.as_str(), *pinned),
                other => panic!("expected choice, got {other:?}"),
            })
            .collect();
        assert_eq!(pins, [("a", true), ("b", false)]);
    }

    #[test]
    fn the_proxy_group_list_widens_for_long_group_names() {
        let short = proxies(vec![group("Proxy", &["a"], "a")], vec![]);
        let short_page = page(&view(Mode::Rule), &short, &MenuProgress::default());
        assert_eq!(submenu(&short_page, "proxies").width, LIST_WIDTH);

        let long_name = "Streaming Media Selector Group With Long Name";
        let long = proxies(vec![group(long_name, &["a"], "a")], vec![]);
        let long_page = page(&view(Mode::Rule), &long, &MenuProgress::default());
        let width = submenu(&long_page, "proxies").width;
        assert!(width > LIST_WIDTH && width <= MAX_WIDTH, "{width}");
    }

    #[test]
    fn a_delay_comes_from_the_samples_of_the_group_that_holds_the_node() {
        let mut outer = group("Outer", &["a", "Inner", "Loop"], "a");
        outer.delay_key = "Outer".into();
        let mut inner = group("Inner", &["a", "b"], "b");
        inner.delay_key = "Inner".into();
        let looped = group("Loop", &["Outer", "Loop"], "Loop");
        let plain = group("Plain", &["a", "b", "untested", "missing"], "a");
        let proxies = proxies(
            vec![outer.clone(), inner, looped, plain.clone()],
            vec![
                node("a", &[10], &[("Outer", &[20, 30])]),
                node("b", &[40], &[("Inner", &[0])]),
                node("untested", &[], &[]),
            ],
        );
        let of = |group: &ProxyGroup, member: &str| delay(&proxies, group, &member.into());
        assert_eq!(of(&outer, "a"), Some(30));
        assert_eq!(of(&outer, "Inner"), Some(0));
        assert_eq!(of(&outer, "Loop"), None);
        assert_eq!(of(&plain, "a"), Some(10));
        assert_eq!(of(&plain, "b"), Some(40));
        assert_eq!(of(&plain, "untested"), None);
        assert_eq!(of(&plain, "missing"), None);
    }

    #[test]
    fn a_nested_automatic_group_reports_its_newest_sample() {
        use clash_api::ProxyExtra;
        use nyanpasu_core::clash::proxies::ProxyGroupKind;

        const EARLIER: &str = "2026-12-27T10:00:00.123456789+03:00";
        const LATER: &str = "2026-12-27T07:00:05Z";
        let extra_entry = |delay: i64, time: &str| ProxyExtra {
            alive: delay > 0,
            history: serde_json::from_value(serde_json::json!([{ "time": time, "delay": delay }]))
                .unwrap(),
        };
        let build = |kind: ProxyGroupKind,
                     fixed: Option<&str>,
                     now: Option<&str>,
                     own_sample: (i64, &str),
                     leaf_sample: (i64, &str)| {
            let mut outer = group("Outer", &["Inner"], "Inner");
            outer.delay_key = "Outer".into();
            let mut inner = group("Inner", &["leaf"], "leaf");
            inner.kind = kind;
            inner.now = now.map(Into::into);
            inner.fixed = fixed.map(Into::into);
            inner.delay_key = "Inner".into();
            let mut proxies = proxies(vec![outer.clone(), inner], vec![node("leaf", &[], &[])]);
            proxies
                .nodes
                .get_mut(&ProxyName::from("Inner"))
                .unwrap()
                .extra = Some(
                [(
                    String::from("Outer"),
                    extra_entry(own_sample.0, own_sample.1),
                )]
                .into(),
            );
            proxies
                .nodes
                .get_mut(&ProxyName::from("leaf"))
                .unwrap()
                .extra = Some(
                [(
                    String::from("Inner"),
                    extra_entry(leaf_sample.0, leaf_sample.1),
                )]
                .into(),
            );
            (outer, proxies)
        };

        // Newer test on an unpinned automatic group wins over an older leaf sample,
        // including when the nested group carries Mihomo's empty `fixed: ""`.
        let (outer, mut data) = build(
            ProxyGroupKind::Fallback,
            Some(""),
            Some("leaf"),
            (200, LATER),
            (50, EARLIER),
        );
        assert_eq!(delay(&data, &outer, &"Inner".into()), Some(200));

        // A failed test on the nested group also surfaces.
        data.nodes.get_mut(&ProxyName::from("Inner")).unwrap().extra =
            Some([(String::from("Outer"), extra_entry(0, LATER))].into());
        assert_eq!(delay(&data, &outer, &"Inner".into()), Some(0));

        // A newer health check on the leaf supersedes an older group test.
        let (outer, data) = build(
            ProxyGroupKind::UrlTest,
            None,
            Some("leaf"),
            (200, EARLIER),
            (50, LATER),
        );
        assert_eq!(delay(&data, &outer, &"Inner".into()), Some(50));

        // Manual selections (Selector or pinned automatic group) ignore the group's own sample.
        for (kind, fixed) in [
            (ProxyGroupKind::Selector, None),
            (ProxyGroupKind::Fallback, Some("leaf")),
        ] {
            let (outer, data) = build(kind, fixed, Some("leaf"), (200, LATER), (50, EARLIER));
            assert_eq!(delay(&data, &outer, &"Inner".into()), Some(50));
        }

        // An automatic group without a `now` (e.g. LoadBalance) still reports its own test.
        let (outer, data) = build(
            ProxyGroupKind::LoadBalance,
            None,
            None,
            (200, LATER),
            (50, EARLIER),
        );
        assert_eq!(delay(&data, &outer, &"Inner".into()), Some(200));
    }

    /// The core keys `extra` by test URL, which never matches a delay key.
    #[test]
    fn a_delay_is_found_in_what_the_core_reports() {
        const URL: &str = "https://test.example/204";
        let core = |proxies: serde_json::Value| {
            Proxies::from_responses(
                serde_json::from_value(proxies).unwrap(),
                &Default::default(),
                None,
            )
            .unwrap()
            .trim_for_frontend("https://default.example/")
        };
        let mut nodes = serde_json::json!({});
        for name in ["DIRECT", "REJECT", "Own"] {
            nodes[name] = serde_json::to_value(node(name, &[1], &[(URL, &[42])])).unwrap();
        }
        nodes["Own"]["all"] = serde_json::json!(["DIRECT"]);
        nodes["Own"]["testUrl"] = serde_json::json!(URL);
        let proxies = core(nodes);
        let group = &proxies.groups[0];
        assert_eq!(delay(&proxies, group, &"DIRECT".into()), Some(42));
    }

    #[test]
    fn a_delay_reads_as_good_slow_or_bad() {
        let (view, proxies) = (view(Mode::Rule), Proxies::default());
        let state = TrayMenuState {
            view: &view,
            proxies: &proxies,
            layout: None,
            language: "en",
        };
        let tone = |value| match state.delay(Some(value)) {
            ChoiceDetail::Text { tone, .. } => tone,
            detail => panic!("{detail:?}"),
        };
        assert_eq!(tone(1), DetailTone::Good);
        assert_eq!(tone(100), DetailTone::Good);
        assert_eq!(tone(101), DetailTone::Slow);
        assert_eq!(tone(300), DetailTone::Slow);
        assert_eq!(tone(301), DetailTone::Bad);
        assert_eq!(tone(0), DetailTone::Bad);
        assert_eq!(state.delay(None), ChoiceDetail::Unknown);
    }

    #[test]
    fn every_language_has_every_text() {
        let failures = [
            TrayMenuFailure::SystemProxy,
            TrayMenuFailure::TunMode,
            TrayMenuFailure::TransparentProxy,
            TrayMenuFailure::Mode,
            TrayMenuFailure::SelectNode,
            TrayMenuFailure::ClearFixed,
            TrayMenuFailure::TestDelay,
            TrayMenuFailure::CopyEnv,
            TrayMenuFailure::OpenDirectory,
            TrayMenuFailure::RestartCore,
            TrayMenuFailure::Window,
            TrayMenuFailure::Menu,
        ];
        let proxies = proxies(
            vec![group("Proxy", &["a"], "a")],
            vec![node("a", &[0], &[])],
        );
        for language in [
            I18nLanguage::English,
            I18nLanguage::SimplifiedChinese,
            I18nLanguage::TraditionalChinese,
            I18nLanguage::Japanese,
            I18nLanguage::Korean,
            I18nLanguage::Russian,
        ] {
            let language = language.as_str();
            let pages = [Mode::Rule, Mode::Direct].map(|mode| {
                TrayMenuState {
                    view: &view(mode),
                    proxies: &proxies,
                    layout: None,
                    language,
                }
                .page(&MenuProgress::default())
            });
            let shown = format!("{pages:?}{:?}", failures.map(|it| it.text(language)));
            // A key without a translation shows as itself.
            for prefix in ["tray.", "tray_menu.", "widget."] {
                assert!(!shown.contains(prefix), "{language}: {shown}");
            }
        }
    }
}
