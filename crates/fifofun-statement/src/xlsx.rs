//! `src/lib/xlsx/index.ts`: the small .xlsx reader.
//!
//! Positions are `f64` because the TypeScript computes them with `Number()`,
//! and a row attribute such as "1.5" or "abc" travels through that arithmetic
//! before anything notices it is not a row.

use crate::js;
use crate::text::decode_utf8;
use crate::xml::{self, Val};
use crate::zip;

pub const MAX_SHEET_CELLS: f64 = 2_000_000.0;
pub const MAX_PART_BYTES: f64 = 32.0 * 1024.0 * 1024.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Empty,
    Text,
    Number,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Cell {
    pub text: String,
    pub kind: Kind,
    pub number: Option<f64>,
}

impl Cell {
    pub fn empty() -> Cell {
        Cell { text: String::new(), kind: Kind::Empty, number: None }
    }
    fn text(text: String) -> Cell {
        Cell { text, kind: Kind::Text, number: None }
    }
}

pub struct Sheet {
    pub rows: Vec<Vec<Cell>>,
}

impl Sheet {
    pub fn cell(&self, row: usize, col: usize) -> &Cell {
        static EMPTY: std::sync::OnceLock<Cell> = std::sync::OnceLock::new();
        self.rows.get(row).and_then(|r| r.get(col)).unwrap_or_else(|| EMPTY.get_or_init(Cell::empty))
    }
}

fn to_array(value: Option<&Val>) -> Vec<&Val> {
    match value {
        None => Vec::new(),
        Some(Val::Arr(items)) => items.iter().collect(),
        Some(v) => vec![v],
    }
}

fn child<'a>(node: Option<&'a Val>, key: &str) -> Option<&'a Val> {
    node.and_then(|n| n.get(key))
}

fn attr<'a>(node: &'a Val, name: &str) -> Option<&'a str> {
    match node.get(name) {
        Some(Val::Str(s)) => Some(s),
        _ => None,
    }
}

/// `textOf`.
fn text_of(node: Option<&Val>) -> String {
    match node {
        None => String::new(),
        Some(Val::Arr(items)) => items.iter().map(|v| text_of(Some(v))).collect(),
        Some(v @ Val::Obj(_)) => text_of(v.get("#text")),
        Some(v) => v.to_js_string(),
    }
}

/// `inlineText`. The original uses `'t' in node`, which throws on a string:
/// `<si/>` and `<is></is>` parse to "", and reading them fails.
fn inline_text(is: Option<&Val>) -> Result<String, String> {
    match is {
        None => Ok(String::new()),
        Some(Val::Obj(_)) => {
            let node = is.expect("matched");
            if let Some(t) = node.get("t") {
                return Ok(text_of(Some(t)));
            }
            if let Some(r) = node.get("r") {
                return Ok(to_array(Some(r)).into_iter().map(|run| text_of(run.get("t"))).collect());
            }
            Ok(String::new())
        }
        Some(Val::Arr(_)) => Ok(String::new()),
        Some(v) => Err(format!(
            "Cannot use 'in' operator to search for 't' in {}",
            v.to_js_string()
        )),
    }
}

/// `columnToIndex`.
pub fn column_to_index(label: &str) -> f64 {
    let mut index = 0.0;
    for b in label.bytes() {
        index = index * 26.0 + (b.to_ascii_uppercase() - b'A' + 1) as f64;
    }
    index - 1.0
}

/// `parseCellRef`.
pub fn parse_cell_ref(reference: &str) -> Result<(f64, f64), String> {
    let letters = reference.bytes().take_while(u8::is_ascii_alphabetic).count();
    let digits = &reference[letters..];
    if letters == 0 || digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err(format!("Not a cell reference: {}", js::json_string(reference)));
    }
    Ok((js::to_number(digits) - 1.0, column_to_index(&reference[..letters])))
}

