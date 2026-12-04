//! FiFoFun's Mandiri e-Statement import, in Rust, for WebAssembly.
//!
//! A port of `src/lib/xlsx` and `src/lib/statement`, held to the TypeScript as
//! golden output: `src/lib/statement/rust.test.ts` runs both on every workbook
//! the TypeScript tests can build and compares the results whole. Where the
//! two could disagree on a malformed file, the TypeScript's behaviour (and its
//! dependencies', fflate and fast-xml-parser) is what was copied, quirks
//! included; the few places that deliberately differ say so where they live.
//!
//! One entry point, JSON in and JSON out, so the JavaScript side needs no
//! knowledge of Rust types and every bigint crosses as a decimal string. The
//! module exports it over the plain WebAssembly ABI, with no wasm-bindgen glue;
//! `json.rs` says why.

mod cfb;
mod classify;
mod datetime;
mod encrypted;
mod js;
mod json;
mod ledger;
mod money;
mod statement;
mod text;
mod xlsx;
mod xml;
mod zip;

use json::{Json, num, obj};

/// Everything the pipeline can throw, sorted the way `importStatement` sorts
/// it: two errors from decryption it answers specifically, the parser's own
/// sentences, and the rest by the stage that threw them.
#[derive(Debug)]
pub enum Failure {
    WrongPassword,
    Unsupported(String),
    Parse(String),
    Decrypt(String),
    Read(String),
}

/// Reads a statement, decrypting it first when a password is given, and
/// converts it to ledger entries when `options_json` is not `null`.
pub fn run_import(bytes: &[u8], password: Option<String>, options_json: &str) -> String {
    run(bytes, password, options_json).to_string()
}

pub fn run(bytes: &[u8], password: Option<String>, options_json: &str) -> Json {
    let options = match parse_options(options_json) {
        Ok(options) => options,
        Err(message) => {
            return obj([
                ("ok", false.into()),
                ("error", obj([("kind", "invalid-options".into()), ("message", message.into())])),
            ]);
        }
    };
    match pipeline(bytes, password, options.as_ref()) {
        Ok((statement, conversion)) => obj([
            ("ok", true.into()),
            (
                "result",
                obj([
                    ("statement", statement_json(&statement)),
                    ("conversion", conversion.as_ref().map_or(Json::Null, conversion_json)),
                ]),
            ),
        ]),
        Err(failure) => obj([("ok", false.into()), ("error", failure_json(failure))]),
    }
}

fn pipeline(
    bytes: &[u8],
    password: Option<String>,
    options: Option<&ledger::ConversionOptions>,
) -> Result<(statement::Statement, Option<ledger::Conversion>), Failure> {
    let decrypted;
    let workbook = match password {
        Some(password) => {
            decrypted = encrypted::decrypt_workbook(bytes, password)?;
            &decrypted[..]
        }
        None => bytes,
    };
    let sheet = xlsx::read_xlsx(workbook, xlsx::MAX_PART_BYTES).map_err(Failure::Read)?;
    let statement = statement::parse_mandiri_statement(&sheet)?;
    let conversion = options.map(|o| ledger::statement_to_ledger(&statement, o));
    Ok((statement, conversion))
}

fn failure_json(failure: Failure) -> Json {
    match failure {
        Failure::WrongPassword => obj([
            ("kind", "wrong-password".into()),
            ("message", "The password does not open this workbook".into()),
        ]),
        Failure::Unsupported(message) => obj([("kind", "unsupported-workbook".into()), ("message", message.into())]),
        Failure::Parse(message) => obj([("kind", "parse".into()), ("message", message.into())]),
        Failure::Decrypt(message) => {
            obj([("kind", "error".into()), ("stage", "decrypt".into()), ("message", message.into())])
        }
        Failure::Read(message) => obj([("kind", "error".into()), ("stage", "read".into()), ("message", message.into())]),
    }
}

// --- The WebAssembly ABI ---------------------------------------------------
//
// The host allocates three buffers with `alloc`, fills them, and calls
// `run_import`, which takes ownership of all three and leaves its answer for
// `result_ptr` and `result_len`. The answer stays until the next call.

#[cfg(target_arch = "wasm32")]
mod abi {
    use std::cell::RefCell;

