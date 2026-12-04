//! Byte to text decoding the way the WHATWG TextDecoder does it, which is what
//! both fflate's `strFromU8` and the encryption reader use.

/// `new TextDecoder().decode(bytes)`: UTF-8, a leading BOM dropped, every
/// malformed sequence replaced by U+FFFD. Rust's lossy conversion replaces
/// maximal subparts, which is the same substitution the WHATWG spec defines.
pub fn decode_utf8(bytes: &[u8]) -> String {
    let body = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    String::from_utf8_lossy(body).into_owned()
}

/// `new TextDecoder('utf-16le').decode(bytes)`.
pub fn decode_utf16le(bytes: &[u8]) -> String {
    let mut units: Vec<u16> = bytes.chunks_exact(2).map(|p| u16::from_le_bytes([p[0], p[1]])).collect();
    if units.first() == Some(&0xFEFF) {
        units.remove(0);
    }
    let mut out = String::from_utf16_lossy(&units);
    if bytes.len() % 2 == 1 {
        out.push('\u{FFFD}');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_drops_the_bom_and_replaces_bad_bytes() {
        assert_eq!(decode_utf8(b"\xEF\xBB\xBFab"), "ab");
        assert_eq!(decode_utf8(b"a\xFFb"), "a\u{FFFD}b");
        // A truncated sequence is one replacement, not one per byte.
        assert_eq!(decode_utf8(b"a\xE2\x82"), "a\u{FFFD}");
    }

    #[test]
    fn utf16_handles_odd_length_and_lone_surrogates() {
        assert_eq!(decode_utf16le(&[0x41, 0x00, 0x42]), "A\u{FFFD}");
        assert_eq!(decode_utf16le(&[0x00, 0xD8, 0x41, 0x00]), "\u{FFFD}A");
        assert_eq!(decode_utf16le(&[0xFF, 0xFE, 0x41, 0x00]), "A");
    }
}
