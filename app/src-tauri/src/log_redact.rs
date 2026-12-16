use std::time::{SystemTime, UNIX_EPOCH};
use url::Url;

const REDACTED: &str = "[REDACTED]";

const SENSITIVE_KEYS: &[&str] = &[
    "flow_router_api_key",
    "tami_api_key",
    "x-api-key",
    "authorization",
    "access_token",
    "refresh_token",
    "client_secret",
    "api_key",
    "apikey",
    "token",
];

fn is_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-')
}

fn is_bearer_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'~' | b'+' | b'/' | b'=' | b'-')
}

fn is_key_boundary_before(bytes: &[u8], idx: usize) -> bool {
    if idx == 0 {
        return true;
    }
    let prev = bytes[idx - 1];
    !(prev.is_ascii_alphanumeric() || prev == b'_' || prev == b'-')
}

fn match_ci_prefix(bytes: &[u8], idx: usize, pat: &[u8]) -> bool {
    if idx + pat.len() > bytes.len() {
        return false;
    }
    bytes[idx..idx + pat.len()]
        .iter()
        .zip(pat.iter())
        .all(|(a, b)| a.to_ascii_lowercase() == b.to_ascii_lowercase())
}

fn skip_ws(bytes: &[u8], mut i: usize) -> usize {
    while i < bytes.len() && matches!(bytes[i], b' ' | b'\t') {
        i += 1;
    }
    i
}

fn match_sensitive_key(bytes: &[u8], idx: usize) -> Option<usize> {
    if !is_key_boundary_before(bytes, idx) {
        return None;
    }
    for key in SENSITIVE_KEYS {
        let kbytes = key.as_bytes();
        if match_ci_prefix(bytes, idx, kbytes) {
            let after = idx + kbytes.len();
            if after >= bytes.len()
                || !(bytes[after].is_ascii_alphanumeric()
                    || bytes[after] == b'_'
                    || bytes[after] == b'-')
            {
                return Some(kbytes.len());
            }
        }
    }
    // Also treat `?key=...` / `&key=...` query parameters as sensitive (e.g. Google API keys).
    if idx > 0 && matches!(bytes[idx - 1], b'?' | b'&') && match_ci_prefix(bytes, idx, b"key") {
        let after = idx + 3;
        if after < bytes.len() && bytes[after] == b'=' {
            return Some(3);
        }
    }
    None
}

