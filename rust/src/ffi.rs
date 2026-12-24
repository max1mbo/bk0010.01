// SPDX-License-Identifier: AGPL-3.0-or-later
// Плоский C ABI для wasm: машина - указатель, память и регистры JS видит прямо в линейной памяти.
use crate::Bk;

#[no_mangle]
pub extern "C" fn bk_alloc(len: usize) -> *mut u8 {
    let mut v = vec![0u8; len].into_boxed_slice();
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
/// # Safety
/// p, len - от bk_alloc.
#[no_mangle]
pub unsafe extern "C" fn bk_dealloc(p: *mut u8, len: usize) {
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, len)));
}
/// # Safety
/// Указатели на байты образов длиной rl и gl.
#[no_mangle]
pub unsafe extern "C" fn bk_boot(rom: *const u8, rl: usize, game: *const u8, gl: usize) -> *mut Bk {
    let rom = std::slice::from_raw_parts(rom, rl);
    let game = std::slice::from_raw_parts(game, gl);
    Box::into_raw(Box::new(Bk::boot(rom, game)))
}
/// # Safety
/// Указатель на байты ПЗУ.
#[no_mangle]
pub unsafe extern "C" fn bk_new(rom: *const u8, rl: usize) -> *mut Bk {
    Box::into_raw(Box::new(Bk::new(std::slice::from_raw_parts(rom, rl))))
}
macro_rules! m { ($h:expr) => { unsafe { &mut *$h } } }
#[no_mangle]
pub extern "C" fn bk_free(h: *mut Bk) { drop(unsafe { Box::from_raw(h) }) }
#[no_mangle]
pub extern "C" fn bk_clone(h: *mut Bk) -> *mut Bk { Box::into_raw(Box::new(m!(h).clone())) }
#[no_mangle]
pub extern "C" fn bk_copy(dst: *mut Bk, src: *mut Bk) { m!(dst).copy_from(m!(src)) }
#[no_mangle]
pub extern "C" fn bk_run(h: *mut Bk, cycles: f64) { m!(h).run(cycles as u64) }
#[no_mangle]
pub extern "C" fn bk_key(h: *mut Bk, code: u32) { m!(h).key(code as u8) }
#[no_mangle]
pub extern "C" fn bk_mem(h: *mut Bk) -> *mut u8 { m!(h).mem.as_mut_ptr() }
#[no_mangle]
pub extern "C" fn bk_regs(h: *mut Bk) -> *mut u16 { m!(h).r.as_mut_ptr() }
/// Поле по номеру в порядке Bk::fields (cycles - 6, keyDown - 10 и т. д.).
#[no_mangle]
pub extern "C" fn bk_get(h: *mut Bk, i: u32) -> f64 { m!(h).fields()[i as usize] as f64 }
#[no_mangle]
pub extern "C" fn bk_set(h: *mut Bk, i: u32, v: f64) { m!(h).set_field(i as usize, v as u64) }
#[no_mangle]
pub extern "C" fn bk_step(h: *mut Bk) { m!(h).step() }
#[no_mangle]
pub extern "C" fn bk_hash(h: *mut Bk) -> u32 { m!(h).hash() }
/// # Safety
/// out - 65536 u32, pal - 4 u32.
#[no_mangle]
pub unsafe extern "C" fn bk_render(h: *mut Bk, out: *mut u32, pal: *const u32) {
    let out = std::slice::from_raw_parts_mut(out, 65536);
    let pal = &*(pal as *const [u32; 4]);
    m!(h).render(out, pal)
}
// Пищалка: журнал переключений (такт f64, уровень) - забрать и очистить.
#[no_mangle]
pub extern "C" fn bk_spk_on(h: *mut Bk, on: u32) { m!(h).spk = if on != 0 { Some(Vec::new()) } else { None } }
#[no_mangle]
pub extern "C" fn bk_spk_len(h: *mut Bk) -> u32 { m!(h).spk.as_ref().map_or(0, |v| v.len() as u32) }
#[no_mangle]
pub extern "C" fn bk_spk_at(h: *mut Bk, i: u32) -> f64 {
    let (c, l) = m!(h).spk.as_ref().unwrap()[i as usize];
    if l != 0 { c as f64 } else { -(c as f64) - 1.0 }
}
#[no_mangle]
pub extern "C" fn bk_spk_clear(h: *mut Bk) { if let Some(v) = &mut m!(h).spk { v.clear() } }
// Шина для JS (тесты читают слова игры): значение или -1 при ошибке шины.
#[no_mangle]
pub extern "C" fn bk_rw(h: *mut Bk, a: u32) -> i32 { m!(h).rw(a as u16).map_or(-1, |v| v as i32) }
#[no_mangle]
pub extern "C" fn bk_rb(h: *mut Bk, a: u32) -> i32 { m!(h).rb(a as u16).map_or(-1, |v| v as i32) }
#[no_mangle]
pub extern "C" fn bk_ww(h: *mut Bk, a: u32, v: u32) -> i32 { m!(h).ww(a as u16, v as u16).map_or(-1, |_| 0) }
#[no_mangle]
pub extern "C" fn bk_wb(h: *mut Bk, a: u32, v: u32) -> i32 { m!(h).wb(a as u16, v as u16).map_or(-1, |_| 0) }

// Редактор лабиринтов (docs/editor.md): снимок «Клада» для проверок и проверка зала - JSON внутрь, JSON наружу.
thread_local! { static MZ_OUT: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) }; }
/// # Safety
/// Указатели на байты ПЗУ монитора и игры klad1 длиной rl и gl.
#[no_mangle]
pub unsafe extern "C" fn mz_base(rom: *const u8, rl: usize, game: *const u8, gl: usize) -> *mut Bk {
    let roms = crate::klad::Roms { monitor: std::slice::from_raw_parts(rom, rl).to_vec(),
        games: [("klad1".to_string(), std::slice::from_raw_parts(game, gl).to_vec())].into_iter().collect() };
    Box::into_raw(Box::new(crate::maze::base(&roms)))
}
/// Проверка зала (JSON зала из набора длиной len); возвращает длину ответа, сам ответ - mz_out.
/// # Safety
/// base - от mz_base; p - байты JSON.
#[no_mangle]
pub unsafe extern "C" fn mz_check(base: *mut Bk, p: *const u8, len: usize) -> usize {
    let s = String::from_utf8_lossy(std::slice::from_raw_parts(p, len));
    let out = crate::maze::check_json(&*base, &s).into_bytes();
    let n = out.len();
    MZ_OUT.with(|o| *o.borrow_mut() = out);
    n
}
#[no_mangle]
pub extern "C" fn mz_out() -> *const u8 { MZ_OUT.with(|o| o.borrow().as_ptr()) }
