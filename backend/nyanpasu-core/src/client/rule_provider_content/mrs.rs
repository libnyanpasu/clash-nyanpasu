//! Bounded MRSv1 binary rule-set decoder (Zstd + LOUDS DomainSet & IpCidrSet).

use std::{
    io::{Cursor, Read as _},
    net::{Ipv4Addr, Ipv6Addr},
};

use super::parser::NormalizedBehavior;

/// Maximum decompressed byte budget accepted for a `.mrs` payload (32 MiB).
pub const MAX_MRS_DECOMPRESSED_BYTES: usize = 32 * 1024 * 1024;

/// Maximum number of decoded rules emitted from a single `.mrs` payload.
pub const MAX_MRS_RULES: usize = 500_000;

/// Maximum total bytes of decoded rule text emitted from a single `.mrs` payload (32 MiB).
pub const MAX_MRS_DECODED_BYTES: usize = 32 * 1024 * 1024;

/// Maximum reversed domain byte length traversed inside a LOUDS trie.
pub const MAX_MRS_DOMAIN_KEY_BYTES: usize = 1024;

const MRS_BEHAVIOR_DOMAIN: u8 = 0;
const MRS_BEHAVIOR_IPCIDR: u8 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum MrsDecodeError {
    Unsupported,
    Invalid,
    TooLarge,
}

pub(super) fn decode_mrs_rules(
    bytes: &[u8],
    expected_behavior: &NormalizedBehavior,
) -> Result<Vec<String>, MrsDecodeError> {
    let expected_byte = match expected_behavior {
        NormalizedBehavior::Domain => Some(MRS_BEHAVIOR_DOMAIN),
        NormalizedBehavior::IpCidr => Some(MRS_BEHAVIOR_IPCIDR),
        NormalizedBehavior::Classical => return Err(MrsDecodeError::Unsupported),
        NormalizedBehavior::Unknown(_) => None,
    };

    let raw = decompress_bounded_zstd(bytes)?;
    if raw.len() < 21 {
        return Err(MrsDecodeError::Invalid);
    }
    if &raw[0..3] != b"MRS" {
        return Err(MrsDecodeError::Invalid);
    }
    if raw[3] != 1 {
        return Err(MrsDecodeError::Unsupported);
    }

    let behavior_byte = raw[4];
    if !matches!(behavior_byte, MRS_BEHAVIOR_DOMAIN | MRS_BEHAVIOR_IPCIDR) {
        return Err(MrsDecodeError::Unsupported);
    }
    if let Some(expected) = expected_byte
        && behavior_byte != expected
    {
        return Err(MrsDecodeError::Invalid);
    }

    let mut cursor = ByteReader::new(&raw[5..]);
    let count = cursor.read_non_negative_len()?;
    if count > MAX_MRS_RULES {
        return Err(MrsDecodeError::TooLarge);
    }
    let extra_len = cursor.read_non_negative_len()?;
    let _extra = cursor.read_slice(extra_len)?;

    if count == 0 && cursor.remaining() == 0 {
        return Ok(Vec::new());
    }

    match behavior_byte {
        MRS_BEHAVIOR_DOMAIN => decode_domain_set(&mut cursor),
        MRS_BEHAVIOR_IPCIDR => decode_ipcidr_set(&mut cursor),
        _ => Err(MrsDecodeError::Unsupported),
    }
}

fn decompress_bounded_zstd(compressed: &[u8]) -> Result<Vec<u8>, MrsDecodeError> {
    let decoder = zstd::stream::read::Decoder::new(Cursor::new(compressed))
        .map_err(|_| MrsDecodeError::Invalid)?;
    let max_u64 = MAX_MRS_DECOMPRESSED_BYTES as u64;
    let mut out = Vec::new();
    decoder
        .take(max_u64.saturating_add(1))
        .read_to_end(&mut out)
        .map_err(|_| MrsDecodeError::Invalid)?;
    if out.len() > MAX_MRS_DECOMPRESSED_BYTES {
        return Err(MrsDecodeError::TooLarge);
    }
    Ok(out)
}

