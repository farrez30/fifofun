//! fast-xml-parser 5.12.1, ported for the two configurations the TypeScript
//! pipeline uses: the sheet reader and the encryption-info reader.
//!
//! quick-xml was the first choice and the wrong one. fast-xml-parser is a
//! lenient scanner, not a conforming XML parser: it never checks that a closing
//! tag matches the one it closes, leaves `&#10;` undecoded, keeps an unknown
//! `&foo;` as text and quietly drops a stray `&`. A conforming parser refuses
//! several of the documents it accepts and reads others differently, so the
//! scanner is ported instead, working on UTF-16 code units as the original
//! does, and turned into the same object shape (`node2json`).
//!
//! One deliberate gap: a `<!DOCTYPE` is refused. fast-xml-parser reads internal
//! entity declarations out of it and expands them; no workbook Excel or a bank
//! writes carries one, so the Rust reader declines rather than porting an
//! entity expander whose only users would be crafted files.

use crate::js;

pub struct Options {
    pub remove_ns_prefix: bool,
    pub attribute_prefix: &'static str,
    pub trim_values: bool,
    pub parse_tag_value: bool,
}

/// `new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_',
/// parseTagValue: false, parseAttributeValue: false, trimValues: false })`.
pub const SHEET: Options = Options {
    remove_ns_prefix: false,
    attribute_prefix: "@_",
    trim_values: false,
    parse_tag_value: false,
};

/// `new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '',
/// removeNSPrefix: true })`, everything else at its default.
pub const AGILE: Options = Options {
    remove_ns_prefix: true,
    attribute_prefix: "",
    trim_values: true,
    parse_tag_value: true,
};

/// A value of the parsed object tree.
#[derive(Clone, Debug, PartialEq)]
pub enum Val {
    Str(String),
    Num(f64),
    Bool(bool),
    Obj(Vec<(String, Val)>),
    Arr(Vec<Val>),
}

