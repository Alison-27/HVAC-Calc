/* ════════════════════════════════════════════════════════════
   系統壓損計算書 — 沿最不利環路逐段計算 ΔP（風系統 / 水系統）
   Darcy-Weisbach + Swamee-Jain(Colebrook) + 局部損失 K + 設備定額
   ════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const FLUID = {
    air:   { rho: 1.204, nu: 1.5e-5, flowDiv: 3600,  flowUnit: 'CMH',  name: 'AIR SYSTEM',   rhoLbl: '空氣密度 ρ = 1.204 kg/m³' },
    water: { rho: 998,   nu: 1.0e-6, flowDiv: 3600,  flowUnit: 'm³/h', name: 'WATER SYSTEM', rhoLbl: '水密度 ρ = 998 kg/m³ (20℃)' },
  };
  // 材質 → 絕對粗糙度 ε (mm)
  const MAT = {
    air:   [['鍍鋅鋼管 (Galvanized)', 0.15], ['不鏽鋼 (SS)', 0.05], ['玻纖風管 (Fiberglass)', 0.09], ['PVC 風管', 0.03], ['軟管 (Flexible)', 3.0]],
    water: [['鋼管 (Steel)', 0.045], ['銅管 (Copper)', 0.0015], ['PVC / PE', 0.0015], ['鑄鐵 (Cast Iron)', 0.26], ['不鏽鋼 (SS)', 0.015]],
  };
  // 零件 → 局部阻力係數 K
  const FIT = {
    air:   [['90° 彎頭 R/D=1.5', 0.3], ['90° 彎頭 (蝦節)', 0.6], ['90° 直角彎 (無導流片)', 1.3], ['45° 彎頭', 0.2], ['三通-分流', 1.0], ['三通-直通', 0.3], ['漸縮 (Reducer)', 0.1], ['漸擴 (Expansion)', 0.3], ['風門 (全開)', 0.2], ['入口 (Entry)', 0.5], ['出口 / 排風口', 1.0]],
    water: [['90° 彎頭', 0.75], ['45° 彎頭', 0.4], ['三通-分流', 1.0], ['三通-直通', 0.6], ['閘閥 (全開)', 0.15], ['球閥 (全開)', 6.0], ['蝶閥 (全開)', 0.8], ['止回閥', 2.0], ['Y 型過濾器', 2.5], ['漸縮', 0.3], ['漸擴', 0.5]],
  };
  // 設備 → 定額壓損 ΔP (Pa)
  const EQUIP = {
    air:   [['冷卻盤管 (6排)', 150], ['加熱盤管 (2排)', 50], ['初級濾網 G4', 60], ['中級濾網 F7', 120], ['HEPA H13', 250], ['消音器 (Silencer)', 60], ['全熱交換器 (ERV)', 150], ['VAV 風量閥', 75], ['風罩 / 百葉', 30]],
    water: [['冰水盤管', 40000], ['板式熱交換器', 50000], ['冷凝器', 70000], ['控制閥 (2-way)', 30000], ['平衡閥', 20000], ['流量計', 15000], ['Y 型過濾器', 25000]],
  };

  let _seq = 0;
  const uid = () => 'r' + (++_seq);
  const PL = { sys: 'air', sf: 1.1, rows: [] };
  window.PL = PL;
  const $ = id => document.getElementById(id);

  // ── 計算 ──
  function calcDuct(r) {
    const f = FLUID[PL.sys], Q = (r.flow || 0) / f.flowDiv;
    let A, Dh;
    if (r.shape === 'rect') { const w = (r.w || 0) / 1000, h = (r.h || 0) / 1000; A = w * h; Dh = (w + h) > 0 ? 2 * w * h / (w + h) : 0; }
    else { const D = (r.d || 0) / 1000; A = Math.PI * D * D / 4; Dh = D; }
    if (A <= 0 || Dh <= 0) return { v: 0, dp: 0 };
    const v = Q / A, Re = v * Dh / f.nu, eps = (r.eps || 0) / 1000;
    let fr;
    if (Re < 2300) fr = Re > 0 ? 64 / Re : 0;
    else fr = 0.25 / Math.pow(Math.log10(eps / (3.7 * Dh) + 5.74 / Math.pow(Re, 0.9)), 2);
    const dp = fr * ((r.len || 0) / Dh) * (f.rho * v * v / 2);
    return { v, dp };
  }
  function calcFit(r) {
    const f = FLUID[PL.sys], Q = (r.flow || 0) / f.flowDiv, D = (r.d || 0) / 1000, A = Math.PI * D * D / 4;
    if (A <= 0) return { v: 0, dp: 0 };
    const v = Q / A, dp = (r.k || 0) * (f.rho * v * v / 2) * (r.qty || 1);
    return { v, dp };
  }
  const calcRow = r => r.kind === 'duct' ? calcDuct(r) : r.kind === 'fitting' ? calcFit(r) : { v: 0, dp: r.dp || 0 };

  // ── 操作 ──
  window.plSetSys = (s) => {
    if (PL.sys === s) return;
    PL.sys = s;
    document.querySelectorAll('.pl-sys').forEach(b => b.classList.toggle('on', b.dataset.sys === s));
    const f = FLUID[s];
    $('pl-sys-lbl').textContent = f.name;
    $('pl-rho-lbl').textContent = f.rhoLbl;
    // 材質 / 零件 / 設備 依系統重設預設
    PL.rows.forEach(r => {
      if (r.kind === 'duct') r.eps = MAT[s][0][1];
      if (r.kind === 'fitting') { r.name = FIT[s][0][0]; r.k = FIT[s][0][1]; }
      if (r.kind === 'equip') { r.name = EQUIP[s][0][0]; r.dp = EQUIP[s][0][1]; }
    });
    plRender();
  };
  window.plSetSF = (v) => { PL.sf = parseFloat(v) || 1; plDash(); };
  window.plAdd = (kind) => {
    const f = PL.sys;
    if (kind === 'duct') PL.rows.push({ id: uid(), kind, shape: 'round', d: 300, w: 400, h: 300, len: 5, flow: 1200, eps: MAT[f][0][1] });
    else if (kind === 'fitting') PL.rows.push({ id: uid(), kind, name: FIT[f][0][0], k: FIT[f][0][1], d: 300, flow: 1200, qty: 1 });
    else PL.rows.push({ id: uid(), kind, name: EQUIP[f][0][0], dp: EQUIP[f][0][1] });
    plRender();
  };
  window.plDel = (id) => { PL.rows = PL.rows.filter(r => r.id !== id); plRender(); };
  window.plSet = (id, field, val) => { const r = PL.rows.find(x => x.id === id); if (!r) return; r[field] = parseFloat(val); if (isNaN(r[field])) r[field] = 0; plUpdate(); };
  window.plShape = (id, s) => { const r = PL.rows.find(x => x.id === id); if (r) { r.shape = s; plRender(); } };
  window.plMat = (id, eps) => { const r = PL.rows.find(x => x.id === id); if (r) { r.eps = parseFloat(eps); plRender(); } };
  window.plFitSel = (id, k, name) => { const r = PL.rows.find(x => x.id === id); if (r) { r.k = parseFloat(k); r.name = name; plRender(); } };
  window.plEqSel = (id, dp, name) => { const r = PL.rows.find(x => x.id === id); if (r) { r.dp = parseFloat(dp); r.name = name; plRender(); } };

  // ── 渲染 ──
  const PA = v => (PL.sys === 'water' ? (v / 1000).toFixed(2) + ' kPa' : v.toFixed(3) + ' Pa');
  function rowHTML(r, n) {
    const res = calcRow(r);
    const f = FLUID[PL.sys];
    const vcell = r.kind === 'equip' ? '—' : `<span class="pl-v">V:${res.v.toFixed(2)}</span><small> m/s</small>`;
    const dpcell = `<span id="pl-dp-${r.id}" class="pl-dp">${PA(res.dp)}</span>`;
    if (r.kind === 'duct') {
      const geo = r.shape === 'rect'
        ? `<select class="pl-in pl-sel" onchange="plShape('${r.id}',this.value)"><option value="round">圓形</option><option value="rect" selected>矩形</option></select>
           <input class="pl-in pl-num" type="number" value="${r.w}" oninput="plSet('${r.id}','w',this.value)" title="寬 W"> ×
           <input class="pl-in pl-num" type="number" value="${r.h}" oninput="plSet('${r.id}','h',this.value)" title="高 H"> mm`
        : `<select class="pl-in pl-sel" onchange="plShape('${r.id}',this.value)"><option value="round" selected>圓形</option><option value="rect">矩形</option></select>
           <input class="pl-in pl-num" type="number" value="${r.d}" oninput="plSet('${r.id}','d',this.value)" title="直徑 Ø"> mm Ø`;
      const matOpts = MAT[PL.sys].map(([nm, e]) => `<option value="${e}"${Math.abs(e - r.eps) < 1e-9 ? ' selected' : ''}>${nm}</option>`).join('');
      return `<tr class="pl-row pl-r-duct">
        <td class="pl-id">D-${n}</td>
        <td class="pl-geo">${geo}</td>
        <td><input class="pl-in pl-num" type="number" value="${r.len}" step="0.5" oninput="plSet('${r.id}','len',this.value)"></td>
        <td><input class="pl-in pl-num" type="number" value="${r.flow}" step="50" oninput="plSet('${r.id}','flow',this.value)"></td>
        <td class="pl-mat"><select class="pl-in pl-sel" onchange="plMat('${r.id}',this.value)">${matOpts}</select><span class="pl-eps">ε=${r.eps} mm</span></td>
        <td>${vcell}</td><td>${dpcell}</td>
        <td><button class="pl-del" onclick="plDel('${r.id}')">✕</button></td></tr>`;
    }
    if (r.kind === 'fitting') {
      const fitOpts = FIT[PL.sys].map(([nm, k]) => `<option value="${k}|${nm}"${nm === r.name ? ' selected' : ''}>${nm}</option>`).join('');
      return `<tr class="pl-row pl-r-fit">
        <td class="pl-id pl-id-f">F-${n}</td>
        <td class="pl-geo"><select class="pl-in pl-sel pl-sel-wide" onchange="var v=this.value.split('|');plFitSel('${r.id}',v[0],v[1])">${fitOpts}</select>
            <input class="pl-in pl-num" type="number" value="${r.d}" oninput="plSet('${r.id}','d',this.value)" title="管徑 Ø"> mm Ø</td>
        <td><input class="pl-in pl-num" type="number" value="${r.qty}" step="1" min="1" oninput="plSet('${r.id}','qty',this.value)" title="數量"></td>
        <td><input class="pl-in pl-num" type="number" value="${r.flow}" step="50" oninput="plSet('${r.id}','flow',this.value)"></td>
        <td class="pl-mat"><span class="pl-kwrap">K=<input class="pl-in pl-num pl-k" type="number" value="${r.k}" step="0.05" oninput="plSet('${r.id}','k',this.value)"></span></td>
        <td>${vcell}</td><td>${dpcell}</td>
        <td><button class="pl-del" onclick="plDel('${r.id}')">✕</button></td></tr>`;
    }
    // equip
    const eqOpts = EQUIP[PL.sys].map(([nm, dp]) => `<option value="${dp}|${nm}"${nm === r.name ? ' selected' : ''}>${nm}</option>`).join('');
    return `<tr class="pl-row pl-r-eq">
      <td class="pl-id pl-id-e">E-${n}</td>
      <td class="pl-geo" colspan="3"><select class="pl-in pl-sel pl-sel-wide" onchange="var v=this.value.split('|');plEqSel('${r.id}',v[0],v[1])">${eqOpts}</select></td>
      <td class="pl-mat"><span class="pl-kwrap">ΔP=<input class="pl-in pl-num pl-k" type="number" value="${r.dp}" step="5" oninput="plSet('${r.id}','dp',this.value)"> Pa</span></td>
      <td>—</td><td>${dpcell}</td>
      <td><button class="pl-del" onclick="plDel('${r.id}')">✕</button></td></tr>`;
  }
  function plRender() {
    const t = $('pl-table'); if (!t) return;
    const head = `<thead><tr><th>編號</th><th>類型 / 幾何</th><th>長度 / 數量</th><th>流量 (${FLUID[PL.sys].flowUnit})</th><th>阻力係數</th><th>流速</th><th>ΔP</th><th></th></tr></thead>`;
    let dN = 0, fN = 0, eN = 0;
    const body = PL.rows.map(r => rowHTML(r, r.kind === 'duct' ? ++dN : r.kind === 'fitting' ? ++fN : ++eN)).join('')
      || `<tr><td colspan="8" class="pl-empty">尚無元件，請由上方「新增管段 / 零件選用 / 設備壓損」加入最不利環路。</td></tr>`;
    t.innerHTML = head + '<tbody>' + body + '</tbody>';
    plDash();
  }
  function plUpdate() {
    PL.rows.forEach(r => { const e = $('pl-dp-' + r.id); if (e) e.textContent = PA(calcRow(r).dp); });
    plDash();
  }
  function plDash() {
    let hf = 0, hm = 0, he = 0;
    PL.rows.forEach(r => { const d = calcRow(r).dp; if (r.kind === 'duct') hf += d; else if (r.kind === 'fitting') hm += d; else he += d; });
    const total = (hf + hm) * PL.sf + he;
    const unit = PL.sys === 'water' ? 'kPa' : 'Pa';
    const conv = PL.sys === 'water' ? 1000 : 1;
    const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
    set('pl-hf', (hf / conv).toFixed(3));
    set('pl-hm', (hm / conv).toFixed(3));
    set('pl-he', (he / conv).toFixed(2));
    $('pl-total').innerHTML = (total / conv).toFixed(PL.sys === 'water' ? 2 : 1) + ' <small>' + unit + '</small>';
    const mmaq = total / 9.80665;
    $('pl-total-sub').textContent = PL.sys === 'water' ? (total / 1000 / 9.80665 * 1000).toFixed(2) + ' mmAq' : mmaq.toFixed(1) + ' mmAq';
  }

  // ── 設計指南 ──
  window.plGuide = (open) => {
    const m = $('pl-modal'); if (!m) return;
    if (open) $('pl-modal-body').innerHTML = guideHTML();
    m.hidden = !open; document.body.style.overflow = open ? 'hidden' : '';
  };
  function guideHTML() {
    const mat = MAT[PL.sys].map(([n, e]) => `<tr><td>${n}</td><td class="mono">${e}</td></tr>`).join('');
    const fit = FIT[PL.sys].map(([n, k]) => `<tr><td>${n}</td><td class="mono">${k}</td></tr>`).join('');
    return `<button class="pl-modal-x" onclick="plGuide(false)">✕</button>
      <h3 class="pl-man-title">設計指南 (Design Guide)<small>${FLUID[PL.sys].name} · Darcy-Weisbach / ASHRAE</small></h3>
      <div class="pl-man-sec"><h4>① 計算流程</h4>
        <p>沿「最不利環路 (Index Loop)」逐段累加：直管摩擦 H<sub>F</sub> + 局部損失 H<sub>M</sub> + 設備定額 H<sub>E</sub>，再乘安全係數得系統外部靜壓。</p>
        <ul class="pl-man-f">
          <li>流速　v = Q / A</li>
          <li>雷諾數　Re = v·D<sub>h</sub> / ν</li>
          <li>摩擦係數　f = 0.25 / [log₁₀(ε/3.7D<sub>h</sub> + 5.74/Re⁰·⁹)]²（Swamee-Jain）</li>
          <li>直管壓損　ΔP = f·(L/D<sub>h</sub>)·(ρv²/2)</li>
          <li>局部壓損　ΔP = K·(ρv²/2)·N</li>
          <li>系統總壓損　= (H<sub>F</sub> + H<sub>M</sub>) × S.F. + H<sub>E</sub></li>
        </ul>
      </div>
      <div class="pl-man-grid">
        <div class="pl-man-box"><b>材質粗糙度 ε (mm)</b><table class="pl-man-table"><tbody>${mat}</tbody></table></div>
        <div class="pl-man-box"><b>常用零件 K 係數</b><table class="pl-man-table"><tbody>${fit}</tbody></table></div>
      </div>
      <div class="pl-man-sec"><h4>② 建議流速</h4>
        <p>${PL.sys === 'air'
          ? '低壓風管主管 6–9 m/s、分支 ≤ 5 m/s；高壓系統可達 12–15 m/s（須注意噪音）。安全係數一般取 1.1。'
          : '冰水主管 1.2–2.4 m/s、分支 ≤ 1.5 m/s；立管 ≤ 3 m/s。摩擦坡降建議 100–400 Pa/m。安全係數一般取 1.1。'}</p>
      </div>`;
  }

  // ── 匯出 ──
  window.plExportCSV = () => {
    const unit = PL.sys === 'water' ? 'kPa' : 'Pa', conv = PL.sys === 'water' ? 1000 : 1;
    let csv = `系統壓損計算書 (${FLUID[PL.sys].name})\n編號,類型,幾何/名稱,長度/數量,流量,阻力係數,流速(m/s),ΔP(${unit})\n`;
    let dN = 0, fN = 0, eN = 0;
    PL.rows.forEach(r => {
      const res = calcRow(r);
      if (r.kind === 'duct') csv += `D-${++dN},直管,${r.shape === 'rect' ? r.w + 'x' + r.h : 'Ø' + r.d},${r.len} m,${r.flow},ε=${r.eps},${res.v.toFixed(2)},${(res.dp / conv).toFixed(3)}\n`;
      else if (r.kind === 'fitting') csv += `F-${++fN},零件,${r.name},${r.qty},${r.flow},K=${r.k},${res.v.toFixed(2)},${(res.dp / conv).toFixed(3)}\n`;
      else csv += `E-${++eN},設備,${r.name},,,ΔP=${r.dp},,${(res.dp / conv).toFixed(3)}\n`;
    });
    let hf = 0, hm = 0, he = 0;
    PL.rows.forEach(r => { const d = calcRow(r).dp; if (r.kind === 'duct') hf += d; else if (r.kind === 'fitting') hm += d; else he += d; });
    const esp = ((hf + hm) * PL.sf + he) / conv;
    csv += `\n直管合計 H_F,${(hf / conv).toFixed(3)} ${unit}\n局部合計 H_M,${(hm / conv).toFixed(3)} ${unit}\n設備定額 H_E,${(he / conv).toFixed(2)} ${unit}\n安全係數,${PL.sf}\n系統總壓損 ESP,${esp.toFixed(2)} ${unit}\n`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = 'pressure-loss.csv'; a.click();
  };

  // ── 初始化 ──
  function seed() {
    PL.rows = [
      { id: uid(), kind: 'duct', shape: 'round', d: 300, w: 400, h: 300, len: 10, flow: 1200, eps: 0.15 },
      { id: uid(), kind: 'fitting', name: '90° 彎頭 R/D=1.5', k: 0.3, d: 300, flow: 1200, qty: 2 },
      { id: uid(), kind: 'equip', name: '冷卻盤管 (6排)', dp: 150 },
    ];
  }
  document.addEventListener('DOMContentLoaded', () => {
    if (!$('pl-table')) return;
    seed(); plRender();
    document.addEventListener('keydown', e => { if (e.key === 'Escape') plGuide(false); });
  });
})();
