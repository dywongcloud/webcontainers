//! AES-128/256-GCM for the OpenWebContainer host-side TLS 1.3 record path.
//! Fixed 64 KiB linear-memory window; no allocator, no ambient state, no threads.
#![no_std]

use aes_gcm::aead::{AeadInPlace, KeyInit};
use aes_gcm::{Aes128Gcm, Aes256Gcm, Nonce};
use core::arch::wasm32;
use core::panic::PanicInfo;

#[panic_handler]
fn panic(_: &PanicInfo) -> ! { wasm32::unreachable() }

const CAP: usize = 65536;
const KEY_OFF: usize = 0;
const NONCE_OFF: usize = 32;
const AAD_OFF: usize = 44;
const DATA_OFF: usize = 108;
const AAD_MAX: usize = 64;
const TAG: usize = 16;

static mut BUF: [u8; CAP] = [0u8; CAP];

#[no_mangle]
pub extern "C" fn owc_buffer() -> *mut u8 { core::ptr::addr_of_mut!(BUF) as *mut u8 }

#[no_mangle]
pub extern "C" fn owc_capacity() -> u32 { CAP as u32 }

#[no_mangle]
pub extern "C" fn owc_data_offset() -> u32 { DATA_OFF as u32 }

/// Copy the caller's key/nonce/aad out of the shared buffer before any mutable borrow of it.
fn params(alg: u32, key_len: u32, aad_len: u32) -> Result<([u8; 32], usize, [u8; 12], [u8; AAD_MAX], usize), i32> {
    let kl = match alg {
        0 => 16usize,
        1 => 32usize,
        _ => return Err(-1),
    };
    if key_len as usize != kl { return Err(-2); }
    if aad_len as usize > AAD_MAX { return Err(-4); }
    let mut key = [0u8; 32];
    let mut nonce = [0u8; 12];
    let mut aad = [0u8; AAD_MAX];
    unsafe {
        let base = core::ptr::addr_of_mut!(BUF) as *mut u8;
        core::ptr::copy_nonoverlapping(base.add(KEY_OFF), key.as_mut_ptr(), kl);
        core::ptr::copy_nonoverlapping(base.add(NONCE_OFF), nonce.as_mut_ptr(), 12);
        core::ptr::copy_nonoverlapping(base.add(AAD_OFF), aad.as_mut_ptr(), aad_len as usize);
    }
    Ok((key, kl, nonce, aad, aad_len as usize))
}

/// Encrypt `data_len` bytes at DATA_OFF in place, appending the 16-byte tag; returns 0 or a negative code.
#[no_mangle]
pub extern "C" fn owc_seal(alg: u32, key_len: u32, aad_len: u32, data_len: u32) -> i32 {
    let (key, kl, nonce, aad, al) = match params(alg, key_len, aad_len) { Ok(v) => v, Err(e) => return e };
    let len = data_len as usize;
    if len + TAG > CAP - DATA_OFF { return -5; }
    let n = Nonce::from_slice(&nonce);
    let aa = &aad[..al];
    let tag = unsafe {
        let slice = core::slice::from_raw_parts_mut((core::ptr::addr_of_mut!(BUF) as *mut u8).add(DATA_OFF), len);
        if kl == 16 {
            match Aes128Gcm::new_from_slice(&key[..16]) { Ok(c) => c.encrypt_in_place_detached(n, aa, slice), Err(_) => return -2 }
        } else {
            match Aes256Gcm::new_from_slice(&key[..32]) { Ok(c) => c.encrypt_in_place_detached(n, aa, slice), Err(_) => return -2 }
        }
    };
    let t = match tag { Ok(t) => t, Err(_) => return -6 };
    unsafe { core::ptr::copy_nonoverlapping(t.as_slice().as_ptr(), (core::ptr::addr_of_mut!(BUF) as *mut u8).add(DATA_OFF + len), TAG); }
    0
}

/// Authenticate the trailing 16-byte tag and decrypt in place; returns 0 or a negative code.
#[no_mangle]
pub extern "C" fn owc_open(alg: u32, key_len: u32, aad_len: u32, data_len: u32) -> i32 {
    let (key, kl, nonce, aad, al) = match params(alg, key_len, aad_len) { Ok(v) => v, Err(e) => return e };
    let len = data_len as usize;
    if len < TAG || len + 0 > CAP - DATA_OFF { return -5; }
    let body = len - TAG;
    let mut tag = [0u8; TAG];
    unsafe { core::ptr::copy_nonoverlapping((core::ptr::addr_of_mut!(BUF) as *mut u8).add(DATA_OFF + body), tag.as_mut_ptr(), TAG); }
    let n = Nonce::from_slice(&nonce);
    let aa = &aad[..al];
    let verdict = unsafe {
        let slice = core::slice::from_raw_parts_mut((core::ptr::addr_of_mut!(BUF) as *mut u8).add(DATA_OFF), body);
        if kl == 16 {
            match Aes128Gcm::new_from_slice(&key[..16]) { Ok(c) => c.decrypt_in_place_detached(n, aa, slice, &tag.into()), Err(_) => return -2 }
        } else {
            match Aes256Gcm::new_from_slice(&key[..32]) { Ok(c) => c.decrypt_in_place_detached(n, aa, slice, &tag.into()), Err(_) => return -2 }
        }
    };
    match verdict { Ok(()) => 0, Err(_) => -6 }
}
