//! Wall-clock scheduling for application updates. Random samples and time come from the owner.

use std::{cmp::Ordering, time::Duration};

use jiff::Timestamp;
use nyanpasu_config::{application::ReleaseChannel, state::AppUpdateCheckState};
use nyanpasu_contracts::bundle_metadata::BundleMetadata;
use semver::Version;

use super::AppUpdateSettings;

pub(super) const HEARTBEAT: Duration = Duration::from_secs(600);
const MIN_CHECK_GAP: Duration = Duration::from_secs(600);
const RESUME_THRESHOLD: Duration = Duration::from_secs(300);

/// Apply the same channel and build ordering to live manifests and saved hints.
#[must_use]
pub fn is_newer_release(
    channel: ReleaseChannel,
    local: &Version,
    remote: &Version,
    build_time: Timestamp,
    published_at_nanos: Option<i128>,
) -> bool {
    if channel == ReleaseChannel::Stable && !remote.pre.is_empty() {
        return false;
    }
    match local.cmp_precedence(remote) {
        Ordering::Less => true,
        Ordering::Greater => false,
        Ordering::Equal => {
            channel == ReleaseChannel::Nightly
                && !local.build.is_empty()
                && !remote.build.is_empty()
                && local.build != remote.build
                && published_at_nanos.is_none_or(|date| date > build_time.as_nanosecond())
        }
    }
}

/// The feeds a check asks, in order, stopping at the first that offers a release. A nightly
/// build leaving Nightly still takes nightlies while the chosen channel has nothing for it.
pub fn update_feeds(
    installed: ReleaseChannel,
    channel: ReleaseChannel,
) -> impl Iterator<Item = ReleaseChannel> {
    let leaving = installed == ReleaseChannel::Nightly && channel != ReleaseChannel::Nightly;
    std::iter::once(channel).chain(leaving.then_some(ReleaseChannel::Nightly))
}

/// [`is_newer_release`] for one of the [`update_feeds`] of `channel`.
///
/// The extra nightly feed only offers builds of the installed version. Releasing that version
/// moves the nightly version on, so those builds are older than the release the user waits
/// for and can be upgraded to it.
#[must_use]
pub fn is_newer_in_feed(
    feed: ReleaseChannel,
    channel: ReleaseChannel,
    local: &Version,
    remote: &Version,
    build_time: Timestamp,
    published_at_nanos: Option<i128>,
) -> bool {
    let same_version =
        (local.major, local.minor, local.patch) == (remote.major, remote.minor, remote.patch);
    (feed == channel || same_version)
        && is_newer_release(feed, local, remote, build_time, published_at_nanos)
}

#[must_use]
pub(super) fn should_recheck_offer(
    saved: &AppUpdateCheckState,
    settings: &AppUpdateSettings,
    bundle: &BundleMetadata,
) -> bool {
    let Some(hint) = &saved.offer_hint else {
        return false;
    };
    if saved.checked_channel != Some(settings.channel) || hint.sources != settings.sources {
        return false;
    }
    let (Ok(local), Ok(remote), Ok(build_time), Ok(published_at)) = (
        bundle.app_version.parse(),
        hint.version.parse(),
        bundle.build_date.parse(),
        hint.published_at
            .as_deref()
            .map(str::parse::<Timestamp>)
            .transpose(),
    ) else {
        return false;
    };
    update_feeds(bundle.release_channel, settings.channel).any(|feed| {
        is_newer_in_feed(
            feed,
            settings.channel,
            &local,
            &remote,
            build_time,
            published_at.map(|date| date.as_nanosecond()),
        )
    })
}

fn interval(channel: ReleaseChannel) -> Duration {
    let hours = match channel {
        ReleaseChannel::Stable => 24,
        ReleaseChannel::Beta => 6,
        ReleaseChannel::Nightly => 4,
    };
    Duration::from_secs(hours * 3600)
}

fn jitter(base: Duration, sample: u32) -> Duration {
    let spread = base.as_secs() / 10;
    base - Duration::from_secs(spread)
        + Duration::from_secs((2 * spread * u64::from(sample)) / u64::from(u32::MAX))
}

#[must_use]
pub(super) fn startup_delay(sample: u32) -> Duration {
    Duration::from_secs(30 + u64::from(sample % 31))
}

#[must_use]
pub(super) fn next_check(
    now: Timestamp,
    channel: ReleaseChannel,
    last_success: Option<Timestamp>,
    switched: bool,
    sample: u32,
) -> Timestamp {
    let last = last_success.filter(|&last| last <= now);
    if switched {
        let debounce = now + Duration::from_secs(2);
        return last.map_or(debounce, |last| debounce.max(last + MIN_CHECK_GAP));
    }
    let earliest = now + startup_delay(sample);
    let period = interval(channel);
    match last {
        Some(last) if last + period > now => earliest.max(last + jitter(period, sample)),
        _ => earliest,
    }
}

#[must_use]
pub(super) fn retry_delay(channel: ReleaseChannel, failures: u8, sample: u32) -> Duration {
    let cap = interval(channel).min(Duration::from_secs(4 * 3600));
    let base = Duration::from_secs(900 << failures.saturating_sub(1).min(4));
    jitter(base, sample).min(cap)
}

#[must_use]
pub(super) fn resumed(wall_elapsed: Duration, elapsed: Duration, requested: Duration) -> bool {
    // On some platforms the monotonic clock also advances during suspend.
    wall_elapsed.saturating_sub(elapsed.min(requested)) > RESUME_THRESHOLD
}