impl Val {
    /// `value[key]` for the keys this code ever asks for, none of which a
    /// string, number or array answers.
    pub fn get(&self, key: &str) -> Option<&Val> {
        match self {
            Val::Obj(fields) => fields.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    /// `String(value)`.
    pub fn to_js_string(&self) -> String {
        match self {
            Val::Str(s) => s.clone(),
            Val::Num(n) => js::number_to_string(*n),
            Val::Bool(b) => b.to_string(),
            Val::Obj(_) => "[object Object]".into(),
            Val::Arr(items) => items.iter().map(Val::to_js_string).collect::<Vec<_>>().join(","),
        }
    }

    pub fn truthy(&self) -> bool {
        match self {
            Val::Str(s) => !s.is_empty(),
            Val::Num(n) => *n != 0.0 && !n.is_nan(),
            Val::Bool(b) => *b,
            Val::Obj(_) | Val::Arr(_) => true,
        }
    }
}

fn set(fields: &mut Vec<(String, Val)>, key: String, value: Val) {
    match fields.iter_mut().find(|(k, _)| *k == key) {
        Some(slot) => slot.1 = value,
        None => fields.push((key, value)),
    }
}

enum Item {
    Text(Val),
    Elem(Elem),
}

struct Elem {
    tag: String,
    attrs: Option<Vec<(String, String)>>,
    children: Vec<Item>,
}

const CRITICAL: [&str; 3] = ["__proto__", "constructor", "prototype"];
const DANGEROUS: [&str; 7] = [
    "hasOwnProperty",
    "toString",
    "valueOf",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
];

fn sanitize(name: String) -> Result<String, String> {
    if CRITICAL.contains(&name.as_str()) {
        return Err(format!(
            "[SECURITY] Invalid name: \"{name}\" is a reserved JavaScript keyword that could cause prototype pollution"
        ));
    }
    if DANGEROUS.contains(&name.as_str()) {
        return Ok(format!("__{name}"));
    }
    Ok(name)
}

type U16s = Vec<u16>;

fn s16(text: &str) -> U16s {
    text.encode_utf16().collect()
}

fn str_of(units: &[u16]) -> String {
    String::from_utf16_lossy(units)
}

fn is_ws(u: u16) -> bool {
    char::from_u32(u as u32).is_some_and(js::is_ws)
}

fn trim(units: &[u16]) -> &[u16] {
    let start = units.iter().position(|&u| !is_ws(u)).unwrap_or(units.len());
    let end = units.iter().rposition(|&u| !is_ws(u)).map_or(start, |e| e + 1);
    &units[start..end.max(start)]
}

fn trim_start(units: &[u16]) -> &[u16] {
    let start = units.iter().position(|&u| !is_ws(u)).unwrap_or(units.len());
    &units[start..]
}

fn index_of(s: &[u16], pat: &[u16], from: usize) -> Option<usize> {
    if from > s.len() {
        return None;
    }
    s[from..].windows(pat.len()).position(|w| w == pat).map(|p| p + from)
}

/// `String.prototype.substring`, which swaps its arguments when they are
/// backwards and clamps both to the string.
fn substring(s: &[u16], a: usize, b: usize) -> &[u16] {
    let (a, b) = (a.min(s.len()), b.min(s.len()));
    if a <= b { &s[a..b] } else { &s[b..a] }
}

const LT: u16 = b'<' as u16;
const GT: u16 = b'>' as u16;
const AMP: u16 = b'&' as u16;
const SEMI: u16 = b';' as u16;

struct Parser<'o> {
    opts: &'o Options,
    xml_11: bool,
}

pub fn parse(xml: &str, opts: &Options) -> Result<Val, String> {
    // fast-xml-parser normalises line endings before anything else.
    let normalised = xml.replace("\r\n", "\n").replace('\r', "\n");
    let s = s16(&normalised);
    let mut parser = Parser { opts, xml_11: false };
    let root = parser.scan(&s)?;
    Ok(Val::Obj(compress(root)))
}

struct TagExp {
    name: U16s,
    exp: U16s,
    close: usize,
    attr_present: bool,
}

impl Parser<'_> {
    fn scan(&mut self, s: &[u16]) -> Result<Vec<Item>, String> {
        let mut stack: Vec<Elem> = vec![Elem { tag: "!xml".into(), attrs: None, children: Vec::new() }];
        let mut text: U16s = Vec::new();
        let mut i = 0;
        let at = |k: usize| s.get(k).copied().unwrap_or(0xFFFF_u16);
        while i < s.len() {
            if s[i] != LT {
                text.push(s[i]);
                i += 1;
                continue;
            }
            let c1 = at(i + 1);
            if c1 == b'/' as u16 {
                let close = index_of(s, &[GT], i).ok_or("Closing Tag is not closed.")?;
                let mut name = trim(&s[i + 2..close]).to_vec();
                if self.opts.remove_ns_prefix {
                    if let Some(colon) = name.iter().position(|&u| u == b':' as u16) {
                        name = name[colon + 1..].to_vec();
                    }
                }
                sanitize(str_of(&name))?;
                self.save_text(&mut text, stack.last_mut().expect("root never pops"));
                if stack.len() > 1 {
                    let done = stack.pop().expect("checked");
                    stack.last_mut().expect("checked").children.push(Item::Elem(done));
                }
                text.clear();
                i = close;
            } else if c1 == b'?' as u16 {
                let tag = read_tag_exp(s, i, false, b"?>").ok_or("Pi Tag is not closed.")?;
                self.save_text(&mut text, stack.last_mut().expect("root"));
                let attrs = self.attributes(&tag.exp)?;
                if let Some(attrs) = &attrs {
                    let key = format!("{}version", self.opts.attribute_prefix);
                    if let Some((_, version)) = attrs.iter().find(|(k, _)| *k == key) {
                        let n = js::to_number(version);
                        self.xml_11 = if n.is_nan() || n == 0.0 { false } else { n == 1.1 };
                    }
                }
                let attrs = if tag.name != tag.exp && tag.attr_present { attrs } else { None };
                stack.last_mut().expect("root").children.push(Item::Elem(Elem {
                    tag: str_of(&tag.name),
                    attrs,
                    children: vec![Item::Text(Val::Str(String::new()))],
                }));
                i = tag.close + 1;
            } else if c1 == b'!' as u16 && at(i + 2) == b'-' as u16 && at(i + 3) == b'-' as u16 {
                let end = index_of(s, &s16("-->"), i + 4).ok_or("Comment is not closed.")?;
                i = end + 2;
            } else if c1 == b'!' as u16 && at(i + 2) == b'D' as u16 {
                return Err("DOCTYPE is not supported".into());
            } else if c1 == b'!' as u16 && at(i + 2) == b'[' as u16 {
                let close = index_of(s, &s16("]]>"), i).ok_or("CDATA is not closed.")?;
                let body = substring(s, i + 9, close).to_vec();
                self.save_text(&mut text, stack.last_mut().expect("root"));
                let val = self.text_value(&body, true, true).unwrap_or(Val::Str(String::new()));
                stack.last_mut().expect("root").children.push(Item::Text(val));
                i = close + 2;
            } else {
                let tag = read_tag_exp(s, i, self.opts.remove_ns_prefix, b">")
                    .ok_or_else(|| {
                        let context = str_of(&s[i.saturating_sub(50)..(i + 50).min(s.len())]);
                        format!("readTagExp returned undefined at position {i}. Context: \"{context}\"")
                    })?;
                let mut name = sanitize(str_of(&tag.name))?;
                let mut exp = str_of(&tag.exp);
                let mut attr_present = tag.attr_present;
                if name == "#text" {
                    return Err("Invalid tag name: #text".into());
                }
                let current = stack.last_mut().expect("root");
                if !text.is_empty() && current.tag != "!xml" {
                    self.save_text(&mut text, current);
                }
                let mut self_closing = false;
                if exp.ends_with('/') {
                    self_closing = true;
                    if name.ends_with('/') {
                        name.pop();
                        exp = name.clone();
                    } else {
                        exp.pop();
                    }
                    attr_present = name != exp;
                }
                let attrs = if name != exp && attr_present { self.attributes(&s16(&exp))? } else { None };
                if self_closing {
                    let name = sanitize(name)?;
                    let parent = &mut stack.last_mut().expect("root").children;
                    if name == "#text" {
                        // `<#text/>` slips past the reserved-name check, which
                        // runs before the slash is stripped, and lands in the
                        // tree as a text node whose value is its empty child list.
                        parent.push(Item::Text(Val::Arr(Vec::new())));
                    } else {
                        parent.push(Item::Elem(Elem { tag: name, attrs, children: Vec::new() }));
                    }
                } else {
                    if stack.len() - 1 > 100 {
                        return Err("Maximum nested tags exceeded".into());
                    }
                    stack.push(Elem { tag: name, attrs, children: Vec::new() });
                }
                text.clear();
                i = tag.close;
            }
            i += 1;
        }
        // Tags left open are already in their parents' child lists in the
        // original, which attaches a node when it opens.
        while stack.len() > 1 {
            let done = stack.pop().expect("checked");
            stack.last_mut().expect("checked").children.push(Item::Elem(done));
        }
        Ok(stack.pop().expect("root").children)
    }

