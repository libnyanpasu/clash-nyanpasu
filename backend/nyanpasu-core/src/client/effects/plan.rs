//! Pure projection + diff: which side effects a committed configuration change
//! implies.

use std::time::Duration;

use nyanpasu_color::{Argb, ThemeSpecVersion, ThemeVariant};
use nyanpasu_config::{
    application::{
        ClashCore, CoreLogSettings, I18nLanguage, LoggingLevel, NetworkStatisticWidgetConfig,
        NetworkStatisticWidgetLogo, NetworkStatisticWidgetLogoSource, NyanpasuAppConfig,
        ProxiesSelectorMode, StatisticWidgetStyle, StatisticWidgetVariant, ThemeMode,
        TrayLeftClickAction, TrayMenuMode, TrayNormalIconTone, WindowCloseBehavior,
    },
    clash::config::{
        ClashConfig,
        overrides::{LogLevel, Mode},
    },
    runtime::executor::ResolvedPortBindings,
};
use nyanpasu_runtime_values::configuration::EffectKind;
use struct_patch::Patch;

/// The only configuration an effect may depend on.
///
/// Effects diff this projection rather than the config structs: the resolved
/// mixed port lives in neither config, the configs carry platform-gated fields
/// no effect reads, and a field absent here provably cannot trigger an effect.
#[derive(Debug, Clone, PartialEq)]
pub struct ApplicationEffectInputs {
    pub app: ApplicationEffectFields,
    pub clash: ClashEffectFields,
    /// Ports resolved for this session; `None` until the first resolve.
    pub ports: Option<ResolvedPortBindings>,
    /// Counts the changes to the tray's and the widget's icon files, which the
    /// widget logo shows but neither config carries.
    pub icon_revision: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ApplicationEffectFields {
    pub enable_system_proxy: bool,
    pub enable_service_mode: bool,
    pub system_proxy_bypass: String,
    pub enable_proxy_guard: bool,
    pub proxy_guard_interval: u64,
    pub pac_url: Option<url::Url>,
    pub enable_auto_launch: bool,
    pub hotkeys: Vec<String>,
    pub language: I18nLanguage,
    pub app_log_level: LoggingLevel,
    pub max_log_files: usize,
    pub max_log_file_size: u64,
    pub core_logs: CoreLogSettings,
    pub tray_selector_mode: ProxiesSelectorMode,
    pub tray_menu_mode: TrayMenuMode,
    pub tray_menu_close: WindowCloseBehavior,
    pub tray_left_click_action: TrayLeftClickAction,
    pub tray_normal_icon_tone: TrayNormalIconTone,
    pub enable_tray_text: bool,
    pub enable_tray_traffic: bool,
    pub network_statistic_widget: NetworkStatisticWidgetConfig,
    pub network_statistic_widget_style: StatisticWidgetStyle,
    pub network_statistic_widget_logo: NetworkStatisticWidgetLogo,
    pub theme: ThemeDesired,
    pub core: ClashCore,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ClashEffectFields {
    pub transparent_proxy: nyanpasu_config::clash::config::TransparentProxyConfig,
    pub mode: Mode,
    pub enable_tun_mode: bool,
    pub log_level: LogLevel,
}

/// The application owner's slice: what it hands the effects owner after a
/// commit.
impl From<&NyanpasuAppConfig> for ApplicationEffectFields {
    fn from(app: &NyanpasuAppConfig) -> Self {
        Self {
            enable_system_proxy: app.enable_system_proxy,
            enable_service_mode: app.enable_service_mode,
            system_proxy_bypass: app.system_proxy_bypass.clone(),
            enable_proxy_guard: app.enable_proxy_guard,
            proxy_guard_interval: app.proxy_guard_interval,
            pac_url: app.pac_url.clone(),
            enable_auto_launch: app.enable_auto_launch,
            hotkeys: app.hotkeys.clone(),
            language: app.language,
            app_log_level: app.app_log_level.clone(),
            max_log_files: app.max_log_files,
            max_log_file_size: app.max_log_file_size,
            core_logs: app.core_logs,
            tray_selector_mode: app.tray_selector_mode,
            tray_menu_mode: app.tray_menu_mode,
            tray_menu_close: app.window_close.tray_menu.resolve(app.window_close.global),
            tray_left_click_action: app.tray_left_click_action,
            tray_normal_icon_tone: app.tray_normal_icon_tone,
            enable_tray_text: app.enable_tray_text,
            enable_tray_traffic: app.enable_tray_traffic,
            network_statistic_widget: app.network_statistic_widget,
            network_statistic_widget_style: app.network_statistic_widget_style,
            network_statistic_widget_logo: app.network_statistic_widget_logo,
            theme: ThemeDesired {
                mode: app.theme_mode,
                color: app.theme_color.as_ref().map(|color| {
                    let [red, green, blue, _] = color.to_rgba8();
                    Argb::from_rgb(red, green, blue)
                }),
                variant: app.theme_variant,
                contrast_level: app.theme_contrast_level,
                spec_version: app.theme_spec_version,
            },
            core: app.core,
        }
    }
}

/// The clash config owner's slice.
impl From<&ClashConfig> for ClashEffectFields {
    fn from(clash: &ClashConfig) -> Self {
        Self {
            transparent_proxy: clash.transparent_proxy.clone(),
            mode: clash.overrides.mode(),
            enable_tun_mode: clash.enable_tun_mode,
            log_level: clash.overrides.log_level(),
        }
    }
}

impl ApplicationEffectInputs {
    /// All three slices at once, for a reader that is not one of their owners.
    /// Ports come from the session resolver rather than the config, so this is
    /// a projection with three sources and not a `From` impl.
    pub fn project(
        app: &NyanpasuAppConfig,
        clash: &ClashConfig,
        ports: Option<ResolvedPortBindings>,
    ) -> Self {
        Self {
            app: app.into(),
            clash: clash.into(),
            ports,
            icon_revision: 0,
        }
    }

    /// The desired value of every effect, regrouped so that each group holds
    /// exactly the inputs of one effect. Both [`ApplicationEffectPlan::diff`]
    /// and [`ApplicationEffectPlan::full`] go through this single mapping.
    fn desired(&self) -> ApplicationDesired {
        let app = &self.app;
        ApplicationDesired {
            locale: app.language,
            logger: LoggerDesired {
                level: app.app_log_level.clone(),
                max_files: app.max_log_files,
                max_file_size: app.max_log_file_size,
            },
            core_log_level: self.clash.log_level,
            core_log_storage: app.core_logs,
            transparent_proxy: TransparentProxyDesired {
                config: self.clash.transparent_proxy.clone(),
                port: self.ports.as_ref().and_then(|ports| {
                    match self.clash.transparent_proxy.mode {
                        nyanpasu_config::clash::config::TransparentProxyMode::Disabled => None,
                        nyanpasu_config::clash::config::TransparentProxyMode::Redir => {
                            ports.redir_port
                        }
                        nyanpasu_config::clash::config::TransparentProxyMode::Tproxy => {
                            ports.tproxy_port
                        }
                    }
                }),
            },
            auto_launch: app.enable_auto_launch,
            system_proxy: SystemProxyDesired {
                enabled: app.enable_system_proxy,
                bypass: app.system_proxy_bypass.clone(),
                port: self.ports.as_ref().map(|ports| ports.mixed_port),
                pac_url: app.pac_url.clone(),
            },
            proxy_guard: ProxyGuardDesired {
                enabled: app.enable_proxy_guard,
                interval: Duration::from_secs(app.proxy_guard_interval),
            },
            hotkeys: app.hotkeys.clone(),
            widget: match app.network_statistic_widget {
                NetworkStatisticWidgetConfig::Disabled => WidgetDesired::Disabled,
                NetworkStatisticWidgetConfig::Enabled(variant) => {
                    WidgetDesired::Enabled(WidgetView {
                        variant,
                        style: app.network_statistic_widget_style,
                        theme: app.theme.clone(),
                        language: app.language,
                        mode: self.clash.mode,
                        system_proxy: app.enable_system_proxy,
                        tun: self.clash.enable_tun_mode,
                    })
                }
            },
            widget_logo: WidgetLogoDesired {
                source: app.network_statistic_widget_logo.source,
                state: if !app.network_statistic_widget_logo.follow_state {
                    WidgetLogoState::Normal
                } else if self.clash.enable_tun_mode {
                    WidgetLogoState::Tun
                } else if app.enable_system_proxy {
                    WidgetLogoState::SystemProxy
                } else {
                    WidgetLogoState::Normal
                },
                icon_revision: self.icon_revision,
            },
            tray_menu: TrayMenuDesired {
                menu_mode: app.tray_menu_mode,
                keeps_process: app.tray_menu_mode == TrayMenuMode::Slint
                    && app.tray_menu_close == WindowCloseBehavior::Hide,
                selector_mode: app.tray_selector_mode,
                core: app.core,
            },
            tray_part: TrayPartDesired {
                mode: self.clash.mode,
                system_proxy: app.enable_system_proxy,
                tun: self.clash.enable_tun_mode,
                transparent_proxy: self.clash.transparent_proxy.mode
                    != nyanpasu_config::clash::config::TransparentProxyMode::Disabled,
                service_mode: app.enable_service_mode,
                text: app.enable_tray_text,
                traffic: app.enable_tray_traffic,
                left_click_action: app.tray_left_click_action,
                normal_icon_tone: app.tray_normal_icon_tone,
            },
        }
    }

    /// What the tray renders from this snapshot.
    pub fn tray_view(&self) -> TrayView {
        self.desired().tray_view()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct TransparentProxyDesired {
    pub config: nyanpasu_config::clash::config::TransparentProxyConfig,
    pub port: Option<u16>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayRefresh {
    Full,
    Part,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SystemProxyDesired {
    pub enabled: bool,
    pub bypass: String,
    /// Resolved mixed port; `None` while the session has not resolved ports.
    pub port: Option<u16>,
    pub pac_url: Option<url::Url>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProxyGuardDesired {
    pub enabled: bool,
    pub interval: Duration,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoggerDesired {
    pub level: LoggingLevel,
    pub max_files: usize,
    pub max_file_size: u64,
}

/// The theme settings a native window follows.
#[derive(Debug, Clone, PartialEq)]
pub struct ThemeDesired {
    pub mode: ThemeMode,
    /// `None` follows the system's accent color.
    pub color: Option<Argb>,
    pub variant: ThemeVariant,
    pub contrast_level: f64,
    pub spec_version: ThemeSpecVersion,
}

/// The statistic widget. What a shown widget depends on is only part of this
/// while it is shown, so none of it triggers anything for a widget that is off.
#[derive(Debug, Clone, PartialEq)]
pub enum WidgetDesired {
    Disabled,
    Enabled(WidgetView),
}

/// Everything a shown widget depends on, apart from its logo.
#[derive(Debug, Clone, PartialEq)]
pub struct WidgetView {
    pub variant: StatisticWidgetVariant,
    pub style: StatisticWidgetStyle,
    pub theme: ThemeDesired,
    pub language: I18nLanguage,
    pub mode: Mode,
    pub system_proxy: bool,
    pub tun: bool,
}

/// Which proxy state's icon the widget logo shows, in the tray's order: TUN
/// before the system proxy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WidgetLogoState {
    Normal,
    Tun,
    SystemProxy,
}

/// The widget logo: the icon of `state` from `source`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WidgetLogoDesired {
    pub source: NetworkStatisticWidgetLogoSource,
    /// [`WidgetLogoState::Normal`] unless the logo follows the state, so a
    /// state change the logo ignores triggers nothing.
    pub state: WidgetLogoState,
    /// An icon file changing re-resolves the logo although the rest is equal.
    pub icon_revision: u64,
}

/// What a [`TrayRefresh::Full`] rebuild renders.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TrayMenuDesired {
    pub menu_mode: TrayMenuMode,
    /// Whether the process of the Slint menu outlives the closed menu.
    pub keeps_process: bool,
    pub selector_mode: ProxiesSelectorMode,
    /// The core determines whether the transparent-proxy item is available.
    pub core: ClashCore,
}

/// What a [`TrayRefresh::Part`] redraw reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TrayPartDesired {
    pub mode: Mode,
    pub system_proxy: bool,
    pub tun: bool,
    pub transparent_proxy: bool,
    pub service_mode: bool,
    pub text: bool,
    pub traffic: bool,
    /// Switched on the live icon, so a change needs no rebuild.
    pub left_click_action: TrayLeftClickAction,
    pub normal_icon_tone: TrayNormalIconTone,
}

/// Everything the tray renders, whichever of the two groups changed.
///
/// A part redraw still carries the menu inputs: the tray keeps the latest view
/// and renders every later rebuild from it, including the ones it triggers
/// itself when the proxy list changes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TrayView {
    pub menu: TrayMenuDesired,
    pub part: TrayPartDesired,
}

/// One field per trigger group: a group whose inputs changed produces the one
/// effect it belongs to, and the two tray groups collapse into a single `Tray`
/// effect.
///
/// `into_patch_by_diff` yields `Some(whole desired value)` for every group whose
/// inputs changed and `into_patch` yields all of them, so the incremental and
/// the full plan share one group-to-effect mapping. Execution order comes from
/// the order that mapping emits effects in, not from the order of the fields
/// below, which are merely kept in [`EffectKind`] order to read alongside it.
#[derive(Debug, Clone, PartialEq, Patch)]
#[patch(name = "ApplicationDesiredChanges")]
#[patch(attribute(derive(Debug, Clone, Default, PartialEq)))]
struct ApplicationDesired {
    locale: I18nLanguage,
    logger: LoggerDesired,
    /// The level the Core logs are captured at.
    core_log_level: LogLevel,
    /// Rotation and compression of the stored Core logs.
    core_log_storage: CoreLogSettings,
    transparent_proxy: TransparentProxyDesired,
    auto_launch: bool,
    system_proxy: SystemProxyDesired,
    /// Split from `system_proxy` on purpose: changing only the interval must
    /// not re-apply the OS proxy, and changing only the bypass must not
    /// restart the guard timer.
    proxy_guard: ProxyGuardDesired,
    hotkeys: Vec<String>,
    widget: WidgetDesired,
    widget_logo: WidgetLogoDesired,
    /// `locale` is deliberately not repeated here; "a locale change implies a
    /// full tray refresh" is written out in the mapping instead.
    tray_menu: TrayMenuDesired,
    tray_part: TrayPartDesired,
}

impl ApplicationDesired {
    fn tray_view(&self) -> TrayView {
        TrayView {
            menu: self.tray_menu,
            part: self.tray_part,
        }
    }
}

/// Every variant carries the full desired value, never a delta. Stale-effect
/// protection depends on it: a newer revision may overwrite an older one
/// wholesale, and a dropped effect loses nothing permanently.
#[derive(Debug, Clone, PartialEq)]
pub enum ApplicationEffect {
    Locale(I18nLanguage),
    Logger(LoggerDesired),
    CoreLogLevel(LogLevel),
    CoreLogStorage(CoreLogSettings),
    TransparentProxy(TransparentProxyDesired),
    AutoLaunch(bool),
    SystemProxy(SystemProxyDesired),
    ProxyGuard(ProxyGuardDesired),
    Hotkeys(Vec<String>),
    Widget(WidgetDesired),
    WidgetLogo(WidgetLogoDesired),
    Tray(TrayRefresh, TrayView),
}

impl ApplicationEffect {
    pub fn kind(&self) -> EffectKind {
        match self {
            Self::Locale(_) => EffectKind::Locale,
            Self::Logger(_) => EffectKind::Logger,
            Self::CoreLogLevel(_) => EffectKind::CoreLogLevel,
            Self::CoreLogStorage(_) => EffectKind::CoreLogStorage,
            Self::TransparentProxy(_) => EffectKind::TransparentProxy,
            Self::AutoLaunch(_) => EffectKind::AutoLaunch,
            Self::SystemProxy(_) => EffectKind::SystemProxy,
            Self::ProxyGuard(_) => EffectKind::ProxyGuard,
            Self::Hotkeys(_) => EffectKind::Hotkeys,
            Self::Widget(_) => EffectKind::Widget,
            Self::WidgetLogo(_) => EffectKind::WidgetLogo,
            Self::Tray(..) => EffectKind::Tray,
        }
    }
}

/// Effects to run after a commit, at most one per [`EffectKind`], ordered by it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ApplicationEffectPlan {
    effects: Vec<ApplicationEffect>,
}

impl ApplicationEffectPlan {
    pub fn from_effects(effects: Vec<ApplicationEffect>) -> Self {
        Self { effects }
    }

    /// Incremental: fields that are equal in both snapshots produce nothing.
    pub fn diff(before: &ApplicationEffectInputs, after: &ApplicationEffectInputs) -> Self {
        let desired = after.desired();
        let tray = desired.tray_view();
        Self::from_changes(desired.into_patch_by_diff(before.desired()), tray)
    }

    /// Full reconcile: the desired value of every effect, used at startup where
    /// no trustworthy "before" snapshot exists.
    pub fn full(after: &ApplicationEffectInputs) -> Self {
        let desired = after.desired();
        let tray = desired.tray_view();
        Self::from_changes(desired.into_patch(), tray)
    }

    pub fn is_empty(&self) -> bool {
        self.effects.is_empty()
    }

    pub fn effects(&self) -> &[ApplicationEffect] {
        &self.effects
    }
}

impl ApplicationEffectPlan {
    /// `tray` is the whole view of the same snapshot: a change set only holds
    /// the tray group that moved, and the tray effect carries both.
    fn from_changes(changes: ApplicationDesiredChanges, tray: TrayView) -> Self {
        // Destructured without `..` on purpose: a new effect cannot be added to
        // `ApplicationDesired` without being mapped here.
        let ApplicationDesiredChanges {
            locale,
            logger,
            core_log_level,
            core_log_storage,
            transparent_proxy,
            auto_launch,
            system_proxy,
            proxy_guard,
            hotkeys,
            widget,
            widget_logo,
            tray_menu,
            tray_part,
        } = changes;

        // Pushed in `EffectKind` order, which is the plan's ordering invariant.
        let mut effects = Vec::new();
        effects.extend(locale.map(ApplicationEffect::Locale));
        effects.extend(logger.map(ApplicationEffect::Logger));
        effects.extend(core_log_level.map(ApplicationEffect::CoreLogLevel));
        effects.extend(core_log_storage.map(ApplicationEffect::CoreLogStorage));
        effects.extend(transparent_proxy.map(ApplicationEffect::TransparentProxy));
        effects.extend(auto_launch.map(ApplicationEffect::AutoLaunch));
        effects.extend(system_proxy.map(ApplicationEffect::SystemProxy));
        effects.extend(proxy_guard.map(ApplicationEffect::ProxyGuard));
        effects.extend(hotkeys.map(ApplicationEffect::Hotkeys));
        effects.extend(widget_logo.map(ApplicationEffect::WidgetLogo));
        effects.extend(widget.map(ApplicationEffect::Widget));
        // The menu is rendered with the locale, so a locale change is a menu
        // change. A full refresh rebuilds the menu and refreshes the parts on
        // its way out, so it subsumes a part refresh.
        let refresh = match (locale.is_some() || tray_menu.is_some(), tray_part.is_some()) {
            (true, _) => Some(TrayRefresh::Full),
            (false, true) => Some(TrayRefresh::Part),
            (false, false) => None,
        };
        effects.extend(refresh.map(|refresh| ApplicationEffect::Tray(refresh, tray)));

        Self { effects }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_config::{
        application::{
            ClashCore, I18nLanguage, LoggingLevel, NetworkStatisticWidgetConfig, NyanpasuAppConfig,
            ProxiesSelectorMode, StatisticWidgetVariant, TrayMenuMode,
        },
        clash::config::{
            ClashConfig,
            overrides::{ClashGuardOverridesPatch, Mode},
        },
        runtime::executor::ResolvedPortBindings,
    };

    fn theme() -> ThemeDesired {
        ThemeDesired {
            mode: ThemeMode::System,
            color: None,
            variant: ThemeVariant::default(),
            contrast_level: 0.0,
            spec_version: ThemeSpecVersion::default(),
        }
    }

    fn inputs() -> ApplicationEffectInputs {
        ApplicationEffectInputs {
            app: ApplicationEffectFields {
                enable_system_proxy: false,
                enable_service_mode: false,
                system_proxy_bypass: "localhost".to_owned(),
                enable_proxy_guard: false,
                proxy_guard_interval: 30,
                pac_url: None,
                enable_auto_launch: false,
                hotkeys: vec!["open_or_close_dashboard,Ctrl+Q".to_owned()],
                language: I18nLanguage::English,
                app_log_level: LoggingLevel::Info,
                max_log_files: 7,
                max_log_file_size: 10,
                core_logs: CoreLogSettings::default(),
                tray_selector_mode: ProxiesSelectorMode::Normal,
                tray_menu_mode: TrayMenuMode::Native,
                tray_menu_close: WindowCloseBehavior::Destroy,
                tray_left_click_action: TrayLeftClickAction::OpenApp,
                tray_normal_icon_tone: TrayNormalIconTone::Auto,
                enable_tray_text: false,
                enable_tray_traffic: false,
                network_statistic_widget: NetworkStatisticWidgetConfig::Disabled,
                network_statistic_widget_style: StatisticWidgetStyle::default(),
                network_statistic_widget_logo: NetworkStatisticWidgetLogo::default(),
                theme: theme(),
                core: ClashCore::Mihomo,
            },
            clash: ClashEffectFields {
                transparent_proxy: nyanpasu_config::clash::config::TransparentProxyConfig::default(
                ),
                mode: Mode::Rule,
                enable_tun_mode: false,
                log_level: LogLevel::Info,
            },
            ports: Some(ResolvedPortBindings {
                mixed_port: 7890,
                ..ResolvedPortBindings::default()
            }),
            icon_revision: 0,
        }
    }

    fn kinds(plan: &ApplicationEffectPlan) -> Vec<EffectKind> {
        plan.effects().iter().map(ApplicationEffect::kind).collect()
    }

    /// A tray effect always carries the whole view of the snapshot it was
    /// planned from.
    fn tray(refresh: TrayRefresh, inputs: &ApplicationEffectInputs) -> ApplicationEffect {
        ApplicationEffect::Tray(refresh, inputs.tray_view())
    }

    #[test]
    fn empty_diff_produces_no_effects() {
        let plan = ApplicationEffectPlan::diff(&inputs(), &inputs());
        assert!(plan.is_empty(), "unchanged inputs must plan nothing");
        assert!(plan.effects().is_empty());
    }

    #[test]
    fn system_proxy_toggle_produces_system_proxy_effect() {
        let before = inputs();
        let mut after = inputs();
        after.app.enable_system_proxy = true;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(
            plan.effects()[0],
            ApplicationEffect::SystemProxy(SystemProxyDesired {
                enabled: true,
                bypass: "localhost".to_owned(),
                port: Some(7890),
                pac_url: None,
            })
        );
    }

    #[test]
    fn bypass_change_produces_system_proxy_effect() {
        let before = inputs();
        let mut after = inputs();
        after.app.system_proxy_bypass = "127.0.0.1,<local>".to_owned();

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(kinds(&plan), vec![EffectKind::SystemProxy]);
    }

    #[test]
    fn port_change_alone_produces_system_proxy_effect() {
        let before = inputs();
        let mut after = inputs();
        after.ports = Some(ResolvedPortBindings {
            mixed_port: 7891,
            ..ResolvedPortBindings::default()
        });

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(
            plan.effects()[0],
            ApplicationEffect::SystemProxy(SystemProxyDesired {
                enabled: false,
                bypass: "localhost".to_owned(),
                port: Some(7891),
                pac_url: None,
            })
        );
    }

    #[test]
    fn pac_url_change_produces_system_proxy_effect() {
        let pac = url::Url::parse("http://127.0.0.1:11233/commands/pac").unwrap();
        let before = inputs();
        let mut after = inputs();
        after.app.pac_url = Some(pac.clone());

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(
            plan.effects()[0],
            ApplicationEffect::SystemProxy(SystemProxyDesired {
                enabled: false,
                bypass: "localhost".to_owned(),
                port: Some(7890),
                pac_url: Some(pac),
            })
        );
    }

    #[test]
    fn pac_url_removal_produces_system_proxy_effect() {
        let pac = url::Url::parse("http://127.0.0.1:11233/commands/pac").unwrap();
        let mut before = inputs();
        before.app.pac_url = Some(pac);
        let after = inputs();

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(kinds(&plan), vec![EffectKind::SystemProxy]);
        assert_eq!(
            plan.effects()[0],
            ApplicationEffect::SystemProxy(SystemProxyDesired {
                enabled: false,
                bypass: "localhost".to_owned(),
                port: Some(7890),
                pac_url: None,
            })
        );
    }

    #[test]
    fn guard_interval_change_produces_only_proxy_guard() {
        let before = inputs();
        let mut after = inputs();
        after.app.proxy_guard_interval = 60;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(kinds(&plan), vec![EffectKind::ProxyGuard]);
        assert_eq!(
            plan.effects()[0],
            ApplicationEffect::ProxyGuard(ProxyGuardDesired {
                enabled: false,
                interval: Duration::from_secs(60),
            })
        );
    }

    #[test]
    fn language_change_produces_locale_and_full_tray() {
        let before = inputs();
        let mut after = inputs();
        after.app.language = I18nLanguage::SimplifiedChinese;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(kinds(&plan), vec![EffectKind::Locale, EffectKind::Tray]);
        assert_eq!(
            plan.effects()[0],
            ApplicationEffect::Locale(I18nLanguage::SimplifiedChinese)
        );
        assert_eq!(plan.effects()[1], tray(TrayRefresh::Full, &after));
    }

    #[test]
    fn system_proxy_change_alone_produces_part_tray() {
        let before = inputs();
        let mut after = inputs();
        after.app.enable_system_proxy = true;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(
            kinds(&plan),
            vec![EffectKind::SystemProxy, EffectKind::Tray]
        );
        assert_eq!(plan.effects()[1], tray(TrayRefresh::Part, &after));
    }

    #[test]
    fn transparent_capture_and_service_changes_refresh_tray_state() {
        let before = inputs();
        let mut after = inputs();
        after.clash.transparent_proxy.mode =
            nyanpasu_config::clash::config::TransparentProxyMode::Tproxy;
        after.app.enable_service_mode = true;
        let plan = ApplicationEffectPlan::diff(&before, &after);
        assert!(plan.effects().contains(&tray(TrayRefresh::Part, &after)));
        assert!(after.tray_view().part.transparent_proxy);
        assert!(after.tray_view().part.service_mode);
    }

    #[test]
    fn language_and_system_proxy_change_produces_full_tray_only() {
        let before = inputs();
        let mut after = inputs();
        after.app.language = I18nLanguage::Korean;
        after.app.enable_system_proxy = true;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        let trays: Vec<_> = plan
            .effects()
            .iter()
            .filter(|effect| effect.kind() == EffectKind::Tray)
            .collect();
        assert_eq!(trays, vec![&tray(TrayRefresh::Full, &after)]);
    }

    #[test]
    fn log_level_change_produces_logger_effect() {
        let before = inputs();
        let mut after = inputs();
        after.app.app_log_level = LoggingLevel::Debug;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(kinds(&plan), vec![EffectKind::Logger]);
        assert_eq!(
            plan.effects()[0],
            ApplicationEffect::Logger(LoggerDesired {
                level: LoggingLevel::Debug,
                max_files: 7,
                max_file_size: 10,
            })
        );
    }

    #[test]
    fn core_log_level_change_produces_only_its_effect() {
        let before = inputs();
        let mut after = inputs();
        after.clash.log_level = LogLevel::Silent;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(
            plan.effects(),
            [ApplicationEffect::CoreLogLevel(LogLevel::Silent)]
        );
    }

    #[test]
    fn core_log_storage_change_produces_only_its_effect() {
        let before = inputs();
        let mut after = inputs();
        after.app.core_logs.compression = nyanpasu_config::application::CoreLogCompression::None;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(
            plan.effects(),
            [ApplicationEffect::CoreLogStorage(after.app.core_logs)]
        );
    }

    #[test]
    fn widget_change_produces_widget_effect() {
        let before = inputs();
        let mut after = inputs();
        after.app.network_statistic_widget =
            NetworkStatisticWidgetConfig::Enabled(StatisticWidgetVariant::Small);

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(
            plan.effects(),
            [ApplicationEffect::Widget(WidgetDesired::Enabled(
                WidgetView {
                    variant: StatisticWidgetVariant::Small,
                    style: StatisticWidgetStyle::Numbers,
                    theme: theme(),
                    language: I18nLanguage::English,
                    mode: Mode::Rule,
                    system_proxy: false,
                    tun: false,
                }
            ))]
        );
    }

    /// What a shown widget displays reaches it; a widget that is off is left
    /// alone.
    #[test]
    fn only_a_shown_widget_follows_the_state_and_the_looks() {
        let changes: [fn(&mut ApplicationEffectInputs); 6] = [
            |inputs| inputs.app.network_statistic_widget_style = StatisticWidgetStyle::Curve,
            |inputs| inputs.app.theme.mode = ThemeMode::Dark,
            |inputs| inputs.app.language = I18nLanguage::Russian,
            |inputs| inputs.app.enable_system_proxy = true,
            |inputs| inputs.clash.enable_tun_mode = true,
            |inputs| inputs.clash.mode = Mode::Global,
        ];
        for (index, change) in changes.into_iter().enumerate() {
            for (config, follows) in [
                (NetworkStatisticWidgetConfig::Disabled, false),
                (
                    NetworkStatisticWidgetConfig::Enabled(StatisticWidgetVariant::Large),
                    true,
                ),
            ] {
                let mut before = inputs();
                before.app.network_statistic_widget = config;
                let mut after = before.clone();
                change(&mut after);

                let plan = ApplicationEffectPlan::diff(&before, &after);

                assert_eq!(
                    kinds(&plan).contains(&EffectKind::Widget),
                    follows,
                    "change {index} with {config:?}"
                );
            }
        }
    }

    #[test]
    fn a_fixed_widget_logo_ignores_the_proxy_state() {
        let before = inputs();
        let mut after = inputs();
        after.clash.enable_tun_mode = true;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert!(!kinds(&plan).contains(&EffectKind::WidgetLogo));
    }

    #[test]
    fn a_widget_logo_following_the_state_prefers_tun_like_the_tray() {
        let mut before = inputs();
        before.app.network_statistic_widget_logo = NetworkStatisticWidgetLogo {
            follow_state: true,
            source: NetworkStatisticWidgetLogoSource::Widget,
        };
        let mut after = before.clone();
        after.app.enable_system_proxy = true;
        after.clash.enable_tun_mode = true;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert!(
            plan.effects()
                .contains(&ApplicationEffect::WidgetLogo(WidgetLogoDesired {
                    source: NetworkStatisticWidgetLogoSource::Widget,
                    state: WidgetLogoState::Tun,
                    icon_revision: 0,
                }))
        );

        before = after.clone();
        after.clash.enable_tun_mode = false;
        let plan = ApplicationEffectPlan::diff(&before, &after);
        assert!(
            plan.effects()
                .contains(&ApplicationEffect::WidgetLogo(WidgetLogoDesired {
                    source: NetworkStatisticWidgetLogoSource::Widget,
                    state: WidgetLogoState::SystemProxy,
                    icon_revision: 0,
                }))
        );
    }

    #[test]
    fn an_icon_change_resolves_the_widget_logo_again() {
        let before = inputs();
        let mut after = inputs();
        after.icon_revision += 1;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(
            plan.effects(),
            [ApplicationEffect::WidgetLogo(WidgetLogoDesired {
                source: NetworkStatisticWidgetLogoSource::Tray,
                state: WidgetLogoState::Normal,
                icon_revision: 1,
            })]
        );
    }

    #[test]
    fn hotkeys_change_produces_hotkeys_effect() {
        let before = inputs();
        let mut after = inputs();
        after.app.hotkeys = vec!["clash_mode_rule,Ctrl+R".to_owned()];

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(
            plan.effects(),
            [ApplicationEffect::Hotkeys(vec![
                "clash_mode_rule,Ctrl+R".to_owned()
            ])]
        );
    }

    #[test]
    fn effects_are_sorted_by_kind() {
        let before = inputs();
        let mut after = inputs();
        after.app.language = I18nLanguage::Russian;
        after.app.app_log_level = LoggingLevel::Trace;
        after.app.enable_auto_launch = true;
        after.app.enable_system_proxy = true;
        after.app.enable_proxy_guard = true;
        after.app.hotkeys = vec!["clash_mode_global,Ctrl+G".to_owned()];
        after.app.network_statistic_widget =
            NetworkStatisticWidgetConfig::Enabled(StatisticWidgetVariant::Large);

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(
            kinds(&plan),
            vec![
                EffectKind::Locale,
                EffectKind::Logger,
                EffectKind::AutoLaunch,
                EffectKind::SystemProxy,
                EffectKind::ProxyGuard,
                EffectKind::Hotkeys,
                EffectKind::Widget,
                EffectKind::Tray,
            ]
        );
        assert!(
            kinds(&plan).is_sorted(),
            "plan order must follow EffectKind"
        );
    }

    #[test]
    fn full_plan_contains_every_kind_with_full_tray() {
        let inputs = inputs();
        let plan = ApplicationEffectPlan::full(&inputs);

        assert_eq!(
            kinds(&plan),
            vec![
                EffectKind::Locale,
                EffectKind::Logger,
                EffectKind::CoreLogLevel,
                EffectKind::CoreLogStorage,
                EffectKind::TransparentProxy,
                EffectKind::AutoLaunch,
                EffectKind::SystemProxy,
                EffectKind::ProxyGuard,
                EffectKind::Hotkeys,
                EffectKind::WidgetLogo,
                EffectKind::Widget,
                EffectKind::Tray,
            ]
        );
        assert_eq!(
            plan.effects().last(),
            Some(&tray(TrayRefresh::Full, &inputs))
        );
    }

    /// A group holds several fields, and dropping one from its desired struct
    /// still compiles while silently disarming the effect. One case per field
    /// that no other test moves on its own.
    #[test]
    fn every_group_field_triggers_its_effect_on_its_own() {
        fn assert_case(
            label: &str,
            mutate: impl FnOnce(&mut ApplicationEffectInputs),
            expected: impl FnOnce(&ApplicationEffectInputs) -> Vec<ApplicationEffect>,
        ) {
            let before = inputs();
            let mut after = inputs();
            mutate(&mut after);

            let plan = ApplicationEffectPlan::diff(&before, &after);

            assert_eq!(
                plan.effects(),
                expected(&after),
                "{label} alone must plan exactly its own effect"
            );
        }

        assert_case(
            "max_log_files",
            |after| after.app.max_log_files = 14,
            |_| {
                vec![ApplicationEffect::Logger(LoggerDesired {
                    level: LoggingLevel::Info,
                    max_files: 14,
                    max_file_size: 10,
                })]
            },
        );
        assert_case(
            "max_log_file_size",
            |after| after.app.max_log_file_size = 20,
            |_| {
                vec![ApplicationEffect::Logger(LoggerDesired {
                    level: LoggingLevel::Info,
                    max_files: 7,
                    max_file_size: 20,
                })]
            },
        );
        assert_case(
            "tray_selector_mode",
            |after| after.app.tray_selector_mode = ProxiesSelectorMode::Submenu,
            |after| vec![tray(TrayRefresh::Full, after)],
        );
        assert_case(
            "core",
            |after| after.app.core = ClashCore::ClashRs,
            |after| vec![tray(TrayRefresh::Full, after)],
        );
        assert_case(
            "mode",
            |after| after.clash.mode = Mode::Global,
            |after| vec![tray(TrayRefresh::Part, after)],
        );
        assert_case(
            "enable_tray_text",
            |after| after.app.enable_tray_text = true,
            |after| vec![tray(TrayRefresh::Part, after)],
        );
        assert_case(
            "enable_tray_traffic",
            |after| after.app.enable_tray_traffic = true,
            |after| vec![tray(TrayRefresh::Part, after)],
        );
        assert_case(
            "tray_left_click_action",
            |after| after.app.tray_left_click_action = TrayLeftClickAction::OpenMenu,
            |after| vec![tray(TrayRefresh::Part, after)],
        );
        assert_case(
            "tray_normal_icon_tone",
            |after| after.app.tray_normal_icon_tone = TrayNormalIconTone::Black,
            |after| vec![tray(TrayRefresh::Part, after)],
        );
        assert_case(
            "enable_proxy_guard",
            |after| after.app.enable_proxy_guard = true,
            |_| {
                vec![ApplicationEffect::ProxyGuard(ProxyGuardDesired {
                    enabled: true,
                    interval: Duration::from_secs(30),
                })]
            },
        );
        assert_case(
            "enable_auto_launch",
            |after| after.app.enable_auto_launch = true,
            |_| vec![ApplicationEffect::AutoLaunch(true)],
        );
    }

    #[test]
    fn unchanged_inputs_have_empty_changes() {
        use struct_patch::Status;

        assert!(
            inputs()
                .desired()
                .into_patch_by_diff(inputs().desired())
                .is_empty(),
            "no group may report a change for identical snapshots"
        );
    }

    #[test]
    fn keeping_the_menu_process_matters_only_to_the_slint_menu() {
        let kept = |menu_mode| {
            let mut before = inputs();
            before.app.tray_menu_mode = menu_mode;
            let mut after = before.clone();
            after.app.tray_menu_close = WindowCloseBehavior::Hide;
            assert!(!before.tray_view().menu.keeps_process);
            (
                after.tray_view().menu.keeps_process,
                kinds(&ApplicationEffectPlan::diff(&before, &after)),
            )
        };

        assert_eq!(kept(TrayMenuMode::Slint), (true, vec![EffectKind::Tray]));
        assert_eq!(kept(TrayMenuMode::Webview), (false, Vec::new()));
        assert_eq!(kept(TrayMenuMode::Native), (false, Vec::new()));
    }

    #[test]
    fn tray_menu_mode_change_produces_full_tray_only() {
        let before = inputs();
        let mut after = inputs();
        after.app.tray_menu_mode = TrayMenuMode::Webview;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(kinds(&plan), vec![EffectKind::Tray]);
        assert_eq!(plan.effects()[0], tray(TrayRefresh::Full, &after));
    }

    #[test]
    fn tun_toggle_alone_produces_part_tray() {
        let before = inputs();
        let mut after = inputs();
        after.clash.enable_tun_mode = true;

        let plan = ApplicationEffectPlan::diff(&before, &after);

        assert_eq!(kinds(&plan), vec![EffectKind::Tray]);
        assert_eq!(plan.effects()[0], tray(TrayRefresh::Part, &after));
    }

    #[test]
    fn service_mode_refreshes_the_tray_and_core_rebuilds_it() {
        let app = NyanpasuAppConfig::default();
        let clash = ClashConfig::default();
        let before = ApplicationEffectInputs::project(&app, &clash, None);

        let host_switched = NyanpasuAppConfig {
            enable_service_mode: !app.enable_service_mode,
            ..app.clone()
        };
        let after = ApplicationEffectInputs::project(&host_switched, &clash, None);
        assert_eq!(
            ApplicationEffectPlan::diff(&before, &after).effects(),
            [tray(TrayRefresh::Part, &after)]
        );

        // The core reaches the effects only through the tray menu it shapes.
        let core_switched = NyanpasuAppConfig {
            core: match app.core {
                ClashCore::Mihomo => ClashCore::ClashRs,
                _ => ClashCore::Mihomo,
            },
            ..app.clone()
        };
        let after = ApplicationEffectInputs::project(&core_switched, &clash, None);
        assert_eq!(
            ApplicationEffectPlan::diff(&before, &after).effects(),
            [tray(TrayRefresh::Full, &after)]
        );
    }

    #[test]
    fn the_tray_view_reads_core_and_mode_from_the_typed_configs() {
        let app = NyanpasuAppConfig {
            core: ClashCore::ClashRs,
            tray_menu_mode: TrayMenuMode::Webview,
            tray_selector_mode: ProxiesSelectorMode::Submenu,
            enable_system_proxy: true,
            enable_tray_text: true,
            enable_tray_traffic: false,
            tray_left_click_action: TrayLeftClickAction::OpenMenu,
            tray_normal_icon_tone: TrayNormalIconTone::White,
            ..NyanpasuAppConfig::default()
        };
        let mut clash = ClashConfig {
            enable_tun_mode: true,
            ..ClashConfig::default()
        };
        clash.overrides.apply(ClashGuardOverridesPatch {
            mode: Some(Mode::Global),
            ..ClashGuardOverridesPatch::default()
        });

        let view = ApplicationEffectInputs::project(&app, &clash, None).tray_view();

        assert_eq!(
            view,
            TrayView {
                menu: TrayMenuDesired {
                    menu_mode: TrayMenuMode::Webview,
                    keeps_process: false,
                    selector_mode: ProxiesSelectorMode::Submenu,
                    core: ClashCore::ClashRs,
                },
                part: TrayPartDesired {
                    mode: Mode::Global,
                    system_proxy: true,
                    tun: true,
                    transparent_proxy: false,
                    service_mode: app.enable_service_mode,
                    text: true,
                    traffic: false,
                    left_click_action: TrayLeftClickAction::OpenMenu,
                    normal_icon_tone: TrayNormalIconTone::White,
                },
            }
        );
    }
}

/// Named owner inputs matter even when a user saves the same failed value.
pub(crate) fn requested_owners(
    patch: &nyanpasu_config::application::NyanpasuAppConfigPatch,
) -> Vec<EffectKind> {
    let mut kinds = Vec::new();
    if patch.enable_system_proxy.is_some()
        || patch.system_proxy_bypass.is_some()
        || patch.pac_url.is_some()
    {
        kinds.push(EffectKind::SystemProxy);
    }
    if patch.enable_proxy_guard.is_some() || patch.proxy_guard_interval.is_some() {
        kinds.push(EffectKind::ProxyGuard);
    }
    if patch.hotkeys.is_some() {
        kinds.push(EffectKind::Hotkeys);
    }
    if patch.enable_auto_launch.is_some() {
        kinds.push(EffectKind::AutoLaunch);
    }
    if patch.language.is_some() {
        kinds.push(EffectKind::Locale);
    }
    if patch.app_log_level.is_some()
        || patch.max_log_files.is_some()
        || patch.max_log_file_size.is_some()
    {
        kinds.push(EffectKind::Logger);
    }
    if patch.core_logs.is_some() {
        kinds.push(EffectKind::CoreLogStorage);
    }
    if patch.network_statistic_widget.is_some() || patch.network_statistic_widget_style.is_some() {
        kinds.push(EffectKind::Widget);
    }
    if patch.network_statistic_widget_logo.is_some() {
        kinds.push(EffectKind::WidgetLogo);
    }
    if patch.language.is_some()
        || patch.tray_menu_mode.is_some()
        || patch.window_close.global.is_some()
        || patch.window_close.tray_menu.is_some()
        || patch.tray_selector_mode.is_some()
        || patch.enable_tray_text.is_some()
        || patch.enable_tray_traffic.is_some()
        || patch.tray_left_click_action.is_some()
        || patch.tray_normal_icon_tone.is_some()
        || patch.enable_system_proxy.is_some()
        || patch.enable_service_mode.is_some()
    {
        kinds.push(EffectKind::Tray);
    }
    kinds
}
