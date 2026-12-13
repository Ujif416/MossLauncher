'use strict';

// Compare the central directory to the sequential layout consumed by ZipInputStream.
// Publication already limits each file to 100 MiB. Fail closed on unsupported layouts.
function validateJar(buf, name) {
  const u16 = n => buf.readUInt16LE(n);
  const u32 = n => buf.readUInt32LE(n);
  const check = (ok, reason) => { if (!ok) throw new Error(reason); };
  try {
    let end = buf.length - 22;
    const min = Math.max(0, end - 65535);
    while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end+20) !== buf.length)) end--;
    check(end >= min, 'нет конца ZIP');
    const count = u16(end+10), start = u32(end+16);
    check(count && !u32(end+4) && u16(end+8) === count && start + u32(end+12) === end,
      'пустой, многотомный, ZIP64 или повреждённый архив');
    let pos = start;
    const offsets = new Map(), duplicates = new Map();
    for (let i = 0; i < count; i++) {
      check(u32(pos) === 0x02014b50, 'повреждён центральный каталог');
      const flags = u16(pos+8), method = u16(pos+10), crc = u32(pos+16);
      const packed = u32(pos+20), size = u32(pos+24), len = u16(pos+28);
      const local = u32(pos+42);
      const entry = buf.subarray(pos+46, pos+46+len);
      check(local < start && u32(local) === 0x04034b50, 'неверный адрес записи');
      check(!(flags & 1) && (method === 0 || method === 8), 'шифрование или неизвестный метод сжатия');
      check(u16(local+6) === flags && u16(local+8) === method && u16(local+26) === len &&
        entry.equals(buf.subarray(local+30, local+30+len)), 'заголовки записи расходятся');
      check(method !== 0 || packed === size, 'разные размеры записи STORED');
      let next = local + 30 + len + u16(local+28) + packed;
      check(next <= start, 'запись выходит за пределы данных');
      if (flags & 8) {
        check(method === 8, 'дескриптор для STORED не поддерживается Java');
        if (u32(next) === 0x08074b50) next += 4;
        check(next+12 <= start && u32(next) === crc && u32(next+4) === packed && u32(next+8) === size,
          'отсутствует или повреждён Data Descriptor');
        next += 12;
      } else {
        check(u32(local+14) === crc && u32(local+18) === packed && u32(local+22) === size,
          'размер или CRC в заголовках расходятся');
      }
      if (offsets.has(local)) {
        check(offsets.get(local) === next, 'неоднозначный адрес записи');
        duplicates.set(local, (duplicates.get(local) || 0) + 1);
      }
      offsets.set(local, next);
      pos += 46 + len + u16(pos+30) + u16(pos+32);
    }
    check(pos === end, 'размер каталога не совпадает');
    let cursor = 0;
    // Some shaded JARs index identical license copies at the first offset.
    // Accept only byte-identical physical records, once per duplicate reference.
    for (let i = 0; i < count; i++) {
      if (offsets.has(cursor)) {
        cursor = offsets.get(cursor);
        continue;
      }
      const copy = [...duplicates.keys()].find(offset => {
        const original = buf.subarray(offset, offsets.get(offset));
        return buf.subarray(cursor, cursor + original.length).equals(original);
      });
      check(copy !== undefined, 'лишние байты или пересечение записей');
      cursor += offsets.get(copy) - copy;
      const left = duplicates.get(copy) - 1;
      if (left) duplicates.set(copy, left);
      else duplicates.delete(copy);
    }
    check(cursor === start && !duplicates.size, 'нарушена последовательность записей');
  } catch (e) {
    throw new Error('Публикация остановлена. Проверьте JAR ' + name + ' (' + e.message + ')');
  }
}
module.exports = { validateJar };
