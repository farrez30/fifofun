//! `src/lib/xlsx/encrypted.ts`: ECMA-376 Agile Encryption.
//!
//! The password is taken by value, turned into its UTF-16LE bytes for the one
//! hash that needs it, and those bytes are overwritten before the spin loop
//! starts. Nothing here formats it into a message.
//!
//! The encryption description is navigated the way the TypeScript navigates
//! the object fast-xml-parser hands it: `node.keyBits` on a value that may be
//! an object, a string, a number or an array, run through `Number()`. A file
//! with an odd shape there is refused with the same message either way.

use crate::Failure;
use crate::cfb::CompoundFile;
use crate::js;
use crate::text::decode_utf8;
use crate::xml::{self, Val};
use cbc::cipher::{BlockModeDecrypt, KeyIvInit};
use sha2::Digest;

const MAX_SPIN_COUNT: f64 = 1_000_000.0;
const MAX_PACKAGE_BYTES: u64 = 32 * 1024 * 1024;
const SEGMENT_BYTES: usize = 4096;
const PASSWORD_URI: &str = "http://schemas.microsoft.com/office/2006/keyEncryptor/password";

const BLOCK_VERIFIER_INPUT: [u8; 8] = [0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79];
const BLOCK_VERIFIER_VALUE: [u8; 8] = [0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e];
const BLOCK_SECRET_KEY: [u8; 8] = [0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6];

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Hash {
    Sha1,
    Sha256,
    Sha384,
    Sha512,
    /// `HASHES[name]` landing on an Object.prototype member: truthy, so the
    /// checks pass, and `createHash` then throws on first use.
    Inherited,
}

/// The keys an object literal answers through its prototype.
const OBJECT_PROTOTYPE: [&str; 12] = [
    "constructor",
    "__proto__",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toLocaleString",
    "toString",
    "valueOf",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
];

fn hash_named(name: &str) -> Option<Hash> {
    match name {
        "SHA1" => Some(Hash::Sha1),
        "SHA256" => Some(Hash::Sha256),
        "SHA384" => Some(Hash::Sha384),
        "SHA512" => Some(Hash::Sha512),
        _ if OBJECT_PROTOTYPE.contains(&name) => Some(Hash::Inherited),
        _ => None,
    }
}

pub fn digest(hash: Hash, parts: &[&[u8]]) -> Result<Vec<u8>, String> {
    fn run<D: Digest>(parts: &[&[u8]]) -> Vec<u8> {
        let mut d = D::new();
        for p in parts {
            d.update(p);
        }
        d.finalize().to_vec()
    }
    Ok(match hash {
        Hash::Sha1 => run::<sha1::Sha1>(parts),
        Hash::Sha256 => run::<sha2::Sha256>(parts),
        Hash::Sha384 => run::<sha2::Sha384>(parts),
        Hash::Sha512 => run::<sha2::Sha512>(parts),
        Hash::Inherited => return Err("Invalid digest".into()),
    })
}

