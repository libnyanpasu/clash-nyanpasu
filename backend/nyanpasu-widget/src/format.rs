use slint::SharedString;

use crate::ui::Amount;

const UNITS: [&str; 7] = ["B", "kB", "MB", "GB", "TB", "PB", "EB"];
const SPEED_UNITS: [&str; 7] = ["B/s", "kB/s", "MB/s", "GB/s", "TB/s", "PB/s", "EB/s"];

/// `bytes` in decimal units.
pub(crate) fn total(bytes: u64) -> Amount {
    amount(bytes, &UNITS)
}

pub(crate) fn speed(bytes_per_second: u64) -> Amount {
    amount(bytes_per_second, &SPEED_UNITS)
}

/// Three significant digits, so a value is at most four characters wide and
/// does not flicker in digits nobody reads.
fn amount(bytes: u64, units: &[&str; 7]) -> Amount {
    let mut value = bytes as f64;
    let mut unit = 0;
    // From here on three digits round to 1000.
    while value >= 999.5 {
        value /= 1000.0;
        unit += 1;
    }
    let decimals = match value {
        _ if unit == 0 => 0,
        value if value < 9.995 => 2,
        value if value < 99.95 => 1,
        _ => 0,
    };
    Amount {
        value: SharedString::from(format!("{value:.decimals$}")),
        unit: units[unit].into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(amount: Amount) -> String {
        format!("{} {}", amount.value, amount.unit)
    }

    #[test]
    fn amounts_have_three_significant_digits() {
        for (bytes, expected) in [
            (0, "0 B"),
            (999, "999 B"),
            (1_000, "1.00 kB"),
            (12_345, "12.3 kB"),
            (345_678, "346 kB"),
            (123_456_789, "123 MB"),
        ] {
            assert_eq!(text(total(bytes)), expected);
        }
        assert_eq!(text(speed(12_300_000)), "12.3 MB/s");
    }

    /// Rounding never leaves a fourth digit behind.
    #[test]
    fn amounts_round_into_the_next_unit() {
        for (bytes, expected) in [
            (9_994, "9.99 kB"),
            (9_995, "10.0 kB"),
            (99_949, "99.9 kB"),
            (99_950, "100 kB"),
            (999_499, "999 kB"),
            (999_500, "1.00 MB"),
            (u64::MAX, "18.4 EB"),
        ] {
            assert_eq!(text(total(bytes)), expected);
        }
    }
}
