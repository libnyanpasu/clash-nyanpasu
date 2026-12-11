//! Redaction and assembly of the OpenWrt diagnostics bundle (`diagnostics_bundle` rpcd method).
//!
//! The bundle is a single plain-text document meant to be attached to a bug report, so every
//! section body passes through [`redact_text`] before it is added. Redaction is line based and
//! deliberately over-eager: a false positive hides a value, a false negative leaks a credential.
//!
//! Rules (see `docs/design/openwrt-mvp.md`):
//! 1. Any URL is replaced by `scheme://<redacted-url>` (subscription links carry tokens in the
//!    path or query). Loopback URLs (`127.0.0.1`, `localhost`, `[::1]`) are kept.
//! 2. The value after a sensitive key (`secret`, `token`, `password`, `private_key`, `psk`,
//!    `authorization`, `cookie`, `uuid`, ...) is replaced by `<redacted>` in `key=value`,
//!    `key: value`, `"key": "value"` and UCI `option key 'value'` forms. Empty values are kept.

/// Replacement for a redacted value.
pub const REDACTED: &str = "<redacted>";
/// Replacement for the remainder of a redacted URL.
pub const REDACTED_URL: &str = "<redacted-url>";

/// Maximum bytes kept for one section body.
pub const MAX_SECTION_BYTES: usize = 48 * 1024;
/// Maximum bytes of the whole bundle (stays below the 512 KiB inline ubus response limit once
/// JSON-escaped).
pub const MAX_BUNDLE_BYTES: usize = 256 * 1024;

/// Lower-case key fragments whose value is a credential.
const SENSITIVE_KEYS: &[&str] = &[
    "secret",
    "token",
    "password",
    "passwd",
    "passphrase",
    "private_key",
    "private-key",
    "privatekey",
    "preshared",
    "psk",
    "authorization",
    "cookie",
    "api_key",
    "api-key",
    "apikey",
    "access_key",
    "credential",
    "uuid",
];

fn is_loopback_host(authority: &str) -> bool {
    let host_port = authority.rsplit('@').next().unwrap_or(authority);
    let host = if let Some(rest) = host_port.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

fn is_scheme_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'+' | b'.' | b'-')
}

/// Replaces every non-loopback URL with `scheme://<redacted-url>`.
fn redact_urls(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(pos) = rest.find("://") {
        let bytes = rest.as_bytes();
        let mut scheme_start = pos;
        while scheme_start > 0 && is_scheme_byte(bytes[scheme_start - 1]) {
            scheme_start -= 1;
        }
        let after = pos + 3;
        let url_len = rest[after..]
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | ')' | '`'))
            .unwrap_or(rest.len() - after);
        let url_end = after + url_len;
        let authority = rest[after..url_end]
            .split(['/', '?', '#'])
            .next()
            .unwrap_or("");
        out.push_str(&rest[..after]);
        if url_len == 0 {
            // `scheme://` followed by a placeholder or nothing: already redacted.
            rest = &rest[after..];
            continue;
        }
        if scheme_start == pos || is_loopback_host(authority) {
            out.push_str(&rest[after..url_end]);
        } else {
            out.push_str(REDACTED_URL);
        }
        rest = &rest[url_end..];
    }
    out.push_str(rest);
    out
}

