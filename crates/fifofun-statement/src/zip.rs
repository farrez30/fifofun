//! fflate's `unzipSync` and raw DEFLATE decoder, ported line for line.
//!
//! A general ZIP crate would read well-formed workbooks the same way, but the
//! two readers disagree on broken ones: fflate never checks a CRC, takes every
//! size from the central directory, ignores writes past the buffer it sized
//! from the declared length, and treats a missing byte as zero. Which archives
//! are refused, and what comes back from the ones that are not, is part of the
//! behaviour being ported, so the decoder is ported along with the container.
//!
//! Offsets are `f64` on purpose. fflate does its arithmetic in JavaScript
//! numbers, a ZIP64 offset can exceed 2^53, and rounding the same way keeps the
//! two readers pointing at the same byte.

use crate::js;
use std::sync::OnceLock;

/// A part's name and its bytes, in the order fflate's result object holds them.
pub type Parts = Vec<(String, Vec<u8>)>;

pub struct Entry<'a> {
    pub name: &'a str,
    pub original_size: f64,
}

fn byte(d: &[u8], at: f64) -> u32 {
    if at >= 0.0 && at < d.len() as f64 { d[at as usize] as u32 } else { 0 }
}

fn b2(d: &[u8], b: f64) -> f64 {
    (byte(d, b) | byte(d, b + 1.0) << 8) as f64
}

fn b4(d: &[u8], b: f64) -> f64 {
    (byte(d, b) | byte(d, b + 1.0) << 8 | byte(d, b + 2.0) << 16 | byte(d, b + 3.0) << 24) as f64
}

fn b8(d: &[u8], b: f64) -> f64 {
    b4(d, b) + b4(d, b + 4.0) * 4294967296.0
}

/// `Uint8Array.prototype.subarray(begin, end)` with its clamping.
fn subarray(d: &[u8], begin: f64, end: f64) -> &[u8] {
    let len = d.len() as f64;
    let clamp = |x: f64| if x < 0.0 { (len + x).max(0.0) } else { x.min(len) };
    let (s, e) = (clamp(begin), clamp(end));
    if e <= s { &[] } else { &d[s as usize..e as usize] }
}

/// fflate's `strFromU8`: Latin-1 unless the entry sets the UTF-8 flag, in
/// which case a TextDecoder, which drops a leading BOM.
fn name_of(raw: &[u8], latin1: bool) -> String {
    if latin1 {
        raw.iter().map(|&b| b as char).collect()
    } else {
        crate::text::decode_utf8(raw)
    }
}

fn invalid_zip() -> String {
    "invalid zip data".into()
}

