//! `src/lib/statement/mandiri-xlsx.ts`: the Livin' e-Statement layout.

use crate::Failure;
use crate::datetime::{self, CalendarDate};
use crate::js;
use crate::money::{self, Sen};
use crate::xlsx::{Cell, Kind, Sheet};

pub struct Header {
    pub account_holder: String,
    pub branch: String,
    pub product_name: String,
    pub account_number: String,
    pub currency: String,
    pub period_start: CalendarDate,
    pub period_end: CalendarDate,
    pub issued_on: Option<CalendarDate>,
    pub opening_balance: Sen,
    pub total_in: Sen,
    pub total_out: Sen,
    pub closing_balance: Sen,
}

#[derive(Clone)]
pub struct Row {
    /// A JavaScript number in the original: `Math.round` of a stored number
    /// can be -0 or Infinity, and both print differently from an integer.
    pub no: Option<f64>,
    pub sheet_row: usize,
    pub occurred_at: i64,
    pub date: CalendarDate,
    pub has_time: bool,
    pub description: String,
    pub lines: Vec<String>,
    pub amount_in: Sen,
    pub amount_out: Sen,
    pub balance_after: Sen,
}

pub struct Issue {
    pub kind: &'static str,
    pub message: String,
    pub sheet_row: Option<usize>,
    pub expected: Sen,
    pub actual: Sen,
}

pub struct Reconciliation {
    pub ok: bool,
    pub issues: Vec<Issue>,
    pub sum_in: Sen,
    pub sum_out: Sen,
}

pub struct Statement {
    pub header: Header,
    pub rows: Vec<Row>,
    pub reconciliation: Reconciliation,
}

fn parse_error(message: String) -> Failure {
    Failure::Parse(message)
}

fn is_filler(cell: &Cell) -> bool {
    cell.kind == Kind::Empty || cell.text.chars().all(|c| c == ':' || js::is_ws(c))
}

fn normalise(text: &str) -> String {
    js::trim(&js::collapse_ws(&text.replace('\u{A0}', " "))).to_string()
}

/// The first meaningful cell to the right of a cell whose text is `label`.
fn find_labeled(sheet: &Sheet, label: &str) -> Option<String> {
    for row in &sheet.rows {
        for (c, cell) in row.iter().enumerate() {
            if cell.kind == Kind::Empty || !js::eq_ci(&normalise(&cell.text), label) {
                continue;
            }
            if let Some(value) = row[c + 1..].iter().find(|k| !is_filler(k)) {
                return Some(normalise(&value.text));
            }
        }
    }
    None
}

fn require_labeled(sheet: &Sheet, label: &str, what: &str) -> Result<String, Failure> {
    find_labeled(sheet, label)
        .ok_or_else(|| parse_error(format!("E-Statement ini tidak mencantumkan {what}")))
}

/// `\d{1,2}\s+[A-Za-z]{3}\s+\d{4}` at the start of an already normalised
/// string, returning how many bytes it took.
fn short_date_prefix(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() && i < 2 && b[i].is_ascii_digit() {
        i += 1;
    }
    if i == 0 || b.get(i) != Some(&b' ') {
        return None;
    }
    i += 1;
    if b.len() < i + 3 || !b[i..i + 3].iter().all(u8::is_ascii_alphabetic) || b.get(i + 3) != Some(&b' ') {
        return None;
    }
    i += 4;
    if b.len() < i + 4 || !b[i..i + 4].iter().all(u8::is_ascii_digit) {
        return None;
    }
    Some(i + 4)
}

fn parse_period(raw: &str) -> Result<(CalendarDate, CalendarDate), Failure> {
    let refuse = || parse_error(format!("Periode {} tidak dikenali", js::json_string(raw)));
    let s = normalise(raw);
    let first = short_date_prefix(&s).ok_or_else(refuse)?;
    let rest = s[first..].strip_prefix(' ').unwrap_or(&s[first..]);
    let rest = rest.strip_prefix('-').ok_or_else(refuse)?;
    let rest = rest.strip_prefix(' ').unwrap_or(rest);
    let second = short_date_prefix(rest).ok_or_else(refuse)?;
    if second != rest.len() {
        return Err(refuse());
    }
    let start = datetime::parse_short_date(&s[..first]).map_err(Failure::Read)?;
    let end = datetime::parse_short_date(rest).map_err(Failure::Read)?;
    Ok((start, end))
}

struct Columns {
    header_row: usize,
    date: usize,
    description: usize,
    amount_in: usize,
    amount_out: usize,
    balance: usize,
}

