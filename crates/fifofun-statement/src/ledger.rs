//! `src/lib/statement/to-ledger.ts`: a reconciled statement as ledger entries.

use crate::classify::{self, Classification, ClassifyOptions};
use crate::datetime;
use crate::money::Sen;
use crate::statement::{Row, Statement};
use sha2::{Digest, Sha256};

pub fn cashflow_by_kind(kind: &str) -> &'static str {
    match kind {
        "salary" | "bonus" | "refund" | "transfer-in" => "income",
        "own-transfer" | "wallet-topup" | "wallet-withdrawal" | "cash-withdrawal" => "transfer",
        "biller-payment" => "bills",
        // qris-payment, ecommerce-card, transfer-out, bank-fee, unknown
        _ => "spending",
    }
}

#[derive(Default)]
pub struct AccountMap {
    pub bank_account_id: String,
    pub cash_account_id: Option<String>,
    pub wallets: Option<Vec<(String, String)>>,
    pub by_number: Option<Vec<(String, String)>>,
}

pub struct ConversionOptions {
    pub classify: ClassifyOptions,
    pub accounts: AccountMap,
    pub pass_through_window_hours: f64,
}

pub struct Entry {
    pub id: String,
    pub occurred_at: i64,
    pub description: String,
    pub amount: Sen,
    pub cashflow: &'static str,
    pub from_account_id: Option<String>,
    pub to_account_id: Option<String>,
    pub external_ref: Option<String>,
    pub note: Option<String>,
    pub fee_parent_id: Option<String>,
}

pub struct ReviewItem {
    pub entry_id: String,
    pub reason: String,
    pub confidence: &'static str,
}

pub struct Conversion {
    pub entries: Vec<Entry>,
    pub review: Vec<ReviewItem>,
    pub pass_through_ids: Vec<String>,
    pub classifications: Vec<Classification>,
    pub wallet_seen: usize,
    pub wallet_matched_own: usize,
}

/// A stable id for a statement row: the first 32 hex digits of a SHA-256 over
/// the account, the instant, the three amounts and the description.
pub fn entry_id_for(account_id: &str, row: &Row) -> String {
    let material = [
        account_id.to_string(),
        datetime::iso_string(row.occurred_at),
        row.amount_in.to_string(),
        row.amount_out.to_string(),
        row.balance_after.to_string(),
        row.description.clone(),
    ]
    .join("|");
    let digest = Sha256::digest(material.as_bytes());
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    hex[..32].to_string()
}

fn lookup<'a>(map: &'a Option<Vec<(String, String)>>, key: &str) -> Option<&'a String> {
    map.as_ref()?.iter().rev().find(|(k, _)| k == key).map(|(_, v)| v)
}

fn wallet_account_for(c: &Classification, accounts: &AccountMap) -> Option<String> {
    if c.kind == "own-transfer" {
        let number = c.counterparty.account.as_deref().filter(|n| !n.is_empty())?;
        return lookup(&accounts.by_number, &classify::account_number(number)).cloned();
    }
    let name = c.counterparty.name.as_deref().filter(|n| !n.is_empty())?;
    lookup(&accounts.wallets, name).or_else(|| lookup(&accounts.wallets, &name.to_lowercase())).cloned()
}

fn describe(row: &Row, c: &Classification) -> String {
    let who = c.counterparty.name.as_deref().filter(|s| !s.is_empty());
    let note = c.note.as_deref().filter(|s| !s.is_empty());
    match (who, note) {
        (Some(who), Some(note)) if note != who => format!("{who} - {note}"),
        (Some(who), _) => who.to_string(),
        _ => row.lines.first().cloned().unwrap_or_else(|| row.description.clone()),
    }
}

fn to_entry(row: &Row, c: &Classification, options: &ConversionOptions) -> Entry {
    let accounts = &options.accounts;
    let bank = accounts.bank_account_id.clone();
    let amount = if row.amount_in > 0 { row.amount_in } else { row.amount_out };
    let cashflow = cashflow_by_kind(c.kind);
    let (mut from, mut to) = (None, None);
    if cashflow == "transfer" {
        let other = if c.kind == "cash-withdrawal" {
            accounts.cash_account_id.clone()
        } else {
            wallet_account_for(c, accounts)
        };
        if c.direction == "out" {
            (from, to) = (Some(bank.clone()), other);
        } else {
            (from, to) = (other, Some(bank.clone()));
        }
    } else if c.direction == "in" {
        to = Some(bank.clone());
    } else {
        from = Some(bank.clone());
    }
    Entry {
        id: entry_id_for(&bank, row),
        occurred_at: row.occurred_at,
        description: describe(row, c),
        amount,
        cashflow,
        from_account_id: from,
        to_account_id: to,
        external_ref: c.reference.clone(),
        note: c.note.clone(),
        fee_parent_id: None,
    }
}