    fn save_text(&self, text: &mut U16s, parent: &mut Elem) {
        if text.is_empty() {
            return;
        }
        if let Some(val) = self.text_value(text, false, false) {
            if val != Val::Str(String::new()) {
                parent.children.push(Item::Text(val));
            }
        }
        text.clear();
    }

    /// `parseTextData`.
    fn text_value(&self, raw: &[u16], dont_trim: bool, already_decoded: bool) -> Option<Val> {
        let mut val: &[u16] = raw;
        if self.opts.trim_values && !dont_trim {
            val = trim(val);
        }
        if val.is_empty() {
            return None;
        }
        let decoded = if already_decoded { val.to_vec() } else { self.decode(val) };
        let text = str_of(&decoded);
        if self.opts.trim_values {
            Some(parse_value(text, self.opts.parse_tag_value))
        } else {
            Some(Val::Str(text))
        }
    }

    /// `buildAttributesMap`, None when it would return undefined.
    fn attributes(&self, exp: &[u16]) -> Result<Option<Vec<(String, String)>>, String> {
        let mut attrs: Vec<(String, String)> = Vec::new();
        let mut any = false;
        for (raw_name, value) in scan_attributes(exp) {
            let name = self.resolve_ns(&str_of(&raw_name));
            if name.is_empty() {
                continue;
            }
            let key = sanitize(format!("{}{name}", self.opts.attribute_prefix))?;
            if let Some(value) = value {
                let value = if self.opts.trim_values { trim(&value).to_vec() } else { value };
                let decoded = str_of(&self.decode(&value));
                match attrs.iter_mut().find(|(k, _)| *k == key) {
                    Some(slot) => slot.1 = decoded,
                    None => attrs.push((key, decoded)),
                }
                any = true;
            }
        }
        Ok(any.then_some(attrs))
    }