fn find_columns(sheet: &Sheet) -> Result<Columns, Failure> {
    let tests: [fn(&str) -> bool; 5] = [
        |t| js::eq_ci(t, "Tanggal"),
        |t| js::eq_ci(t, "Keterangan"),
        |t| js::starts_with_ci(t, "Dana Masuk"),
        |t| js::starts_with_ci(t, "Dana Keluar"),
        |t| js::eq_ci(t, "Saldo (IDR)"),
    ];
    for (r, row) in sheet.rows.iter().enumerate() {
        let mut found: [Option<usize>; 5] = [None; 5];
        for (c, cell) in row.iter().enumerate() {
            if cell.kind == Kind::Empty {
                continue;
            }
            let text = normalise(&cell.text);
            for (slot, test) in found.iter_mut().zip(tests) {
                if slot.is_none() && test(&text) {
                    *slot = Some(c);
                }
            }
        }
        if let [Some(date), Some(description), Some(amount_in), Some(amount_out), Some(balance)] = found {
            return Ok(Columns { header_row: r, date, description, amount_in, amount_out, balance });
        }
    }
    Err(parse_error("Tabel transaksinya tidak ditemukan".into()))
}

/// `/^(Tabungan|Giro|Deposito|Rekening)\b/i`.
fn is_product_name(text: &str) -> bool {
    ["Tabungan", "Giro", "Deposito", "Rekening"]
        .iter()
        .any(|p| js::starts_with_ci(text, p) && js::word_boundary(text, p.len()))
}

fn amount(sheet: &Sheet, label: &str, what: &str) -> Result<Sen, Failure> {
    money::parse_id_amount(&require_labeled(sheet, label, what)?).map_err(Failure::Read)
}

fn read_header(sheet: &Sheet, columns: &Columns) -> Result<Header, Failure> {
    let (period_start, period_end) = parse_period(&require_labeled(sheet, "Periode/Period", "periode statement")?)?;
    let issued_raw = find_labeled(sheet, "Dicetak pada/Issued on");

    // The product name sits unlabelled in the first column above the table.
    let mut product_name = String::new();
    for r in 0..columns.header_row {
        let cell = sheet.cell(r, 0);
        if cell.kind == Kind::Text && is_product_name(&normalise(&cell.text)) {
            product_name = normalise(&cell.text);
        }
    }

    let account_holder = require_labeled(sheet, "Nama/Name", "nama pemegang rekening")?;
    let branch = find_labeled(sheet, "Cabang/Branch").unwrap_or_default();
    let account_number = require_labeled(sheet, "Nomor Rekening/Account Number", "nomor rekening")?;
    let currency = find_labeled(sheet, "Mata Uang/Currency").unwrap_or_else(|| "IDR".into());
    let issued_on = match issued_raw {
        Some(raw) => Some(datetime::parse_short_date(&raw).map_err(Failure::Read)?),
        None => None,
    };
    Ok(Header {
        account_holder,
        branch,
        product_name,
        account_number,
        currency,
        period_start,
        period_end,
        issued_on,
        opening_balance: amount(sheet, "Saldo Awal/Initial Balance", "saldo awal")?,
        total_in: amount(sheet, "Dana Masuk/Incoming Transactions", "total dana masuk")?,
        total_out: amount(sheet, "Dana Keluar/Outgoing Transactions", "total dana keluar")?,
        closing_balance: amount(sheet, "Saldo Akhir/Closing Balance", "saldo akhir")?,
    })
}

fn amount_or_zero(cell: &Cell) -> Result<Sen, Failure> {
    if is_filler(cell) { Ok(0) } else { money::parse_id_amount(&cell.text).map_err(Failure::Read) }
}

fn read_no(sheet: &Sheet, row: usize, date_col: usize) -> Option<f64> {
    for c in 0..date_col {
        let cell = sheet.cell(row, c);
        if cell.kind == Kind::Number {
            if let Some(n) = cell.number {
                return Some(js::math_round(n));
            }
        }
        let trimmed = js::trim(&cell.text);
        if cell.kind == Kind::Text && !trimmed.is_empty() && trimmed.bytes().all(|b| b.is_ascii_digit()) {
            return Some(js::to_number(trimmed));
        }
    }
    None
}

/// A cell's text as the lines the bank printed, whitespace collapsed, blanks dropped.
pub fn split_lines(description: &str) -> Vec<String> {
    description
        .replace("\r\n", "\n")
        .split('\n')
        .map(normalise)
        .filter(|line| !line.is_empty())
        .collect()
}

