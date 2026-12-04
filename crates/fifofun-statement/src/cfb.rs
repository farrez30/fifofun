//! `src/lib/xlsx/cfb.ts`: just enough of [MS-CFB] to pull two named streams
//! out of a password-protected workbook.
//!
//! Every number here comes out of an uploaded file, so every chain walk is
//! bounded and every read is checked. A read the original makes through a
//! DataView past the end of the buffer throws a RangeError, and the same read
//! fails here.

use crate::text::decode_utf16le;

pub const CFB_SIGNATURE: [u8; 8] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const END_OF_CHAIN: u32 = 0xfffffffe;
const FREE_SECTOR: u32 = 0xffffffff;
const HEADER_DIFAT_ENTRIES: usize = 109;
const DIRECTORY_ENTRY_BYTES: usize = 128;
const STREAM: u8 = 2;
const ROOT: u8 = 5;

pub fn is_compound_file(bytes: &[u8]) -> bool {
    bytes.len() >= 8 && bytes[..8] == CFB_SIGNATURE
}

struct DirEntry {
    name: String,
    kind: u8,
    start: u32,
    size: u32,
}

pub struct CompoundFile<'a> {
    bytes: &'a [u8],
    sector_size: usize,
    sector_count: i64,
    mini_cutoff: u32,
    mini_fat_start: u32,
    fat: Vec<u32>,
    entries: Vec<DirEntry>,
}

fn range_error(offset: usize) -> String {
    format!("Offset {offset} is outside the bounds of the DataView")
}

fn u16_at(b: &[u8], offset: usize) -> Result<u16, String> {
    b.get(offset..offset + 2).map(|s| u16::from_le_bytes([s[0], s[1]])).ok_or_else(|| range_error(offset))
}