    fn resolve_ns(&self, name: &str) -> String {
        if !self.opts.remove_ns_prefix {
            return name.into();
        }
        let parts: Vec<&str> = name.split(':').collect();
        let prefix = if name.starts_with('/') { "/" } else { "" };
        if parts[0] == "xmlns" {
            return String::new();
        }
        if parts.len() == 2 { format!("{prefix}{}", parts[1]) } else { name.into() }
    }

    /// The `@nodable/entities` decoder as fast-xml-parser configures it: the
    /// five XML entities, and numeric references left alone except the ones
    /// naming a character XML forbids, which are deleted.
    fn decode(&self, s: &[u16]) -> U16s {
        if !s.contains(&AMP) {
            return s.to_vec();
        }
        let mut out: U16s = Vec::with_capacity(s.len());
        let (mut i, mut last) = (0, 0);
        while i < s.len() {
            if s[i] != AMP {
                i += 1;
                continue;
            }
            let mut j = i + 1;
            while j < s.len() && s[j] != SEMI && j - i <= 32 {
                j += 1;
            }
            if j >= s.len() || s[j] != SEMI {
                i += 1;
                continue;
            }
            let token = str_of(&s[i + 1..j]);
            if token.is_empty() {
                i += 1;
                continue;
            }
            let replacement: Option<&str> = if let Some(num) = token.strip_prefix('#') {
                let cp = match num.as_bytes().first() {
                    Some(b'x' | b'X') => js::parse_int(&num[1..], 16),
                    _ => js::parse_int(num, 10),
                };
                if cp.is_nan() || cp < 0.0 || cp > 0x10FFFF as f64 {
                    None
                } else {
                    let forbidden = cp == 0.0
                        || (0xD800 as f64..=0xDFFF as f64).contains(&cp)
                        || (!self.xml_11 && (1.0..=31.0).contains(&cp) && ![9.0, 10.0, 13.0].contains(&cp));
                    forbidden.then_some("")
                }
            } else {
                match token.as_str() {
                    "amp" => Some("&"),
                    "apos" => Some("'"),
                    "gt" => Some(">"),
                    "lt" => Some("<"),
                    "quot" => Some("\""),
                    _ => None,
                }
            };
            let Some(replacement) = replacement else {
                i += 1;
                continue;
            };
            out.extend_from_slice(&s[last..i]);
            out.extend(replacement.encode_utf16());
            last = j + 1;
            i = last;
        }
        out.extend_from_slice(&s[last..]);
        out
    }
}

/// `readTagExp`.
fn read_tag_exp(s: &[u16], i: usize, remove_ns: bool, closing: &[u8]) -> Option<TagExp> {
    let (data, close) = tag_exp_with_closing_index(s, i + 1, closing)?;
    let mut name = data.clone();
    let mut exp = data.clone();
    let mut attr_present = true;
    if let Some(sep) = data.iter().position(|&u| is_ws(u)) {
        name = data[..sep].to_vec();
        exp = trim_start(&data[sep + 1..]).to_vec();
    }
    if remove_ns {
        if let Some(colon) = name.iter().position(|&u| u == b':' as u16) {
            name = name[colon + 1..].to_vec();
            attr_present = name != data[colon + 1..];
        }
    }
    Some(TagExp { name, exp, close, attr_present })
}