/// Reads the parts a filter lets through. The filter sees each entry before
/// anything is decompressed and may refuse the whole archive by erroring.
pub fn unzip(
    data: &[u8],
    mut filter: impl FnMut(&Entry) -> Result<bool, String>,
) -> Result<Parts, String> {
    let len = data.len() as f64;
    let mut e = len - 22.0;
    while b4(data, e) != 101010256.0 {
        if e == 0.0 || len - e > 65558.0 {
            return Err(invalid_zip());
        }
        e -= 1.0;
    }
    let mut count = b2(data, e + 8.0);
    if count == 0.0 {
        return Ok(Vec::new());
    }
    let mut offset = b4(data, e + 16.0);
    let mut zip64 = b4(data, e - 20.0) == 117853008.0;
    if zip64 {
        let ze = b4(data, e - 12.0);
        zip64 = b4(data, ze) == 101075792.0;
        if zip64 {
            count = b4(data, ze + 32.0);
            offset = b4(data, ze + 48.0);
        }
    }

    let mut files: Parts = Vec::new();
    let mut i = 0.0;
    while i < count {
        let o = offset;
        let name_len = b2(data, o + 28.0);
        let extra_len = b2(data, o + 30.0);
        let utf8 = (b2(data, o + 8.0) as u32) & 2048 != 0;
        let name = name_of(subarray(data, o + 46.0, o + 46.0 + name_len), !utf8);
        let extra = o + 46.0 + name_len;
        let (mut compressed, mut original, mut local) = (b4(data, o + 20.0), b4(data, o + 24.0), b4(data, o + 42.0));
        if zip64 {
            let (nsc, nsu, noff) = (compressed == 4294967295.0, original == 4294967295.0, local == 4294967295.0);
            if nsc || nsu || noff {
                let end = extra + extra_len;
                let mut b = extra;
                let mut found = false;
                while b + 4.0 < end {
                    if b2(data, b) == 1.0 {
                        let (su, sc) = (nsu as u8 as f64, nsc as u8 as f64);
                        let new_sc = if nsc { b8(data, b + 4.0 + 8.0 * su) } else { compressed };
                        let new_su = if nsu { b8(data, b + 4.0) } else { original };
                        let new_off = if noff { b8(data, b + 4.0 + 8.0 * (su + sc)) } else { local };
                        (compressed, original, local) = (new_sc, new_su, new_off);
                        found = true;
                        break;
                    }
                    b += 4.0 + b2(data, b + 2.0);
                }
                if !found {
                    return Err(invalid_zip());
                }
            }
        }
        let method = b2(data, o + 10.0);
        offset = extra + extra_len + b2(data, o + 32.0);
        let start = local + 30.0 + b2(data, local + 26.0) + b2(data, local + 28.0);

        if filter(&Entry { name: &name, original_size: original })? {
            let bytes = if method == 0.0 {
                subarray(data, start, start + compressed).to_vec()
            } else if method == 8.0 {
                inflate(subarray(data, start, start + compressed), original as usize)?
            } else {
                return Err(format!("unknown compression type {}", js::number_to_string(method)));
            };
            // A repeated name replaces the earlier part but keeps its place.
            match files.iter_mut().find(|(existing, _)| *existing == name) {
                Some(slot) => slot.1 = bytes,
                None => files.push((name, bytes)),
            }
        }
        i += 1.0;
    }
    Ok(files)
}

// --- DEFLATE ---------------------------------------------------------------

const FLEB: [u32; 32] = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0, 0, 0, 0,
];
const FDEB: [u32; 32] = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13, 0, 0,
];
const CLIM: [usize; 19] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/// fflate's `freb`, including its reading of `eb[-1]` as a shift of zero.
fn freb(eb: &[u32; 32], mut start: u32) -> [u16; 31] {
    let mut b = [0u16; 31];
    for i in 0..31 {
        let shift = if i == 0 { 0 } else { eb[i - 1] };
        start += 1 << shift;
        b[i] = start as u16;
    }
    b
}

struct Tables {
    fl: [u16; 31],
    fd: [u16; 31],
    flrm: Vec<u16>,
    fdrm: Vec<u16>,
}

fn tables() -> &'static Tables {
    static TABLES: OnceLock<Tables> = OnceLock::new();
    TABLES.get_or_init(|| {
        let mut fl = freb(&FLEB, 2);
        fl[28] = 258;
        let fd = freb(&FDEB, 0);
        let mut flt = [0u8; 288];
        for (i, v) in flt.iter_mut().enumerate() {
            *v = match i {
                0..=143 => 8,
                144..=255 => 9,
                256..=279 => 7,
                _ => 8,
            };
        }
        Tables { fl, fd, flrm: hmap(&flt, 9), fdrm: hmap(&[5u8; 32], 5) }
    })
}

fn rev(v: u32) -> u32 {
    if v >= 32768 {
        // Past the end of fflate's 32768-entry table the lookup is undefined,
        // and `undefined >> n` is zero.
        return 0;
    }
    let mut x = ((v & 0xAAAA) >> 1) | ((v & 0x5555) << 1);
    x = ((x & 0xCCCC) >> 2) | ((x & 0x3333) << 2);
    x = ((x & 0xF0F0) >> 4) | ((x & 0x0F0F) << 4);
    (((x & 0xFF00) >> 8) | ((x & 0x00FF) << 8)) >> 1
}