fn u32_at(b: &[u8], offset: usize) -> Result<u32, String> {
    b.get(offset..offset + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
        .ok_or_else(|| range_error(offset))
}

fn broken_chain() -> String {
    "Sector chain is broken or loops".into()
}

/// Follows a chain of sector numbers through `table`.
fn chain(start: u32, table: &[u32], limit: f64) -> Result<Vec<u32>, String> {
    let mut sectors = Vec::new();
    let mut sector = start;
    while sector != END_OF_CHAIN {
        if sector as usize >= table.len() || sectors.len() as f64 > limit {
            return Err(broken_chain());
        }
        sectors.push(sector);
        sector = table[sector as usize];
    }
    Ok(sectors)
}

impl<'a> CompoundFile<'a> {
    pub fn read(bytes: &'a [u8]) -> Result<CompoundFile<'a>, String> {
        if bytes.len() < 512 || !is_compound_file(bytes) {
            return Err("Not a compound file".into());
        }
        let sector_shift = u16_at(bytes, 0x1e)?;
        let mini_shift = u16_at(bytes, 0x20)?;
        if (sector_shift != 9 && sector_shift != 12) || mini_shift != 6 {
            return Err(format!("Unsupported sector sizes 2^{sector_shift} / 2^{mini_shift}"));
        }
        let sector_size = 1usize << sector_shift;
        let mini_cutoff = u32_at(bytes, 0x38)?;
        // Math.floor((length - sectorSize) / sectorSize) + 1, negative included.
        let sector_count = (bytes.len() as i64 - sector_size as i64).div_euclid(sector_size as i64) + 1;

        let mut file = CompoundFile {
            bytes,
            sector_size,
            sector_count,
            mini_cutoff,
            mini_fat_start: u32_at(bytes, 0x3c)?,
            fat: Vec::new(),
            entries: Vec::new(),
        };

        let mut fat_sectors: Vec<u32> = Vec::new();
        for i in 0..HEADER_DIFAT_ENTRIES {
            let sector = u32_at(bytes, 0x4c + i * 4)?;
            if sector != FREE_SECTOR {
                fat_sectors.push(sector);
            }
        }
        let per_sector = sector_size / 4;
        let mut difat = u32_at(bytes, 0x44)?;
        let mut hops: i64 = 0;
        while difat != END_OF_CHAIN && difat != FREE_SECTOR {
            if hops > sector_count {
                return Err("DIFAT chain loops".into());
            }
            let base = file.sector_offset(difat)?;
            for i in 0..per_sector - 1 {
                let sector = u32_at(bytes, base + i * 4)?;
                if sector != FREE_SECTOR {
                    fat_sectors.push(sector);
                }
            }
            difat = u32_at(bytes, base + (per_sector - 1) * 4)?;
            hops += 1;
        }

        for sector in fat_sectors {
            let base = file.sector_offset(sector)?;
            for i in 0..per_sector {
                file.fat.push(u32_at(bytes, base + i * 4)?);
            }
        }

        let directory = file.read_chain(u32_at(bytes, 0x30)?)?;
        let mut offset = 0;
        while offset + DIRECTORY_ENTRY_BYTES <= directory.len() {
            let kind = directory[offset + 0x42];
            if kind != 0 {
                let name_bytes = (u16_at(&directory, offset + 0x40)? as usize).min(64);
                let name = decode_utf16le(&directory[offset..offset + name_bytes.saturating_sub(2)]);
                file.entries.push(DirEntry {
                    name,
                    kind,
                    start: u32_at(&directory, offset + 0x74)?,
                    size: u32_at(&directory, offset + 0x78)?,
                });
            }
            offset += DIRECTORY_ENTRY_BYTES;
        }
        Ok(file)
    }

    fn sector_offset(&self, sector: u32) -> Result<usize, String> {
        if sector as i64 >= self.sector_count {
            return Err(format!("Sector {sector} is past the end of the file"));
        }
        Ok((sector as usize + 1) * self.sector_size)
    }

    /// The sectors of a chain, copied out; a final sector cut short by the end
    /// of the file leaves zeros, as `Uint8Array#set` of a short subarray does.
    fn read_chain(&self, start: u32) -> Result<Vec<u8>, String> {
        let sectors = chain(start, &self.fat, self.sector_count as f64)?;
        let mut out = vec![0u8; sectors.len() * self.sector_size];
        for (index, &sector) in sectors.iter().enumerate() {
            let base = self.sector_offset(sector)?;
            let end = (base + self.sector_size).min(self.bytes.len());
            if base < end {
                let at = index * self.sector_size;
                out[at..at + end - base].copy_from_slice(&self.bytes[base..end]);
            }
        }
        Ok(out)
    }

    fn mini_system(&self) -> Result<(Vec<u32>, Vec<u8>), String> {
        let root = self.entries.iter().find(|e| e.kind == ROOT).ok_or("No root entry")?;
        let mut mini_fat = Vec::new();
        if self.mini_fat_start != END_OF_CHAIN {
            let table = self.read_chain(self.mini_fat_start)?;
            for word in table.chunks_exact(4) {
                mini_fat.push(u32::from_le_bytes([word[0], word[1], word[2], word[3]]));
            }
        }
        Ok((mini_fat, self.read_chain(root.start)?))
    }

    /// A stream's bytes, or None when there is no stream of that name. `align`
    /// reads past the declared size up to whole `to`-byte blocks after the
    /// first `skip` bytes, as far as the sectors really hold them.
    pub fn stream(&self, name: &str, align: Option<(u64, u64)>) -> Result<Option<Vec<u8>>, String> {
        let (skip, to) = align.unwrap_or((0, 1));
        let Some(entry) = self.entries.iter().find(|e| e.kind == STREAM && e.name == name) else {
            return Ok(None);
        };
        let tail = (entry.size as u64).saturating_sub(skip);
        let wanted = (skip + tail.div_ceil(to) * to) as usize;

        if entry.size < self.mini_cutoff {
            let (mini_fat, stream) = self.mini_system()?;
            let sectors = chain(entry.start, &mini_fat, stream.len() as f64 / 64.0)?;
            let mut out = vec![0u8; sectors.len() * 64];
            for (index, &sector) in sectors.iter().enumerate() {
                let base = sector as usize * 64;
                if base + 64 > stream.len() {
                    return Err("Mini sector is past the mini stream".into());
                }
                out[index * 64..index * 64 + 64].copy_from_slice(&stream[base..base + 64]);
            }
            out.truncate(wanted.min(out.len()));
            return Ok(Some(out));
        }

        let mut data = self.read_chain(entry.start)?;
        if data.len() < entry.size as usize {
            return Err(format!("Stream {name} is shorter than declared"));
        }
        data.truncate(wanted.min(data.len()));
        Ok(Some(data))
    }
}
