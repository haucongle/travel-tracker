#!/usr/bin/env node
/**
 * Sinh report.html từ output.json (dữ liệu đã giải mã của clientService.JD).
 *
 * Usage: node report.js [output.json] [report.html]
 * Mặc định: đọc ./output.json, ghi ./report.html
 */

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Rút tên category từ TenLoaiCho:
 *   "Tầng 1, khoang có 4 giường" -> "Khoang có 4 giường"
 *   "Ngồi mềm"                   -> "Ngồi mềm"
 *   "Khoang có 2 giường VIP"     -> "Khoang có 2 giường VIP"
 * Các biến thể "Tầng X, ..." gộp về cùng một category.
 */
function categorize(tenLoaiCho) {
  if (!tenLoaiCho) return null;
  const stripped = tenLoaiCho.replace(/^Tầng\s*\d+\s*,\s*/i, "").trim();
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

function hhmm(timeStr) {
  return timeStr ? timeStr.slice(0, 5) : "";
}

function formatDuration(fromIso, toIso) {
  const minutes = Math.round((new Date(toIso) - new Date(fromIso)) / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h${String(m).padStart(2, "0")}m`;
}

function formatPriceRange(prices) {
  const nonZero = prices.filter((p) => p > 0);
  if (nonZero.length === 0) return null;
  const min = Math.min(...nonZero);
  const max = Math.max(...nonZero);
  const fmt = (n) => n.toLocaleString("en-US");
  return min === max ? fmt(min) : `${fmt(min)} → ${fmt(max)}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

function buildRows(tauList) {
  const byCategory = new Map();

  for (const tau of tauList) {
    const bucket = new Map();
    for (const bg of tau.BangGiaVes || []) {
      const cat = categorize(bg.TenLoaiCho);
      if (!cat) continue;
      if (!bucket.has(cat)) bucket.set(cat, []);
      bucket.get(cat).push(bg.GiaVe);
    }
    for (const [cat, prices] of bucket) {
      const priceStr = formatPriceRange(prices);
      if (!priceStr) continue;
      if (!byCategory.has(cat)) byCategory.set(cat, []);
      byCategory.get(cat).push({
        priceStr,
        priceMin: Math.min(...prices.filter((p) => p > 0)),
        macTau: tau.MacTau,
        gioChay: `${hhmm(tau.GioDi)} → ${hhmm(tau.GioDen)}`,
        thoiGian: formatDuration(tau.NgayDi, tau.NgayDen),
        choCon: tau.TongChoCon,
      });
    }
  }

  for (const rows of byCategory.values()) {
    rows.sort((a, b) => a.priceMin - b.priceMin);
  }

  // Sắp xếp categories theo giá min toàn cục của mỗi nhóm (rẻ nhất lên đầu).
  return new Map(
    [...byCategory.entries()].sort(
      (a, b) => a[1][0].priceMin - b[1][0].priceMin
    )
  );
}

const TAU_PALETTE = [
  "#fef3c7", "#dcfce7", "#dbeafe", "#fce7f3", "#e9d5ff",
  "#fed7aa", "#ccfbf1", "#fecaca", "#e0e7ff", "#fef9c3",
];

function buildTauColors(tauList) {
  const map = new Map();
  for (const tau of tauList) {
    if (!map.has(tau.MacTau)) {
      map.set(tau.MacTau, TAU_PALETTE[map.size % TAU_PALETTE.length]);
    }
  }
  return map;
}

function renderTable(byCategory, meta, tauColors) {
  const bodyRows = [];
  for (const [cat, rows] of byCategory) {
    if (!rows || rows.length === 0) continue;
    rows.forEach((r, idx) => {
      const bg = tauColors.get(r.macTau);
      const style = bg ? ` style="background:${bg}"` : "";
      const catClass = idx === 0 ? "cat" : "cat cont";
      const catText = idx === 0 ? escapeHtml(cat) : "";
      const cells = [
        `<td class="${catClass}">${catText}</td>`,
        `<td class="price">${escapeHtml(r.priceStr)}</td>`,
        `<td class="tau">${escapeHtml(r.macTau)}</td>`,
        `<td>${escapeHtml(r.gioChay)}</td>`,
        `<td>${escapeHtml(r.thoiGian)}</td>`,
        `<td class="num">${r.choCon}</td>`,
      ];
      bodyRows.push(
        `    <tr data-mac-tau="${escapeHtml(r.macTau)}" data-cat="${escapeHtml(cat)}"${style}>${cells.join("")}</tr>`
      );
    });
  }

  const filterChips = [...tauColors.entries()]
    .map(([mac, color]) =>
      `<button class="tau-chip active" data-mac="${escapeHtml(mac)}" style="background:${color}">${escapeHtml(mac)}</button>`
    )
    .join("");

  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<title>Bảng giá vé ${escapeHtml(meta.route)}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; color: #222; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .meta { color: #666; font-size: 13px; margin-bottom: 12px; }
  .filters { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; font-size: 13px; }
  .filters .label { color: #666; margin-right: 4px; }
  .tau-chip { border: 1px solid #666; padding: 4px 10px; border-radius: 4px; cursor: pointer; font: 13px/1 monospace; }
  .tau-chip:not(.active) { background: #fff !important; color: #aaa; border-color: #ddd; text-decoration: line-through; }
  .tau-ctrl { padding: 4px 10px; border: 1px solid #ccc; background: #fff; cursor: pointer; font-size: 12px; border-radius: 4px; }
  table { border-collapse: collapse; font-size: 14px; }
  th, td { border: 1px solid #999; padding: 6px 10px; text-align: left; }
  th { background: #f2f2f2; }
  td.cat { font-weight: 600; background: #fafafa; vertical-align: top; }
  td.cat.cont { border-top: none; }
  td.price { font-variant-numeric: tabular-nums; }
  td.tau { font-family: monospace; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  tbody tr:hover td { box-shadow: inset 0 0 0 9999px rgba(0,0,0,0.06); }
</style>
</head>
<body>
<h1>Bảng giá vé ${escapeHtml(meta.route)}</h1>
<div class="meta">Ngày đi: ${escapeHtml(meta.date)} · ${meta.trainCount} tàu · Đơn vị: nghìn đồng</div>
<div class="filters">
  <span class="label">Lọc tàu:</span>
  ${filterChips}
  <button class="tau-ctrl" data-action="all">Tất cả</button>
  <button class="tau-ctrl" data-action="none">Bỏ hết</button>
</div>
<table>
  <thead>
    <tr>
      <th>Loại chỗ</th>
      <th>Giá</th>
      <th>Tàu</th>
      <th>Giờ chạy</th>
      <th>Thời gian</th>
      <th>Chỗ còn</th>
    </tr>
  </thead>
  <tbody>
${bodyRows.join("\n")}
  </tbody>
</table>
<script>
(() => {
  const chips = document.querySelectorAll(".tau-chip");
  const rows = document.querySelectorAll("tbody tr");

  function apply() {
    const active = new Set();
    chips.forEach(c => { if (c.classList.contains("active")) active.add(c.dataset.mac); });

    rows.forEach(r => {
      r.style.display = active.has(r.dataset.macTau) ? "" : "none";
    });

    const seenCat = new Set();
    rows.forEach(r => {
      if (r.style.display === "none") return;
      const cat = r.dataset.cat;
      const cell = r.querySelector("td.cat");
      if (!cell) return;
      if (!seenCat.has(cat)) {
        cell.textContent = cat;
        cell.classList.remove("cont");
        seenCat.add(cat);
      } else {
        cell.textContent = "";
        cell.classList.add("cont");
      }
    });
  }

  chips.forEach(c => c.addEventListener("click", () => {
    c.classList.toggle("active");
    apply();
  }));

  document.querySelector('[data-action="all"]').addEventListener("click", () => {
    chips.forEach(c => c.classList.add("active"));
    apply();
  });
  document.querySelector('[data-action="none"]').addEventListener("click", () => {
    chips.forEach(c => c.classList.remove("active"));
    apply();
  });
})();
</script>
</body>
</html>
`;
}

function generate(data, outputPath) {
  const tauList = data.TauDis || [];
  if (tauList.length === 0) {
    throw new Error("Không có TauDis trong dữ liệu.");
  }

  const meta = {
    route: `${tauList[0].TenGaDi} → ${tauList[0].TenGaDen}`,
    date: (tauList[0].NgayDi || "").slice(0, 10),
    trainCount: tauList.length,
  };

  const byCategory = buildRows(tauList);
  const tauColors = buildTauColors(tauList);
  const html = renderTable(byCategory, meta, tauColors);
  fs.writeFileSync(outputPath, html);
  return outputPath;
}

function defaultReportName(data) {
  const t = data?.TauDis?.[0];
  if (!t) return "report.html";
  const from = t.MaGaDi || "FROM";
  const to = t.MaGaDen || "TO";
  const date = (t.NgayDi || "").slice(0, 10) || "0000-00-00";
  return `report-${from}-${to}-${date}.html`;
}

function openInBrowser(filePath) {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
      ? "cmd"
      : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", filePath] : [filePath];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch {}
}

export { generate, openInBrowser, defaultReportName };

if (process.argv[1] === __filename) {
  const inputPath = path.resolve(process.argv[2] || path.join(__dirname, "output.json"));
  const data = JSON.parse(fs.readFileSync(inputPath, "utf8"));
  const outputPath = path.resolve(process.argv[3] || path.join(__dirname, defaultReportName(data)));
  generate(data, outputPath);
  console.error(`Report -> ${outputPath}`);
  openInBrowser(outputPath);
}