/// The reversed lookup table fflate builds from code lengths. It does not
/// validate the lengths, and neither does this.
fn hmap(cd: &[u8], mb: u32) -> Vec<u16> {
    let mb_us = mb as usize;
    let mut l = vec![0u16; mb_us];
    for &len in cd {
        if len != 0 {
            l[len as usize - 1] = l[len as usize - 1].wrapping_add(1);
        }
    }
    let mut le = vec![0u16; mb_us];
    for i in 1..mb_us {
        le[i] = ((le[i - 1] as u32 + l[i - 1] as u32) << 1) as u16;
    }
    let mut co = vec![0u16; 1 << mb];
    let rvb = 15 - mb;
    for (i, &len) in cd.iter().enumerate() {
        if len == 0 {
            continue;
        }
        let sv = ((i << 4) | len as usize) as u16;
        let free = mb - len as u32;
        let slot = len as usize - 1;
        let mut v = (le[slot] as u32) << free;
        le[slot] = le[slot].wrapping_add(1);
        let m = v | ((1 << free) - 1);
        while v <= m {
            let idx = (rev(v) >> rvb) as usize;
            if idx < co.len() {
                co[idx] = sv;
            }
            v += 1;
        }
    }
    co
}

/// fflate's `inflt` with a caller-sized buffer: bytes written past its end are
/// dropped, and what comes back is at most that long.
pub fn inflate(dat: &[u8], out_len: usize) -> Result<Vec<u8>, String> {
    let t = tables();
    let sl = dat.len();
    let mut buf = vec![0u8; out_len];
    if sl == 0 {
        return Ok(buf);
    }
    let at = |i: usize| dat.get(i).copied().unwrap_or(0) as u32;
    let bits = |p: usize, m: u32| ((at(p / 8) | at(p / 8 + 1) << 8) >> (p & 7)) & m;
    let bits16 = |p: usize| (at(p / 8) | at(p / 8 + 1) << 8 | at(p / 8 + 2) << 16) >> (p & 7);
    let eof = || Err::<Vec<u8>, String>("unexpected EOF".into());

    let tbts = sl * 8;
    let mut pos = 0usize;
    let mut bt = 0usize;
    let mut lm: Option<Vec<u16>> = None;
    let mut dm: Vec<u16> = Vec::new();
    let (mut lbt, mut dbt) = (0u32, 0u32);
    loop {
        let mut last = 0;
        if lm.is_none() {
            last = bits(pos, 1);
            let kind = bits(pos + 1, 3);
            pos += 3;
            if kind == 0 {
                let s = pos.div_ceil(8) + 4;
                let l = (at(s - 4) | at(s - 3) << 8) as usize;
                let end = s + l;
                if end > sl {
                    return eof();
                }
                // TypedArray#set refuses to write past the end, unlike a store.
                if bt + l > buf.len() {
                    return Err("offset is out of bounds".into());
                }
                buf[bt..bt + l].copy_from_slice(&dat[s..end]);
                bt += l;
                pos = end * 8;
                if last != 0 {
                    break;
                }
                continue;
            } else if kind == 1 {
                lm = Some(t.flrm.clone());
                dm = t.fdrm.clone();
                lbt = 9;
                dbt = 5;
            } else if kind == 2 {
                let hlit = bits(pos, 31) as usize + 257;
                let hclen = bits(pos + 10, 15) as usize + 4;
                let tl = hlit + bits(pos + 5, 31) as usize + 1;
                pos += 14;
                let mut ldt = vec![0u8; tl];
                let mut clt = [0u8; 19];
                for i in 0..hclen {
                    clt[CLIM[i]] = bits(pos + i * 3, 7) as u8;
                }
                pos += hclen * 3;
                let clb = *clt.iter().max().expect("nineteen entries") as u32;
                let clbmsk = (1u32 << clb) - 1;
                let clm = hmap(&clt, clb);
                let mut i = 0usize;
                while i < tl {
                    let r = clm[bits(pos, clbmsk) as usize] as u32;
                    pos += (r & 15) as usize;
                    let s = r >> 4;
                    if s < 16 {
                        ldt[i] = s as u8;
                        i += 1;
                    } else {
                        let (mut n, mut c) = (0u32, 0u8);
                        if s == 16 {
                            n = 3 + bits(pos, 3);
                            pos += 2;
                            c = if i == 0 { 0 } else { ldt[i - 1] };
                        } else if s == 17 {
                            n = 3 + bits(pos, 7);
                            pos += 3;
                        } else if s == 18 {
                            n = 11 + bits(pos, 127);
                            pos += 7;
                        }
                        for _ in 0..n {
                            if i < tl {
                                ldt[i] = c;
                            }
                            i += 1;
                        }
                    }
                }
                let (lt, dt) = ldt.split_at(hlit);
                lbt = *lt.iter().max().expect("at least 257 lengths") as u32;
                dbt = *dt.iter().max().expect("at least one distance length") as u32;
                lm = Some(hmap(lt, lbt));
                dm = hmap(dt, dbt);
            } else {
                return Err("invalid block type".into());
            }
            if pos > tbts {
                return eof();
            }
        }
        let lmap = lm.as_ref().expect("set above or carried over");
        let lms = (1u32 << lbt) - 1;
        let dms = (1u32 << dbt) - 1;
        loop {
            let c = lmap[(bits16(pos) & lms) as usize] as u32;
            let sym = c >> 4;
            pos += (c & 15) as usize;
            if pos > tbts {
                return eof();
            }
            if c == 0 {
                return Err("invalid length/literal".into());
            }
            if sym < 256 {
                if bt < buf.len() {
                    buf[bt] = sym as u8;
                }
                bt += 1;
            } else if sym == 256 {
                lm = None;
                break;
            } else {
                let mut add = (sym - 254) as usize;
                if sym > 264 {
                    let i = (sym - 257) as usize;
                    let b = FLEB[i];
                    add = (bits(pos, (1 << b) - 1) + t.fl[i] as u32) as usize;
                    pos += b as usize;
                }
                let d = dm[(bits16(pos) & dms) as usize] as u32;
                let dsym = (d >> 4) as usize;
                if d == 0 {
                    return Err("invalid distance".into());
                }
                pos += (d & 15) as usize;
                // fflate's distance table has 31 entries; symbol 31 reads
                // undefined and the copy below then reads buf[NaN], a zero.
                let mut dist = t.fd.get(dsym).map(|&v| v as usize);
                if dsym > 3 {
                    let b = FDEB[dsym];
                    dist = dist.map(|v| v + (bits16(pos) & ((1 << b) - 1)) as usize);
                    pos += b as usize;
                }
                if pos > tbts {
                    return eof();
                }
                let end = bt + add;
                match dist {
                    Some(dist) => {
                        if bt < dist {
                            return Err("invalid distance".into());
                        }
                        while bt < end {
                            if bt < buf.len() {
                                buf[bt] = buf[bt - dist];
                            }
                            bt += 1;
                        }
                    }
                    None => {
                        while bt < end {
                            if bt < buf.len() {
                                buf[bt] = 0;
                            }
                            bt += 1;
                        }
                    }
                }
            }
        }
        if last != 0 {
            break;
        }
    }
    buf.truncate(bt.min(out_len));
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inflates_fixed_and_stored_blocks() {
        // "hello hello hello" with a back-reference, fixed Huffman codes.
        let fixed = [0xcb, 0x48, 0xcd, 0xc9, 0xc9, 0x57, 0xc8, 0x40, 0x90, 0x00];
        assert_eq!(inflate(&fixed, 17).unwrap(), b"hello hello hello");
        let stored = [0x01, 0x03, 0x00, 0xfc, 0xff, b'a', b'b', b'c'];
        assert_eq!(inflate(&stored, 3).unwrap(), b"abc");
    }

    #[test]
    fn drops_output_past_the_declared_size_like_fflate() {
        let fixed = [0xcb, 0x48, 0xcd, 0xc9, 0xc9, 0x57, 0xc8, 0x40, 0x90, 0x00];
        assert_eq!(inflate(&fixed, 5).unwrap(), b"hello");
        // Shorter than declared: what was decoded, not the zero-filled rest.
        assert_eq!(inflate(&fixed, 40).unwrap().len(), 17);
    }

    #[test]
    fn refuses_a_truncated_stream_and_a_bad_block_type() {
        let fixed = [0xcb, 0x48, 0xcd, 0xc9];
        assert_eq!(inflate(&fixed, 17).unwrap_err(), "unexpected EOF");
        assert_eq!(inflate(&[0x07], 1).unwrap_err(), "invalid block type");
    }

    #[test]
    fn empty_input_returns_the_zeroed_buffer() {
        assert_eq!(inflate(&[], 3).unwrap(), vec![0, 0, 0]);
    }
}
