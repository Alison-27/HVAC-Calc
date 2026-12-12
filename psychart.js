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
    show: { conn: true, sat: true, adp: false, both: false },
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

  // 製程線 + 狀態點標記（faint = 另一季淡色）
  function drawProcess(pts, faint) {
    let s = '';
    if (PSY.show.conn) for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], col = (TYPE[b.type] || ['', '#8a93a8'])[1];
      s += `<line x1="${xT(a.t).toFixed(1)}" y1="${yW(a.W * 1000).toFixed(1)}" x2="${xT(b.t).toFixed(1)}" y2="${yW(b.W * 1000).toFixed(1)}" stroke="${col}" stroke-width="${faint ? 1.4 : 2.5}" stroke-linecap="round"${faint ? ' stroke-dasharray="4 3" opacity="0.45"' : ''}/>`;
    }
    pts.forEach((pt, i) => {
      const x = xT(pt.t), y = yW(pt.W * 1000), col = (TYPE[pt.type] || ['', '#9d5cf0'])[1];
      if (faint) s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="${col}" opacity="0.45"/>`;
      else s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="${col}"/><text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}" class="pc-ptn">${i + 1}</text>`;
    });
    return s;
  }
  // 計算所有狀態點序列（含起點）
  function points(season) {
    season = season || PSY.season;
    const p = P();
    const oa = PSY.oa[season];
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
    if (PSY.show.sat) {
      let d = '', st = false;
      for (let t = 0; t <= 45; t += 0.5) { const w = Wsat(t, p) * 1000; if (w > VB.Wmax) break; d += (st ? 'L' : 'M') + xT(t).toFixed(1) + ',' + yW(w).toFixed(1) + ' '; st = true; }
      s += `<path d="${d}" class="pc-sat"/>`;
    }
    // 另一季製程（夏冬兩線）
    if (PSY.show.both) s += drawProcess(points(PSY.season === 'summer' ? 'winter' : 'summer'), true);
    // 當前季製程線 + 狀態點
    const pts = points();
    s += drawProcess(pts, false);
    // ADP（頂點盤管離風於飽和線的露點）
    if (PSY.show.adp) {
      let ci = 0; for (let i = 1; i < pts.length; i++) if (pts[i].h < pts[ci].h) ci = i;
      let lo = 0, hi = pts[ci].t, adp = hi;
      for (let k = 0; k < 40; k++) { adp = (lo + hi) / 2; if (Wsat(adp, p) > pts[ci].W) hi = adp; else lo = adp; }
      const x = xT(adp), y = yW(Wsat(adp, p) * 1000);
      s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="none" stroke="var(--amber)" stroke-width="1.6"/><line x1="${xT(pts[ci].t).toFixed(1)}" y1="${yW(pts[ci].W * 1000).toFixed(1)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--amber)" stroke-width="1" stroke-dasharray="3 2"/><text x="${(x - 4).toFixed(1)}" y="${(y - 6).toFixed(1)}" class="pc-rhlab" style="fill:var(--amber)">ADP ${adp.toFixed(1)}°</text>`;
    }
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
    if (!$('pc-svg-wrap')) return;
    const L = loads();
    $('pc-svg-wrap').innerHTML = chartSVG();
    // 負荷指標（右上橫條）
    const tile = (lbl, val, unit, cls) => `<div class="pc-tile ${cls || ''}"><span class="pc-tile-lbl">${lbl}</span><b>${val}<small> ${unit}</small></b></div>`;
    $('pc-dash').innerHTML =
      tile('總冷負荷', L.coolT.toFixed(1), 'kW', 'c') +
      tile('顯熱', L.coolS.toFixed(1), 'kW') +
      tile('潛熱', L.coolL.toFixed(1), 'kW') +
      tile('除濕量', Math.max(0, L.dehum).toFixed(0), 'kg/h', 'w') +
      tile('再熱負荷', L.heat.toFixed(1), 'kW', 'h') +
      tile('送風狀態', L.sup.t.toFixed(1) + '°/' + L.sup.rh.toFixed(0) + '%', '', 's');
    // 狀態點清單（浮貼圖表左上，可編輯）
    $('pc-ov-title').textContent = (PSY.season === 'summer' ? '夏季' : '冬季') + ' · 狀態點';
    $('pc-ptlist').innerHTML = L.pts.map((pt, i) => {
      const col = (TYPE[pt.type] || ['', '#9d5cf0'])[1], ed = i > 0, st = ed ? PSY.stages[i - 1] : null;
      const nm = ed ? `<input class="pc-ov-in pc-ov-name" value="${st.name}" oninput="psyName(${i - 1},this.value)">` : `<span class="pc-ov-nm">${pt.name}</span>`;
      const tt = ed ? `<input class="pc-ov-in pc-ov-n" type="number" step="0.5" value="${st.t}" oninput="psySet(${i - 1},'t',this.value)">` : `<span class="pc-ov-v">${pt.t.toFixed(1)}</span>`;
      const rr = ed ? `<input class="pc-ov-in pc-ov-n" type="number" step="1" value="${st.rh}" oninput="psySet(${i - 1},'rh',this.value)">` : `<span class="pc-ov-v">${pt.rh.toFixed(0)}</span>`;
      const ty = ed ? `<select class="pc-ov-in pc-ov-sel" onchange="psySet(${i - 1},'type',this.value)">${Object.keys(TYPE).filter(k => k !== 'mix').map(k => `<option value="${k}"${k === st.type ? ' selected' : ''}>${TYPE[k][0]}</option>`).join('')}</select>` : '';
      const dl = ed ? `<button class="pc-ov-del" onclick="psyDel(${i - 1})">✕</button>` : '';
      return `<div class="pc-ov-row"><span class="pc-dot" style="background:${col}">${i + 1}</span>${nm}<span class="pc-ov-dbrh">${tt}<small>℃</small>${rr}<small>%</small></span>${ty}${dl}</div>`;
    }).join('');
    // 圖例
    $('pc-legend').innerHTML = ['cool', 'wash', 'fan', 'heat'].map(k => `<span class="pc-lg"><i style="background:${TYPE[k][1]}"></i>${TYPE[k][0]}</span>`).join('');
    // 可達成性
    const notes = [];
    for (let i = 1; i < L.pts.length; i++) {
      if (L.pts[i].rh > 100.5) notes.push({ hard: 1, t: `${L.pts[i].name} 過飽和` });
      else if (L.pts[i].rh > 99) notes.push({ hard: 0, t: `${L.pts[i].name} 接近飽和` });
      if (L.pts[i].type === 'cool' && L.pts[i].t > L.pts[i - 1].t + 0.05) notes.push({ hard: 1, t: `${L.pts[i].name} 冷卻段升溫` });
    }
    const hard = notes.filter(n => n.hard).length;
    const fe = $('pc-feas');
    fe.className = 'pc-feas ' + (hard ? 'bad' : 'ok');
    fe.textContent = (hard ? '✕ 需檢討' : '✓ 可達成') + (notes.length ? ` · ${notes.length} 項注意` : '');
    fe.title = notes.map(n => n.t).join('；') || '流程合理';
    // 讀數
    const p = P(), oa = PSY.oa[PSY.season], so = state(oa.t, oa.rh, p);
    $('pc-oa-info').innerHTML = `WB ${so.wb.toFixed(1)}℃ · DP ${so.dp.toFixed(1)}℃ · W ${(so.W * 1000).toFixed(2)} g/kg · h ${so.h.toFixed(1)} kJ/kg`;
    const ss = state(L.sup.t, L.sup.rh, p);
    $('pc-sup-info').innerHTML = `W ${(ss.W * 1000).toFixed(2)} g/kg · h ${ss.h.toFixed(1)} kJ/kg · WB ${ss.wb.toFixed(1)}℃`;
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
  window.psyShow = (k, v) => { PSY.show[k] = v; render(); };
  // 送風目標 → 編輯最後一段（再熱/送風點）
  window.psySup = (f, v) => { const st = PSY.stages[PSY.stages.length - 1]; if (st) { st[f] = parseFloat(v) || 0; render(); } };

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
  function init() {
    if (!$('pc-svg-wrap')) return;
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
    bind('pc-sup-t', e => psySup('t', e.target.value));
    bind('pc-sup-rh', e => psySup('rh', e.target.value));
    render();
  }
  window.psyRender = render;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
