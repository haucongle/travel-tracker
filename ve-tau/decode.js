#!/usr/bin/env node
/**
 * Decode dsvn.vn encrypted payload (clientService.JD)
 *
 * Usage:
 *   node decode.js                 # đọc input.json, ghi ra output.json
 *   node decode.js <other.json>    # đọc input.json, ghi ra file chỉ định
 *
 * input.json (cùng thư mục với script) có thể là:
 *   - Một string base64 thuần                  ->  "AbCdEf..."
 *   - Object có field _data                    ->  {"_data": "AbCdEf..."}
 *   - Object khác có field base64 bên trong    ->  script sẽ tìm _data đệ quy
 *
 * Context (DATA_PADDING, CLIENT_ID, USERNAME, IS_TRUSTED) đọc từ file .env
 * cùng thư mục với script này.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decrypt } from "./dsvn-crypto.js";
import { generate as generateReport, openInBrowser, defaultReportName } from "./report.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadEnv(envPath) {
  const env = {};
  if (!fs.existsSync(envPath)) return env;
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
}

function buildContext(env) {
  const paddingRaw = env.DATA_PADDING;
  const dataPadding =
    paddingRaw !== undefined && paddingRaw !== "" ? Number(paddingRaw) : null;

  if (paddingRaw !== undefined && paddingRaw !== "" && Number.isNaN(dataPadding)) {
    throw new Error(`DATA_PADDING không hợp lệ: "${paddingRaw}"`);
  }

  return {
    dataPadding,
    clientId: env.CLIENT_ID || null,
    isTrusted: String(env.IS_TRUSTED).toLowerCase() === "true",
    username: env.USERNAME || null,
  };
}

function findBase64(input) {
  if (typeof input === "string") return input;
  if (input && typeof input === "object") {
    if (typeof input._data === "string") return input._data;
    for (const key of Object.keys(input)) {
      const found = findBase64(input[key]);
      if (found) return found;
    }
  }
  return null;
}

function main() {
  const outputPath = process.argv[2] || path.join(__dirname, "output.json");
  const inputPath = path.join(__dirname, "input.json");

  if (!fs.existsSync(inputPath)) {
    console.error(`Không tìm thấy ${inputPath}. Hãy tạo file input.json cùng thư mục.`);
    process.exit(1);
  }

  const env = loadEnv(path.join(__dirname, ".env"));
  const ctx = buildContext(env);

  const raw = fs.readFileSync(inputPath, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = raw.trim();
  }

  const base64 = findBase64(parsed);
  if (!base64) {
    console.error("Không tìm thấy chuỗi base64 (_data) trong input.");
    process.exit(2);
  }

  let decoded;
  try {
    decoded = decrypt(base64, ctx);
  } catch {
    decoded = null;
  }

  // Fallback: thử brute-force 8 giá trị padding (0-7) nếu context đang cho ra JSON rác.
  // Chỉ hợp lệ khi username rỗng — nếu đã login, userKey là yếu tố chính, brute padding không cứu được.
  if (decoded === null) {
    const candidates = [];
    for (let p = 0; p < 8; p++) {
      try {
        const d = decrypt(base64, { ...ctx, dataPadding: p, isTrusted: false, clientId: null });
        candidates.push({ padding: p, data: d });
      } catch {}
    }
    if (candidates.length === 0) {
      console.error("Decode thất bại với mọi padding 0-7. Nhiều khả năng cần USERNAME đúng trong .env.");
      process.exit(3);
    }
    if (candidates.length > 1) {
      console.error(`Tìm được ${candidates.length} padding cho ra JSON hợp lệ: ${candidates.map(c => c.padding).join(", ")}. Dùng cái đầu tiên.`);
    }
    console.error(`Decode OK với DATA_PADDING=${candidates[0].padding} (khuyên cập nhật .env).`);
    decoded = candidates[0].data;
  }

  const out = JSON.stringify(decoded, null, 2);
  fs.writeFileSync(outputPath, out);
  console.error(`Decoded -> ${outputPath}`);

  if (decoded && Array.isArray(decoded.TauDis) && decoded.TauDis.length > 0) {
    const reportPath = path.join(__dirname, defaultReportName(decoded));
    generateReport(decoded, reportPath);
    console.error(`Report  -> ${reportPath}`);
    openInBrowser(reportPath);
  }
}

main();