/// Redacts known secret formats (`tami_sk_*`, `Bearer <token>`, and sensitive
/// key/value pairs across JSON, query strings, HTTP headers, and env vars).
pub fn redact_secrets(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;

    while i < bytes.len() {
        // 0. URL userinfo (`scheme://user:pass@host`) anywhere in text.
        if bytes[i..].starts_with(b"://") && i > 0 && bytes[i - 1].is_ascii_alphanumeric() {
            let mut j = i + 3;
            let mut at_pos = None;
            while j < bytes.len()
                && !matches!(
                    bytes[j],
                    b' ' | b'\t' | b'\r' | b'\n' | b'"' | b'\'' | b'<' | b'>' | b')' | b']' | b'}' | b',' | b';' | b'/' | b'?' | b'#'
                )
            {
                if bytes[j] == b'@' {
                    at_pos = Some(j);
                }
                j += 1;
            }
            if let Some(at) = at_pos {
                if at > i + 3 {
                    out.push_str("://");
                    out.push_str(REDACTED);
                    out.push('@');
                    i = at + 1;
                    continue;
                }
            }
        }

        // 1. Direct tami_sk_ tokens anywhere in text.
        if bytes[i..].starts_with(b"tami_sk_") {
            let mut end = i + b"tami_sk_".len();
            while end < bytes.len() && is_token_char(bytes[end]) {
                end += 1;
            }
            if end > i + b"tami_sk_".len() {
                out.push_str(REDACTED);
                i = end;
                continue;
            }
        }

        // 2. Bearer <token> anywhere in text (case-insensitive "Bearer").
        if is_key_boundary_before(bytes, i) && match_ci_prefix(bytes, i, b"bearer") {
            let after_bearer = i + b"bearer".len();
            let mut ws_end = after_bearer;
            while ws_end < bytes.len() && matches!(bytes[ws_end], b' ' | b'\t') {
                ws_end += 1;
            }
            if ws_end > after_bearer && ws_end < bytes.len() && is_bearer_token_char(bytes[ws_end])
            {
                let mut tok_end = ws_end;
                while tok_end < bytes.len() && is_bearer_token_char(bytes[tok_end]) {
                    tok_end += 1;
                }
                out.push_str(&input[i..ws_end]);
                out.push_str(REDACTED);
                i = tok_end;
                continue;
            }
        }

        // 3. Key/value pairs across JSON, query-string, header, and env syntax.
        if let Some(key_len) = match_sensitive_key(bytes, i) {
            let key_end = i + key_len;
            let mut sep_pos = key_end;
            // Optional closing quote on JSON/quoted key, e.g. "api_key": "..."
            let quoted_key = i > 0
                && matches!(bytes[i - 1], b'"' | b'\'')
                && sep_pos < bytes.len()
                && bytes[sep_pos] == bytes[i - 1];
            if quoted_key {
                sep_pos += 1;
            }
            sep_pos = skip_ws(bytes, sep_pos);
            if sep_pos < bytes.len() && matches!(bytes[sep_pos], b':' | b'=') {
                let sep = bytes[sep_pos];
                let val_ws_start = sep_pos + 1;
                let val_start = skip_ws(bytes, val_ws_start);
                if val_start < bytes.len() {
                    let first = bytes[val_start];
                    // Quoted value: "..." or '...'
                    if first == b'"' || first == b'\'' {
                        let quote = first;
                        let mut j = val_start + 1;
                        while j < bytes.len() {
                            if bytes[j] == b'\\' && j + 1 < bytes.len() {
                                j += 2;
                                continue;
                            }
                            if bytes[j] == quote {
                                break;
                            }
                            j += 1;
                        }
                        if j < bytes.len() && bytes[j] == quote {
                            out.push_str(&input[i..=val_start]);
                            if j > val_start + 1 {
                                out.push_str(REDACTED);
                            }
                            out.push(quote as char);
                            i = j + 1;
                            continue;
                        }
                    } else if sep == b':' && !matches!(first, b'{' | b'[' | b',' | b'}' | b']' | b'\r' | b'\n') {
                        // Unquoted header/JSON-like value (skip JSON null/true/false and let Bearer rule handle Bearer <tok>).
                        let rest = &input[val_start..];
                        let is_json_literal = ["null", "true", "false"].iter().any(|lit| {
                            rest.starts_with(lit)
                                && rest.as_bytes().get(lit.len()).is_none_or(|c| {
                                    matches!(c, b',' | b'}' | b']' | b' ' | b'\t' | b'\r' | b'\n')
                                })
                        });
                        let is_bearer = match_ci_prefix(bytes, val_start, b"bearer ")
                            || match_ci_prefix(bytes, val_start, b"bearer\t");
                        if !is_json_literal && !is_bearer {
                            let mut j = val_start;
                            // Handle two-part auth schemes like "Basic <token>" or "Token <token>".
                            if match_ci_prefix(bytes, val_start, b"basic ")
                                || match_ci_prefix(bytes, val_start, b"token ")
                            {
                                j = skip_ws(bytes, val_start + 6);
                            }
                            if input[j..].starts_with(REDACTED)
                                && bytes.get(j + REDACTED.len()).is_none_or(|c| {
                                    matches!(
                                        c,
                                        b' ' | b'\t' | b'\r' | b'\n' | b',' | b';' | b'}' | b']'
                                    )
                                })
                            {
                                out.push_str(&input[i..j + REDACTED.len()]);
                                i = j + REDACTED.len();
                                continue;
                            }
                            let tok_start = j;
                            while j < bytes.len()
                                && !matches!(
                                    bytes[j],
                                    b' ' | b'\t' | b'\r' | b'\n' | b',' | b';' | b'}' | b']'
                                )
                            {
                                j += 1;
                            }
                            if j > tok_start {
                                out.push_str(&input[i..val_start]);
                                out.push_str(REDACTED);
                                i = j;
                                continue;
                            }
                        }
                    } else if sep == b'=' && !matches!(first, b'&' | b'#' | b' ' | b'\t' | b'\r' | b'\n') {
                        // Query-string or env unquoted value.
                        if input[val_start..].starts_with(REDACTED)
                            && bytes.get(val_start + REDACTED.len()).is_none_or(|c| {
                                matches!(
                                    c,
                                    b'&' | b'#' | b' ' | b'\t' | b'\r' | b'\n' | b',' | b';' | b')' | b']' | b'}'
                                )
                            })
                        {
                            out.push_str(&input[i..val_start + REDACTED.len()]);
                            i = val_start + REDACTED.len();
                            continue;
                        }
                        let mut j = val_start;
                        while j < bytes.len()
                            && !matches!(
                                bytes[j],
                                b'&' | b'#' | b' ' | b'\t' | b'\r' | b'\n' | b',' | b';' | b')' | b']' | b'}'
                            )
                        {
                            j += 1;
                        }
                        if j > val_start {
                            out.push_str(&input[i..val_start]);
                            out.push_str(REDACTED);
                            i = j;
                            continue;
                        }
                    }
                }
            }
        }

        // Advance by one UTF-8 char.
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}

/// Sanitizes a URL for logs: keeps `scheme://host[:port]/path`, strips
/// userinfo, and replaces non-empty query/fragment with `?<redacted>`.
pub fn sanitize_url_for_log(raw_url: &str) -> String {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if let Ok(parsed) = Url::parse(trimmed) {
        let has_query_or_fragment = parsed.query().is_some_and(|q| !q.is_empty())
            || parsed.fragment().is_some_and(|f| !f.is_empty());
        let mut clean = parsed;
        let _ = clean.set_username("");
        let _ = clean.set_password(None);
        clean.set_query(None);
        clean.set_fragment(None);
        let mut s = clean.to_string();
        if has_query_or_fragment {
            s.push_str("?<redacted>");
        }
        return s;
    }

    // Fallback for malformed URLs: strip query/fragment and redact any secrets.
    let mut base = trimmed;
    let mut has_q_or_f = false;
    if let Some(pos) = trimmed.find(['?', '#']) {
        if pos + 1 < trimmed.len() {
            has_q_or_f = true;
        }
        base = &trimmed[..pos];
    }
    let mut safe = redact_secrets(base);
    if has_q_or_f {
        safe.push_str("?<redacted>");
    }
    safe
}

/// Formats `SystemTime` as a UTC timestamp `YYYY-MM-DDTHH:MM:SS.mmmZ` without extra crates.
pub(crate) fn format_utc_timestamp(now: SystemTime) -> String {
    let dur = now.duration_since(UNIX_EPOCH).unwrap_or_default();
    let total_secs = dur.as_secs();
    let millis = dur.subsec_millis();
    let days = (total_secs / 86_400) as i64;
    let secs_of_day = total_secs % 86_400;
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;

    // Howard Hinnant civil_from_days (days since 1970-01-01).
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn redacts_tami_sk_and_bearer_tokens() {
        let raw = "auth failed: Authorization: Bearer tami_sk_live_abc123XYZ and Bearer jwt.tok-99/==";
        let out = redact_secrets(raw);
        assert!(!out.contains("tami_sk_live_abc123XYZ"), "{out}");
        assert!(!out.contains("jwt.tok-99/=="), "{out}");
        assert!(out.contains("Bearer [REDACTED]"), "{out}");
    }

    #[test]
    fn redacts_json_query_header_and_env_secrets() {
        let json = r#"{"api_key":"sk-123","apiKey": "sk-456","token":"tok-789","token_count":42}"#;
        let out_json = redact_secrets(json);
        assert!(!out_json.contains("sk-123"), "{out_json}");
        assert!(!out_json.contains("sk-456"), "{out_json}");
        assert!(!out_json.contains("tok-789"), "{out_json}");
        assert!(out_json.contains(r#""token_count":42"#), "{out_json}");
        assert!(out_json.contains(r#""api_key":"[REDACTED]""#), "{out_json}");

        let query = "https://example.com/v1?api_key=abc123&model=flux&token=xyz987";
        let out_q = redact_secrets(query);
        assert!(!out_q.contains("abc123"), "{out_q}");
        assert!(!out_q.contains("xyz987"), "{out_q}");
        assert!(out_q.contains("api_key=[REDACTED]&model=flux&token=[REDACTED]"), "{out_q}");

        let header = "x-api-key: secret-header-val\nAuthorization: Basic dXNlcjpwYXNz";
        let out_h = redact_secrets(header);
        assert!(!out_h.contains("secret-header-val"), "{out_h}");
        assert!(!out_h.contains("dXNlcjpwYXNz"), "{out_h}");
        assert!(out_h.contains("x-api-key: [REDACTED]"), "{out_h}");
        assert!(out_h.contains("Authorization: [REDACTED]"), "{out_h}");

        let env = "FLOW_ROUTER_API_KEY=fr-secret-1 TAMI_API_KEY=\"tami_sk_env_2\"";
        let out_e = redact_secrets(env);
        assert!(!out_e.contains("fr-secret-1"), "{out_e}");
        assert!(!out_e.contains("tami_sk_env_2"), "{out_e}");
        assert!(out_e.contains("FLOW_ROUTER_API_KEY=[REDACTED]"), "{out_e}");
        assert!(out_e.contains("TAMI_API_KEY=\"[REDACTED]\""), "{out_e}");
    }

    #[test]
    fn sanitize_url_strips_userinfo_query_and_fragment() {
        assert_eq!(
            sanitize_url_for_log("https://user:pass@tami.demover.site:8443/api/v1/games?api_key=secret#top"),
            "https://tami.demover.site:8443/api/v1/games?<redacted>"
        );
        assert_eq!(
            sanitize_url_for_log("https://tami.demover.site/api/v1/games"),
            "https://tami.demover.site/api/v1/games"
        );
        assert_eq!(
            sanitize_url_for_log("https://example.com/path#frag"),
            "https://example.com/path?<redacted>"
        );
    }

    #[test]
    fn redacts_embedded_url_userinfo_and_query_key_params() {
        let raw = "request failed: https://alice:secretpass@generativelanguage.googleapis.com/v1beta/models?key=AIzaSySecret123&access_token=ya29.secret: connection refused";
        let out = redact_secrets(raw);
        assert!(!out.contains("alice"), "{out}");
        assert!(!out.contains("secretpass"), "{out}");
        assert!(!out.contains("AIzaSySecret123"), "{out}");
        assert!(!out.contains("ya29.secret"), "{out}");
        assert!(out.contains("https://[REDACTED]@generativelanguage.googleapis.com/v1beta/models?key=[REDACTED]&access_token=[REDACTED]"), "{out}");
    }

    #[test]
    fn redacts_embedded_url_userinfo_with_multiple_at_signs() {
        let raw = "err https://alice@corp.com:secretpass@api.example.com/v1?key=AIza123";
        let out = redact_secrets(raw);
        assert_eq!(
            out,
            "err https://[REDACTED]@api.example.com/v1?key=[REDACTED]"
        );
        assert_eq!(redact_secrets(&out), out);
    }

    #[test]
    fn redact_secrets_is_idempotent() {
        let samples = [
            "err api_key=secret&token=tok123&key=AIza123",
            "Authorization: Bearer tami_sk_live_abc123",
            "Authorization: Basic dXNlcjpwYXNz",
            r#"{"api_key":"sk-123","token":"tok-456"}"#,
            "https://user:pass@example.com/v1?key=AIzaSecret&access_token=abc",
        ];
        for sample in samples {
            let once = redact_secrets(sample);
            let twice = redact_secrets(&once);
            assert_eq!(twice, once, "non-idempotent redaction for: {sample}");
            assert!(!once.contains("[REDACTED]]"), "mangled output: {once}");
        }
    }

    #[test]
    fn format_utc_timestamp_matches_known_epoch_and_date() {
        assert_eq!(
            format_utc_timestamp(UNIX_EPOCH),
            "1970-01-01T00:00:00.000Z"
        );
        // 2026-12-16T08:33:33.125Z
        // Days from 1970-01-01 to 2026-12-16: 20803 days -> 20803 * 86400 + 8*3600 + 33*60 + 33 = 1797410013
        let ts = UNIX_EPOCH + Duration::from_millis(1_797_410_013_125);
        assert_eq!(format_utc_timestamp(ts), "2026-12-16T08:33:33.125Z");
    }
}