fn decode_domain_set(cursor: &mut ByteReader<'_>) -> Result<Vec<String>, MrsDecodeError> {
    let version = cursor.read_u8()?;
    if version != 1 {
        return Err(MrsDecodeError::Unsupported);
    }
    let leaves = cursor.read_u64_vec()?;
    let label_bitmap = cursor.read_u64_vec()?;
    let labels_len = cursor.read_non_negative_len()?;
    let labels = cursor.read_slice(labels_len)?;

    let total_bitmap_bits = label_bitmap
        .len()
        .checked_mul(64)
        .ok_or(MrsDecodeError::Invalid)?;
    if total_bitmap_bits == 0 {
        return Ok(Vec::new());
    }

    // In LOUDS each 1-bit terminates a node, and every non-root node is reached by one
    // label, so a well-formed trie has exactly `labels.len() + 1` one-bits. Count them
    // before allocating: a crafted all-ones bitmap would otherwise expand a few KiB of
    // Zstd into gigabytes of `node_starts`.
    let node_count = label_bitmap
        .iter()
        .map(|word| word.count_ones() as usize)
        .sum::<usize>();
    if node_count == 0 || node_count > labels.len().saturating_add(1) {
        return Err(MrsDecodeError::Invalid);
    }

    // Precompute `node_starts[node_id]` = bit index where `node_id`'s children begin in `label_bitmap`.
    let mut node_starts = Vec::with_capacity(node_count + 1);
    node_starts.push(0usize);
    for bit_idx in 0..total_bitmap_bits {
        if get_bit(&label_bitmap, bit_idx) {
            node_starts.push(bit_idx + 1);
        }
    }
    let num_nodes = node_starts.len() - 1;
    if num_nodes == 0 {
        return Err(MrsDecodeError::Invalid);
    }

    let mut raw_keys = Vec::new();
    let mut decoded_bytes = 0usize;
    let mut current_key = Vec::<u8>::new();

    struct Frame {
        node_id: usize,
        bm_idx: usize,
        entered: bool,
    }

    let mut stack = vec![Frame {
        node_id: 0,
        bm_idx: node_starts[0],
        entered: false,
    }];

    while let Some(frame) = stack.last_mut() {
        let node_id = frame.node_id;
        if !frame.entered {
            frame.entered = true;
            if get_bit(&leaves, node_id) {
                if raw_keys.len() >= MAX_MRS_RULES {
                    return Err(MrsDecodeError::TooLarge);
                }
                let reversed =
                    std::str::from_utf8(&current_key).map_err(|_| MrsDecodeError::Invalid)?;
                let trimmed = reversed.strip_suffix('+').unwrap_or(reversed);
                let domain: String = trimmed.chars().rev().collect();
                if !domain.is_empty() {
                    decoded_bytes = decoded_bytes.saturating_add(domain.len());
                    if decoded_bytes > MAX_MRS_DECODED_BYTES {
                        return Err(MrsDecodeError::TooLarge);
                    }
                    raw_keys.push(domain);
                }
            }
        }

        let bm_idx = frame.bm_idx;
        if bm_idx >= total_bitmap_bits {
            return Err(MrsDecodeError::Invalid);
        }
        if get_bit(&label_bitmap, bm_idx) {
            stack.pop();
            if !stack.is_empty() {
                current_key.pop();
            }
            continue;
        }

        frame.bm_idx += 1;
        let label_idx = bm_idx.checked_sub(node_id).ok_or(MrsDecodeError::Invalid)?;
        let &ch = labels.get(label_idx).ok_or(MrsDecodeError::Invalid)?;
        let next_node_id = label_idx + 1;
        if next_node_id <= node_id || next_node_id >= num_nodes {
            return Err(MrsDecodeError::Invalid);
        }
        if current_key.len() >= MAX_MRS_DOMAIN_KEY_BYTES {
            return Err(MrsDecodeError::Invalid);
        }

        current_key.push(ch);
        stack.push(Frame {
            node_id: next_node_id,
            bm_idx: node_starts[next_node_id],
            entered: false,
        });
    }

    Ok(compact_domain_keys(raw_keys))
}

/// Reproduces Mihomo's `domainStrategy.DumpMrs` compaction: an exact `domain` entry
/// and a subdomain-only `.domain` entry collapse into one `+.domain` rule, sorted lexicographically.
fn compact_domain_keys(mut keys: Vec<String>) -> Vec<String> {
    keys.sort_by(|left, right| {
        let l_base = left.strip_prefix('.').unwrap_or(left);
        let r_base = right.strip_prefix('.').unwrap_or(right);
        l_base.cmp(r_base).then_with(|| left.cmp(right))
    });
    keys.dedup();

    let mut compacted = Vec::with_capacity(keys.len());
    let mut idx = 0usize;
    while idx < keys.len() {
        if idx + 1 < keys.len() {
            let first_base = keys[idx].strip_prefix('.').unwrap_or(&keys[idx]);
            let second_base = keys[idx + 1].strip_prefix('.').unwrap_or(&keys[idx + 1]);
            if first_base == second_base && keys[idx] != keys[idx + 1] {
                compacted.push(format!("+.{first_base}"));
                idx += 2;
                continue;
            }
        }
        compacted.push(std::mem::take(&mut keys[idx]));
        idx += 1;
    }

    compacted.sort();
    compacted
}

