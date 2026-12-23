//! Wu's quantizer: cuts the RGB cube into boxes of low variance.
//!
//! The sums are `f64` like upstream's numbers; they outgrow 64-bit integers
//! once squared.

use crate::{Argb, math};

/// Histogram cells per channel: 32, after a leading zero row for the sums.
const SIDE: usize = 33;

#[derive(Clone, Copy, Default)]
struct Moment {
    weight: f64,
    red: f64,
    green: f64,
    blue: f64,
    squares: f64,
}

impl Moment {
    fn add(self, other: Self) -> Self {
        self.combine(other, 1.0)
    }

    fn subtract(self, other: Self) -> Self {
        self.combine(other, -1.0)
    }

    fn combine(self, other: Self, sign: f64) -> Self {
        Self {
            weight: self.weight + sign * other.weight,
            red: self.red + sign * other.red,
            green: self.green + sign * other.green,
            blue: self.blue + sign * other.blue,
            squares: self.squares + sign * other.squares,
        }
    }

    fn mean_square_sum(self) -> f64 {
        (self.red * self.red + self.green * self.green + self.blue * self.blue) / self.weight
    }
}

/// A box of cells: `low` excluded, `high` included, as red, green and blue.
#[derive(Clone, Copy, Default)]
struct Cube {
    low: [usize; 3],
    high: [usize; 3],
}

impl Cube {
    fn volume(self) -> usize {
        (0..3)
            .map(|axis| self.high[axis] - self.low[axis])
            .product()
    }
}

fn index(cell: [usize; 3]) -> usize {
    cell[0] * SIDE * SIDE + cell[1] * SIDE + cell[2]
}

/// Cumulative sums over the color histogram.
struct Moments(Vec<Moment>);

impl Moments {
    fn new(pixels: &[Argb]) -> Self {
        let mut cells = vec![Moment::default(); SIDE * SIDE * SIDE];
        for pixel in pixels.iter().filter(|pixel| pixel.alpha() == 0xff) {
            let channels = [pixel.red(), pixel.green(), pixel.blue()];
            let [red, green, blue] = channels.map(f64::from);
            let cell = &mut cells[index(channels.map(|channel| usize::from(channel >> 3) + 1))];
            *cell = cell.add(Moment {
                weight: 1.0,
                red,
                green,
                blue,
                squares: red * red + green * green + blue * blue,
            });
        }

        for red in 1..SIDE {
            let mut area = [Moment::default(); SIDE];
            for green in 1..SIDE {
                let mut line = Moment::default();
                for (blue, plane) in area.iter_mut().enumerate().skip(1) {
                    let here = index([red, green, blue]);
                    line = line.add(cells[here]);
                    *plane = plane.add(line);
                    cells[here] = cells[index([red - 1, green, blue])].add(*plane);
                }
            }
        }
        Self(cells)
    }

    /// The sum over the face of `cube` at `position` along `axis`.
    fn face(&self, cube: Cube, axis: usize, position: usize) -> Moment {
        let [first, second] = match axis {
            0 => [1, 2],
            1 => [0, 2],
            _ => [0, 1],
        };
        let at = |a: usize, b: usize| {
            let mut cell = [position; 3];
            cell[first] = a;
            cell[second] = b;
            self.0[index(cell)]
        };
        at(cube.high[first], cube.high[second])
            .subtract(at(cube.high[first], cube.low[second]))
            .subtract(at(cube.low[first], cube.high[second]))
            .add(at(cube.low[first], cube.low[second]))
    }

    fn sum(&self, cube: Cube) -> Moment {
        self.face(cube, 0, cube.high[0])
            .subtract(self.face(cube, 0, cube.low[0]))
    }

    fn variance(&self, cube: Cube) -> f64 {
        if cube.volume() <= 1 {
            return 0.0;
        }
        let sum = self.sum(cube);
        sum.squares - sum.mean_square_sum()
    }

    /// The best place to cut `cube` across `axis`, and how good it is.
    fn maximize(&self, cube: Cube, axis: usize, whole: Moment) -> (Option<usize>, f64) {
        let bottom = self.face(cube, axis, cube.low[axis]);
        let mut best = (None, 0.0);
        for position in cube.low[axis] + 1..cube.high[axis] {
            let half = self.face(cube, axis, position).subtract(bottom);
            let rest = whole.subtract(half);
            if half.weight == 0.0 || rest.weight == 0.0 {
                continue;
            }
            let score = half.mean_square_sum() + rest.mean_square_sum();
            if score > best.1 {
                best = (Some(position), score);
            }
        }
        best
    }

    /// Splits `cube` in two along its best axis, leaving the upper part in the
    /// returned box.
    fn cut(&self, cube: &mut Cube) -> Option<Cube> {
        let whole = self.sum(*cube);
        let [red, green, blue] = [0, 1, 2].map(|axis| self.maximize(*cube, axis, whole));
        let (axis, position) = if red.1 >= green.1 && red.1 >= blue.1 {
            (0, red.0)
        } else if green.1 >= red.1 && green.1 >= blue.1 {
            (1, green.0)
        } else {
            (2, blue.0)
        };
        let position = position?;
        let mut upper = *cube;
        cube.high[axis] = position;
        upper.low[axis] = position;
        Some(upper)
    }
}

pub(super) fn quantize(pixels: &[Argb], max_colors: usize) -> Vec<Argb> {
    // No more boxes than cells can come out.
    let max_colors = max_colors.min((SIDE - 1).pow(3));
    let moments = Moments::new(pixels);
    let mut cubes = vec![Cube::default(); max_colors];
    let mut variances = vec![0.0; max_colors];
    cubes[0].high = [SIDE - 1; 3];

    let mut count = 1;
    let mut next = 0;
    // A box that cannot be cut is retired, and its slot goes to the next cut.
    while count < max_colors {
        if let Some(upper) = moments.cut(&mut cubes[next]) {
            cubes[count] = upper;
            variances[next] = moments.variance(cubes[next]);
            variances[count] = moments.variance(upper);
            count += 1;
        } else {
            variances[next] = 0.0;
        }
        next = 0;
        let mut largest = variances[0];
        for (candidate, &variance) in variances.iter().enumerate().take(count).skip(1) {
            if variance > largest {
                largest = variance;
                next = candidate;
            }
        }
        if largest <= 0.0 {
            break;
        }
    }

    cubes[..count]
        .iter()
        .filter_map(|&cube| {
            let sum = moments.sum(cube);
            (sum.weight > 0.0).then(|| {
                let channel = |total: f64| math::round(total / sum.weight) as u8;
                Argb::from_rgb(channel(sum.red), channel(sum.green), channel(sum.blue))
            })
        })
        .collect()
}
