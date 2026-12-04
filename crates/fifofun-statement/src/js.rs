//! The handful of JavaScript built-ins whose exact behaviour the TypeScript
//! pipeline leans on.
//!
//! Parity with the TypeScript reader is the whole point of this crate, and most
//! of the ways two implementations drift apart hide in places like these: what
//! counts as whitespace for `trim()` and `\s`, how `Number("0x1F")` reads, how a
//! double prints in a template literal. Each helper below copies the ECMAScript
//! definition rather than the nearest Rust equivalent, which differs in small
//! ways (`char::is_whitespace` includes U+0085 and leaves out U+FEFF, for one).

/// WhiteSpace and LineTerminator from ECMA-262, which is what `trim()` strips
/// and what `\s` matches.
pub fn is_ws(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n'
            | '\u{0B}'
            | '\u{0C}'
            | '\r'
            | ' '
            | '\u{A0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200A}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202F}'
            | '\u{205F}'
            | '\u{3000}'
            | '\u{FEFF}'
    )
}

pub fn trim(s: &str) -> &str {
    s.trim_matches(is_ws)
}

pub fn trim_start(s: &str) -> &str {
    s.trim_start_matches(is_ws)
}

/// `s.length`, which counts UTF-16 code units rather than characters.
pub fn len16(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// `text.replace(/\s+/g, ' ')`.
pub fn collapse_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_ws = false;
    for c in s.chars() {
        if is_ws(c) {
            if !in_ws {
                out.push(' ');
            }
            in_ws = true;
        } else {
            out.push(c);
            in_ws = false;
        }
    }
    out
}

/// `JSON.stringify(s)` for a string: quotes, backslash and control characters
/// escaped, everything else (U+2028 and DEL included) left as it is.
pub fn json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// `Number(s)`, the StringToNumber conversion.
pub fn to_number(s: &str) -> f64 {
    let t = trim(s);
    if t.is_empty() {
        return 0.0;
    }
    let b = t.as_bytes();
    if b.len() > 2 && b[0] == b'0' {
        let radix = match b[1] {
            b'x' | b'X' => 16,
            b'o' | b'O' => 8,
            b'b' | b'B' => 2,
            _ => 0,
        };
        if radix != 0 {
            let digits = &t[2..];
            return if digits.chars().all(|c| c.is_digit(radix)) {
                digits_to_f64(digits, radix)
            } else {
                f64::NAN
            };
        }
    }
    let (sign, body) = match b[0] {
        b'+' => (1.0, &t[1..]),
        b'-' => (-1.0, &t[1..]),
        _ => (1.0, t),
    };
    if body == "Infinity" {
        return sign * f64::INFINITY;
    }
    if !is_decimal_literal(body) {
        return f64::NAN;
    }
    // The grammar has been checked, so Rust's parser only does the rounding,
    // which it does correctly; it never sees "inf" or "nan" here.
    sign * body.parse::<f64>().unwrap_or(f64::NAN)
}

/// StrUnsignedDecimalLiteral without `Infinity`: `1`, `1.`, `.5`, `1.5e-3`.
fn is_decimal_literal(s: &str) -> bool {
    let b = s.as_bytes();
    let mut i = 0;
    let int_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i - int_start;
    let mut frac_digits = 0;
    if i < b.len() && b[i] == b'.' {
        i += 1;
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        frac_digits = i - start;
    }
    if int_digits + frac_digits == 0 {
        return false;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == start {
            return false;
        }
    }
    i == b.len()
}

/// The exact value of a binary, octal or hexadecimal digit string, rounded to
/// the nearest double the way the spec asks (ties to even), however long it is.
fn digits_to_f64(digits: &str, radix: u32) -> f64 {
    if radix == 10 {
        return digits.parse::<f64>().unwrap_or(f64::NAN);
    }
    let per_digit = radix.trailing_zeros();
    let mut bits: Vec<bool> = Vec::new();
    for c in digits.chars() {
        let v = c.to_digit(radix).expect("checked by the caller");
        for k in (0..per_digit).rev() {
            let bit = (v >> k) & 1 == 1;
            if bits.is_empty() && !bit {
                continue;
            }
            bits.push(bit);
        }
    }
    if bits.is_empty() {
        return 0.0;
    }
    if bits.len() <= 53 {
        return bits.iter().fold(0u64, |acc, &b| acc << 1 | b as u64) as f64;
    }
    let mut mantissa = bits[..53].iter().fold(0u64, |acc, &b| acc << 1 | b as u64);
    let half = bits[53];
    let sticky = bits[54..].iter().any(|&b| b);
    if half && (sticky || mantissa & 1 == 1) {
        mantissa += 1;
    }
    if bits.len() > 1024 {
        return f64::INFINITY;
    }
    let exponent = (bits.len() - 53) as i32;
    (mantissa as f64) * 2f64.powi(exponent)
}

/// `parseInt(s, radix)` for radix 10 or 16.
pub fn parse_int(s: &str, radix: u32) -> f64 {
    let mut t = trim_start(s);
    let mut sign = 1.0;
    if let Some(rest) = t.strip_prefix('-') {
        sign = -1.0;
        t = rest;
    } else if let Some(rest) = t.strip_prefix('+') {
        t = rest;
    }
    if radix == 16 {
        if let Some(rest) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
            t = rest;
        }
    }
    let end = t.find(|c: char| !c.is_digit(radix)).unwrap_or(t.len());
    if end == 0 {
        return f64::NAN;
    }
    sign * digits_to_f64(&t[..end], radix)
}

