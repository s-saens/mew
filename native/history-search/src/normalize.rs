use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

pub const MAX_HISTORY_QUERY_LENGTH: usize = 256;

const CONCEPTS: &[&[&str]] = &[
    &[
        "에이전트패널",
        "에이전트창",
        "agentpanel",
        "agent pane",
        "agent window",
        "AI 패널",
    ],
    &[
        "히스토리",
        "대화기록",
        "대화이력",
        "conversation history",
        "chat history",
        "session history",
    ],
    &["파일탐색기", "파일트리", "file explorer", "file tree"],
    &[
        "대기열",
        "대기큐",
        "메시지큐",
        "message queue",
        "queued messages",
    ],
    &["첨부파일", "파일첨부", "attachment", "attached file"],
    &["예약작업", "반복작업", "scheduled task", "cron"],
    &["단축키", "키보드바로가기", "keyboard shortcut", "hotkey"],
    &["설정", "settings", "configuration"],
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionSearchResult {
    #[serde(rename = "sessionId")]
    pub session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub runtime: Option<String>,
    pub title: Option<String>,
    #[serde(rename = "updatedAt", skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snippet: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score: Option<i64>,
}

/// Truncates a string to at most `max_utf16` UTF-16 code units (matching JS `String.prototype.slice`).
pub fn slice_utf16(text: &str, max_utf16: usize) -> &str {
    let mut units = 0usize;
    for (idx, ch) in text.char_indices() {
        let len = ch.len_utf16();
        if units + len > max_utf16 {
            return &text[..idx];
        }
        units += len;
    }
    text
}

pub fn normalize_history_search(text: &str) -> String {
    text.nfkc()
        .flat_map(|c| c.to_lowercase())
        .filter(|c| c.is_alphabetic() || c.is_numeric())
        .collect()
}

pub fn history_search_terms(query: &str) -> Vec<Vec<String>> {
    let trimmed = slice_utf16(query.trim(), MAX_HISTORY_QUERY_LENGTH);
    let compact = normalize_history_search(trimmed);
    if compact.is_empty() {
        return Vec::new();
    }
    let terms: Vec<String> = trimmed
        .split_whitespace()
        .map(normalize_history_search)
        .filter(|s| !s.is_empty())
        .take(8)
        .collect();
    let mut raw_groups: Vec<Vec<String>> = Vec::new();
    raw_groups.push(vec![compact.clone()]);
    if !terms.is_empty() {
        raw_groups.push(terms);
    }
    for aliases in CONCEPTS {
        let normalized: Vec<String> = aliases.iter().map(|a| normalize_history_search(a)).collect();
        let Some(matched) = normalized.iter().find(|alias| compact.contains(alias.as_str())) else {
            continue;
        };
        let remainder = compact.replacen(matched.as_str(), "", 1);
        for alias in *aliases {
            let mut expanded: Vec<String> = alias
                .split_whitespace()
                .map(normalize_history_search)
                .filter(|s| !s.is_empty())
                .collect();
            if !remainder.is_empty() {
                expanded.push(remainder.clone());
            }
            if !expanded.is_empty() {
                raw_groups.push(expanded);
            }
        }
    }
    let mut seen = HashSet::new();
    let mut unique = Vec::new();
    for g in raw_groups {
        if g.is_empty() {
            continue;
        }
        if seen.insert(g.clone()) {
            unique.push(g);
            if unique.len() >= 20 {
                break;
            }
        }
    }
    unique
}

pub fn score_history_search(text: &str, query: &str) -> i64 {
    let normalized = normalize_history_search(text);
    let mut score = 0i64;
    for (index, group) in history_search_terms(query).iter().enumerate() {
        if group.iter().all(|term| normalized.contains(term.as_str())) {
            score = score.max(100 - index as i64);
        }
    }
    score
}

pub fn history_session_id_score(id: &str, query: &str) -> i64 {
    let value = normalize_history_search(query);
    if value.is_empty() {
        return 0;
    }
    let normalized = normalize_history_search(id);
    if normalized == value {
        10_000
    } else if normalized.contains(&value) {
        5_000
    } else {
        0
    }
}

pub fn history_search_snippet(text: &str, query: &str) -> String {
    // Collapse whitespace runs to a single space, matching `text.replace(/\s+/gu, ' ').trim()`.
    let flat: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let normalized = normalize_history_search(&flat);
    let groups = history_search_terms(query);
    let matched_group = groups
        .iter()
        .find(|terms| terms.iter().all(|term| normalized.contains(term.as_str())));

    // Measure match index in UTF-16 code units of `normalized` to mirror JS `indexOf`.
    let match_pos_utf16: usize = matched_group
        .and_then(|terms| {
            terms
                .iter()
                .filter_map(|t| normalized.find(t.as_str()))
                .map(|byte_idx| normalized[..byte_idx].encode_utf16().count())
                .min()
        })
        .unwrap_or(0);

    let flat_u16: Vec<u16> = flat.encode_utf16().collect();
    let mut offset_u16 = 0usize;
    let mut position_u16 = 0usize;
    for ch in flat.chars() {
        if position_u16 >= match_pos_utf16 {
            break;
        }
        let mut buf = [0u8; 4];
        let s = ch.encode_utf8(&mut buf);
        position_u16 += normalize_history_search(s).encode_utf16().count();
        offset_u16 += ch.len_utf16();
    }

    let start = offset_u16.saturating_sub(45);
    let end = flat_u16.len().min(start + 180);
    let slice = String::from_utf16_lossy(&flat_u16[start..end]);
    let prefix = if start > 0 { "…" } else { "" };
    let suffix = if end < flat_u16.len() { "…" } else { "" };
    format!("{prefix}{slice}{suffix}")
}

pub fn merge_session_search_results(
    results: Vec<SessionSearchResult>,
    query: &str,
    limit: usize,
) -> Vec<SessionSearchResult> {
    let has_query = !query.trim().is_empty();
    let mut unique: HashMap<String, SessionSearchResult> = HashMap::new();

    for res in results {
        let title_str = res.title.as_deref().unwrap_or("");
        let score = res
            .score
            .unwrap_or(0)
            .max(history_session_id_score(&res.session_id, query))
            .max(score_history_search(title_str, query));
        if has_query && score == 0 {
            continue;
        }
        let mut next = res;
        next.score = Some(score);

        if let Some(prev) = unique.get(&next.session_id).cloned() {
            let prev_score = prev.score.unwrap_or(0);
            let best = if score > prev_score {
                next.clone()
            } else {
                prev.clone()
            };
            let runtime = best
                .runtime
                .clone()
                .or(prev.runtime.clone())
                .or(next.runtime.clone());
            let title = best
                .title
                .clone()
                .filter(|s| !s.is_empty())
                .or_else(|| prev.title.clone().filter(|s| !s.is_empty()))
                .or_else(|| next.title.clone().filter(|s| !s.is_empty()));
            let snippet = best
                .snippet
                .clone()
                .filter(|s| !s.is_empty())
                .or_else(|| prev.snippet.clone().filter(|s| !s.is_empty()))
                .or_else(|| next.snippet.clone().filter(|s| !s.is_empty()));
            let updated_at = match (&prev.updated_at, &next.updated_at) {
                (Some(a), Some(b)) => Some(if a >= b { a.clone() } else { b.clone() }),
                (Some(a), None) => Some(a.clone()),
                (None, Some(b)) => Some(b.clone()),
                (None, None) => None,
            };
            unique.insert(
                best.session_id.clone(),
                SessionSearchResult {
                    session_id: best.session_id,
                    cwd: best.cwd.or(prev.cwd).or(next.cwd),
                    runtime,
                    title,
                    updated_at,
                    snippet,
                    score: best.score,
                },
            );
        } else {
            unique.insert(next.session_id.clone(), next);
        }
    }

    let mut list: Vec<SessionSearchResult> = unique.into_values().collect();
    list.sort_by(|left, right| {
        if has_query {
            let s_cmp = right.score.unwrap_or(0).cmp(&left.score.unwrap_or(0));
            if s_cmp != std::cmp::Ordering::Equal {
                return s_cmp;
            }
        }
        let u_cmp = right
            .updated_at
            .as_deref()
            .unwrap_or("")
            .cmp(left.updated_at.as_deref().unwrap_or(""));
        if u_cmp != std::cmp::Ordering::Equal {
            return u_cmp;
        }
        left.session_id.cmp(&right.session_id)
    });
    list.truncate(limit);
    list
}

/// Formats epoch milliseconds as exact JS `new Date(ms).toISOString()` (`YYYY-MM-DDTHH:MM:SS.sssZ`).
pub fn format_iso_millis(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let millis = ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    let hour = sod / 3600;
    let minute = (sod % 3600) / 60;
    let second = sod % 60;

    // Howard Hinnant's civil_from_days algorithm.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_nfkc_korean_and_expands_concepts() {
        assert_eq!(normalize_history_search("에이전트 패널!"), "에이전트패널");
        assert_eq!(normalize_history_search("History 검색 🚀"), "history검색");
        let groups = history_search_terms("에이전트패널");
        assert!(groups.iter().any(|g| g == &vec!["agentpanel".to_string()]));
        assert!(groups
            .iter()
            .any(|g| g == &vec!["agent".to_string(), "panel".to_string()] || g == &vec!["agent".to_string(), "pane".to_string()]));
    }

    #[test]
    fn formats_iso_timestamp_matching_js() {
        assert_eq!(format_iso_millis(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            format_iso_millis(1_793_145_600_123),
            "2026-10-28T00:00:00.123Z"
        );
    }
}
