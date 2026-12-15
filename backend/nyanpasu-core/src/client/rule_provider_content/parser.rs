//! Text, YAML, inline, and classical-rule entry parsers with UTF-8 truncation.

use serde::Deserialize;

use super::RuleProviderRuleEntry;

/// Maximum UTF-8 byte length kept for any single returned rule field.
pub const MAX_RULE_ENTRY_BYTES: usize = 4096;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(super) enum NormalizedBehavior {
    Domain,
    IpCidr,
    Classical,
    Unknown(String),
}

impl NormalizedBehavior {
    pub(super) fn parse(raw: Option<&str>) -> Self {
        let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
            return Self::Classical;
        };
        if trimmed.eq_ignore_ascii_case("domain") {
            Self::Domain
        } else if trimmed.eq_ignore_ascii_case("ipcidr") || trimmed.eq_ignore_ascii_case("ip-cidr")
        {
            Self::IpCidr
        } else if trimmed.eq_ignore_ascii_case("classical") {
            Self::Classical
        } else {
            Self::Unknown(trimmed.to_owned())
        }
    }

    pub(super) fn display_name(&self) -> &str {
        match self {
            Self::Domain => "Domain",
            Self::IpCidr => "IPCIDR",
            Self::Classical => "Classical",
            Self::Unknown(other) => other,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(super) enum NormalizedFormat {
    Yaml,
    Text,
    Mrs,
    Inline,
    Unsupported(String),
}

impl NormalizedFormat {
    pub(super) fn parse(raw: Option<&str>, is_inline: bool) -> Self {
        let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
            return if is_inline { Self::Inline } else { Self::Yaml };
        };
        if trimmed.eq_ignore_ascii_case("yaml") || trimmed.eq_ignore_ascii_case("yamlrule") {
            Self::Yaml
        } else if trimmed.eq_ignore_ascii_case("text") || trimmed.eq_ignore_ascii_case("textrule") {
            Self::Text
        } else if trimmed.eq_ignore_ascii_case("mrs") || trimmed.eq_ignore_ascii_case("mrsrule") {
            Self::Mrs
        } else if is_inline && trimmed.eq_ignore_ascii_case("inline") {
            Self::Inline
        } else {
            Self::Unsupported(trimmed.to_owned())
        }
    }

    pub(super) fn display_name(&self) -> &str {
        match self {
            Self::Yaml => "YamlRule",
            Self::Text => "TextRule",
            Self::Mrs => "MrsRule",
            Self::Inline => "Inline",
            Self::Unsupported(other) => other,
        }
    }
}

#[derive(Deserialize)]
struct YamlRuleDocument {
    #[serde(default)]
    payload: Option<Vec<yaml_serde::Value>>,
    #[serde(default)]
    rules: Option<Vec<yaml_serde::Value>>,
}

pub(super) fn scalar_value_to_string(value: &yaml_serde::Value) -> Option<String> {
    let raw = match value {
        yaml_serde::Value::String(text) => text.trim().to_owned(),
        yaml_serde::Value::Number(num) => num.to_string(),
        yaml_serde::Value::Bool(flag) => flag.to_string(),
        _ => return None,
    };
    (!raw.is_empty()).then_some(raw)
}

/// Parses a `yaml` rule-provider payload (`payload:` or `rules:` list), falling back
/// to Mihomo's line-oriented list item parsing if one malformed line prevents full-document parse.
pub(super) fn parse_yaml_rules(content: &str) -> Result<Vec<String>, ()> {
    let stripped = strip_bom(content);
    if let Ok(doc) = yaml_serde::from_str::<YamlRuleDocument>(stripped) {
        if let Some(items) = doc.payload.or(doc.rules) {
            return Ok(items.iter().filter_map(scalar_value_to_string).collect());
        }
        // Check whether `payload: null` or `rules: null` was explicitly present as an empty list.
        if let Ok(yaml_serde::Value::Mapping(map)) =
            yaml_serde::from_str::<yaml_serde::Value>(stripped)
            && (map.contains_key("payload") || map.contains_key("rules"))
        {
            return Ok(Vec::new());
        }
        return Err(());
    }

    parse_yaml_rules_line_by_line(stripped)
}

fn parse_yaml_rules_line_by_line(content: &str) -> Result<Vec<String>, ()> {
    let mut head: Option<&str> = None;
    let mut out = Vec::new();
    let mut scratch = String::new();

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if head.is_none() {
            if matches!(trimmed, "payload:" | "rules:")
                || trimmed.starts_with("payload:")
                || trimmed.starts_with("rules:")
            {
                let test_doc = format!("{line}\n  - 'probe'\n");
                if let Ok(parsed) = yaml_serde::from_str::<YamlRuleDocument>(&test_doc)
                    && (parsed.payload.is_some() || parsed.rules.is_some())
                {
                    head = Some(line);
                }
            }
            continue;
        }

        let header = head.expect("head checked above");
        scratch.clear();
        scratch.push_str(header);
        scratch.push('\n');
        scratch.push_str(line);
        scratch.push('\n');
        if let Ok(parsed) = yaml_serde::from_str::<YamlRuleDocument>(&scratch)
            && let Some(items) = parsed.payload.or(parsed.rules)
        {
            for item in &items {
                if let Some(rule) = scalar_value_to_string(item) {
                    out.push(rule);
                }
            }
        }
    }

    if head.is_some() { Ok(out) } else { Err(()) }
}

