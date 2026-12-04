//! The parts of `src/lib/datetime` the statement reader uses.
//!
//! Instants are milliseconds since the epoch, which is what a JavaScript Date
//! holds. `Date.UTC` reads a year from 0 to 99 as 1900 to 1999, and the
//! TypeScript calls it with whatever four digits the statement printed, so a
//! year of "0024" lands in 1924 there and has to land in 1924 here.

use crate::js;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CalendarDate {
    pub year: i64,
    pub month: i64,
    pub day: i64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WallTime {
    pub hour: i64,
    pub minute: i64,
    pub second: i64,
}

const MIDNIGHT: WallTime = WallTime { hour: 0, minute: 0, second: 0 };
const JAKARTA_OFFSET_MINUTES: i64 = 7 * 60;
const DAY_MS: i64 = 86_400_000;

fn utc_year(year: i64) -> i64 {
    if (0..=99).contains(&year) { 1900 + year } else { year }
}

/// Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's
/// `days_from_civil`), month 1-12.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + if m <= 2 { 1 } else { 0 }, m, d)
}

/// `daysInMonth`, via `Date.UTC(year, month, 0)` and its two-digit years.
pub fn days_in_month(year: i64, month: i64) -> i64 {
    let y = utc_year(year);
    let (ny, nm) = if month == 12 { (y + 1, 1) } else { (y, month + 1) };
    days_from_civil(ny, nm, 1) - days_from_civil(y, month, 1)
}

const MONTHS: [(&str, i64); 16] = [
    ("jan", 1),
    ("feb", 2),
    ("mar", 3),
    ("apr", 4),
    ("may", 5),
    ("mei", 5),
    ("jun", 6),
    ("jul", 7),
    ("aug", 8),
    ("agu", 8),
    ("sep", 9),
    ("oct", 10),
    ("okt", 10),
    ("nov", 11),
    ("dec", 12),
    ("des", 12),
];

fn digits(s: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
}

/// Parses "01 Mar 2026" or "19 Agu 2026".
pub fn parse_short_date(raw: &str) -> Result<CalendarDate, String> {
    let s = js::collapse_ws(js::trim(raw));
    let parts: Vec<&str> = s.split(' ').collect();
    let shaped = parts.len() == 3
        && digits(parts[0], 1, 2)
        && parts[1].len() == 3
        && parts[1].bytes().all(|b| b.is_ascii_alphabetic())
        && digits(parts[2], 4, 4);
    if !shaped {
        return Err(format!("Not a short date: {}", js::json_string(raw)));
    }
    let lower = parts[1].to_ascii_lowercase();
    let Some(&(_, month)) = MONTHS.iter().find(|(name, _)| *name == lower) else {
        return Err(format!("Unknown month abbreviation: {}", js::json_string(parts[1])));
    };
    let year: i64 = parts[2].parse().expect("four digits");
    let day: i64 = parts[0].parse().expect("one or two digits");
    if day < 1 || day > days_in_month(year, month) {
        return Err(format!(
            "Day {day} does not exist in {month}/{year} (from {})",
            js::json_string(raw)
        ));
    }
    Ok(CalendarDate { year, month, day })
}

/// Parses "02:51:00 WIB", the time-only continuation row.
pub fn parse_wib_time(raw: &str) -> Result<WallTime, String> {
    let s = js::collapse_ws(js::trim(raw));
    let b = s.as_bytes();
    let refuse = || format!("Not a WIB time: {}", js::json_string(raw));
    let shaped = b.len() >= 8
        && b[2] == b':'
        && b[5] == b':'
        && [0, 1, 3, 4, 6, 7].iter().all(|&i| b[i].is_ascii_digit());
    if !shaped {
        return Err(refuse());
    }
    let (h, m, sec) = (&s[0..2], &s[3..5], &s[6..8]);
    let rest = &s[8..];
    if !(rest.is_empty() || js::eq_ci(rest, "WIB") || js::eq_ci(rest, " WIB")) {
        return Err(refuse());
    }
    let (hour, minute, second): (i64, i64, i64) = (h.parse().unwrap(), m.parse().unwrap(), sec.parse().unwrap());
    if hour > 23 || minute > 59 || second > 59 {
        return Err(format!("Time out of range: {}", js::json_string(raw)));
    }
    Ok(WallTime { hour, minute, second })
}

/// Combines a Jakarta wall-clock date and time into epoch milliseconds.
pub fn to_jakarta_instant(date: CalendarDate, time: Option<WallTime>) -> i64 {
    let t = time.unwrap_or(MIDNIGHT);
    let days = days_from_civil(utc_year(date.year), date.month, 1) + date.day - 1;
    days * DAY_MS + ((t.hour * 60 + t.minute - JAKARTA_OFFSET_MINUTES) * 60 + t.second) * 1000
}

/// `Date.prototype.toISOString`.
pub fn iso_string(ms: i64) -> String {
    let days = ms.div_euclid(DAY_MS);
    let rem = ms.rem_euclid(DAY_MS);
    let (y, m, d) = civil_from_days(days);
    let year = if (0..=9999).contains(&y) {
        format!("{y:04}")
    } else {
        format!("{}{:06}", if y < 0 { '-' } else { '+' }, y.abs())
    };
    format!(
        "{year}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3_600_000,
        rem / 60_000 % 60,
        rem / 1000 % 60,
        rem % 1000
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_dates_and_times() {
        assert_eq!(parse_short_date(" 01  Mar 2026 ").unwrap(), CalendarDate { year: 2026, month: 3, day: 1 });
        assert_eq!(parse_short_date("19 Agu 2026").unwrap().month, 8);
        assert!(parse_short_date("30 Feb 2026").is_err());
        assert_eq!(parse_short_date("29 Feb 2024").unwrap().day, 29);
        assert_eq!(parse_wib_time("02:51:00 WIB").unwrap(), WallTime { hour: 2, minute: 51, second: 0 });
        assert!(parse_wib_time("24:00:00").is_err());
        assert!(parse_wib_time("2:51:00").is_err());
    }

    #[test]
    fn two_digit_years_follow_date_utc() {
        // 1900 is not a leap year, and Date.UTC reads year 0 as 1900.
        assert!(parse_short_date("29 Feb 0000").is_err());
        assert_eq!(iso_string(to_jakarta_instant(CalendarDate { year: 24, month: 1, day: 1 }, None)), "1923-12-31T17:00:00.000Z");
    }

    #[test]
    fn instants_match_the_typescript() {
        let at = to_jakarta_instant(
            CalendarDate { year: 2026, month: 3, day: 1 },
            Some(WallTime { hour: 16, minute: 59, second: 49 }),
        );
        assert_eq!(iso_string(at), "2026-03-01T09:59:49.000Z");
        assert_eq!(iso_string(to_jakarta_instant(CalendarDate { year: 2026, month: 3, day: 1 }, None)), "2026-02-28T17:00:00.000Z");
    }
}