/// Replaces the values of sensitive keys on one line.
fn redact_keyed_values(line: &str) -> String {
    let lower = line.to_ascii_lowercase();
    let bytes = line.as_bytes();
    // `{"a":1,"secret":"x"}`: unquoted values end at a delimiter instead of the line end.
    let json_like = line.contains('{') && line.contains("\":");
    let mut out = String::with_capacity(line.len());
    let mut cursor = 0usize;
    let mut search_from = 0usize;

    while let Some(rel) = SENSITIVE_KEYS
        .iter()
        .filter_map(|key| {
            lower[search_from..]
                .find(key)
                .map(|at| (search_from + at, key.len()))
        })
        .min_by_key(|(at, _)| *at)
    {
        let (key_at, key_len) = rel;
        // Remainder of the key identifier (`secret_key`, `token2`), then an optional quote.
        let mut j = key_at + key_len;
        while j < bytes.len()
            && (bytes[j].is_ascii_alphanumeric() || matches!(bytes[j], b'_' | b'-' | b'.'))
        {
            j += 1;
        }
        if j < bytes.len() && matches!(bytes[j], b'"' | b'\'') {
            // closing quote of a quoted key, only when a separator follows
            let mut k = j + 1;
            while k < bytes.len() && matches!(bytes[k], b' ' | b'\t') {
                k += 1;
            }
            if k < bytes.len() && matches!(bytes[k], b':' | b'=') {
                j += 1;
            }
        }
        while j < bytes.len() && matches!(bytes[j], b' ' | b'\t') {
            j += 1;
        }
        let mut value_start = None;
        if j < bytes.len() && matches!(bytes[j], b'=' | b':') {
            j += 1;
            while j < bytes.len() && matches!(bytes[j], b' ' | b'\t') {
                j += 1;
            }
            value_start = Some(j);
        } else if j < bytes.len() && matches!(bytes[j], b'\'' | b'"') {
            // UCI: `option secret 'value'`
            value_start = Some(j);
        }
        let Some(start) = value_start else {
            search_from = key_at + key_len;
            continue;
        };

        let (content_start, content_end, resume) = match bytes.get(start) {
            Some(&quote @ (b'"' | b'\'')) => {
                let mut end = start + 1;
                while end < bytes.len() && bytes[end] != quote {
                    if bytes[end] == b'\\' {
                        end += 1;
                    }
                    end += 1;
                }
                let end = end.min(bytes.len());
                (start + 1, end, end)
            }
            _ => {
                let key = &lower[key_at..key_at + key_len];
                let whole_line_value = key == "authorization" || key == "cookie";
                let end = if json_like && !whole_line_value {
                    line[start..]
                        .find([',', '}', ']'])
                        .map_or(line.len(), |at| start + at)
                } else {
                    line.len()
                };
                (start, end, end)
            }
        };
        if content_start >= content_end {
            search_from = resume.max(key_at + key_len);
            continue;
        }
        out.push_str(&line[cursor..content_start]);
        out.push_str(REDACTED);
        cursor = content_end;
        search_from = resume;
    }
    out.push_str(&line[cursor..]);
    out
}

/// Redacts credentials and URLs from free-form text (see the module docs for the rules).
#[must_use]
pub fn redact_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for (idx, line) in text.split('\n').enumerate() {
        if idx > 0 {
            out.push('\n');
        }
        out.push_str(&redact_keyed_values(&redact_urls(line)));
    }
    out
}

/// Keeps at most `max_bytes` from the start of `text`, cutting on a char boundary.
#[must_use]
pub fn truncate_head(text: &str, max_bytes: usize) -> &str {
    if text.len() <= max_bytes {
        return text;
    }
    let mut end = max_bytes;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// Keeps the last `max_lines` lines and at most `max_bytes` bytes (the newest log lines).
#[must_use]
pub fn tail_lines(text: &str, max_lines: usize, max_bytes: usize) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let skip = lines.len().saturating_sub(max_lines);
    let joined = lines[skip..].join("\n");
    if joined.len() <= max_bytes {
        return joined;
    }
    let mut start = joined.len() - max_bytes;
    while !joined.is_char_boundary(start) {
        start += 1;
    }
    // Drop the partial first line.
    let cut = joined[start..]
        .find('\n')
        .map_or(start, |at| start + at + 1);
    joined[cut..].to_owned()
}

/// Accumulates redacted, size-bounded sections into the final text document.
#[derive(Debug, Default)]
pub struct BundleBuilder {
    out: String,
    truncated: bool,
}

impl BundleBuilder {
    #[must_use]
    pub fn new(header: &str) -> Self {
        let mut builder = Self::default();
        builder.out.push_str(header);
        builder.out.push('\n');
        builder
    }