    thread_local! {
        static RESULT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn alloc(len: usize) -> *mut u8 {
        let mut buffer = Vec::<u8>::with_capacity(len.max(1));
        let ptr = buffer.as_mut_ptr();
        std::mem::forget(buffer);
        ptr
    }

    /// # Safety
    /// `ptr` must come from `alloc(capacity)` and hold `len` initialised bytes.
    unsafe fn take(ptr: *mut u8, len: usize, capacity: usize) -> Vec<u8> {
        unsafe { Vec::from_raw_parts(ptr, len, capacity.max(1)) }
    }

    /// # Safety
    /// Each pointer must come from `alloc` with the matching length, and none
    /// may be used again afterwards. `password_ptr` is null when there is none.
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn run_import(
        bytes_ptr: *mut u8,
        bytes_len: usize,
        password_ptr: *mut u8,
        password_len: usize,
        options_ptr: *mut u8,
        options_len: usize,
    ) {
        let bytes = unsafe { take(bytes_ptr, bytes_len, bytes_len) };
        let options = unsafe { take(options_ptr, options_len, options_len) };
        let password = if password_ptr.is_null() {
            None
        } else {
            let raw = unsafe { take(password_ptr, password_len, password_len) };
            // The host encodes with TextEncoder, which never produces invalid
            // UTF-8; a lossy read keeps a broken host from panicking here.
            Some(String::from_utf8(raw).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()))
        };
        let answer = super::run_import(&bytes, password, &String::from_utf8_lossy(&options));
        RESULT.with(|r| *r.borrow_mut() = answer.into_bytes());
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn result_ptr() -> *const u8 {
        RESULT.with(|r| r.borrow().as_ptr())
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn result_len() -> usize {
        RESULT.with(|r| r.borrow().len())
    }
}

// --- Options -------------------------------------------------------------

fn strings(value: Option<&Json>) -> Vec<String> {
    match value {
        Some(Json::Arr(items)) => items.iter().filter_map(|v| v.as_str().map(String::from)).collect(),
        _ => Vec::new(),
    }
}

/// A Record<string, string> as pairs; a null value is a missing one, which
/// is what `??` makes of it on the TypeScript side.
fn record(value: Option<&Json>) -> Option<Vec<(String, String)>> {
    match value {
        Some(Json::Obj(fields)) => {
            Some(fields.iter().filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string()))).collect())
        }
        _ => None,
    }
}

fn parse_options(text: &str) -> Result<Option<ledger::ConversionOptions>, String> {
    let value = json::parse(text).map_err(|e| format!("Options are not JSON: {e}"))?;
    if value == Json::Null {
        return Ok(None);
    }
    let accounts = value.get("accounts").ok_or("Options have no accounts")?;
    let bank = accounts.get("bankAccountId").and_then(Json::as_str).ok_or("accounts.bankAccountId is required")?;
    Ok(Some(ledger::ConversionOptions {
        classify: classify::ClassifyOptions {
            own_identifiers: strings(value.get("ownIdentifiers")),
            own_accounts: strings(value.get("ownAccounts")),
            employer_names: strings(value.get("employerNames")),
        },
        accounts: ledger::AccountMap {
            bank_account_id: bank.into(),
            cash_account_id: accounts.get("cashAccountId").and_then(Json::as_str).map(String::from),
            wallets: record(accounts.get("wallets")),
            by_number: record(accounts.get("byNumber")),
        },
        pass_through_window_hours: value.get("passThroughWindowHours").and_then(Json::as_f64).unwrap_or(24.0),
    }))
}

// --- Output --------------------------------------------------------------

fn sen(value: money::Sen) -> Json {
    Json::Str(value.to_string())
}

fn date_json(d: &datetime::CalendarDate) -> Json {
    obj([("year", num(d.year as f64)), ("month", num(d.month as f64)), ("day", num(d.day as f64))])
}

/// A JavaScript number as text `Number()` reads back exactly, -0 included.
fn number_text(x: f64) -> String {
    if x == 0.0 && x.is_sign_negative() { "-0".into() } else { js::number_to_string(x) }
}

fn strings_json(items: &[String]) -> Json {
    Json::Arr(items.iter().map(|s| Json::Str(s.clone())).collect())
}