/// `tagExpWithClosingIndex`: skips quoted values whole, turns tabs outside
/// them into spaces.
fn tag_exp_with_closing_index(s: &[u16], from: usize, closing: &[u8]) -> Option<(U16s, usize)> {
    let close0 = closing[0] as u16;
    let close1 = closing.get(1).map(|&c| c as u16);
    let mut result: U16s = Vec::new();
    let mut segment = from;
    let mut idx = from;
    while idx < s.len() {
        let c = s[idx];
        if c == b'"' as u16 || c == b'\'' as u16 {
            idx = s[idx + 1..].iter().position(|&u| u == c)? + idx + 1;
        } else if c == close0 {
            if close1.is_none() || s.get(idx + 1).copied() == close1 {
                result.extend_from_slice(&s[segment..idx]);
                return Some((result, idx));
            }
        } else if c == b'\t' as u16 {
            result.extend_from_slice(&s[segment..idx]);
            result.push(b' ' as u16);
            segment = idx + 1;
        }
        idx += 1;
    }
    None
}

/// The matches of `/([^\s=]+)\s*(=\s*(?:"([^"]*)"|'([^']*)'))?/gm`.
fn scan_attributes(s: &[u16]) -> Vec<(U16s, Option<U16s>)> {
    let name_char = |u: u16| !is_ws(u) && u != b'=' as u16;
    let mut found = Vec::new();
    let mut pos = 0;
    while pos < s.len() {
        let Some(start) = s[pos..].iter().position(|&u| name_char(u)).map(|p| p + pos) else { break };
        let mut end = start;
        while end < s.len() && name_char(s[end]) {
            end += 1;
        }
        let mut q = end;
        while q < s.len() && is_ws(s[q]) {
            q += 1;
        }
        let mut value = None;
        let mut next = q;
        if q < s.len() && s[q] == b'=' as u16 {
            let mut r = q + 1;
            while r < s.len() && is_ws(s[r]) {
                r += 1;
            }
            if r < s.len() && (s[r] == b'"' as u16 || s[r] == b'\'' as u16) {
                if let Some(close) = s[r + 1..].iter().position(|&u| u == s[r]) {
                    value = Some(s[r + 1..r + 1 + close].to_vec());
                    next = r + 2 + close;
                }
            }
        }
        found.push((s[start..end].to_vec(), value));
        pos = next;
    }
    found
}

/// `parseValue`.
fn parse_value(text: String, should_parse: bool) -> Val {
    if !should_parse {
        return Val::Str(text);
    }
    match js::trim(&text) {
        "true" => Val::Bool(true),
        "false" => Val::Bool(false),
        _ => strnum(text),
    }
}

/// strnum 2.5.1's `toNumber` with fast-xml-parser's options: hex on, leading
/// zeros allowed, e-notation on, infinities kept as the original text.
fn strnum(text: String) -> Val {
    if text.is_empty() {
        return Val::Str(text);
    }
    let t = js::trim(&text).to_string();
    if t.is_empty() {
        return Val::Str(text);
    }
    if t == "0" {
        return Val::Num(0.0);
    }
    if is_hex(&t) {
        return Val::Num(js::parse_int(&t, 16));
    }
    let num = js::to_number(&t);
    if !num.is_finite() {
        return Val::Str(text);
    }
    if t.contains(['e', 'E']) {
        return resolve_e_notation(text, &t);
    }
    let Some((sign, zeros, rest)) = split_plain_number(&t) else {
        return Val::Str(text);
    };
    let trimmed = trim_zeros(rest);
    let parsed = js::number_to_string(num);
    if num == 0.0 {
        return Val::Num(num);
    }
    if parsed.contains(['e', 'E']) {
        return Val::Num(num);
    }
    if t.contains('.') {
        return if parsed == "0" || parsed == trimmed || parsed == format!("{sign}{trimmed}") {
            Val::Num(num)
        } else {
            Val::Str(text)
        };
    }
    let matches = if !zeros.is_empty() {
        trimmed == parsed || format!("{sign}{trimmed}") == parsed
    } else {
        t == parsed || t == format!("{sign}{parsed}")
    };
    if matches { Val::Num(num) } else { Val::Str(text) }
}

