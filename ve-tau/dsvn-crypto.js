/**
 * DSVN Data Encryption/Decryption (clientService.JE / clientService.JD)
 *
 * Thuật toán mã hóa/giải mã dữ liệu giữa client và server dsvn.vn
 * Sử dụng bit-rotation cipher dựa trên DataPadding và hash username.
 *
 * - JE (encrypt): Object -> Base64 string  (gửi lên server)
 * - JD (decrypt): Base64 string -> Object   (nhận từ server)
 */

import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

// ============================================================
// MD5 helper (thay thế hàm n() trong source gốc)
// ============================================================
function md5(str) {
  return crypto.createHash("md5").update(str).digest("hex");
}

// ============================================================
// Bit manipulation helpers
// ============================================================

/** Chuyển 1 byte (0-255) thành mảng 8 bit [MSB ... LSB] */
function byteToBits(byte) {
  const bits = [];
  for (let i = 7; i >= 0; i--) {
    bits.push((byte >> i) & 1);
  }
  return bits;
}

/** Chuyển mảng 8 bit [MSB ... LSB] thành 1 byte (0-255) */
function bitsToByte(bits) {
  return bits.reduce((acc, bit, idx) => acc | (bit << (7 - idx)), 0);
}

/** XOR parity của 1 mảng bit -> true/false */
function bitParity(bits) {
  let parity = false;
  for (const bit of bits) {
    parity ^= bit;
  }
  return parity;
}

/** XOR parity trên toàn bộ byte array (mỗi byte -> bits -> xor) */
function byteArrayParity(byteArray) {
  let parity = false;
  for (const byte of byteArray) {
    const bits = byteToBits(byte);
    parity ^= bitParity(bits);
  }
  return parity;
}

/**
 * Đếm số bit 1 hoặc bit 0 trong mảng bit
 * @param {number[]} bits - mảng bit
 * @param {boolean} countOnes - true = đếm bit 1, false = đếm bit 0
 */
function countBits(bits, countOnes) {
  let ones = 0;
  for (const bit of bits) ones += bit;
  return countOnes ? ones : bits.length - ones;
}

/**
 * Tổng countBits() trên mỗi byte trong mảng
 * @param {number[]} byteArray
 * @param {boolean} countOnes
 */
function sumBitCounts(byteArray, countOnes) {
  let total = 0;
  for (const byte of byteArray) {
    const bits = byteToBits(byte);
    total += countBits(bits, countOnes);
  }
  return total;
}

/**
 * Circular LEFT shift mảng bit
 * Ví dụ: [a,b,c,d,e,f,g,h] shift left 2 -> [c,d,e,f,g,h,a,b]
 */
function circularLeftShift(bits, amount) {
  const len = bits.length;
  const result = [];
  for (let i = 0; i < len; i++) {
    const srcIdx = i + amount;
    result.push(bits[srcIdx >= len ? srcIdx - len : srcIdx]);
  }
  return result;
}

/**
 * Circular RIGHT shift mảng bit
 * Ví dụ: [a,b,c,d,e,f,g,h] shift right 2 -> [g,h,a,b,c,d,e,f]
 */
function circularRightShift(bits, amount) {
  const len = bits.length;
  const result = [];
  for (let i = 0; i < len; i++) {
    result.push(i >= amount ? bits[i - amount] : bits[len - amount + i]);
  }
  return result;
}

// ============================================================
// Encoding helpers
// ============================================================

/** Byte array -> Base64 string */
function bytesToBase64(byteArray) {
  return Buffer.from(byteArray).toString("base64");
}

/** Base64 string -> Byte array */
function base64ToBytes(base64Str) {
  const buf = Buffer.from(base64Str, "base64");
  return Array.from(buf);
}

/** Object -> UTF-8 byte array (Uint8Array) */
function objectToBytes(obj) {
  return new TextEncoder().encode(JSON.stringify(obj));
}

/** UTF-8 byte array (ArrayBuffer) -> Object */
function bytesToObject(buffer) {
  return JSON.parse(new TextDecoder().decode(buffer));
}

// ============================================================
// Key derivation
// ============================================================

/**
 * Tính DataPadding (hàm s() trong source gốc)
 *
 * @param {object} options
 * @param {number|null} options.dataPadding  - $config.DataPadding (nếu có)
 * @param {string|null} options.clientId     - ClientId (nếu đã login)
 * @param {boolean}     options.isTrusted    - Trạng thái đăng nhập
 * @returns {number}
 */
function getDataPadding({ dataPadding, clientId, isTrusted }) {
  // Nếu config có DataPadding >= 0 -> dùng trực tiếp
  if (typeof dataPadding === "number" && dataPadding >= 0) {
    return dataPadding;
  }

  // Nếu đã login -> dùng clientId, nếu chưa -> undefined
  const id = isTrusted ? clientId : undefined;
  if (id && id.length > 0) {
    let sum = 0;
    for (let i = 0; i < id.length; i++) {
      sum += id.charCodeAt(i);
    }
    return sum;
  }

  return 0;
}

/**
 * Tính user key từ username (hàm t() trong source gốc)
 * Double MD5 uppercase -> hex string -> byte array
 *
 * @param {string|null} username
 * @returns {number[]|null}
 */
function getUserKey(username) {
  if (!username) return null;

  // Double MD5: md5(md5(username.toUpperCase()).toUpperCase())
  const hash = md5(md5(username.toUpperCase()).toUpperCase());

  // Hex string -> byte array (mỗi 2 ký tự hex = 1 byte)
  const bytes = [];
  for (let i = 0; i < hash.length; i += 2) {
    bytes.push(parseInt(hash.substr(i, 2), 16));
  }
  return bytes;
}

// ============================================================
// Core cipher
// ============================================================