fn statement_json(s: &statement::Statement) -> Json {
    let h = &s.header;
    let rows = s
        .rows
        .iter()
        .map(|r| {
            obj([
                ("no", r.no.map(number_text).into()),
                ("sheetRow", num(r.sheet_row as f64)),
                ("occurredAt", num(r.occurred_at as f64)),
                ("date", date_json(&r.date)),
                ("hasTime", r.has_time.into()),
                ("description", r.description.clone().into()),
                ("lines", strings_json(&r.lines)),
                ("amountIn", sen(r.amount_in)),
                ("amountOut", sen(r.amount_out)),
                ("balanceAfter", sen(r.balance_after)),
            ])
        })
        .collect();
    let issues = s
        .reconciliation
        .issues
        .iter()
        .map(|i| {
            let mut fields = vec![("kind".to_string(), i.kind.into()), ("message".to_string(), i.message.clone().into())];
            if let Some(row) = i.sheet_row {
                fields.push(("sheetRow".into(), num(row as f64)));
            }
            fields.push(("expected".into(), sen(i.expected)));
            fields.push(("actual".into(), sen(i.actual)));
            Json::Obj(fields)
        })
        .collect();
    obj([
        (
            "header",
            obj([
                ("accountHolder", h.account_holder.clone().into()),
                ("branch", h.branch.clone().into()),
                ("productName", h.product_name.clone().into()),
                ("accountNumber", h.account_number.clone().into()),
                ("currency", h.currency.clone().into()),
                ("periodStart", date_json(&h.period_start)),
                ("periodEnd", date_json(&h.period_end)),
                ("issuedOn", h.issued_on.as_ref().map_or(Json::Null, date_json)),
                ("openingBalance", sen(h.opening_balance)),
                ("totalIn", sen(h.total_in)),
                ("totalOut", sen(h.total_out)),
                ("closingBalance", sen(h.closing_balance)),
            ]),
        ),
        ("rows", Json::Arr(rows)),
        (
            "reconciliation",
            obj([
                ("ok", s.reconciliation.ok.into()),
                ("issues", Json::Arr(issues)),
                ("sumIn", sen(s.reconciliation.sum_in)),
                ("sumOut", sen(s.reconciliation.sum_out)),
            ]),
        ),
    ])
}

fn classification_json(c: &classify::Classification) -> Json {
    let mut counterparty = vec![
        ("name".to_string(), c.counterparty.name.clone().into()),
        ("account".to_string(), c.counterparty.account.clone().into()),
    ];
    if let Some(institution) = &c.counterparty.institution {
        counterparty.push(("institution".into(), institution.clone().into()));
    }
    counterparty.push(("truncated".into(), c.counterparty.truncated.into()));
    obj([
        ("kind", c.kind.into()),
        ("channel", c.channel.into()),
        ("direction", c.direction.into()),
        ("counterparty", Json::Obj(counterparty)),
        ("note", c.note.clone().into()),
        ("reference", c.reference.clone().into()),
        ("ownFunds", c.own_funds.into()),
        ("isChildFee", c.is_child_fee.into()),
        ("confidence", c.confidence.into()),
        ("ruleId", c.rule_id.clone().into()),
    ])
}

fn conversion_json(c: &ledger::Conversion) -> Json {
    let entries = c
        .entries
        .iter()
        .map(|e| {
            let mut fields = vec![
                ("id".to_string(), e.id.clone().into()),
                ("occurredAt".to_string(), num(e.occurred_at as f64)),
                ("description".to_string(), e.description.clone().into()),
                ("amount".to_string(), sen(e.amount)),
                ("cashflow".to_string(), e.cashflow.into()),
                ("categoryId".to_string(), Json::Null),
                ("fromAccountId".to_string(), e.from_account_id.clone().into()),
                ("toAccountId".to_string(), e.to_account_id.clone().into()),
                ("source".to_string(), "xlsx".into()),
                ("externalRef".to_string(), e.external_ref.clone().into()),
                ("note".to_string(), e.note.clone().into()),
            ];
            if let Some(parent) = &e.fee_parent_id {
                fields.push(("feeParentId".into(), parent.clone().into()));
            }
            Json::Obj(fields)
        })
        .collect();
    let review = c
        .review
        .iter()
        .map(|r| {
            obj([
                ("entryId", r.entry_id.clone().into()),
                ("reason", r.reason.clone().into()),
                ("confidence", r.confidence.into()),
            ])
        })
        .collect();
    obj([
        ("entries", Json::Arr(entries)),
        ("review", Json::Arr(review)),
        ("passThroughIds", strings_json(&c.pass_through_ids)),
        ("classifications", Json::Arr(c.classifications.iter().map(classification_json).collect())),
        (
            "walletCoverage",
            obj([("seen", num(c.wallet_seen as f64)), ("matchedOwn", num(c.wallet_matched_own as f64))]),
        ),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_options_without_touching_the_file() {
        let out = run(b"", None, "{");
        assert_eq!(out.get("error").and_then(|e| e.get("kind")), Some(&Json::from("invalid-options")));
    }

    #[test]
    fn a_file_that_is_not_a_zip_is_a_read_failure() {
        let out = run(b"this is a text file, not a workbook", None, "null");
        assert_eq!(out.get("ok"), Some(&Json::Bool(false)));
        assert_eq!(out.get("error").and_then(|e| e.get("stage")), Some(&Json::from("read")));
    }

    #[test]
    fn negative_zero_survives_the_trip() {
        assert_eq!(number_text(-0.0), "-0");
        assert_eq!(number_text(f64::INFINITY), "Infinity");
    }

    #[test]
    fn json_strings_escape_like_json_stringify() {
        assert_eq!(js::json_string("a\"\\\u{1}\u{7f}\u{2028}\n"), "\"a\\\"\\\\\\u0001\u{7f}\u{2028}\\n\"");
    }
}
