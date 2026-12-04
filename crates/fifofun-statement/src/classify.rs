//! `src/lib/statement/classify.ts`: bank-level meaning of a statement row.
//!
//! Every regular expression in the original is ASCII with the `i` flag and no
//! `u` flag, which folds ASCII letters only, so the matchers here compare
//! ASCII case-insensitively rather than reaching for Unicode case folding
//! (which would let the Kelvin sign match a "k").

use crate::js;
use crate::statement::Row;

pub const QRIS_NAME_LIMIT: usize = 25;
pub const TRANSFER_NAME_LIMIT: usize = 20;

#[derive(Clone, Debug, PartialEq)]
pub struct Counterparty {
    pub name: Option<String>,
    pub account: Option<String>,
    /// Present only on BI Fast rows, as in the original's object shape.
    pub institution: Option<Option<String>>,
    pub truncated: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Classification {
    pub kind: &'static str,
    pub channel: &'static str,
    pub direction: &'static str,
    pub counterparty: Counterparty,
    pub note: Option<String>,
    pub reference: Option<String>,
    pub own_funds: bool,
    pub is_child_fee: bool,
    pub confidence: &'static str,
    pub rule_id: String,
}

#[derive(Default)]
pub struct ClassifyOptions {
    pub own_identifiers: Vec<String>,
    pub own_accounts: Vec<String>,
    pub employer_names: Vec<String>,
}

fn non_empty(s: &str) -> Option<String> {
    (!s.is_empty()).then(|| s.to_string())
}

fn digits_only(text: &str) -> String {
    text.chars().filter(char::is_ascii_digit).collect()
}

pub fn normalise_phone(raw: &str) -> String {
    let digits = digits_only(raw);
    match digits.strip_prefix("62") {
        Some(rest) => format!("0{rest}"),
        None => digits,
    }
}

fn matches_own(candidate: &str, own: &[String]) -> bool {
    let target = normalise_phone(candidate);
    if target.is_empty() {
        return false;
    }
    own.iter().any(|identifier| {
        let n = normalise_phone(identifier);
        !n.is_empty() && (target == n || target.ends_with(&n))
    })
}

pub fn account_number(raw: &str) -> String {
    digits_only(raw)
}

fn is_own_account(candidate: Option<&str>, own: &[String]) -> bool {
    let Some(candidate) = candidate.filter(|c| !c.is_empty()) else { return false };
    let target = account_number(candidate);
    !target.is_empty() && own.iter().any(|n| account_number(n) == target)
}

/// `text.replace(/^<prefix>\s+/i, '').trim()`, or `\s*` when `at_least_one`
/// is false.
fn strip_prefix_ws(text: &str, prefix: &str, at_least_one: bool) -> String {
    if js::starts_with_ci(text, prefix) {
        let rest = &text[prefix.len()..];
        let after = js::trim_start(rest);
        if !at_least_one || after.len() < rest.len() {
            return js::trim(after).to_string();
        }
    }
    js::trim(text).to_string()
}

fn is_line_terminator(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// `/^(.*?)\s+(\d{6,})$/` on the trimmed line.
fn split_name_and_account(line: &str, limit: usize) -> Counterparty {
    let t = js::trim(line);
    let digits_start = t.rfind(|c: char| !c.is_ascii_digit()).map_or(0, |i| i + t[i..].chars().next().unwrap().len_utf8());
    let account = &t[digits_start..];
    let head = &t[..digits_start];
    let name_end = head.trim_end_matches(js::is_ws).len();
    let matched = account.len() >= 6 && name_end < head.len() && !head[..name_end].contains(is_line_terminator);
    if !matched {
        return Counterparty {
            name: non_empty(t),
            account: None,
            institution: None,
            truncated: js::len16(t) >= limit,
        };
    }
    let name = js::trim(&head[..name_end]);
    Counterparty {
        name: non_empty(name),
        account: Some(account.to_string()),
        institution: None,
        truncated: js::len16(name) >= limit,
    }
}

fn merchant_of(line: &str, limit: usize) -> Counterparty {
    let name = js::trim(line);
    let cut = name.ends_with("...");
    let cleaned = if cut { js::trim(&name[..name.len() - 3]) } else { name };
    Counterparty {
        name: non_empty(cleaned),
        account: None,
        institution: None,
        truncated: cut || js::len16(cleaned) >= limit,
    }
}

fn plain(name: Option<String>, account: Option<String>) -> Counterparty {
    Counterparty { name, account, institution: None, truncated: false }
}

fn all_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

fn prefix_word(text: &str, word: &str) -> bool {
    js::starts_with_ci(text, word) && js::word_boundary(text, word.len())
}

/// `/^(sal\b|salary|gaji|rapel\s+sal)/i`.
fn is_salary_note(note: &str) -> bool {
    if prefix_word(note, "sal") || js::starts_with_ci(note, "salary") || js::starts_with_ci(note, "gaji") {
        return true;
    }
    if js::starts_with_ci(note, "rapel") {
        let rest = &note[5..];
        let after = js::trim_start(rest);
        return after.len() < rest.len() && js::starts_with_ci(after, "sal");
    }
    false
}

/// `/^(thr|bonus)\b/i`.
fn is_bonus_note(note: &str) -> bool {
    prefix_word(note, "thr") || prefix_word(note, "bonus")
}

const OWN_FUNDS_SENDERS: [(&str, &str); 4] = [
    ("DOMPET ANAK BANGSA", "GoPay"),
    ("AIRPAY INTERNATIONAL", "ShopeePay"),
    ("VISIONET INTERNASIONAL", "OVO"),
    ("ESPAY DEBIT INDONESIA", "DANA"),
];

const PAYMENT_RAILS: [(&str, &str); 1] = [("FLIPTECH LENTERA", "Flip")];

struct Wallet {
    id: &'static str,
    label: &'static str,
    first_line: &'static str,
    prefix: &'static str,
}

const WALLET_BILLERS: [Wallet; 5] = [
    Wallet { id: "gopay", label: "GoPay", first_line: "Pembayaran GoPay Customer", prefix: "" },
    Wallet { id: "shopeepay", label: "ShopeePay", first_line: "Pembayaran ShopeePay", prefix: "893" },
    Wallet { id: "dana", label: "DANA", first_line: "Pembayaran Danatopup", prefix: "89508" },
    Wallet { id: "ovo", label: "OVO", first_line: "Pembayaran OVO", prefix: "" },
    Wallet { id: "linkaja", label: "LinkAja", first_line: "Pembayaran LinkAja", prefix: "" },
];

fn wallet_payment<'a>(first: &str, second: &str, own: &[String]) -> Option<(&'a Wallet, String, bool)> {
    let wallet = WALLET_BILLERS.iter().find(|w| js::eq_ci(first, w.first_line))?;
    let digits = digits_only(second);
    let destination = digits.strip_prefix(wallet.prefix).unwrap_or(&digits).to_string();
    let is_own = matches_own(&destination, own);
    Some((wallet, destination, is_own))
}

const CHILD_FEES: [&str; 4] = [
    "Biaya transaksi bank",
    "Biaya transfer BI Fast",
    "Biaya Transfer QR",
    "Biaya penarikan tunai",
];
const ACCOUNT_FEES: [&str; 2] = ["Biaya administrasi", "Biaya gagal transaksi"];

struct Make {
    direction: &'static str,
}

impl Make {
    fn build(&self, kind: &'static str, channel: &'static str, rule_id: &str) -> Classification {
        Classification {
            kind,
            channel,
            direction: self.direction,
            counterparty: plain(None, None),
            note: None,
            reference: None,
            own_funds: false,
            is_child_fee: false,
            confidence: "high",
            rule_id: rule_id.into(),
        }
    }
}

pub fn classify(row: &Row, options: &ClassifyOptions) -> Classification {
    let own = &options.own_identifiers;
    let own_accounts = &options.own_accounts;
    let line = |i: usize| row.lines.get(i).map_or("", String::as_str);
    let (first, second, third, fourth) = (line(0), line(1), line(2), line(3));
    let direction = if row.amount_in > 0 { "in" } else { "out" };
    let make = Make { direction };

    // --- Fees
    if CHILD_FEES.iter().any(|p| js::starts_with_ci(first, p)) {
        let mut c = make.build("bank-fee", "fee", "fee.child");
        c.is_child_fee = true;
        c.note = non_empty(second);
        return c;
    }
    if ACCOUNT_FEES.iter().any(|p| js::starts_with_ci(first, p)) {
        let mut c = make.build("bank-fee", "fee", "fee.account");
        c.note = Some(first.into());
        return c;
    }

    // --- QRIS
    let reference = || all_digits(third).then(|| third.to_string());
    if js::eq_ci(first, "Pembayaran QR") {
        let mut c = make.build("qris-payment", "qris", "qris.payment");
        c.counterparty = merchant_of(&strip_prefix_ws(second, "ke", true), QRIS_NAME_LIMIT);
        c.reference = reference();
        return c;
    }
    if js::starts_with_ci(first, "Transfer QR ke ") {
        let mut c = make.build("transfer-out", "qris", "qris.transfer");
        c.counterparty = merchant_of(&strip_prefix_ws(first, "Transfer QR ke", true), QRIS_NAME_LIMIT);
        c.reference = reference();
        return c;
    }

    // --- Card e-commerce
    if js::eq_ci(first, "Transaksi e-Commerce") {
        let mut c = make.build("ecommerce-card", "card", "card.ecommerce");
        c.counterparty = merchant_of(&strip_prefix_ws(second, "VAP-", false), 15);
        return c;
    }
    if js::eq_ci(first, "Koreksi transaksi e-Commerce") {
        let mut c = make.build("refund", "card", "card.refund");
        c.counterparty = merchant_of(&strip_prefix_ws(second, "VAP-", false), 15);
        return c;
    }

    // --- Cash
    if js::starts_with_ci(first, "Penarikan tunai di ATM") {
        let mut c = make.build("cash-withdrawal", "atm", "atm.withdrawal");
        c.counterparty = plain(non_empty(second), None);
        c.own_funds = true;
        return c;
    }

    // --- e-Money card
    if js::eq_ci(first, "Top-up e-money") {
        let mut c = make.build("wallet-topup", "emoney", "emoney.topup");
        c.counterparty = plain(Some("e-Money".into()), non_empty(second));
        c.own_funds = true;
        return c;
    }

    // --- Intra-Mandiri transfers
    if js::eq_ci(first, "Transfer ke BANK MANDIRI") || js::eq_ci(first, "Transfer dari BANK MANDIRI") {
        let outgoing = js::contains_ci(first.split(' ').nth(1).unwrap_or(""), "ke");
        let counterparty = split_name_and_account(second, TRANSFER_NAME_LIMIT);
        let own_account = is_own_account(counterparty.account.as_deref(), own_accounts);
        let (kind, rule) = if own_account {
            ("own-transfer", "intrabank.own")
        } else if outgoing {
            ("transfer-out", "intrabank.out")
        } else {
            ("transfer-in", "intrabank.in")
        };
        let mut c = make.build(kind, "intrabank", rule);
        c.counterparty = counterparty;
        c.note = non_empty(third);
        c.own_funds = own_account;
        return c;
    }

    // --- Incoming institutional transfers
    if js::eq_ci(first, "Transfer antar Mandiri") {
        let sender = strip_prefix_ws(second, "DARI", true);
        let note = non_empty(third);
        let reference = non_empty(fourth);

        if let Some((_, label)) = OWN_FUNDS_SENDERS.iter().find(|(m, _)| js::contains_ci(&sender, m)) {
            let mut c = make.build("wallet-withdrawal", "intrabank", "intrabank.settlement");
            c.counterparty = plain(Some((*label).into()), None);
            c.note = note;
            c.reference = reference;
            c.own_funds = true;
            return c;
        }
        if let Some((_, label)) = PAYMENT_RAILS.iter().find(|(m, _)| js::contains_ci(&sender, m)) {
            let kind = if direction == "in" { "transfer-in" } else { "transfer-out" };
            let mut c = make.build(kind, "intrabank", "intrabank.rail");
            c.counterparty = plain(Some((*label).into()), None);
            c.note = note;
            c.reference = reference;
            return c;
        }

        let upper = sender.to_uppercase();
        let from_employer = options.employer_names.iter().any(|name| upper.contains(&name.to_uppercase()));
        if let Some(n) = note.as_deref().filter(|_| from_employer) {
            for (kind, rule, matches) in [
                ("bonus", "intrabank.bonus", is_bonus_note(n)),
                ("salary", "intrabank.salary", is_salary_note(n)),
            ] {
                if matches {
                    let mut c = make.build(kind, "intrabank", rule);
                    c.counterparty = plain(Some(sender.clone()), None);
                    c.note = note.clone();
                    return c;
                }
            }
        }

        let kind = if direction == "in" { "transfer-in" } else { "transfer-out" };
        let mut c = make.build(kind, "intrabank", "intrabank.other");
        c.counterparty = plain(non_empty(&sender), None);
        c.note = note;
        c.confidence = "medium";
        return c;
    }

    // --- BI Fast
    if js::eq_ci(first, "Transfer BI Fast")
        || js::eq_ci(first, "Transfer dari Bank lain")
        || js::eq_ci(first, "Transfer ke Bank lain")
    {
        let incoming = prefix_word(second, "Dari") || js::contains_ci(first, "dari");
        let bank = if js::starts_with_ci(second, "Dari") {
            strip_prefix_ws(second, "Dari", false)
        } else {
            strip_prefix_ws(second, "Ke", false)
        };
        let mut counterparty = split_name_and_account(third, TRANSFER_NAME_LIMIT);
        counterparty.institution = Some(non_empty(&bank));
        let own_account = is_own_account(counterparty.account.as_deref(), own_accounts);
        let (kind, rule) = if own_account {
            ("own-transfer", "bifast.own")
        } else if incoming {
            ("transfer-in", "bifast.in")
        } else {
            ("transfer-out", "bifast.out")
        };
        let mut c = make.build(kind, "bifast", rule);
        c.counterparty = counterparty;
        c.note = non_empty(fourth);
        c.own_funds = own_account;
        c.confidence = if bank.is_empty() { "medium" } else { "high" };
        return c;
    }

    // --- Wallet top-ups and biller payments
    if let Some((wallet, destination, is_own)) = wallet_payment(first, second, own) {
        let mut c = make.build(
            if is_own { "wallet-topup" } else { "transfer-out" },
            "biller",
            &format!("wallet.{}", wallet.id),
        );
        c.counterparty = plain(Some(wallet.label.into()), non_empty(&destination));
        c.own_funds = is_own;
        c.confidence = if own.is_empty() { "low" } else { "high" };
        return c;
    }

    if js::starts_with_ci(first, "Pembayaran ") {
        let mut c = make.build("biller-payment", "biller", "biller.payment");
        c.counterparty = plain(non_empty(&strip_prefix_ws(first, "Pembayaran", true)), non_empty(second));
        return c;
    }

    // Nothing matched. Which way the money went is still known, and an
    // arrival is a transfer in rather than spending.
    let mut c = make.build(if direction == "in" { "transfer-in" } else { "unknown" }, "unknown", "unknown");
    c.counterparty = plain(non_empty(first), non_empty(second));
    c.confidence = "low";
    c
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::datetime::CalendarDate;

    fn row(lines: &[&str], amount: i128, incoming: bool) -> Row {
        Row {
            no: Some(1.0),
            sheet_row: 17,
            occurred_at: 0,
            date: CalendarDate { year: 2026, month: 3, day: 1 },
            has_time: true,
            description: lines.join("\n"),
            lines: lines.iter().map(|s| s.to_string()).collect(),
            amount_in: if incoming { amount } else { 0 },
            amount_out: if incoming { 0 } else { amount },
            balance_after: 0,
        }
    }

    fn opts(own: &[&str]) -> ClassifyOptions {
        ClassifyOptions { own_identifiers: own.iter().map(|s| s.to_string()).collect(), ..Default::default() }
    }

    #[test]
    fn qris_limit_and_ellipsis() {
        let c = classify(&row(&["Pembayaran QR", "ke ABCDEFGHIJKLMNOPQRSTUVWXY", "1"], 1000, false), &opts(&[]));
        assert_eq!(c.counterparty.name.as_deref(), Some("ABCDEFGHIJKLMNOPQRSTUVWXY"));
        assert!(c.counterparty.truncated);
        let c = classify(&row(&["Pembayaran QR", "ke SPBU CONTOH RAYA SATU1...", "1"], 1000, false), &opts(&[]));
        assert_eq!(c.counterparty.name.as_deref(), Some("SPBU CONTOH RAYA SATU1"));
        assert!(c.counterparty.truncated);
        let c = classify(&row(&["Pembayaran QR", "ke WARUNG", "1"], 1000, false), &opts(&[]));
        assert!(!c.counterparty.truncated);
    }

    #[test]
    fn name_limits_count_utf16_units() {
        // Ten astral characters are twenty code units: at the transfer limit.
        let name = "\u{1F600}".repeat(10);
        let c = split_name_and_account(&format!("{name} 1230000000002"), TRANSFER_NAME_LIMIT);
        assert!(c.truncated);
    }

    #[test]
    fn split_name_and_account_follows_the_regex() {
        let c = split_name_and_account("SITI RAHAYU 1230000000002", 20);
        assert_eq!((c.name.as_deref(), c.account.as_deref()), (Some("SITI RAHAYU"), Some("1230000000002")));
        let c = split_name_and_account("NAMA 12345", 20);
        assert_eq!((c.name.as_deref(), c.account), (Some("NAMA 12345"), None));
        let c = split_name_and_account("123456789", 20);
        assert_eq!(c.account, None);
    }

    #[test]
    fn bi_fast_strips_ke_from_any_word() {
        // `/^(Dari|Ke)\s*/i` takes "Ke" off "Kenanga" too; ported faithfully.
        let c = classify(&row(&["Transfer BI Fast", "Kenanga", "NAMA 123456"], 1000, false), &opts(&[]));
        assert_eq!(c.counterparty.institution, Some(Some("nanga".into())));
    }

    #[test]
    fn phones_and_wallets() {
        assert_eq!(normalise_phone("+62 812-0000-0001"), "081200000001");
        let c = classify(&row(&["Pembayaran Danatopup", "89508081200000001"], 1000, false), &opts(&["081200000001"]));
        assert_eq!((c.kind, c.own_funds, c.rule_id.as_str()), ("wallet-topup", true, "wallet.dana"));
    }

    #[test]
    fn ascii_only_case_folding() {
        // U+212A KELVIN SIGN folds to "k" under Unicode rules, not under /i.
        let c = classify(&row(&["Transfer \u{212A}e BANK MANDIRI", "X 1234567"], 1000, false), &opts(&[]));
        assert_eq!(c.kind, "unknown");
    }

    #[test]
    fn salary_and_bonus_notes() {
        assert!(is_salary_note("Sal TUKK"));
        assert!(!is_salary_note("Salt"));
        assert!(is_salary_note("salary x"));
        assert!(is_salary_note("Rapel  Sal"));
        assert!(!is_salary_note("Rapelsal"));
        assert!(is_bonus_note("THR thn"));
        assert!(!is_bonus_note("thrice"));
    }
}