fn is_hex(t: &str) -> bool {
    let body = t.strip_prefix(['-', '+']).unwrap_or(t);
    body.strip_prefix("0x").is_some_and(|d| !d.is_empty() && d.chars().all(|c| c.is_ascii_hexdigit()))
}

/// `/^([\-\+])?(0*)([0-9]*(\.[0-9]*)?)$/`.
fn split_plain_number(t: &str) -> Option<(&str, &str, &str)> {
    let (sign, body) = match t.as_bytes().first() {
        Some(b'-' | b'+') => (&t[..1], &t[1..]),
        _ => ("", t),
    };
    let zeros_end = body.find(|c| c != '0').unwrap_or(body.len());
    let rest = &body[zeros_end..];
    let int_end = rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len());
    let tail = &rest[int_end..];
    let ok = tail.is_empty() || (tail.starts_with('.') && tail[1..].chars().all(|c| c.is_ascii_digit()));
    ok.then_some((sign, &body[..zeros_end], rest))
}

fn trim_zeros(num: &str) -> String {
    if !num.contains('.') {
        return num.into();
    }
    let mut s = num.trim_end_matches('0').to_string();
    if s == "." {
        s = "0".into();
    } else if s.starts_with('.') {
        s = format!("0{s}");
    } else if s.ends_with('.') {
        s.pop();
    }
    s
}

/// `resolveEnotation` with e-notation and leading zeros both allowed.
fn resolve_e_notation(text: String, t: &str) -> Val {
    let (sign, body) = match t.as_bytes().first() {
        Some(b'-' | b'+') => (&t[..1], &t[1..]),
        _ => ("", t),
    };
    let zeros_end = body.find(|c| c != '0').unwrap_or(body.len());
    let zeros = &body[..zeros_end];
    let notation = &body[zeros_end..];
    if !is_e_notation(notation) {
        return Val::Str(text);
    }
    let e_char = if notation.contains('e') { 'e' } else { 'E' };
    let adjacent_at = zeros.len() + if sign.is_empty() { 0 } else { 1 };
    let e_adjacent = t[adjacent_at..].starts_with(e_char);
    if zeros.len() > 1 && e_adjacent {
        Val::Str(text)
    } else if zeros.len() == 1 && (notation.starts_with(&format!(".{e_char}")) || notation.starts_with(e_char)) {
        Val::Num(js::to_number(t))
    } else if !zeros.is_empty() {
        if e_adjacent { Val::Str(text) } else { Val::Num(js::to_number(t)) }
    } else {
        Val::Num(js::to_number(t))
    }
}

/// `\d*(\.\d*)?[eE][-\+]?\d+`.
fn is_e_notation(s: &str) -> bool {
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    if i < b.len() && b[i] == b'.' {
        i += 1;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
    }
    if i >= b.len() || !(b[i] == b'e' || b[i] == b'E') {
        return false;
    }
    i += 1;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    i > start && i == b.len()
}