fn read_cell(raw: &Val, shared: &[String]) -> Result<Cell, String> {
    let kind = attr(raw, "@_t");
    if kind == Some("inlineStr") {
        let text = inline_text(raw.get("is"))?;
        return Ok(if text.is_empty() { Cell::empty() } else { Cell::text(text) });
    }
    let value = text_of(raw.get("v"));
    if value.is_empty() {
        return Ok(Cell::empty());
    }
    match kind {
        Some("s") => {
            let n = js::to_number(&value);
            let text = if n.fract() == 0.0 && n >= 0.0 && n < shared.len() as f64 {
                shared[n as usize].clone()
            } else {
                String::new()
            };
            Ok(if text.is_empty() { Cell::empty() } else { Cell::text(text) })
        }
        Some("str" | "e") => Ok(Cell::text(value)),
        Some("b") => Ok(Cell::text(if value == "1" { "TRUE" } else { "FALSE" }.into())),
        _ => {
            let number = js::to_number(&value);
            Ok(if number.is_nan() {
                Cell::text(value)
            } else {
                Cell { text: value, kind: Kind::Number, number: Some(number) }
            })
        }
    }
}

fn too_big(what: &str, size: f64) -> String {
    format!(
        "Worksheet declares {what} {} cells, over the {} cell limit",
        js::number_to_string(size),
        js::number_to_string(MAX_SHEET_CELLS)
    )
}

/// ECMAScript ToLength, which is what `Array.from({ length })` applies.
fn to_length(x: f64) -> usize {
    if x.is_nan() || x <= 0.0 { 0 } else { x.trunc().min(9007199254740991.0) as usize }
}

pub fn parse_sheet_xml(xml_text: &str, shared: &[String]) -> Result<Sheet, String> {
    let root = xml::parse(xml_text, &xml::SHEET)?;
    let sheet = root.get("worksheet");

    let mut cells: Vec<(f64, f64, Cell)> = Vec::new();
    let mut max_row = -1.0_f64;
    let mut max_col = -1.0_f64;

    for row in to_array(child(child(sheet, "sheetData"), "row")) {
        let declared_row = attr(row, "@_r").filter(|r| !r.is_empty()).map(|r| js::to_number(r) - 1.0);
        let mut cursor = 0.0;
        for raw in to_array(row.get("c")) {
            let (r, c) = match attr(raw, "@_r").filter(|r| !r.is_empty()) {
                Some(reference) => parse_cell_ref(reference)?,
                None => (declared_row.unwrap_or(max_row + 1.0), cursor),
            };
            cursor = c + 1.0;
            let cell = read_cell(raw, shared)?;
            if cell.kind == Kind::Empty {
                continue;
            }
            cells.push((r, c, cell));
            if cells.len() as f64 > MAX_SHEET_CELLS {
                return Err(too_big("cells", cells.len() as f64));
            }
            if r > max_row {
                max_row = r;
            }
            if c > max_col {
                max_col = c;
            }
        }
    }

    // Checked before allocating, as in the original: the allocation is the
    // point of failure.
    let area = (max_row + 1.0) * (max_col + 1.0);
    if area > MAX_SHEET_CELLS {
        return Err(too_big("a grid of", area));
    }
    let (height, width) = (to_length(max_row + 1.0), to_length(max_col + 1.0));
    let mut rows = vec![vec![Cell::empty(); if height == 0 { 0 } else { width }]; height];
    for (r, c, cell) in cells {
        // `rows[r]` is undefined for anything but a whole row index inside the
        // grid, and assigning into undefined throws.
        if r.fract() != 0.0 || r < 0.0 || r >= height as f64 {
            return Err(format!(
                "Cannot set properties of undefined (setting '{}')",
                js::number_to_string(c)
            ));
        }
        rows[r as usize][c as usize] = cell;
    }

    for merge in to_array(child(child(sheet, "mergeCells"), "mergeCell")) {
        let Some(reference) = attr(merge, "@_ref") else { continue };
        if !reference.contains(':') {
            continue;
        }
        let mut parts = reference.split(':');
        parse_cell_ref(parts.next().unwrap_or(""))?;
        parse_cell_ref(parts.next().unwrap_or(""))?;
    }

    Ok(Sheet { rows })
}