/// `Number.prototype.toString()` with no radix, the way a template literal
/// prints a number.
pub fn number_to_string(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x == 0.0 {
        return "0".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    let sign = if x < 0.0 { "-" } else { "" };
    // `{:e}` gives the shortest digits that round-trip, which is also what
    // ECMAScript asks for; only the layout around them differs.
    let sci = format!("{:e}", x.abs());
    let (mantissa, exp) = sci.split_once('e').expect("LowerExp always has an exponent");
    let digits: String = mantissa.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = exp.parse::<i32>().expect("a decimal exponent") + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let e = n - 1;
        let e_sign = if e >= 0 { '+' } else { '-' };
        if k == 1 {
            format!("{digits}e{e_sign}{}", e.abs())
        } else {
            format!("{}.{}e{e_sign}{}", &digits[..1], &digits[1..], e.abs())
        }
    };
    format!("{sign}{body}")
}

/// `Math.round`: ties go towards positive infinity, and anything in [-0.5, 0)
/// comes back as negative zero.
pub fn math_round(x: f64) -> f64 {
    if !x.is_finite() || x == 0.0 {
        return x;
    }
    let floor = x.floor();
    let r = if x - floor >= 0.5 { floor + 1.0 } else { floor };
    if r == 0.0 && x < 0.0 { -0.0 } else { r }
}

/// ASCII-only case folding, which is all `/i` does for ASCII patterns without
/// the `u` flag: a non-ASCII letter never matches an ASCII one.
pub fn starts_with_ci(s: &str, prefix: &str) -> bool {
    s.len() >= prefix.len() && s.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
}

pub fn eq_ci(s: &str, other: &str) -> bool {
    s.len() == other.len() && s.as_bytes().eq_ignore_ascii_case(other.as_bytes())
}

pub fn contains_ci(s: &str, needle: &str) -> bool {
    s.as_bytes()
        .windows(needle.len().max(1))
        .any(|w| w.eq_ignore_ascii_case(needle.as_bytes()))
        && !needle.is_empty()
}

/// `\w` without the `u` flag.
pub fn is_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Whether a `\b` sits at byte offset `at` of `s`.
pub fn word_boundary(s: &str, at: usize) -> bool {
    let before = s[..at].chars().next_back().is_some_and(is_word);
    let after = s[at..].chars().next().is_some_and(is_word);
    before != after
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn number_reads_like_javascript() {
        assert_eq!(to_number("1552574.5"), 1552574.5);
        assert_eq!(to_number("  12 "), 12.0);
        assert_eq!(to_number(""), 0.0);
        assert_eq!(to_number("\u{FEFF}7"), 7.0);
        assert_eq!(to_number("0x1F"), 31.0);
        assert_eq!(to_number("0b101"), 5.0);
        assert_eq!(to_number("0o17"), 15.0);
        assert!(to_number("-0x1F").is_nan());
        assert_eq!(to_number("1."), 1.0);
        assert_eq!(to_number(".5"), 0.5);
        assert_eq!(to_number("-Infinity"), f64::NEG_INFINITY);
        assert!(to_number("inf").is_nan());
        assert!(to_number("1_000").is_nan());
        assert!(to_number("1e").is_nan());
        assert_eq!(to_number("1e400"), f64::INFINITY);
        assert!(to_number("-0").is_sign_negative());
        // Longer than a double holds: rounded, not truncated.
        assert_eq!(to_number("0x20000000000001"), 9007199254740992.0);
        assert_eq!(to_number("0x20000000000003"), 9007199254740996.0);
    }

    #[test]
    fn numbers_print_like_javascript() {
        assert_eq!(number_to_string(17179869184.0), "17179869184");
        assert_eq!(number_to_string(1e21), "1e+21");
        assert_eq!(number_to_string(1.5e300), "1.5e+300");
        assert_eq!(number_to_string(18446744073709551615.0), "18446744073709552000");
        assert_eq!(number_to_string(0.000001), "0.000001");
        assert_eq!(number_to_string(0.0000001), "1e-7");
        assert_eq!(number_to_string(-0.0), "0");
        assert_eq!(number_to_string(1552574.5), "1552574.5");
        assert_eq!(number_to_string(f64::INFINITY), "Infinity");
    }

    #[test]
    fn rounding_matches_math_round() {
        assert_eq!(math_round(2.5), 3.0);
        assert_eq!(math_round(-2.5), -2.0);
        assert!(math_round(-0.4).is_sign_negative());
        assert_eq!(math_round(0.49999999999999994), 0.0);
    }

    #[test]
    fn parse_int_is_lenient_like_javascript() {
        assert_eq!(parse_int("12abc", 10), 12.0);
        assert_eq!(parse_int(" -0x1F", 16), -31.0);
        assert!(parse_int("x", 10).is_nan());
    }

    #[test]
    fn whitespace_is_the_ecmascript_set() {
        assert_eq!(trim("\u{FEFF}\u{A0} a \u{3000}"), "a");
        // U+0085 is whitespace to Rust and not to JavaScript.
        assert_eq!(trim("\u{85}a"), "\u{85}a");
        assert_eq!(collapse_ws("a \n\t b"), "a b");
    }
}
