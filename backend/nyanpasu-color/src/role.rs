use crate::Argb;

macro_rules! color_roles {
    ($($role:ident => $field:ident),+ $(,)?) => {
        /// A color role of a Material scheme.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, strum::VariantArray)]
        pub enum Role {
            $($role),+
        }

        /// The color of every role for one mode.
        #[derive(Debug, Clone, Copy, PartialEq, Eq)]
        #[cfg_attr(
            feature = "serde",
            derive(serde::Serialize, serde::Deserialize),
            serde(rename_all = "camelCase")
        )]
        #[cfg_attr(feature = "specta", derive(specta::Type))]
        pub struct ColorScheme {
            $(pub $field: Argb),+
        }

        impl ColorScheme {
            /// Builds a scheme by asking for the color of each role.
            #[must_use]
            pub fn from_fn(mut color: impl FnMut(Role) -> Argb) -> Self {
                Self {
                    $($field: color(Role::$role)),+
                }
            }

            /// The color of `role`.
            #[must_use]
            pub fn get(&self, role: Role) -> Argb {
                match role {
                    $(Role::$role => self.$field),+
                }
            }
        }
    };
}

color_roles! {
    Primary => primary,
    OnPrimary => on_primary,
    PrimaryContainer => primary_container,
    OnPrimaryContainer => on_primary_container,
    Secondary => secondary,
    OnSecondary => on_secondary,
    SecondaryContainer => secondary_container,
    OnSecondaryContainer => on_secondary_container,
    Tertiary => tertiary,
    OnTertiary => on_tertiary,
    TertiaryContainer => tertiary_container,
    OnTertiaryContainer => on_tertiary_container,
    Error => error,
    OnError => on_error,
    ErrorContainer => error_container,
    OnErrorContainer => on_error_container,
    Background => background,
    OnBackground => on_background,
    Surface => surface,
    OnSurface => on_surface,
    SurfaceDim => surface_dim,
    SurfaceBright => surface_bright,
    SurfaceContainerLowest => surface_container_lowest,
    SurfaceContainerLow => surface_container_low,
    SurfaceContainer => surface_container,
    SurfaceContainerHigh => surface_container_high,
    SurfaceContainerHighest => surface_container_highest,
    SurfaceVariant => surface_variant,
    OnSurfaceVariant => on_surface_variant,
    SurfaceTint => surface_tint,
    Outline => outline,
    OutlineVariant => outline_variant,
    Shadow => shadow,
    Scrim => scrim,
    InverseSurface => inverse_surface,
    InverseOnSurface => inverse_on_surface,
    InversePrimary => inverse_primary,
    PrimaryFixed => primary_fixed,
    PrimaryFixedDim => primary_fixed_dim,
    OnPrimaryFixed => on_primary_fixed,
    OnPrimaryFixedVariant => on_primary_fixed_variant,
    SecondaryFixed => secondary_fixed,
    SecondaryFixedDim => secondary_fixed_dim,
    OnSecondaryFixed => on_secondary_fixed,
    OnSecondaryFixedVariant => on_secondary_fixed_variant,
    TertiaryFixed => tertiary_fixed,
    TertiaryFixedDim => tertiary_fixed_dim,
    OnTertiaryFixed => on_tertiary_fixed,
    OnTertiaryFixedVariant => on_tertiary_fixed_variant,
}
