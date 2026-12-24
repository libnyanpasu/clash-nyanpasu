//! Where menu windows go, in physical desktop pixels.

use serde::{Deserialize, Serialize};

/// A point on the desktop.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Point {
    pub x: i32,
    pub y: i32,
}

/// The size of a window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Size {
    pub width: i32,
    pub height: i32,
}

/// An area of the desktop, such as a window or a monitor's work area.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl Rect {
    pub fn right(self) -> i32 {
        self.x + self.width
    }

    pub fn bottom(self) -> i32 {
        self.y + self.height
    }

    pub fn contains(self, point: Point) -> bool {
        (self.x..self.right()).contains(&point.x) && (self.y..self.bottom()).contains(&point.y)
    }

    /// This area without a border of `margin` on each side.
    pub fn inset(self, margin: i32) -> Self {
        Self {
            x: self.x + margin,
            y: self.y + margin,
            width: self.width - 2 * margin,
            height: self.height - 2 * margin,
        }
    }

    fn at(origin: Point, size: Size) -> Self {
        Self {
            x: origin.x,
            y: origin.y,
            width: size.width,
            height: size.height,
        }
    }
}

/// Places a menu at the pointer: right of and below it, or on the other side
/// of it where `bounds` leaves no room. The tray's web menu uses the same rule.
pub fn at_pointer(pointer: Point, size: Size, bounds: Rect) -> Rect {
    let axis = |pointer: i32, length: i32, start: i32, end: i32| {
        let position = if pointer + length > end {
            pointer - length
        } else {
            pointer
        };
        position.min(end - length).max(start)
    };
    Rect::at(
        Point {
            x: axis(pointer.x, size.width, bounds.x, bounds.right()),
            y: axis(pointer.y, size.height, bounds.y, bounds.bottom()),
        },
        size,
    )
}

/// Places a submenu beside `parent`, its top at `top`: on the right, on the
/// left where the right has no room, and moved up where the bottom has none.
pub fn beside(parent: Rect, top: i32, gap: i32, size: Size, bounds: Rect) -> Rect {
    let right = parent.right() + gap;
    let left = parent.x - gap - size.width;
    let x = if right + size.width <= bounds.right() {
        right
    } else if left >= bounds.x {
        left
    } else {
        // Neither side has room: overlap the parent rather than leave the
        // screen.
        (bounds.right() - size.width).max(bounds.x)
    };
    let y = top.min(bounds.bottom() - size.height).max(bounds.y);
    Rect::at(Point { x, y }, size)
}

/// Centers a toast at the bottom of `area`, `margin` above its edge.
pub fn at_bottom(size: Size, margin: i32, area: Rect) -> Rect {
    Rect::at(
        Point {
            x: area.x + (area.width - size.width) / 2,
            y: (area.bottom() - margin - size.height).max(area.y),
        },
        size,
    )
}

/// Whether a pointer moving from `from` to `to` heads for `target`, a submenu
/// beside it: `to` is inside the triangle between `from` and the submenu's
/// near edge.
pub fn heads_for(from: Point, to: Point, target: Rect) -> bool {
    let edge = if target.x >= from.x {
        target.x
    } else if target.right() <= from.x {
        target.right()
    } else {
        return false;
    };
    // The share of the way to the edge, as progress / distance.
    let distance = i64::from((edge - from.x).abs());
    let progress = i64::from(if edge >= from.x {
        to.x - from.x
    } else {
        from.x - to.x
    });
    if progress <= 0 || progress > distance {
        return false;
    }
    let offset = i64::from(to.y - from.y) * distance;
    offset >= i64::from(target.y - from.y) * progress
        && offset <= i64::from(target.bottom() - from.y) * progress
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Rect = Rect {
        x: 0,
        y: 0,
        width: 1000,
        height: 800,
    };
    const MENU: Size = Size {
        width: 200,
        height: 300,
    };

    #[test]
    fn a_menu_opens_away_from_the_edges_it_would_cross() {
        let origin = |x, y| {
            let rect = at_pointer(Point { x, y }, MENU, SCREEN.inset(8));
            (rect.x, rect.y)
        };
        assert_eq!(origin(100, 100), (100, 100));
        // A tray at the bottom right.
        assert_eq!(origin(900, 780), (700, 480));
        // On the taskbar itself, below the work area.
        assert_eq!(origin(900, 850), (700, 492));
        assert_eq!(origin(0, 0), (8, 8));
    }

    #[test]
    fn a_menu_taller_than_the_screen_starts_at_its_top() {
        let rect = at_pointer(
            Point { x: 10, y: 700 },
            Size {
                width: 200,
                height: 900,
            },
            SCREEN,
        );
        assert_eq!(rect.y, 0);
    }

    #[test]
    fn a_submenu_flips_left_and_moves_up_at_the_edges() {
        let parent = Rect {
            x: 100,
            y: 100,
            width: 200,
            height: 300,
        };
        let open = |parent, top| {
            let rect = beside(parent, top, 2, MENU, SCREEN);
            (rect.x, rect.y)
        };
        assert_eq!(open(parent, 150), (302, 150));
        assert_eq!(open(Rect { x: 790, ..parent }, 150), (588, 150));
        assert_eq!(open(parent, 700), (302, 500));
        // On a monitor left of the primary one.
        let left = Rect { x: -1000, ..SCREEN };
        assert_eq!(
            beside(Rect { x: -900, ..parent }, 150, 2, MENU, left).x,
            -698
        );
    }

    #[test]
    fn a_submenu_without_room_on_either_side_stays_on_screen() {
        let parent = Rect {
            x: 100,
            y: 0,
            width: 250,
            height: 300,
        };
        let narrow = Rect {
            width: 400,
            ..SCREEN
        };
        assert_eq!(beside(parent, 0, 2, MENU, narrow).x, 200);
    }

    #[test]
    fn a_toast_is_centered_above_the_bottom_edge() {
        let size = Size {
            width: 200,
            height: 56,
        };
        let area = Rect {
            x: -1000,
            y: 40,
            width: 1000,
            height: 760,
        };
        let rect = at_bottom(size, 48, area);
        assert_eq!((rect.x, rect.y), (-600, 696));
    }

    #[test]
    fn a_pointer_heads_for_a_submenu_on_either_side() {
        let from = Point { x: 100, y: 100 };
        let right = Rect {
            x: 200,
            y: 80,
            width: 200,
            height: 300,
        };
        let heads = |x, y, target| heads_for(from, Point { x, y }, target);
        assert!(heads(120, 130, right), "down and to the right");
        assert!(!heads(102, 130, right), "almost straight down");
        assert!(!heads(100, 130, right), "straight down");
        assert!(!heads(90, 110, right), "away from it");
        let left = Rect { x: -200, ..right };
        assert!(heads(80, 130, left), "down and to the left");
        assert!(!heads(120, 130, left), "away from it");
    }
}