    /// Adds `== title ==` and the redacted body. `source` documents where the data came from.
    pub fn section(&mut self, title: &str, source: &str, body: &str) {
        let redacted = redact_text(body.trim_end());
        let bounded = truncate_head(&redacted, MAX_SECTION_BYTES);
        if bounded.len() < redacted.len() {
            self.truncated = true;
        }
        let mut block = format!("\n== {title} ==\n# source: {source}\n{bounded}\n");
        if bounded.len() < redacted.len() {
            block.push_str("# (section truncated)\n");
        }
        if self.out.len() + block.len() > MAX_BUNDLE_BYTES {
            self.truncated = true;
            self.out.push_str(&format!(
                "\n== {title} ==\n# omitted: bundle size limit reached\n"
            ));
            return;
        }
        self.out.push_str(&block);
    }

    /// Returns `(text, truncated)`.
    #[must_use]
    pub fn finish(self) -> (String, bool) {
        (self.out, self.truncated)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_no_leak(input: &str, secrets: &[&str]) {
        let out = redact_text(input);
        for secret in secrets {
            assert!(!out.contains(secret), "leaked `{secret}` in:\n{out}");
        }
        // Redaction is idempotent.
        assert_eq!(redact_text(&out), out);
    }

    #[test]
    fn redacts_uci_show_and_uci_export_forms() {
        let input = "nyanpasu.main.secret='hunter2-secret'\n\
                     nyanpasu.main.enabled='1'\n\
                     config nyanpasu 'main'\n\
                     \toption secret 'hunter2-secret'\n\
                     \toption announced_host 'router.example'\n\
                     \toption api_token \"tok-123\"\n";
        let out = redact_text(input);
        assert!(!out.contains("hunter2-secret") && !out.contains("tok-123"));
        assert!(out.contains("nyanpasu.main.secret='<redacted>'"));
        assert!(out.contains("nyanpasu.main.enabled='1'"));
        assert!(out.contains("option announced_host 'router.example'"));
        assert!(out.contains("option api_token \"<redacted>\""));
    }

    #[test]
    fn redacts_yaml_ini_and_header_forms() {
        assert_no_leak(
            "secret: abc123\nPassword = p@ss word\npassword=\"quoted pass\"\n\
             Authorization: Bearer eyJhbGciOi.payload.sig\nCookie: sid=XYZ; other=1\n\
             private-key: 6Hq8Rr8zWvT7gQ1qkO5mYfN0Z3bC2dE4fG5hI6jK7l8=\n\
             PrivateKey = 6Hq8Rr8zWvT7gQ1qkO5mYfN0Z3bC2dE4fG5hI6jK7l9=\n\
             PresharedKey = AAAApresharedkeyBBBB\n\
             uuid: 6f7b5c1e-1111-4222-8333-944444444444\n",
            &[
                "abc123",
                "p@ss",
                "quoted pass",
                "eyJhbGciOi",
                "sid=XYZ",
                "6Hq8Rr8zWvT7gQ1",
                "AAAApresharedkeyBBBB",
                "6f7b5c1e",
            ],
        );
    }

    #[test]
    fn redacts_compact_json_values_but_keeps_neighbours() {
        let input = r#"{"controller":"127.0.0.1:9090","secret":"s3cr3t","mode":"rule","token":42,"password":"p\"w"}"#;
        let out = redact_text(input);
        assert!(!out.contains("s3cr3t") && !out.contains("p\\\"w") && !out.contains("42"));
        assert!(out.contains(r#""controller":"127.0.0.1:9090""#));
        assert!(out.contains(r#""mode":"rule""#));
        assert_eq!(redact_text(&out), out);
    }

    #[test]
    fn redacts_subscription_and_proxy_urls_but_keeps_loopback() {
        let input = "fetch https://sub.example.com/api/v1/client/subscribe?token=abcdef0123456789 failed\n\
                     url: \"http://user:pw@10.0.0.2/sub/9f8e7d6c?flag=clash\"\n\
                     ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ@1.2.3.4:8388#node\n\
                     vless://6f7b5c1e-1111-4222-8333-944444444444@host.example:443?security=reality&pbk=KEY#x\n\
                     controller http://127.0.0.1:9090/version ok\n\
                     ui http://localhost:7899/ ok";
        let out = redact_text(input);
        for secret in [
            "abcdef0123456789",
            "user:pw",
            "9f8e7d6c",
            "YWVzLTI1Ni1nY206cGFzc3dvcmQ",
            "6f7b5c1e",
            "pbk=KEY",
            "sub.example.com",
        ] {
            assert!(!out.contains(secret), "leaked `{secret}` in:\n{out}");
        }
        assert!(out.contains("fetch https://<redacted-url> failed"));
        assert!(out.contains("controller http://127.0.0.1:9090/version ok"));
        assert!(out.contains("http://localhost:7899/ ok"));
        assert_eq!(redact_text(&out), out);
    }

    #[test]
    fn loopback_url_still_loses_embedded_token() {
        let out = redact_text("GET http://127.0.0.1:9090/ws?token=abc123&level=info");
        assert!(!out.contains("abc123"));
        assert!(out.contains("http://127.0.0.1:9090/ws?token=<redacted>"));
    }

    #[test]
    fn leaves_network_state_and_plain_prose_untouched() {
        let input = "table inet nyanpasu {\n\
                     \tchain prerouting { type filter hook prerouting priority mangle; policy accept; }\n\
                     }\n\
                     100:\tfrom all fwmark 0x40/0xff lookup 100\n\
                     local default dev lo scope host\n\
                     token refreshed\n\
                     Dec 11 05:59:24 router daemon.warn nyanpasu: no default route after 60s\n\
                     option secret ''\n\
                     \"secret\": \"\"";
        assert_eq!(redact_text(input), input);
    }

    #[test]
    fn missing_separator_does_not_swallow_the_line() {
        assert_eq!(
            redact_text("invalid token while parsing config"),
            "invalid token while parsing config"
        );
        assert_eq!(redact_text("token: abc, retry in 5s"), "token: <redacted>");
    }

    #[test]
    fn redacts_several_keys_on_one_line() {
        let out = redact_text("secret=aaa token=bbb");
        assert!(!out.contains("aaa") && !out.contains("bbb"));
        let out = redact_text(r#"{"secret":"aaa","token":"bbb"}"#);
        assert_eq!(out, r#"{"secret":"<redacted>","token":"<redacted>"}"#);
    }

    #[test]
    fn handles_non_ascii_and_unterminated_quotes() {
        let out = redact_text("密码 password: 'пароль-секрет");
        assert!(!out.contains("пароль"));
        assert!(out.starts_with("密码 password:"));
        let out = redact_text("名称 token=令牌-abc");
        assert!(!out.contains("令牌"));
    }

    #[test]
    fn tail_lines_keeps_newest_lines_within_byte_budget() {
        let text = (0..100)
            .map(|i| format!("line-{i}"))
            .collect::<Vec<_>>()
            .join("\n");
        let tail = tail_lines(&text, 5, usize::MAX);
        assert_eq!(tail, "line-95\nline-96\nline-97\nline-98\nline-99");
        let tail = tail_lines(&text, 100, 20);
        assert!(tail.len() <= 20 && tail.ends_with("line-99"));
        assert!(tail.starts_with("line-"), "partial line kept: {tail}");
    }

    #[test]
    fn builder_redacts_every_section_and_bounds_size() {
        let mut builder = BundleBuilder::new("header");
        builder.section("uci", "uci show nyanpasu", "nyanpasu.main.secret='zzz'");
        builder.section("big", "test", &"x".repeat(MAX_SECTION_BYTES * 2));
        let (text, truncated) = builder.finish();
        assert!(truncated);
        assert!(text.contains("== uci ==") && text.contains("# source: uci show nyanpasu"));
        assert!(!text.contains("zzz"));
        assert!(text.contains("# (section truncated)"));
        assert!(text.len() < MAX_SECTION_BYTES + 1024);
    }

    #[test]
    fn builder_stops_at_total_limit() {
        let mut builder = BundleBuilder::new("h");
        for i in 0..20 {
            builder.section(&format!("s{i}"), "t", &"y".repeat(MAX_SECTION_BYTES));
        }
        let (text, truncated) = builder.finish();
        assert!(truncated);
        assert!(text.len() <= MAX_BUNDLE_BYTES + 256);
        assert!(text.contains("omitted: bundle size limit reached"));
    }
}