/**
 * MÃ HÓA (clientService.JE)
 *
 * @param {any} data - Object/Array cần mã hóa
 * @param {object} context
 * @param {number|null} context.dataPadding
 * @param {string|null} context.clientId
 * @param {boolean}     context.isTrusted
 * @param {string|null} context.username
 * @returns {string} Base64 encoded string
 */
function encrypt(data, context) {
  const padding = getDataPadding(context);
  const userKey = getUserKey(context.username);
  const dataBytes = objectToBytes(data); // Uint8Array

  // Tính key parameters từ userKey
  let userKeyParity = false;
  let userKeyBitCount = 0;
  if (userKey && userKey.length > 0) {
    userKeyParity = byteArrayParity(userKey);
    userKeyBitCount = sumBitCounts(userKey, true) + userKey.length;
  }

  // Tính data parameters
  const dataParity = byteArrayParity(dataBytes);
  const dataBitCount = sumBitCounts(dataBytes, true) + dataBytes.length;

  // Shift factor chung
  const shiftBase = userKeyBitCount + dataBitCount + padding;

  // Mã hóa từng byte
  const result = [];
  for (let k = 0; k < dataBytes.length; k++) {
    let extraShift = 0;
    const bits = byteToBits(dataBytes[k]);
    let parityFlag = bitParity(bits);

    // XOR với data parity
    parityFlag ^= dataParity;

    if (userKey && userKey.length > 0) {
      // XOR thêm với userKey parity
      const keyByte = userKey[k % userKey.length];
      parityFlag ^= userKeyParity;
      extraShift =
        countBits(bits, parityFlag) + countBits(byteToBits(keyByte), parityFlag);
    } else {
      extraShift = countBits(bits, parityFlag);
    }

    const shiftAmount = (shiftBase + extraShift) % 8;

    if (parityFlag) {
      // Encrypt: RIGHT shift khi parity = true
      result.push(bitsToByte(circularRightShift(bits, shiftAmount)));
    } else {
      // Encrypt: LEFT shift khi parity = false
      result.push(bitsToByte(circularLeftShift(bits, shiftAmount)));
    }
  }

  return bytesToBase64(result);
}

/**
 * GIẢI MÃ (clientService.JD)
 *
 * @param {string} base64Data - Base64 encoded string từ server
 * @param {object} context
 * @param {number|null} context.dataPadding
 * @param {string|null} context.clientId
 * @param {boolean}     context.isTrusted
 * @param {string|null} context.username
 * @returns {any} Parsed JSON object
 */
function decrypt(base64Data, context) {
  const padding = getDataPadding(context);
  const userKey = getUserKey(context.username);
  const dataBytes = base64ToBytes(base64Data); // number[]

  // Tính key parameters từ userKey
  let userKeyParity = false;
  let userKeyBitCount = 0;
  if (userKey && userKey.length > 0) {
    userKeyParity = byteArrayParity(userKey);
    userKeyBitCount = sumBitCounts(userKey, true) + userKey.length;
  }

  // Tính data parameters (trên dữ liệu đã mã hóa)
  const dataParity = byteArrayParity(dataBytes);
  const dataBitCount = sumBitCounts(dataBytes, true) + dataBytes.length;

  // Shift factor chung
  const shiftBase = userKeyBitCount + dataBitCount + padding;

  // Giải mã từng byte
  const result = new Uint8Array(dataBytes.length);
  for (let k = 0; k < dataBytes.length; k++) {
    let extraShift = 0;
    const bits = byteToBits(dataBytes[k]);
    let parityFlag = bitParity(bits);

    // XOR với data parity
    parityFlag ^= dataParity;

    if (userKey && userKey.length > 0) {
      // XOR thêm với userKey parity
      const keyByte = userKey[k % userKey.length];
      parityFlag ^= userKeyParity;
      extraShift =
        countBits(bits, parityFlag) + countBits(byteToBits(keyByte), parityFlag);
    } else {
      extraShift = countBits(bits, parityFlag);
    }

    const shiftAmount = (shiftBase + extraShift) % 8;

    if (parityFlag) {
      // Decrypt: LEFT shift khi parity = true (ngược với encrypt)
      result[k] = bitsToByte(circularLeftShift(bits, shiftAmount));
    } else {
      // Decrypt: RIGHT shift khi parity = false (ngược với encrypt)
      result[k] = bitsToByte(circularRightShift(bits, shiftAmount));
    }
  }

  return bytesToObject(result.buffer);
}

// ============================================================
// Export
// ============================================================
export { encrypt, decrypt, getDataPadding, getUserKey };

// ============================================================
// Test / Demo
// ============================================================
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Context khi chưa đăng nhập (không có username)
  const contextNoLogin = {
    dataPadding: 0,
    clientId: null,
    isTrusted: false,
    username: null,
  };

  const testData = { hello: "world", number: 42 };
  console.log("Original:", testData);

  const encrypted = encrypt(testData, contextNoLogin);
  console.log("Encrypted (base64):", encrypted);

  const decrypted = decrypt(encrypted, contextNoLogin);
  console.log("Decrypted:", decrypted);

  console.log(
    "Match:",
    JSON.stringify(testData) === JSON.stringify(decrypted)
  );

  // Context khi đã đăng nhập
  const contextLoggedIn = {
    dataPadding: 123,
    clientId: "abc-123-def",
    isTrusted: true,
    username: "testuser@email.com",
  };

  const encrypted2 = encrypt(testData, contextLoggedIn);
  console.log("\nWith login - Encrypted:", encrypted2);

  const decrypted2 = decrypt(encrypted2, contextLoggedIn);
  console.log("With login - Decrypted:", decrypted2);

  console.log(
    "Match:",
    JSON.stringify(testData) === JSON.stringify(decrypted2)
  );
}
