/* ════════════════════════════════════════════════════════════
   空氣線圖 — 空調箱空氣處理流程（濕空氣線圖 / Psychrometric）
   ASHRAE 濕空氣公式 + 逐段狀態點 + 顯熱/潛熱/全熱/除濕/再熱負荷
   ════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  // ── 濕空氣物性（ASHRAE Fundamentals）──
  const Patm = alt => 101.325 * Math.pow(1 - 2.25577e-5 * alt, 5.2559); // kPa
  function Pws(t) { // 飽和水蒸氣壓 kPa，t 為 ℃
    const T = t + 273.15;
    let lnP;
    if (t >= 0) lnP = -5800.2206 / T + 1.3914993 - 0.048640239 * T + 0.000041764768 * T * T - 1.4452093e-8 * T * T * T + 6.5459673 * Math.log(T);
    else lnP = -5674.5359 / T + 6.3925247 - 0.009677843 * T + 6.2215701e-7 * T * T + 2.0747825e-9 * T * T * T - 9.484024e-13 * T * T * T * T + 4.1635019 * Math.log(T);
    return Math.exp(lnP) / 1000;
  }
  const Wfromrh = (t, rh, P) => { const pw = rh / 100 * Pws(t); return 0.621945 * pw / (P - pw); }; // kg/kg
  const Wsat = (t, P) => { const pw = Pws(t); return 0.621945 * pw / (P - pw); };
  const enth = (t, W) => 1.006 * t + W * (2501 + 1.86 * t); // kJ/kg(dry air)
  const rhFromW = (t, W, P) => { const pw = W * P / (0.621945 + W); return Math.min(100, pw / Pws(t) * 100); };
  function dewpt(W, P) { const pw = W * P / (0.621945 + W); if (pw <= 0) return -60; const a = Math.log(pw); let d = 6.54 + 14.526 * a + 0.7389 * a * a + 0.09486 * a * a * a + 0.4569 * Math.pow(pw, 0.1984); if (d < 0) d = 6.09 + 12.608 * a + 0.4959 * a * a; return d; }
  function wetbulb(t, W, P) { // 迭代
    let lo = -20, hi = t, wb = t;
    for (let i = 0; i < 50; i++) {
      wb = (lo + hi) / 2;
      const Ws = Wsat(wb, P);
      const Wstar = ((2501 - 2.326 * wb) * Ws - 1.006 * (t - wb)) / (2501 + 1.86 * t - 4.186 * wb);
      if (Wstar > W) hi = wb; else lo = wb;
    }
    return wb;
  }
  function state(t, rh, P) { const W = Wfromrh(t, rh, P); return { t, rh, W, h: enth(t, W), wb: wetbulb(t, W, P), dp: dewpt(W, P) }; }

  // ── 預設流程 ──
  const DEF = {
    season: 'summer', sys: 'mau', flow: 35000, alt: 0,
    oa: { summer: { t: 35, rh: 75 }, winter: { t: 8, rh: 60 } },
    ra: { t: 24, rh: 55, ratio: 30 }, // AHU 回風
    supply: { t: 23, rh: 51 },
    stages: [
      { name: '預冷段', t: 25.0, rh: 95, type: 'cool' },
      { name: '水洗段', t: 24.5, rh: 99, type: 'wash' },
      { name: '冷水盤管', t: 13.0, rh: 95, type: 'cool' },
      { name: '送風機', t: 14.9, rh: 84, type: 'fan' },
      { name: '再熱盤管', t: 23.0, rh: 51, type: 'heat' },
    ],
  };
  const TYPE = { cool: ['冷卻', '#3a7bd0'], wash: ['水洗/增濕', '#17a2b8'], fan: ['送風機', '#8a93a8'], heat: ['加熱/再熱', '#d9534f'], mix: ['混合', '#d7943a'] };
  const PSY = JSON.parse(JSON.stringify(DEF));
  window.PSY = PSY;
  const $ = id => document.getElementById(id);
  const P = () => Patm(PSY.alt || 0);

  // 計算所有狀態點序列（含起點）
  function points() {
    const p = P();
    const oa = PSY.oa[PSY.season];
    let start;
    if (PSY.sys === 'ahu') {
      const so = state(oa.t, oa.rh, p), sr = state(PSY.ra.t, PSY.ra.rh, p), f = (PSY.ra.ratio || 0) / 100;
      const W = so.W * (1 - f) + sr.W * f, h = so.h * (1 - f) + sr.h * f, t = (h - W * 2501) / (1.006 + W * 1.86);
      start = { name: '混合氣', t, rh: rhFromW(t, W, p), W, h, wb: wetbulb(t, W, p), dp: dewpt(W, p), type: 'mix' };
    } else {
      const s = state(oa.t, oa.rh, p); start = { name: '外氣 OA', ...s, type: 'oa' };
    }
    const arr = [start];
    PSY.stages.forEach(st => { const s = state(st.t, st.rh, p); arr.push({ name: st.name, ...s, type: st.type }); });
    return arr;
  }
  // 乾空氣質量流 kg/s（以起點比容）
  function mda() {
    const pts = points(), s = pts[0], p = P();
    const v = 0.287055 * (s.t + 273.15) * (1 + 1.6078 * s.W) / p; // m³/kg(dry)
    return (PSY.flow / 3600) / v;
  }

  // ── 繪圖 ──
  const VB = { w: 700, h: 500, x0: 50, x1: 640, y0: 16, y1: 452, Tmin: 0, Tmax: 45, Wmax: 30 };
  const xT = t => VB.x0 + (t - VB.Tmin) / (VB.Tmax - VB.Tmin) * (VB.x1 - VB.x0);
  const yW = w => VB.y1 - Math.min(w, VB.Wmax) / VB.Wmax * (VB.y1 - VB.y0); // w: g/kg
  function chartSVG() {
    const p = P();
    let s = `<svg viewBox="0 0 ${VB.w} ${VB.h}" class="pc-svg" xmlns="http://www.w3.org/2000/svg">`;
    // 格線
    for (let t = 0; t <= 45; t += 5) s += `<line x1="${xT(t)}" y1="${VB.y0}" x2="${xT(t)}" y2="${VB.y1}" class="pc-grid"/><text x="${xT(t)}" y="${VB.y1 + 16}" class="pc-axt">${t}</text>`;
    for (let w = 0; w <= 30; w += 5) s += `<line x1="${VB.x0}" y1="${yW(w)}" x2="${VB.x1}" y2="${yW(w)}" class="pc-grid"/><text x="${VB.x1 + 6}" y="${yW(w) + 4}" class="pc-axt pc-axt-r">${w}</text>`;
    // RH 曲線
    [20, 40, 60, 80].forEach(rh => {
      let d = '', started = false;
      for (let t = 0; t <= 45; t += 1) { const w = Wfromrh(t, rh, p) * 1000; if (w > VB.Wmax) break; d += (started ? 'L' : 'M') + xT(t).toFixed(1) + ',' + yW(w).toFixed(1) + ' '; started = true; }
      s += `<path d="${d}" class="pc-rh"/>`;
      const tl = rh === 80 ? 26 : 40; const wl = Wfromrh(tl, rh, p) * 1000; if (wl <= VB.Wmax) s += `<text x="${xT(tl) + 2}" y="${yW(wl) - 2}" class="pc-rhlab">${rh}%</text>`;
    });
    // 飽和線
    let d = '', st = false;
    for (let t = 0; t <= 45; t += 0.5) { const w = Wsat(t, p) * 1000; if (w > VB.Wmax) break; d += (st ? 'L' : 'M') + xT(t).toFixed(1) + ',' + yW(w).toFixed(1) + ' '; st = true; }
    s += `<path d="${d}" class="pc-sat"/>`;
    // 製程線 + 狀態點
    const pts = points();
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], col = (TYPE[b.type] || ['', '#8a93a8'])[1];
      s += `<line x1="${xT(a.t).toFixed(1)}" y1="${yW(a.W * 1000).toFixed(1)}" x2="${xT(b.t).toFixed(1)}" y2="${yW(b.W * 1000).toFixed(1)}" stroke="${col}" stroke-width="2.5" stroke-linecap="round"/>`;
    }
    pts.forEach((pt, i) => {
      const x = xT(pt.t), y = yW(pt.W * 1000), col = (TYPE[pt.type] || ['', '#9d5cf0'])[1];
      s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="${col}"/><text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" class="pc-ptn">${i + 1}</text>`;
    });
    s += `<text x="${(VB.x0 + VB.x1) / 2}" y="${VB.y1 + 34}" class="pc-axttl">乾球溫度 DB (℃)</text>`;
    s += `<text x="${VB.x1 + 30}" y="${(VB.y0 + VB.y1) / 2}" class="pc-axttl" transform="rotate(90 ${VB.x1 + 30},${(VB.y0 + VB.y1) / 2})">濕度比 W (g/kg)</text>`;
    s += '</svg>';
    return s;
  }

  // ── 負荷計算 ──
  // 分段明細（供表格/匯出）＋ 以「進氣 → 盤管離風(最低焓) → 送風」慣用模型計總冷/再熱
  function loads() {
    const pts = points(), m = mda();
    const seg = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const qt = m * (a.h - b.h), qs = m * 1.006 * (a.t - b.t);
      seg.push({ from: i, name: b.name, type: b.type, qt, qs, ql: qt - qs, dw: m * (a.W - b.W) * 3600 });
    }
    // 盤管離風點 = 焓值最低者（最冷/最乾）
    let ci = 0; for (let i = 1; i < pts.length; i++) if (pts[i].h < pts[ci].h) ci = i;
    const inlet = pts[0], coil = pts[ci], sup = pts[pts.length - 1];
    const coolT = m * (inlet.h - coil.h);          // 總冷負荷（全熱）
    const coolS = m * 1.006 * (inlet.t - coil.t);  // 顯熱
    const coolL = coolT - coolS;                   // 潛熱
    const dehum = Math.max(0, m * (inlet.W - coil.W)) * 3600; // 除濕 kg/h
    const heat = Math.max(0, m * (sup.h - coil.h));// 再熱負荷（盤管離風 → 送風）
    return { pts, m, seg, ci, coolT, coolS, coolL, heat, dehum, sup, coil };
  }

  // ── 渲染 ──
  function render() {
    if (!$('pc-chart-box')) return;
    const L = loads();
    $('pc-chart-box').innerHTML = chartSVG();
    // 儀表
    const tile = (lbl, val, unit, cls) => `<div class="pc-tile ${cls || ''}"><span class="pc-tile-lbl">${lbl}</span><b>${val}<small> ${unit}</small></b></div>`;
    $('pc-dash').innerHTML =
      tile('總冷負荷 (全熱)', L.coolT.toFixed(1), 'kW', 'c') +
      tile('顯熱', L.coolS.toFixed(1), 'kW') +
      tile('潛熱', L.coolL.toFixed(1), 'kW') +
      tile('除濕量', Math.max(0, L.dehum).toFixed(0), 'kg/h', 'w') +
      tile('再熱負荷', L.heat.toFixed(1), 'kW', 'h') +
      tile('送風狀態', L.sup.t.toFixed(1) + '° / ' + L.sup.rh.toFixed(0) + '%', '', 's');
    // 狀態點表
    const rows = L.pts.map((pt, i) => {
      const col = (TYPE[pt.type] || ['', '#9d5cf0'])[1];
      const editable = i > 0; // 起點(OA/混合)由設計條件決定
      const st = editable ? PSY.stages[i - 1] : null;
      const nameCell = editable
        ? `<input class="pc-in pc-name" value="${st.name}" oninput="psyName(${i - 1},this.value)">`
        : `<span class="pc-ptname">${pt.name}</span>`;
      const tCell = editable
        ? `<input class="pc-in pc-num" type="number" step="0.5" value="${st.t}" oninput="psySet(${i - 1},'t',this.value)">`
        : pt.t.toFixed(1);
      const rhCell = editable
        ? `<input class="pc-in pc-num" type="number" step="1" value="${st.rh}" oninput="psySet(${i - 1},'rh',this.value)">`
        : pt.rh.toFixed(0);
      const typeSel = editable
        ? `<select class="pc-in pc-sel" onchange="psySet(${i - 1},'type',this.value)">${Object.keys(TYPE).filter(k => k !== 'mix').map(k => `<option value="${k}"${k === st.type ? ' selected' : ''}>${TYPE[k][0]}</option>`).join('')}</select>`
        : '—';
      const del = editable ? `<button class="pc-del" onclick="psyDel(${i - 1})">✕</button>` : '';
      return `<tr><td><span class="pc-dot" style="background:${col}">${i + 1}</span></td><td>${nameCell}</td><td>${tCell}</td><td>${rhCell}</td>
        <td class="pc-mono">${(pt.W * 1000).toFixed(2)}</td><td class="pc-mono">${pt.h.toFixed(1)}</td><td>${typeSel}</td><td>${del}</td></tr>`;
    }).join('');
    $('pc-ptbody').innerHTML = rows;
    // 外氣/送風資訊
    const p = P(), oa = PSY.oa[PSY.season], so = state(oa.t, oa.rh, p);
    $('pc-oa-info').innerHTML = `WB ${so.wb.toFixed(1)}℃ · DP ${so.dp.toFixed(1)}℃ · W ${(so.W * 1000).toFixed(2)} g/kg · h ${so.h.toFixed(1)} kJ/kg`;
    $('pc-mda').textContent = L.m.toFixed(2);
    $('pc-patm').textContent = p.toFixed(2);
  }

  // ── 操作 ──
  window.psySet = (i, f, v) => { const st = PSY.stages[i]; if (!st) return; st[f] = (f === 'type') ? v : (parseFloat(v) || 0); render(); };
  window.psyName = (i, v) => { if (PSY.stages[i]) PSY.stages[i].name = v; };
  window.psyDel = (i) => { PSY.stages.splice(i, 1); render(); };
  window.psyAdd = () => { PSY.stages.push({ name: '新段', t: 20, rh: 90, type: 'cool' }); render(); };
  window.psySeason = (s) => { PSY.season = s; document.querySelectorAll('.pc-season').forEach(b => b.classList.toggle('on', b.dataset.s === s)); render(); };
  window.psySys = (s) => {
    PSY.sys = s;
    document.querySelectorAll('.pc-sys').forEach(b => b.classList.toggle('on', b.dataset.s === s));
    $('pc-ra-row').style.display = s === 'ahu' ? '' : 'none';
    render();
  };
  window.psyOA = (season, f, v) => { PSY.oa[season][f] = parseFloat(v) || 0; render(); };
  window.psyField = (f, v) => { PSY[f] = parseFloat(v) || 0; render(); };
  window.psyRA = (f, v) => { PSY.ra[f] = parseFloat(v) || 0; render(); };

  // ── 匯出 ──
  window.psyExportCSV = () => {
    const L = loads();
    let csv = `空氣線圖 — ${PSY.season === 'summer' ? '夏季' : '冬季'} / ${PSY.sys === 'mau' ? 'MAU 全外氣' : 'AHU 回風混合'}\n`;
    csv += `設計風量,${PSY.flow} CMH\n乾空氣質量流,${L.m.toFixed(2)} kg/s\n大氣壓力,${P().toFixed(2)} kPa\n\n`;
    csv += `點,名稱,乾球DB(℃),RH(%),W(g/kg),焓h(kJ/kg),WB(℃),DP(℃)\n`;
    L.pts.forEach((pt, i) => csv += `${i + 1},${pt.name},${pt.t.toFixed(1)},${pt.rh.toFixed(0)},${(pt.W * 1000).toFixed(2)},${pt.h.toFixed(1)},${pt.wb.toFixed(1)},${pt.dp.toFixed(1)}\n`);
    csv += `\n分段負荷,顯熱(kW),潛熱(kW),全熱(kW),除濕(kg/h)\n`;
    L.seg.forEach(s => csv += `${s.name},${s.qs.toFixed(1)},${s.ql.toFixed(1)},${s.qt.toFixed(1)},${Math.max(0, s.dw).toFixed(0)}\n`);
    csv += `\n總冷負荷(全熱),${L.coolT.toFixed(1)} kW\n顯熱,${L.coolS.toFixed(1)} kW\n潛熱,${L.coolL.toFixed(1)} kW\n除濕量,${Math.max(0, L.dehum).toFixed(0)} kg/h\n再熱負荷,${L.heat.toFixed(1)} kW\n`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = 'psychart.csv'; a.click();
  };

  // ── 初始化 ──
  document.addEventListener('DOMContentLoaded', () => {
    if (!$('pc-chart-box')) return;
    // 綁定設計輸入
    const bind = (id, fn) => { const e = $(id); if (e) e.addEventListener('input', fn); };
    bind('pc-flow', e => psyField('flow', e.target.value));
    bind('pc-alt', e => psyField('alt', e.target.value));
    bind('pc-oa-s-t', e => psyOA('summer', 't', e.target.value));
    bind('pc-oa-s-rh', e => psyOA('summer', 'rh', e.target.value));
    bind('pc-oa-w-t', e => psyOA('winter', 't', e.target.value));
    bind('pc-oa-w-rh', e => psyOA('winter', 'rh', e.target.value));
    bind('pc-ra-t', e => psyRA('t', e.target.value));
    bind('pc-ra-rh', e => psyRA('rh', e.target.value));
    bind('pc-ra-ratio', e => psyRA('ratio', e.target.value));
    render();
  });
})();