/// Attaches each child fee to the neighbour charged in the same second whose
/// first line the fee names.
fn link_fees(rows: &[Row], entries: &mut [Entry], classes: &[Classification]) {
    for i in 0..entries.len() {
        if !classes[i].is_child_fee {
            continue;
        }
        let fee_time = rows[i].occurred_at;
        let parent_kind = classes[i].note.as_deref().filter(|s| !s.is_empty());
        let candidates = [Some(i + 1), i.checked_sub(1)];
        for j in candidates.into_iter().flatten().filter(|&j| j < entries.len()) {
            if classes[j].is_child_fee || rows[j].occurred_at != fee_time {
                continue;
            }
            let first = rows[j].lines.first().map(String::as_str).filter(|s| !s.is_empty());
            if let (Some(kind), Some(first)) = (parent_kind, first) {
                if !kind.starts_with(first) {
                    continue;
                }
            }
            entries[i].fee_parent_id = Some(entries[j].id.clone());
            break;
        }
    }
}

/// Money that arrived and left again within the window, nearest departure
/// first, each departure settling at most one arrival. Ids in the order a
/// JavaScript Set would list them.
fn find_pass_through(rows: &[Row], entries: &[Entry], window_hours: f64) -> Vec<String> {
    let mut flagged: Vec<String> = Vec::new();
    let mut claimed = vec![false; rows.len()];
    let window_ms = window_hours * 3_600_000.0;
    let add = |id: &String, flagged: &mut Vec<String>| {
        if !flagged.contains(id) {
            flagged.push(id.clone());
        }
    };
    for i in 0..rows.len() {
        if rows[i].amount_in == 0 {
            continue;
        }
        let mut best: Option<usize> = None;
        let mut best_gap = f64::INFINITY;
        for j in 0..rows.len() {
            if j == i || claimed[j] || rows[j].amount_out != rows[i].amount_in {
                continue;
            }
            let gap = (rows[j].occurred_at - rows[i].occurred_at) as f64;
            if gap < 0.0 || gap > window_ms || gap >= best_gap {
                continue;
            }
            best = Some(j);
            best_gap = gap;
        }
        let Some(best) = best else { continue };
        claimed[best] = true;
        add(&entries[i].id, &mut flagged);
        add(&entries[best].id, &mut flagged);
    }
    flagged
}

pub fn statement_to_ledger(statement: &Statement, options: &ConversionOptions) -> Conversion {
    let rows = &statement.rows;
    let classes: Vec<Classification> = rows.iter().map(|r| classify::classify(r, &options.classify)).collect();
    let mut entries: Vec<Entry> = rows.iter().zip(&classes).map(|(r, c)| to_entry(r, c, options)).collect();

    link_fees(rows, &mut entries, &classes);
    let pass_through = find_pass_through(rows, &entries, options.pass_through_window_hours);

    let mut review = Vec::new();
    for (entry, c) in entries.iter().zip(&classes) {
        if c.confidence != "high" {
            review.push(ReviewItem {
                entry_id: entry.id.clone(),
                reason: format!("{}: {} needs confirming", c.rule_id, c.kind),
                confidence: c.confidence,
            });
        }
        let missing = |side: &Option<String>| side.as_deref().is_none_or(str::is_empty);
        if entry.cashflow == "transfer" && (missing(&entry.from_account_id) || missing(&entry.to_account_id)) {
            review.push(ReviewItem {
                entry_id: entry.id.clone(),
                reason: format!(
                    "No account mapped for {}",
                    c.counterparty.name.as_deref().unwrap_or("the other side")
                ),
                confidence: "low",
            });
        }
        if pass_through.contains(&entry.id) && entry.cashflow == "income" {
            review.push(ReviewItem {
                entry_id: entry.id.clone(),
                reason: "Arrived and left again the same day; likely not income".into(),
                confidence: "medium",
            });
        }
    }

    let wallet: Vec<&Classification> = classes.iter().filter(|c| c.rule_id.starts_with("wallet.")).collect();
    Conversion {
        wallet_seen: wallet.len(),
        wallet_matched_own: wallet.iter().filter(|c| c.own_funds).count(),
        entries,
        review,
        pass_through_ids: pass_through,
        classifications: classes,
    }
}