fn decode_ipcidr_set(cursor: &mut ByteReader<'_>) -> Result<Vec<String>, MrsDecodeError> {
    let version = cursor.read_u8()?;
    if version != 1 {
        return Err(MrsDecodeError::Unsupported);
    }
    let ranges_len = cursor.read_non_negative_len()?;
    if ranges_len > MAX_MRS_RULES {
        return Err(MrsDecodeError::TooLarge);
    }

    let mut cidrs = Vec::with_capacity(ranges_len);
    for _ in 0..ranges_len {
        let from = cursor.read_array_16()?;
        let to = cursor.read_array_16()?;
        match (unmap_ipv4(from), unmap_ipv4(to)) {
            (Some(from_v4), Some(to_v4)) => {
                let start = u32::from(from_v4);
                let end = u32::from(to_v4);
                if start > end {
                    return Err(MrsDecodeError::Invalid);
                }
                emit_ipv4_range_cidrs(start, end, &mut cidrs)?;
            }
            (None, None) => {
                let start = u128::from_be_bytes(from);
                let end = u128::from_be_bytes(to);
                if start > end {
                    return Err(MrsDecodeError::Invalid);
                }
                emit_ipv6_range_cidrs(start, end, &mut cidrs)?;
            }
            _ => return Err(MrsDecodeError::Invalid),
        }
    }

    Ok(cidrs)
}

fn unmap_ipv4(octets: [u8; 16]) -> Option<Ipv4Addr> {
    if octets[0..10] == [0; 10] && octets[10] == 0xff && octets[11] == 0xff {
        Some(Ipv4Addr::new(
            octets[12], octets[13], octets[14], octets[15],
        ))
    } else {
        None
    }
}

fn emit_ipv4_range_cidrs(
    mut cur: u32,
    end: u32,
    out: &mut Vec<String>,
) -> Result<(), MrsDecodeError> {
    loop {
        if out.len() >= MAX_MRS_RULES {
            return Err(MrsDecodeError::TooLarge);
        }
        if cur == 0 && end == u32::MAX {
            out.push("0.0.0.0/0".to_owned());
            break;
        }
        let trailing = if cur == 0 { 32 } else { cur.trailing_zeros() };
        let count = (end - cur) + 1;
        let max_fit_exp = 31 - count.leading_zeros();
        let exp = trailing.min(max_fit_exp);
        let prefix_len = 32 - exp;
        out.push(format!("{}/{prefix_len}", Ipv4Addr::from(cur)));
        let block_last = cur + ((1u32 << exp) - 1);
        if block_last == end {
            break;
        }
        cur = block_last + 1;
    }
    Ok(())
}

fn emit_ipv6_range_cidrs(
    mut cur: u128,
    end: u128,
    out: &mut Vec<String>,
) -> Result<(), MrsDecodeError> {
    loop {
        if out.len() >= MAX_MRS_RULES {
            return Err(MrsDecodeError::TooLarge);
        }
        if cur == 0 && end == u128::MAX {
            out.push("::/0".to_owned());
            break;
        }
        let trailing = if cur == 0 { 128 } else { cur.trailing_zeros() };
        let count = (end - cur) + 1;
        let max_fit_exp = 127 - count.leading_zeros();
        let exp = trailing.min(max_fit_exp);
        let prefix_len = 128 - exp;
        out.push(format!("{}/{prefix_len}", Ipv6Addr::from(cur)));
        let block_last = cur + ((1u128 << exp) - 1);
        if block_last == end {
            break;
        }
        cur = block_last + 1;
    }
    Ok(())
}

#[inline]
fn get_bit(bitmap: &[u64], idx: usize) -> bool {
    let word_idx = idx >> 6;
    let Some(&word) = bitmap.get(word_idx) else {
        return false;
    };
    (word & (1u64 << (idx & 63))) != 0
}

struct ByteReader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> ByteReader<'a> {
    const fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    const fn remaining(&self) -> usize {
        self.buf.len().saturating_sub(self.pos)
    }

    fn read_u8(&mut self) -> Result<u8, MrsDecodeError> {
        let slice = self.read_slice(1)?;
        Ok(slice[0])
    }

    fn read_slice(&mut self, len: usize) -> Result<&'a [u8], MrsDecodeError> {
        let end = self.pos.checked_add(len).ok_or(MrsDecodeError::Invalid)?;
        if end > self.buf.len() {
            return Err(MrsDecodeError::Invalid);
        }
        let slice = &self.buf[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    fn read_array_16(&mut self) -> Result<[u8; 16], MrsDecodeError> {
        let slice = self.read_slice(16)?;
        let mut arr = [0u8; 16];
        arr.copy_from_slice(slice);
        Ok(arr)
    }

    fn read_non_negative_len(&mut self) -> Result<usize, MrsDecodeError> {
        let bytes = self.read_slice(8)?;
        let mut arr = [0u8; 8];
        arr.copy_from_slice(bytes);
        let val = i64::from_be_bytes(arr);
        if val < 0 {
            return Err(MrsDecodeError::Invalid);
        }
        usize::try_from(val).map_err(|_| MrsDecodeError::Invalid)
    }

    fn read_u64_vec(&mut self) -> Result<Vec<u64>, MrsDecodeError> {
        let count = self.read_non_negative_len()?;
        let byte_len = count.checked_mul(8).ok_or(MrsDecodeError::Invalid)?;
        let bytes = self.read_slice(byte_len)?;
        let mut out = Vec::with_capacity(count);
        for &arr in bytes.as_chunks::<8>().0 {
            out.push(u64::from_be_bytes(arr));
        }
        Ok(out)
    }
}
