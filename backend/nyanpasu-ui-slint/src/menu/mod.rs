//! Cascading menus in the way of a system menu: every level is a window of its
//! own, submenus open beside their row, and the pointer and the keyboard drive
//! all of them together.

mod cascade;
mod model;
#[cfg(all(test, feature = "testing"))]
mod render_tests;
mod session;
mod window;

pub use model::{
    ChoiceDetail, DetailTone, EntryId, MenuIcon, MenuItem, MenuPage, Segment, Tile, TileAccent,
};
pub use session::MenuAnchor;
pub use window::{Menu, MenuEvent};