fn is_sheet_path(name: &str) -> bool {
    name.strip_prefix("xl/worksheets/sheet")
        .and_then(|rest| rest.strip_suffix(".xml"))
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

fn is_wanted(name: &str) -> bool {
    is_sheet_path(name) || name == "xl/sharedStrings.xml"
}

pub fn read_xlsx(data: &[u8], max_part_bytes: f64) -> Result<Sheet, String> {
    let parts = zip::unzip(data, |entry| {
        if !is_wanted(entry.name) {
            return Ok(false);
        }
        if entry.original_size > max_part_bytes {
            return Err(format!(
                "Workbook part {} expands to {} bytes, over the {} byte limit",
                entry.name,
                js::number_to_string(entry.original_size),
                js::number_to_string(max_part_bytes)
            ));
        }
        Ok(true)
    })?;

    let mut sheets: Vec<&(String, Vec<u8>)> = parts.iter().filter(|(name, _)| is_sheet_path(name)).collect();
    sheets.sort_by(|a, b| a.0.cmp(&b.0));
    let Some((_, sheet_bytes)) = sheets.first() else {
        return Err("Workbook contains no worksheet".into());
    };

    let shared = match parts.iter().find(|(name, _)| name.ends_with("sharedStrings.xml")) {
        Some((_, bytes)) => {
            let xml_text = decode_utf8(bytes);
            if xml_text.is_empty() {
                Vec::new()
            } else {
                let root = xml::parse(&xml_text, &xml::SHEET)?;
                to_array(child(root.get("sst"), "si"))
                    .into_iter()
                    .map(|si| inline_text(Some(si)))
                    .collect::<Result<Vec<_>, _>>()?
            }
        }
        None => Vec::new(),
    };

    parse_sheet_xml(&decode_utf8(sheet_bytes), &shared)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIMPLE: &str = r#"<worksheet><sheetData>
  <row r="1"><c r="A1" t="inlineStr"><is><t>Tanggal</t></is></c><c r="C1" t="inlineStr"><is><t>Saldo</t></is></c></row>
  <row r="2"><c r="A2" t="inlineStr"><is><t>01 Mar 2026</t></is></c><c r="C2"><v>1552574.5</v></c></row>
</sheetData></worksheet>"#;

    #[test]
    fn columns_and_references() {
        assert_eq!(column_to_index("A"), 0.0);
        assert_eq!(column_to_index("AZ"), 51.0);
        assert_eq!(parse_cell_ref("AA100").unwrap(), (99.0, 26.0));
        assert!(parse_cell_ref("1A").is_err());
    }

    #[test]
    fn reads_cells_at_their_coordinates() {
        let sheet = parse_sheet_xml(SIMPLE, &[]).unwrap();
        assert_eq!(sheet.cell(0, 0).text, "Tanggal");
        assert_eq!(sheet.cell(0, 1).kind, Kind::Empty);
        assert_eq!(sheet.cell(1, 2).number, Some(1552574.5));
        assert_eq!(sheet.cell(1, 2).text, "1552574.5");
    }

    #[test]
    fn joins_rich_text_runs_and_reads_shared_strings() {
        let rich = r#"<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is>
      <r><t>Dana </t></r><r><t>Masuk</t></r>
    </is></c><c r="B1" t="s"><v>1</v></c></row></sheetData></worksheet>"#;
        let sheet = parse_sheet_xml(rich, &["nol".into(), "satu".into()]).unwrap();
        assert_eq!(sheet.cell(0, 0).text, "Dana Masuk");
        assert_eq!(sheet.cell(0, 1).text, "satu");
    }

    #[test]
    fn refuses_a_grid_too_big_to_allocate() {
        let far = r#"<worksheet><sheetData><row r="1048576"><c r="XFD1048576" t="str"><v>x</v></c></row></sheetData></worksheet>"#;
        let err = parse_sheet_xml(far, &[]).err().unwrap();
        assert_eq!(err, "Worksheet declares a grid of 17179869184 cells, over the 2000000 cell limit");
    }

    #[test]
    fn an_empty_inline_string_element_fails_like_the_original() {
        let xml = r#"<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is/></c></row></sheetData></worksheet>"#;
        assert!(parse_sheet_xml(xml, &[]).is_err());
    }
}
