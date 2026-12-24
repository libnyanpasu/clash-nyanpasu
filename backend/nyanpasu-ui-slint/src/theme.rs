use nyanpasu_color::{Argb, ColorScheme, Mode};
use nyanpasu_theme::{Appearance, generate};
use slint::Color;

/// Declares [`ThemeTokens`] with the scheme role each token takes, and
/// [`apply_theme!`]'s copy of it into a component's own `Tokens`.
macro_rules! theme_tokens {
    ($($token:ident: $role:ident),+ $(,)?) => {
        /// The colors of the `Tokens` struct in `ui/theme.slint`, apart from
        /// the ones that differ by mode.
        #[derive(Debug, Clone, Copy, PartialEq)]
        pub struct ThemeTokens {
            /// The surface of the statistic widget: like a card on the
            /// desktop, the lightest container in light mode.
            pub card: Color,
            $(pub $token: Color),+
        }

        impl ThemeTokens {
            fn new(scheme: &ColorScheme, mode: Mode) -> Self {
                Self {
                    card: color(match mode {
                        Mode::Light => scheme.surface_container_lowest,
                        Mode::Dark => scheme.surface_container,
                    }),
                    $($token: color(scheme.$role)),+
                }
            }
        }
    };
}

theme_tokens! {
    surface: surface_container_high,
    surface_low: surface_container_low,
    surface_highest: surface_container_highest,
    on_surface: on_surface,
    on_surface_variant: on_surface_variant,
    outline: outline,
    outline_variant: outline_variant,
    primary: primary,
    on_primary: on_primary,
    primary_container: primary_container,
    on_primary_container: on_primary_container,
    secondary_container: secondary_container,
    on_secondary_container: on_secondary_container,
    tertiary: tertiary,
    on_tertiary: on_tertiary,
    error: error,
    on_error: on_error,
    error_container: error_container,
    on_error_container: on_error_container,
    inverse_surface: inverse_surface,
    inverse_on_surface: inverse_on_surface,
}

/// The colors of both modes and the mode to show, ready for [`apply_theme!`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WindowTheme {
    pub mode: nyanpasu_theme::AppearanceMode,
    pub light: ThemeTokens,
    pub dark: ThemeTokens,
}

impl WindowTheme {
    /// Computes the colors for `appearance`.
    #[must_use]
    pub fn new(appearance: &Appearance) -> Self {
        let schemes = generate(&appearance.options).schemes;
        Self {
            mode: appearance.mode,
            light: ThemeTokens::new(&schemes.light, Mode::Light),
            dark: ThemeTokens::new(&schemes.dark, Mode::Dark),
        }
    }
}

impl Default for WindowTheme {
    /// The default colors, following the system's light or dark mode.
    fn default() -> Self {
        Self::new(&Appearance::default())
    }
}

fn color(Argb(argb): Argb) -> Color {
    Color::from_argb_encoded(argb)
}

/// Fills the `Theme` global of `$component` from a [`WindowTheme`]. `$ui` is
/// the module in scope that holds the component's generated types; the
/// component's `.slint` file re-exports `Theme`, `Tokens` and `ThemeMode`.
#[macro_export]
macro_rules! apply_theme {
    ($component:expr, $ui:ident, $theme:expr) => {{
        let theme: &$crate::WindowTheme = $theme;
        let tokens = |tokens: &$crate::ThemeTokens| $ui::Tokens {
            surface: tokens.surface,
            surface_low: tokens.surface_low,
            surface_highest: tokens.surface_highest,
            card: tokens.card,
            on_surface: tokens.on_surface,
            on_surface_variant: tokens.on_surface_variant,
            outline: tokens.outline,
            outline_variant: tokens.outline_variant,
            primary: tokens.primary,
            on_primary: tokens.on_primary,
            primary_container: tokens.primary_container,
            on_primary_container: tokens.on_primary_container,
            secondary_container: tokens.secondary_container,
            on_secondary_container: tokens.on_secondary_container,
            tertiary: tokens.tertiary,
            on_tertiary: tokens.on_tertiary,
            error: tokens.error,
            on_error: tokens.on_error,
            error_container: tokens.error_container,
            on_error_container: tokens.on_error_container,
            inverse_surface: tokens.inverse_surface,
            inverse_on_surface: tokens.inverse_on_surface,
        };
        let global = ::slint::ComponentHandle::global::<$ui::Theme>($component);
        global.set_light(tokens(&theme.light));
        global.set_dark(tokens(&theme.dark));
        global.set_mode(match theme.mode {
            $crate::AppearanceMode::System => $ui::ThemeMode::System,
            $crate::AppearanceMode::Light => $ui::ThemeMode::Light,
            $crate::AppearanceMode::Dark => $ui::ThemeMode::Dark,
        });
    }};
}