fn read_rows(sheet: &Sheet, columns: &Columns) -> Result<Vec<Row>, Failure> {
    let mut rows: Vec<Row> = Vec::new();
    for r in columns.header_row + 1..sheet.rows.len() {
        let date_cell = sheet.cell(r, columns.date);
        if is_filler(date_cell) {
            continue;
        }
        let date_text = normalise(&date_cell.text);

        // A time-only cell continues the transaction above it.
        if let Ok(time) = datetime::parse_wib_time(&date_text) {
            if let Some(previous) = rows.last_mut() {
                if !previous.has_time {
                    previous.occurred_at = datetime::to_jakarta_instant(previous.date, Some(time));
                    previous.has_time = true;
                }
            }
            continue;
        }

        // Neither a date nor a time means the table has ended.
        let Ok(date) = datetime::parse_short_date(&date_text) else { continue };

        let description = &sheet.cell(r, columns.description).text;
        let no = read_no(sheet, r, columns.date);
        rows.push(Row {
            no,
            sheet_row: r,
            date,
            has_time: false,
            occurred_at: datetime::to_jakarta_instant(date, None),
            description: js::trim(&description.replace("\r\n", "\n")).to_string(),
            lines: split_lines(description),
            amount_in: amount_or_zero(sheet.cell(r, columns.amount_in))?,
            amount_out: amount_or_zero(sheet.cell(r, columns.amount_out))?,
            balance_after: money::parse_id_amount(&sheet.cell(r, columns.balance).text).map_err(Failure::Read)?,
        });
    }
    Ok(rows)
}

fn checked(value: Option<Sen>) -> Result<Sen, Failure> {
    value.ok_or_else(|| Failure::Read(money::TOO_LARGE.into()))
}

/// Four independent checks; the per-row chain is row-local, so a dropped row
/// reports one break rather than every row after it.
pub fn reconcile(header: &Header, rows: &[Row]) -> Result<Reconciliation, Failure> {
    let mut issues = Vec::new();
    let sum_in = money::sum(rows.iter().map(|r| r.amount_in)).map_err(Failure::Read)?;
    let sum_out = money::sum(rows.iter().map(|r| r.amount_out)).map_err(Failure::Read)?;

    if sum_in != header.total_in {
        issues.push(Issue {
            kind: "total-in",
            message: "Sum of incoming rows does not match the header total".into(),
            sheet_row: None,
            expected: header.total_in,
            actual: sum_in,
        });
    }
    if sum_out != header.total_out {
        issues.push(Issue {
            kind: "total-out",
            message: "Sum of outgoing rows does not match the header total".into(),
            sheet_row: None,
            expected: header.total_out,
            actual: sum_out,
        });
    }
    let derived = checked(
        header.opening_balance.checked_add(header.total_in).and_then(|v| v.checked_sub(header.total_out)),
    )?;
    if derived != header.closing_balance {
        issues.push(Issue {
            kind: "closing-balance",
            message: "Opening balance plus movements does not match the closing balance".into(),
            sheet_row: None,
            expected: header.closing_balance,
            actual: derived,
        });
    }

    let mut running = header.opening_balance;
    for row in rows {
        running = checked(running.checked_add(row.amount_in).and_then(|v| v.checked_sub(row.amount_out)))?;
        if running != row.balance_after {
            issues.push(Issue {
                kind: "balance-chain",
                message: format!(
                    "Running balance breaks at row {}",
                    row.no.map_or("?".into(), js::number_to_string)
                ),
                sheet_row: Some(row.sheet_row),
                expected: row.balance_after,
                actual: running,
            });
            running = row.balance_after;
        }
    }
    Ok(Reconciliation { ok: issues.is_empty(), issues, sum_in, sum_out })
}

pub fn parse_mandiri_statement(sheet: &Sheet) -> Result<Statement, Failure> {
    let columns = find_columns(sheet)?;
    let header = read_header(sheet, &columns)?;
    let rows = read_rows(sheet, &columns)?;
    let reconciliation = reconcile(&header, &rows)?;
    Ok(Statement { header, rows, reconciliation })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_lines_normalises_unicode_whitespace() {
        assert_eq!(
            split_lines("  Pembayaran GoPay Customer \r\n\n 0858\u{A0}0000\u{3000}0001 "),
            vec!["Pembayaran GoPay Customer", "0858 0000 0001"]
        );
        assert!(split_lines("\n \u{FEFF} \n").is_empty());
    }

    #[test]
    fn period_needs_both_dates() {
        assert!(parse_period("01 Mar 2026 - 31 Mar 2026").is_ok());
        assert!(parse_period("01 Mar 2026-31 Mar 2026").is_ok());
        assert!(matches!(parse_period("01 Mar 2026"), Err(Failure::Parse(_))));
        // The shape matches, the month does not: a plain error, not the
        // reader-facing one.
        assert!(matches!(parse_period("01 Xyz 2026 - 31 Mar 2026"), Err(Failure::Read(_))));
    }
}