/// node2json's `compress`.
fn compress(items: Vec<Item>) -> Vec<(String, Val)> {
    let mut text: Option<Val> = None;
    let mut fields: Vec<(String, Val)> = Vec::new();
    for item in items {
        match item {
            Item::Text(v) => {
                text = Some(match text {
                    None => v,
                    Some(prev) => Val::Str(prev.to_js_string() + &v.to_js_string()),
                });
            }
            Item::Elem(elem) => {
                let mut val = compress(elem.children);
                let value = if let Some(attrs) = elem.attrs {
                    for (k, a) in attrs {
                        set(&mut val, k, Val::Str(a));
                    }
                    Val::Obj(val)
                } else if val.len() == 1 && val[0].0 == "#text" {
                    val.pop().expect("one field").1
                } else if val.is_empty() {
                    Val::Str(String::new())
                } else {
                    Val::Obj(val)
                };
                match fields.iter_mut().find(|(k, _)| *k == elem.tag) {
                    Some((_, Val::Arr(items))) => items.push(value),
                    Some(slot) => {
                        let first = std::mem::replace(&mut slot.1, Val::Arr(Vec::new()));
                        slot.1 = Val::Arr(vec![first, value]);
                    }
                    None => fields.push((elem.tag, value)),
                }
            }
        }
    }
    if let Some(t) = text {
        if t != Val::Str(String::new()) {
            set(&mut fields, "#text".into(), t);
        }
    }
    fields
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet(xml: &str) -> Val {
        parse(xml, &SHEET).unwrap()
    }

    fn s(v: &str) -> Val {
        Val::Str(v.into())
    }

    #[test]
    fn shapes_match_fast_xml_parser() {
        let v = sheet(r#"<a><b r="1"><t>x</t></b><b>y</b><c/></a>"#);
        let a = v.get("a").unwrap();
        let Val::Arr(bs) = a.get("b").unwrap() else { panic!("two b become an array") };
        assert_eq!(bs[0].get("@_r"), Some(&s("1")));
        assert_eq!(bs[0].get("t"), Some(&s("x")));
        assert_eq!(bs[1], s("y"));
        assert_eq!(a.get("c"), Some(&s("")));
    }

    #[test]
    fn keeps_whitespace_text_when_not_trimming() {
        let v = sheet("<a> <b>1</b> </a>");
        assert_eq!(v.get("a").unwrap().get("#text"), Some(&s("  ")));
    }

    #[test]
    fn decodes_only_what_the_original_decodes() {
        let v = sheet("<a>&lt;&amp;&#10;&foo;&#0;&#x1;&#x41; & x</a>");
        assert_eq!(v.get("a"), Some(&s("<&&#10;&foo;&#x41; & x")));
    }

    #[test]
    fn a_closing_tag_closes_whatever_is_open() {
        let v = sheet("<a><b>1</c>2</a>");
        assert_eq!(v.get("a").unwrap().get("b"), Some(&s("1")));
        assert_eq!(v.get("a").unwrap().get("#text"), Some(&s("2")));
    }

    #[test]
    fn line_endings_and_cdata() {
        let v = sheet("<a>x\r\ny\rz<![CDATA[&lt;]]></a>");
        assert_eq!(v.get("a"), Some(&s("x\ny\nz&lt;")));
    }

    #[test]
    fn refuses_reserved_names_and_doctype() {
        assert!(parse("<constructor/>", &SHEET).is_err());
        assert!(parse("<#text>", &SHEET).is_err());
        assert_eq!(sheet("<a>x<#text/></a>").get("a"), Some(&s("x")));
        assert!(parse("<!DOCTYPE x><a/>", &SHEET).is_err());
        let v = sheet("<toString>1</toString>");
        assert_eq!(v.get("__toString"), Some(&s("1")));
    }

    #[test]
    fn agile_mode_strips_prefixes_and_parses_numbers() {
        let v = parse(r#"<p:e xmlns:p="u" p:k="1" n=" 2 "><x>0x10</x><y> 007 </y><z>true</z></p:e>"#, &AGILE).unwrap();
        let e = v.get("e").unwrap();
        assert_eq!(e.get("k"), Some(&s("1")));
        assert_eq!(e.get("n"), Some(&s("2")));
        assert_eq!(e.get("x"), Some(&Val::Num(16.0)));
        assert_eq!(e.get("y"), Some(&Val::Num(7.0)));
        assert_eq!(e.get("z"), Some(&Val::Bool(true)));
        assert_eq!(e.get("xmlns"), None);
    }

    #[test]
    fn strnum_keeps_what_it_cannot_round_trip() {
        assert_eq!(strnum("1.50".into()), Val::Num(1.5));
        assert_eq!(strnum("12345678901234567890".into()), Val::Str("12345678901234567890".into()));
        assert_eq!(strnum("1e3".into()), Val::Num(1000.0));
        assert_eq!(strnum("00e3".into()), Val::Str("00e3".into()));
        assert_eq!(strnum("1e400".into()), Val::Str("1e400".into()));
        assert_eq!(strnum("abc".into()), Val::Str("abc".into()));
        assert_eq!(strnum("-0".into()), Val::Num(-0.0));
    }

    #[test]
    fn nesting_limit() {
        let deep = "<a>".repeat(102);
        assert_eq!(parse(&deep, &SHEET).unwrap_err(), "Maximum nested tags exceeded");
        assert!(parse(&"<a>".repeat(101), &SHEET).is_ok());
    }
}
