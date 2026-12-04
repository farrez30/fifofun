//! `parseIdAmount` and `sumSen` from `src/lib/money`.
//!
//! Sen are `i128`. The TypeScript uses bigint, which has no ceiling; i128 runs
//! out at 1.7e38 sen, twenty-two orders of magnitude past `MAX_SEN`, and an
//! amount that large is refused instead of wrapping.

use crate::js;

pub type Sen = i128;

pub const TOO_LARGE: &str = "Amount is too large to hold exactly";

fn strip_minus(s: &str) -> Option<&str> {
    s.strip_prefix('-').map(js::trim_start)
}

/// Parses Indonesian-formatted money ("1.552.574,00") into sen.
pub fn parse_id_amount(raw: &str) -> Result<Sen, String> {
    let replaced = raw.replace('\u{A0}', " ");
    let mut s = js::trim(&replaced);
    if s.is_empty() {
        return Err("Cannot parse an empty amount".into());
    }
    let mut negative = false;
    if let Some(rest) = strip_minus(s) {
        negative = true;
        s = rest;
    }
    // /^(?:IDR|Rp)\.?\s*/i
    for prefix in ["IDR", "Rp"] {
        if js::starts_with_ci(s, prefix) {
            s = &s[prefix.len()..];
            s = s.strip_prefix('.').unwrap_or(s);
            s = js::trim_start(s);
            break;
        }
    }
    if let Some(rest) = strip_minus(s) {
        negative = true;
        s = rest;
    }
    let body = js::trim(s);
    let refuse = || format!("Not an id-ID amount: {}", js::json_string(raw));

    let (int_part, dec_part) = match body.split_once(',') {
        Some((i, d)) => (i, Some(d)),
        None => (body, None),
    };
    if let Some(d) = dec_part {
        if d.is_empty() || d.len() > 2 || !d.bytes().all(|b| b.is_ascii_digit()) {
            return Err(refuse());
        }
    }
    let all_digits = |p: &str| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit());
    let groups: Vec<&str> = int_part.split('.').collect();
    let grouped = groups.len() >= 2
        && (1..=3).contains(&groups[0].len())
        && all_digits(groups[0])
        && groups[1..].iter().all(|g| g.len() == 3 && all_digits(g));
    if !(grouped || all_digits(int_part)) {
        return Err(refuse());
    }

    let mut sen: Sen = 0;
    for b in int_part.bytes().filter(u8::is_ascii_digit) {
        sen = sen.checked_mul(10).and_then(|v| v.checked_add((b - b'0') as Sen)).ok_or(TOO_LARGE)?;
    }
    sen = sen.checked_mul(100).ok_or(TOO_LARGE)?;
    // "5" means 50 sen, "05" means 5 sen. Pad right, never left.
    let frac = match dec_part {
        Some(d) if d.len() == 1 => (d.as_bytes()[0] - b'0') as Sen * 10,
        Some(d) => d.parse::<Sen>().expect("two digits"),
        None => 0,
    };
    sen = sen.checked_add(frac).ok_or(TOO_LARGE)?;
    Ok(if negative { -sen } else { sen })
}

pub fn sum(values: impl IntoIterator<Item = Sen>) -> Result<Sen, String> {
    values.into_iter().try_fold(0 as Sen, |acc, v| acc.checked_add(v).ok_or_else(|| TOO_LARGE.into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_indonesian_amounts() {
        assert_eq!(parse_id_amount("1.552.574,00").unwrap(), 155257400);
        assert_eq!(parse_id_amount("113.458,07").unwrap(), 11345807);
        assert_eq!(parse_id_amount("1000,5").unwrap(), 100050);
        assert_eq!(parse_id_amount("Rp 1.000").unwrap(), 100000);
        assert_eq!(parse_id_amount("-Rp1.000").unwrap(), -100000);
        assert_eq!(parse_id_amount("Rp -1.000").unwrap(), -100000);
        assert_eq!(parse_id_amount("IDR. 5").unwrap(), 500);
        assert_eq!(parse_id_amount("\u{A0}7\u{A0}").unwrap(), 700);
    }

    #[test]
    fn refuses_what_the_typescript_refuses() {
        assert_eq!(parse_id_amount("  ").unwrap_err(), "Cannot parse an empty amount");
        assert_eq!(parse_id_amount("1552574.5").unwrap_err(), "Not an id-ID amount: \"1552574.5\"");
        assert!(parse_id_amount("1.55,00").is_err());
        assert!(parse_id_amount("1,000").is_err());
        assert!(parse_id_amount("1.000.").is_err());
    }

    #[test]
    fn overflow_is_an_error_not_a_wrap() {
        assert_eq!(parse_id_amount(&"9".repeat(60)).unwrap_err(), TOO_LARGE);
        assert!(sum([i128::MAX, 1]).is_err());
    }
}