/// Parses a `text` rule-provider payload, ignoring BOM, blank lines, `#`, and `//` comments.
pub(super) fn parse_text_rules(content: &str) -> Vec<String> {
    strip_bom(content)
        .lines()
        .filter_map(|line| {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with("//") {
                None
            } else {
                Some(trimmed.to_owned())
            }
        })
        .collect()
}

pub(super) fn build_rule_entries(
    raw_rules: Vec<String>,
    behavior: &NormalizedBehavior,
) -> Vec<RuleProviderRuleEntry> {
    let is_classical = matches!(behavior, NormalizedBehavior::Classical);
    let mut entries = Vec::with_capacity(raw_rules.len());
    for (idx, raw) in raw_rules.into_iter().enumerate() {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let one_based = u32::try_from(idx.saturating_add(1)).unwrap_or(u32::MAX);
        if is_classical {
            entries.push(parse_classical_entry(one_based, trimmed));
        } else {
            let (payload, truncated) = truncate_utf8(trimmed, MAX_RULE_ENTRY_BYTES);
            entries.push(RuleProviderRuleEntry {
                index: one_based,
                rule_type: None,
                payload,
                params: Vec::new(),
                truncated,
            });
        }
    }
    entries
}

fn parse_classical_entry(index: u32, line: &str) -> RuleProviderRuleEntry {
    let parts = split_top_level_commas(line);
    if parts.len() <= 1 {
        let (payload, truncated) = truncate_utf8(line, MAX_RULE_ENTRY_BYTES);
        return RuleProviderRuleEntry {
            index,
            rule_type: None,
            payload,
            params: Vec::new(),
            truncated,
        };
    }

    let (rule_type, rt_trunc) = truncate_utf8(parts[0], MAX_RULE_ENTRY_BYTES);
    let (payload, pl_trunc) = truncate_utf8(parts[1], MAX_RULE_ENTRY_BYTES);
    let mut truncated = rt_trunc || pl_trunc;
    let mut params = Vec::with_capacity(parts.len().saturating_sub(2));
    for modifier in &parts[2..] {
        if modifier.is_empty() {
            continue;
        }
        let (val, m_trunc) = truncate_utf8(modifier, MAX_RULE_ENTRY_BYTES);
        truncated |= m_trunc;
        params.push(val);
    }

    RuleProviderRuleEntry {
        index,
        rule_type: (!rule_type.is_empty()).then_some(rule_type),
        payload,
        params,
        truncated,
    }
}

/// Splits a classical rule line by commas at parenthesis depth zero so compound rules
/// such as `AND,((DOMAIN,a.com),(DST-PORT,443))` keep their inner expression intact.
fn split_top_level_commas(line: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut depth = 0usize;
    let mut start = 0usize;
    for (idx, ch) in line.char_indices() {
        match ch {
            '(' => depth = depth.saturating_add(1),
            ')' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => {
                parts.push(line[start..idx].trim());
                start = idx + 1;
            }
            _ => {}
        }
    }
    parts.push(line[start..].trim());
    parts
}

fn strip_bom(text: &str) -> &str {
    text.strip_prefix('\u{feff}').unwrap_or(text)
}

fn truncate_utf8(text: &str, max_bytes: usize) -> (String, bool) {
    if text.len() <= max_bytes {
        return (text.to_owned(), false);
    }
    let boundary = text.floor_char_boundary(max_bytes);
    (text[..boundary].to_owned(), true)
}