/// `Buffer.from(text, 'base64')`, which is forgiving: it accepts both
/// alphabets, skips anything else, stops at the first `=`, and drops a
/// trailing partial byte.
pub fn node_base64(text: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in text.chars() {
        let v = match c {
            'A'..='Z' => c as u32 - 'A' as u32,
            'a'..='z' => c as u32 - 'a' as u32 + 26,
            '0'..='9' => c as u32 - '0' as u32 + 52,
            '+' | '-' => 62,
            '/' | '_' => 63,
            '=' => break,
            _ => continue,
        };
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    out
}

/// `Number(value)` for a value of the parsed tree, `undefined` included.
fn js_number(value: Option<&Val>) -> f64 {
    match value {
        None => f64::NAN,
        Some(Val::Num(n)) => *n,
        Some(Val::Bool(b)) => *b as u8 as f64,
        Some(Val::Str(s)) => js::to_number(s),
        Some(Val::Obj(_)) => f64::NAN,
        Some(v @ Val::Arr(_)) => js::to_number(&v.to_js_string()),
    }
}

/// `String(value)`, `undefined` included.
fn js_string(value: Option<&Val>) -> String {
    value.map_or_else(|| "undefined".into(), Val::to_js_string)
}

/// `Buffer.from(value ?? '', 'base64')`.
fn bytes_of(value: Option<&Val>) -> Result<Vec<u8>, Failure> {
    match value {
        None => Ok(Vec::new()),
        Some(Val::Str(s)) => Ok(node_base64(s)),
        // An array becomes one byte per element, each through ToUint8.
        Some(Val::Arr(items)) => Ok(items
            .iter()
            .map(|v| {
                let n = js_number(Some(v));
                if n.is_finite() { n.trunc().rem_euclid(256.0) as u8 } else { 0 }
            })
            .collect()),
        Some(_) => Err(Failure::Decrypt(
            "The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object."
                .into(),
        )),
    }
}

pub struct CipherParams {
    pub hash: Hash,
    pub key_bits: usize,
    pub salt: Vec<u8>,
}

fn unsupported(message: String) -> Failure {
    Failure::Unsupported(message)
}

fn cipher_params(node: Option<&Val>) -> Result<CipherParams, Failure> {
    let field = |name: &str| node.and_then(|n| n.get(name));
    let hash = hash_named(&js_string(field("hashAlgorithm")));
    let key_bits = js_number(field("keyBits"));
    let block_size = js_number(field("blockSize"));
    let Some(hash) = hash else {
        return Err(unsupported(format!("Hash {} is not supported", js_string(field("hashAlgorithm")))));
    };
    let is = |name: &str, want: &str| matches!(field(name), Some(Val::Str(s)) if s == want);
    if !is("cipherAlgorithm", "AES") || !is("cipherChaining", "ChainingModeCBC") {
        return Err(unsupported(format!(
            "Cipher {}/{} is not supported",
            js_string(field("cipherAlgorithm")),
            js_string(field("cipherChaining"))
        )));
    }
    if ![128.0, 192.0, 256.0].contains(&key_bits) || block_size != 16.0 {
        return Err(unsupported(format!(
            "AES with {} bit keys and {} byte blocks is not supported",
            js::number_to_string(key_bits),
            js::number_to_string(block_size)
        )));
    }
    Ok(CipherParams { hash, key_bits: key_bits as usize, salt: bytes_of(field("saltValue"))? })
}

pub struct AgileInfo {
    pub key_data: CipherParams,
    pub password: CipherParams,
    pub spin_count: u32,
    pub verifier_input: Vec<u8>,
    pub verifier_value: Vec<u8>,
    pub key_value: Vec<u8>,
}

/// `[x].flat()` with x defaulting to [].
fn flat_one(value: Option<&Val>) -> Vec<&Val> {
    match value {
        None => Vec::new(),
        Some(Val::Arr(items)) => items.iter().collect(),
        Some(v) => vec![v],
    }
}

pub fn parse_agile_info(stream: &[u8]) -> Result<AgileInfo, Failure> {
    if stream.len() < 4 {
        return Err(Failure::Decrypt("Offset is outside the bounds of the DataView".into()));
    }
    let major = u16::from_le_bytes([stream[0], stream[1]]);
    let minor = u16::from_le_bytes([stream[2], stream[3]]);
    if major != 4 || minor != 4 {
        return Err(unsupported(format!("Encryption version {major}.{minor} is not Agile")));
    }

    let text = decode_utf8(stream.get(8..).unwrap_or(&[]));
    let parsed = xml::parse(&text, &xml::AGILE).map_err(Failure::Decrypt)?;
    let encryption = parsed.get("encryption");
    let encryptors = flat_one(encryption.and_then(|e| e.get("keyEncryptors")).and_then(|k| k.get("keyEncryptor")));
    let password_key = encryptors
        .into_iter()
        .find(|e| matches!(e.get("uri"), Some(Val::Str(uri)) if uri == PASSWORD_URI))
        .and_then(|e| e.get("encryptedKey"));
    let key_data = encryption.and_then(|e| e.get("keyData"));
    let (Some(key_data), Some(password_key)) = (key_data.filter(|v| v.truthy()), password_key.filter(|v| v.truthy()))
    else {
        return Err(unsupported("The workbook is not protected by a password".into()));
    };

    let spin = js_number(password_key.get("spinCount"));
    if spin.fract() != 0.0 || !spin.is_finite() || spin < 0.0 || spin > MAX_SPIN_COUNT {
        return Err(unsupported(format!(
            "Spin count {} is outside what Excel writes",
            js_string(password_key.get("spinCount"))
        )));
    }

    let key_data = cipher_params(Some(key_data))?;
    let password = cipher_params(Some(password_key))?;
    Ok(AgileInfo {
        key_data,
        password,
        spin_count: spin as u32,
        verifier_input: bytes_of(password_key.get("encryptedVerifierHashInput"))?,
        verifier_value: bytes_of(password_key.get("encryptedVerifierHashValue"))?,
        key_value: bytes_of(password_key.get("encryptedKeyValue"))?,
    })
}

/// Truncated, or padded with 0x36, to the length asked for.
fn fit(bytes: &[u8], length: usize) -> Vec<u8> {
    let mut out = vec![0x36; length];
    let n = bytes.len().min(length);
    out[..n].copy_from_slice(&bytes[..n]);
    out
}

/// AES-CBC without padding, refusing partial blocks first as the original
/// does, then letting the cipher refuse a key or IV of the wrong size.
fn decrypt(key_bits: usize, key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, Failure> {
    if data.len() % 16 != 0 {
        return Err(unsupported("Encrypted data is not whole cipher blocks".into()));
    }
    let mut buf = data.to_vec();
    macro_rules! run {
        ($cipher:ty) => {{
            if key.len() != key_bits / 8 {
                return Err(Failure::Decrypt("Invalid key length".into()));
            }
            let mut mode = cbc::Decryptor::<$cipher>::new_from_slices(key, iv)
                .map_err(|_| Failure::Decrypt("Invalid initialization vector".into()))?;
            for block in buf.chunks_exact_mut(16) {
                mode.decrypt_block(block.try_into().expect("16 bytes"));
            }
        }};
    }
    match key_bits {
        128 => run!(aes::Aes128),
        192 => run!(aes::Aes192),
        _ => run!(aes::Aes256),
    }
    Ok(buf)
}

/// Overwrites a buffer in a way the optimiser may not drop.
fn wipe(bytes: &mut [u8]) {
    for b in bytes.iter_mut() {
        // SAFETY: a valid, aligned, exclusively borrowed byte.
        unsafe { std::ptr::write_volatile(b, 0) };
    }
}

fn secret_key(info: &AgileInfo, password: String) -> Result<Vec<u8>, Failure> {
    let p = &info.password;
    let mut encoded: Vec<u8> = password.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut raw = password.into_bytes();
    wipe(&mut raw);
    drop(raw);
    let first = digest(p.hash, &[&p.salt, &encoded]);
    wipe(&mut encoded);
    let mut hash = first.map_err(Failure::Decrypt)?;
    for i in 0..info.spin_count {
        hash = digest(p.hash, &[&i.to_le_bytes(), &hash]).map_err(Failure::Decrypt)?;
    }
    let key_for = |block: &[u8]| -> Result<Vec<u8>, Failure> {
        Ok(fit(&digest(p.hash, &[&hash, block]).map_err(Failure::Decrypt)?, p.key_bits / 8))
    };

    let input = decrypt(p.key_bits, &key_for(&BLOCK_VERIFIER_INPUT)?, &p.salt, &info.verifier_input)?;
    let value = decrypt(p.key_bits, &key_for(&BLOCK_VERIFIER_VALUE)?, &p.salt, &info.verifier_value)?;
    let expected = digest(p.hash, &[&input[..p.salt.len().min(input.len())]]).map_err(Failure::Decrypt)?;
    if value[..expected.len().min(value.len())] != expected[..] {
        return Err(Failure::WrongPassword);
    }
    let mut key = decrypt(p.key_bits, &key_for(&BLOCK_SECRET_KEY)?, &p.salt, &info.key_value)?;
    key.truncate(info.key_data.key_bits / 8);
    Ok(key)
}

/// The plain .xlsx inside a password-protected one.
pub fn decrypt_workbook(bytes: &[u8], password: String) -> Result<Vec<u8>, Failure> {
    let file = CompoundFile::read(bytes).map_err(Failure::Decrypt)?;
    let info_stream = file
        .stream("EncryptionInfo", None)
        .map_err(Failure::Decrypt)?
        .ok_or_else(|| unsupported("No EncryptionInfo stream".into()))?;
    let info = parse_agile_info(&info_stream)?;

    let package = file.stream("EncryptedPackage", Some((8, 16))).map_err(Failure::Decrypt)?;
    let Some(package) = package.filter(|p| p.len() >= 8) else {
        return Err(unsupported("No EncryptedPackage stream".into()));
    };
    let size = u64::from_le_bytes(package[..8].try_into().expect("eight bytes"));
    if size > MAX_PACKAGE_BYTES {
        return Err(unsupported(format!("Package declares {size} bytes")));
    }

    let key = secret_key(&info, password)?;
    let kd = &info.key_data;
    let mut plain = Vec::with_capacity(package.len() - 8);
    for (index, segment) in package[8..].chunks(SEGMENT_BYTES).enumerate() {
        let iv = fit(&digest(kd.hash, &[&kd.salt, &(index as u32).to_le_bytes()]).map_err(Failure::Decrypt)?, 16);
        plain.extend(decrypt(kd.key_bits, &key, &iv, segment)?);
    }
    if (plain.len() as u64) < size {
        return Err(unsupported("Package is shorter than it declares".into()));
    }
    plain.truncate(size as usize);
    Ok(plain)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_is_as_forgiving_as_node() {
        assert_eq!(node_base64("QUJD"), b"ABC");
        assert_eq!(node_base64("QUJ"), b"AB");
        assert_eq!(node_base64("Q"), b"");
        assert_eq!(node_base64("QU=JD"), b"A");
        assert_eq!(node_base64("Q U*J\u{e9}D"), b"ABC");
        assert_eq!(node_base64("-_-_"), [0xfb, 0xff, 0xbf]);
        assert_eq!(node_base64("=QUJD"), b"");
    }

    #[test]
    fn hashes_match_known_vectors() {
        let hex = |b: Vec<u8>| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        assert_eq!(hex(digest(Hash::Sha1, &[b"abc"]).unwrap()), "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(
            hex(digest(Hash::Sha256, &[b"a", b"bc"]).unwrap()),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(hex(digest(Hash::Sha512, &[b"abc"]).unwrap()).starts_with("ddaf35a193617aba"));
        assert!(digest(Hash::Inherited, &[b"abc"]).is_err());
    }

    #[test]
    fn aes_cbc_matches_the_nist_vector() {
        // NIST SP 800-38A F.2.2, CBC-AES128.Decrypt, first block.
        let key = [0x2b, 0x7e, 0x15, 0x16, 0x28, 0xae, 0xd2, 0xa6, 0xab, 0xf7, 0x15, 0x88, 0x09, 0xcf, 0x4f, 0x3c];
        let iv: Vec<u8> = (0..16).collect();
        let ct = [0x76, 0x49, 0xab, 0xac, 0x81, 0x19, 0xb2, 0x46, 0xce, 0xe9, 0x8e, 0x9b, 0x12, 0xe9, 0x19, 0x7d];
        let pt = decrypt(128, &key, &iv, &ct).ok().unwrap();
        assert_eq!(pt, [0x6b, 0xc1, 0xbe, 0xe2, 0x2e, 0x40, 0x9f, 0x96, 0xe9, 0x3d, 0x7e, 0x11, 0x73, 0x93, 0x17, 0x2a]);
    }

    #[test]
    fn refuses_partial_blocks_before_a_bad_iv() {
        assert!(matches!(decrypt(128, &[0; 16], &[0; 3], &[0; 5]), Err(Failure::Unsupported(_))));
        assert!(matches!(decrypt(128, &[0; 16], &[0; 3], &[0; 16]), Err(Failure::Decrypt(_))));
    }

    /// The workbook msoffcrypto-tool encrypted for the TypeScript tests,
    /// lifted out of its .ts wrapper so both readers face the same bytes.
    fn fixture() -> Vec<u8> {
        let source = include_str!("../../../src/lib/xlsx/fixtures/encrypted-workbook.ts");
        let start = source.find("Buffer.from(").expect("fixture body");
        let body: String = source[start..]
            .split('\'')
            .skip(1)
            .step_by(2)
            .take_while(|chunk| *chunk != "base64")
            .collect();
        node_base64(&body)
    }

    #[test]
    fn opens_the_independent_fixture() {
        let plain = decrypt_workbook(&fixture(), "rahasia-uji".into()).ok().unwrap();
        assert_eq!(&plain[..4], b"PK\x03\x04");
        let sheet = crate::xlsx::read_xlsx(&plain, crate::xlsx::MAX_PART_BYTES).unwrap();
        assert_eq!(sheet.cell(0, 0).text, "Rekening Uji");
        assert_eq!(sheet.cell(0, 1).text, "1552574.5");
        assert_eq!(sheet.rows.len(), 799);
    }

    #[test]
    fn refuses_a_wrong_password_and_a_truncated_file() {
        let bytes = fixture();
        assert!(matches!(decrypt_workbook(&bytes, "salah".into()), Err(Failure::WrongPassword)));
        assert!(matches!(decrypt_workbook(&bytes, String::new()), Err(Failure::WrongPassword)));
        assert!(decrypt_workbook(&bytes[..1536], "rahasia-uji".into()).is_err());
    }

    #[test]
    fn fit_pads_with_0x36() {
        assert_eq!(fit(&[1, 2], 4), [1, 2, 0x36, 0x36]);
        assert_eq!(fit(&[1, 2, 3], 2), [1, 2]);
    }
}
