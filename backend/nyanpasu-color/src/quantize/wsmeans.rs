//! Weighted square-means clustering in L*a*b*.

use std::collections::{HashMap, hash_map::Entry};

use super::random::Random;
use crate::{Argb, color_space};

const MAX_ITERATIONS: usize = 10;
const MIN_MOVEMENT: f64 = 3.0;

type Lab = [f64; 3];

/// Squared Euclidean distance.
fn distance(a: Lab, b: Lab) -> f64 {
    let [l, a_axis, b_axis] = [0, 1, 2].map(|i| a[i] - b[i]);
    l * l + a_axis * a_axis + b_axis * b_axis
}

/// Each distinct color with its count, in order of first appearance.
fn histogram(pixels: &[Argb]) -> Vec<(Argb, u32)> {
    let mut positions = HashMap::new();
    let mut colors: Vec<(Argb, u32)> = Vec::new();
    for &pixel in pixels {
        match positions.entry(pixel) {
            Entry::Vacant(entry) => {
                entry.insert(colors.len());
                colors.push((pixel, 1));
            }
            Entry::Occupied(entry) => colors[*entry.get()].1 += 1,
        }
    }
    colors
}

pub(super) fn cluster(
    pixels: &[Argb],
    starting_clusters: &[Argb],
    max_colors: usize,
) -> Vec<(Argb, u32)> {
    let colors = histogram(pixels);
    let points: Vec<Lab> = colors
        .iter()
        .map(|&(color, _)| color_space::lab_from_argb(color))
        .collect();

    let mut cluster_count = max_colors.min(points.len());
    if !starting_clusters.is_empty() {
        cluster_count = cluster_count.min(starting_clusters.len());
    }
    if cluster_count == 0 {
        return Vec::new();
    }

    let mut random = Random::new();
    let mut clusters: Vec<Lab> = starting_clusters
        .iter()
        .map(|&color| color_space::lab_from_argb(color))
        .collect();
    if clusters.is_empty() {
        clusters = (0..cluster_count)
            .map(|_| {
                let l = random.next() * 100.0;
                let a = random.next() * 201.0 - 100.0;
                let b = random.next() * 201.0 - 100.0;
                [l, a, b]
            })
            .collect();
    }
    let mut assigned: Vec<usize> = points
        .iter()
        .map(|_| (random.next() * cluster_count as f64) as usize)
        .collect();

    // Upstream means to sort each row by distance, but its comparator-less
    // `sort` of objects moves nothing: row `i`, column `j` is cluster `j`.
    let mut between = vec![-1.0; cluster_count * cluster_count];
    let mut populations = vec![0_u32; cluster_count];
    for iteration in 0..MAX_ITERATIONS {
        for i in 0..cluster_count {
            for j in i + 1..cluster_count {
                let apart = distance(clusters[i], clusters[j]);
                between[j * cluster_count + i] = apart;
                between[i * cluster_count + j] = apart;
            }
        }

        let mut moved = 0;
        for (&point, cluster) in points.iter().zip(&mut assigned) {
            let row = &between[*cluster * cluster_count..][..cluster_count];
            let previous = distance(point, clusters[*cluster]);
            let mut nearest = previous;
            let mut new_cluster = None;
            for (j, &apart) in row.iter().enumerate() {
                if apart >= 4.0 * previous {
                    continue;
                }
                let candidate = distance(point, clusters[j]);
                if candidate < nearest {
                    nearest = candidate;
                    new_cluster = Some(j);
                }
            }
            if let Some(new_cluster) = new_cluster
                && (nearest.sqrt() - previous.sqrt()).abs() > MIN_MOVEMENT
            {
                moved += 1;
                *cluster = new_cluster;
            }
        }
        if moved == 0 && iteration != 0 {
            break;
        }

        let mut sums = vec![[0.0; 3]; cluster_count];
        populations.fill(0);
        for ((point, &(_, count)), &cluster) in points.iter().zip(&colors).zip(&assigned) {
            populations[cluster] += count;
            for axis in 0..3 {
                sums[cluster][axis] += point[axis] * f64::from(count);
            }
        }
        for ((cluster, sum), &population) in clusters.iter_mut().zip(sums).zip(&populations) {
            *cluster = if population == 0 {
                [0.0; 3]
            } else {
                sum.map(|total| total / f64::from(population))
            };
        }
    }

    let mut result: Vec<(Argb, u32)> = Vec::new();
    for (cluster, population) in clusters.into_iter().zip(populations) {
        if population == 0 {
            continue;
        }
        let color = color_space::argb_from_lab(cluster);
        if result.iter().all(|&(seen, _)| seen != color) {
            result.push((color, population));
        }
    }
    result
}
