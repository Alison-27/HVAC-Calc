/* ════════════════════════════════════════════════════════════
   空氣線圖 — 空調箱處理過程・盤管負荷・水路核算
   ASHRAE Fundamentals Ch.1 濕空氣性質；乾空氣質量守恆；
   處理段（加熱／冷卻／水洗／蒸汽加濕／送風機）依控制邏輯逐段求解；
   夏、冬兩工況同時核算；盤管排數（ε-NTU）、水量與管徑、全年 EPW 逐時能耗。
   ════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const LS_KEY = 'hvac.psychart.v3';
  const SN = { summer: '夏季', winter: '冬季' };
  const S1 = { summer: '夏', winter: '冬' };

  /* ───────── 濕空氣性質 ───────── */
  function pws(t) { // kPa，Hyland–Wexler（含冰面）
    const T = t + 273.15;
    const ln = t >= 0
      ? -5.8002206e3 / T + 1.3914993 - 4.8640239e-2 * T + 4.1764768e-5 * T * T - 1.4452093e-8 * T * T * T + 6.5459673 * Math.log(T)
      : -5.6745359e3 / T + 6.3925247 - 9.677843e-3 * T + 6.2215701e-7 * T * T + 2.0747825e-9 * T ** 3 - 9.484024e-13 * T ** 4 + 4.1635019 * Math.log(T);
    return Math.exp(ln) / 1000;
  }
  const Wpw = (pw, P) => 0.621945 * pw / (P - pw);
  const Ws = (t, P) => Wpw(pws(t), P);
  const Wrh = (t, rh, P) => Wpw(rh / 100 * pws(t), P);
  const hTW = (t, W) => 1.006 * t + W * (2501 + 1.86 * t);
  const tHW = (h, W) => (h - 2501 * W) / (1.006 + 1.86 * W);
  const vTW = (t, W, P) => 0.287042 * (t + 273.15) * (1 + 1.607858 * W) / P;
  const pwW = (W, P) => P * W / (0.621945 + W);
  const rhTW = (t, W, P) => 100 * pwW(W, P) / pws(t);
  const cpa = W => 1.006 + 1.86 * W;
  function dpW(W, P) {
    const pw = pwW(W, P); if (!(pw > 0)) return -99;
    let lo = -80, hi = 100;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (pws(m) > pw) hi = m; else lo = m; }
    return (lo + hi) / 2;
  }
  function Wwb(t, tw, P) { // 熱力濕球（ASHRAE 式 33/35）
    const ws = Ws(tw, P);
    return tw >= 0
      ? ((2501 - 2.326 * tw) * ws - 1.006 * (t - tw)) / (2501 + 1.86 * t - 4.186 * tw)
      : ((2830 - 0.24 * tw) * ws - 1.006 * (t - tw)) / (2830 + 1.86 * t - 2.1 * tw);
  }
  function wbTW(t, W, P) {
    let lo = -60, hi = t;
    for (let i = 0; i < 44; i++) { const m = (lo + hi) / 2; if (Wwb(t, m, P) > W) hi = m; else lo = m; }
    return (lo + hi) / 2;
  }
  const mk = (t, W, P) => ({ t, W, h: hTW(t, W), v: vTW(t, W, P) });
  const props = (s, P) => ({ ...s, rh: rhTW(s.t, s.W, P), wb: wbTW(s.t, s.W, P), dp: dpW(s.W, P) });

  /* ───────── 水性質／管徑 ───────── */
  const CPT = [[0, 4.217], [5, 4.202], [10, 4.192], [15, 4.186], [20, 4.182], [25, 4.180], [30, 4.178], [40, 4.179], [50, 4.181], [60, 4.185], [70, 4.190], [80, 4.197], [100, 4.216]];
  function cpW(T) {
    if (T <= CPT[0][0]) return CPT[0][1];
    for (let i = 1; i < CPT.length; i++) if (T <= CPT[i][0]) { const [a, ca] = CPT[i - 1], [b, cb] = CPT[i]; return ca + (cb - ca) * (T - a) / (b - a); }
    return CPT[CPT.length - 1][1];
  }
  const rhoW = T => 1000 * (1 - (T + 288.9414) / (508929.2 * (T + 68.12963)) * (T - 3.9863) ** 2);
  const muW = T => 2.414e-5 * Math.pow(10, 247.8 / (T + 133.15));
  const PIPES = [['15A', 15, 15.8], ['20A', 20, 20.9], ['25A', 25, 26.6], ['32A', 32, 35.1], ['40A', 40, 40.9], ['50A', 50, 52.5], ['65A', 65, 62.7], ['80A', 80, 77.9], ['100A', 100, 102.3], ['125A', 125, 128.2], ['150A', 150, 154.1], ['200A', 200, 202.7], ['250A', 250, 254.5], ['300A', 300, 303.2], ['350A', 350, 333.4], ['400A', 400, 381.0], ['450A', 450, 428.7], ['500A', 500, 477.8], ['600A', 600, 574.6]];
  function vLim() { const a = String(D.basis.vLimits).split('/').map(x => parseFloat(x)); return [a[0] || 1.2, a[1] || 2.4, a[2] || 3]; }
  function pipeSel(lpm, Tm) {
    if (!(lpm > 0)) return null;
    const rho = rhoW(Tm), mu = muW(Tm), Q = lpm / 60000, lim = vLim();
    let last = null;
    for (const [nm, dn, id] of PIPES) {
      const Dm = id / 1000, v = Q / (Math.PI * Dm * Dm / 4), Re = rho * v * Dm / mu;
      const f = Re < 2300 ? 64 / Re : 0.25 / Math.log10(0.046e-3 / (3.7 * Dm) + 5.74 / Re ** 0.9) ** 2;
      const dp = f / Dm * rho * v * v / 2;
      last = { nm, v, dp };
      const vl = dn <= 50 ? lim[0] : dn <= 250 ? lim[1] : lim[2];
      if (v <= vl && dp <= num(D.basis.maxPaPerM, 400)) return last;
    }
    return { ...last, over: true };
  }
  // Carrier 每排旁通因子（8–14 FPI、1.5–3.6 m/s 內插）
  function bf1(fpi, vel) {
    const a = (Math.min(14, Math.max(8, fpi)) - 8) / 6, b = (Math.min(3.56, Math.max(1.52, vel)) - 1.52) / 2.04;
    const lo = 0.648 + (0.469 - 0.648) * a, hi = 0.742 + (0.616 - 0.742) * a;
    return lo + (hi - lo) * b;
  }
  function ntuCF(eps, Cr) { // 逆流 ε-NTU 反求
    if (!(eps > 0)) return 0;
    if (eps >= 1) return Infinity;
    if (Math.abs(1 - Cr) < 1e-6) return eps / (1 - eps);
    const x = (eps - 1) / (eps * Cr - 1);
    return x > 0 ? Math.log(x) / (Cr - 1) : Infinity;
  }
  const rowsOf = (ntuAir, fpi, vel) => isFinite(ntuAir) && ntuAir > 0 ? Math.max(1, Math.ceil(ntuAir / (-Math.log(bf1(fpi, vel)) * num(D.basis.coilPhi, 0.75)) - 1e-9)) : null;

  /* ───────── 格式 ───────── */
  const num = (x, d) => { const v = parseFloat(x); return isFinite(v) ? v : d; };
  const fx = (x, d = 1) => isFinite(x) ? Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
  const sg = (x, d = 1) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(d);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const uid = () => 's' + Math.random().toString(36).slice(2, 8);

  /* ───────── 類型／範本 ───────── */
  const TY = {
    HEAT: { n: '加熱盤管', c: '#d9534f' }, COOL: { n: '冷卻盤管', c: '#3a7bd0' }, WASH: { n: '水洗／噴淋', c: '#17a2b8' },
    STEAM: { n: '蒸汽加濕', c: '#9b6bd8' }, FAN: { n: '送風機', c: '#e08a3c' }
  };
  const MIXC = '#c9a227';
  const NEW = {
    HEAT: () => ({ type: 'HEAT', name: '加熱盤管', on: { summer: true, winter: true }, src: 'HW', ctrl: 'DB', db: 23, fpi: 10 }),
    COOL: () => ({ type: 'COOL', name: '冷卻盤管', on: { summer: true, winter: true }, circuit: 'CHW_L', ctrl: 'DP', db: 13, rh: 95, fpi: 12 }),
    WASH: () => ({ type: 'WASH', name: '水洗段', on: { summer: true, winter: true }, wmode: 'RECIRC', eff: 85, lg: 1, banks: 2 }),
    STEAM: () => ({ type: 'STEAM', name: '蒸汽加濕器', on: { summer: false, winter: true }, sctrl: 'SUPPLY', rh: 45 }),
    FAN: () => ({ type: 'FAN', name: '送風機', on: { summer: true, winter: true }, dp: 1000, effFan: 70, effMotor: 93, motorIn: true })
  };
  const seasonsOf = (sw, ww, swr, wwr) => ({
    summer: { oa: { db: 35, mode: 'rh', rh: 75, wb: 31 }, ra: { db: 26, rh: 50 }, load: { qs: swr || '', ql: wwr || '' } },
    winter: { oa: { db: sw, mode: 'rh', rh: ww, wb: 4 }, ra: { db: 22, rh: 45 }, load: { qs: '', ql: '' } }
  });
  const TPL = {
    mau: {
      label: '半導體廠 MAU（全外氣）', sub: '預熱／預冷／水洗／除濕／風機／再熱',
      d: {
        system: 'MAU', airflow: 35000, coilW: 2400, coilH: 1600, oaPct: 30, seasons: seasonsOf(8, 60),
        target: { db: 23, dbTol: 1, rh: 50, rhTol: 5, checkRh: true },
        stages: [
          { type: 'HEAT', name: '預熱盤管', on: { summer: false, winter: true }, src: 'HW', ctrl: 'HUM', db: 30, fpi: 10 },
          { type: 'COOL', name: '預冷盤管', on: { summer: true, winter: false }, circuit: 'CHW_M', ctrl: 'DB', db: 25, rh: 95, fpi: 12 },
          { type: 'WASH', name: '水洗段', on: { summer: true, winter: true }, wmode: 'RECIRC', eff: 85, lg: 1, banks: 2 },
          { type: 'COOL', name: '除濕盤管', on: { summer: true, winter: true }, circuit: 'CHW_L', ctrl: 'DP', db: 13, rh: 95, fpi: 12 },
          { type: 'FAN', name: '送風機', on: { summer: true, winter: true }, dp: 1500, effFan: 70, effMotor: 93, motorIn: true },
          { type: 'HEAT', name: '再熱盤管', on: { summer: true, winter: true }, src: 'HW', ctrl: 'DB', db: 23, fpi: 10 }
        ]
      }
    },
    ahu: {
      label: '一般 AHU（回風混合）', sub: '混風／冷卻除濕／風機／再熱＋室內負荷核對',
      d: {
        system: 'AHU', airflow: 35000, coilW: 2600, coilH: 1600, oaPct: 20, seasons: seasonsOf(8, 60, 115, 25),
        target: { db: 15, dbTol: 1.5, rh: 85, rhTol: 10, checkRh: false },
        stages: [
          { type: 'COOL', name: '冷卻盤管', on: { summer: true, winter: true }, circuit: 'CHW_L', ctrl: 'DB', db: 14, rh: 95, fpi: 12 },
          { type: 'FAN', name: '送風機', on: { summer: true, winter: true }, dp: 800, effFan: 70, effMotor: 93, motorIn: true },
          { type: 'HEAT', name: '再熱盤管', on: { summer: true, winter: true }, src: 'HW', ctrl: 'DB', db: 14, fpi: 10 }
        ]
      }
    },
    oah: {
      label: '外氣處理機（冷卻＋蒸汽加濕）', sub: '預熱／冷卻除濕／蒸汽加濕／風機／再熱',
      d: {
        system: 'MAU', airflow: 20000, coilW: 2000, coilH: 1400, oaPct: 30, seasons: seasonsOf(5, 50),
        target: { db: 22, dbTol: 1, rh: 45, rhTol: 5, checkRh: true },
        stages: [
          { type: 'HEAT', name: '預熱盤管', on: { summer: true, winter: true }, src: 'HW', ctrl: 'DB', db: 12, fpi: 10 },
          { type: 'COOL', name: '冷卻除濕盤管', on: { summer: true, winter: true }, circuit: 'CHW_L', ctrl: 'DP', db: 11.5, rh: 95, fpi: 12 },
          { type: 'STEAM', name: '蒸汽加濕器', on: { summer: true, winter: true }, sctrl: 'SUPPLY', rh: 45 },
          { type: 'FAN', name: '送風機', on: { summer: true, winter: true }, dp: 1000, effFan: 70, effMotor: 93, motorIn: true },
          { type: 'HEAT', name: '再熱盤管', on: { summer: true, winter: true }, src: 'HW', ctrl: 'DB', db: 22, fpi: 10 }
        ]
      }
    }
  };
  const BASE = () => ({
    project: { name: '', sub: '' }, flowBasis: 'fan', pressureMode: 'alt', altitude: 0, pressure: 101.325,
    water: {
      CHW_L: { name: '低溫冰水 CHW-L', tin: 7, tout: 12.5 }, CHW_M: { name: '中溫冰水 CHW-M', tin: 12, tout: 18 },
      HW: { name: '熱水 HW', tin: 60, tout: 50 }, WW: { name: '噴淋水 WW', tin: 25, tout: 25 }
    },
    basis: { faceVelWet: 2.5, faceVelMax: 3.5, rhLeaveMax: 95, adpApproach: 1.5, maxPaPerM: 400, vLimits: '1.2 / 2.4 / 3', coilPhi: 0.75 },
    annual: { changeover: 18, copL: 5, copM: 6, copHW: 3, steamEff: 1, price: 4 }
  });
  function fromTpl(k, keep) {
    const t = JSON.parse(JSON.stringify(TPL[k].d));
    t.stages.forEach(s => { s.id = uid(); });
    return Object.assign(keep || BASE(), t);
  }

  let D;
  try { D = JSON.parse(localStorage.getItem(LS_KEY)); } catch (e) { D = null; }
  if (!D || !Array.isArray(D.stages)) D = fromTpl('mau');
  const UI = { season: 'summer', tab: 'process', collapsed: false, show: { h: true, wb: false, v: false, adp: true, other: false } };
  let R = null, EPW = null, ANN = null;

  /* ───────── 基本量 ───────── */
  const patm = () => D.pressureMode === 'kpa' ? num(D.pressure, 101.325) : 101.325 * Math.pow(1 - 2.25577e-5 * num(D.altitude, 0), 5.2559);
  const faceA = () => num(D.coilW, 0) * num(D.coilH, 0) / 1e6;
  const areaOf = s => num(s.area, 0) > 0 ? num(s.area, 0) : faceA();
  function oaState(season, P) {
    const o = D.seasons[season].oa, t = num(o.db, 0);
    const W = o.mode === 'wb' ? Math.max(0, Wwb(t, Math.min(num(o.wb, t), t), P)) : Wrh(t, Math.min(100, num(o.rh, 50)), P);
    return mk(t, W, P);
  }
  const raState = (season, P) => { const r = D.seasons[season].ra; return mk(num(r.db, 24), Wrh(num(r.db, 24), num(r.rh, 50), P), P); };
  const targetW = P => Wrh(num(D.target.db, 23), num(D.target.rh, 50), P);

  /* ───────── 處理段求解 ───────── */
  const off = msg => ({ active: false, msg, warns: [], errs: [], notes: [] });
  function faceChk(r, vel, lim, txt) { if (vel > lim) r.warns.push({ t: txt, d: `${vel.toFixed(2)} > ${lim} m/s` }); }

  function sCOOL(s, a, m, P) {
    const r = { warns: [], errs: [], notes: [] };
    let o;
    const db = num(s.db, 13);
    if (s.ctrl === 'DP') {
      const Wt = Wrh(db, num(s.rh, 95), P);
      if (a.W <= Wt + 1e-7) return off(`入口含濕量 ${(a.W * 1000).toFixed(2)} g/kg 已低於露點設定 ${(Wt * 1000).toFixed(2)} g/kg`);
      o = mk(Math.min(db, a.t), Wt, P);
    } else if (s.ctrl === 'STATE') {
      o = mk(db, Wrh(db, num(s.rh, 95), P), P);
      if (o.h >= a.h - 1e-6) return off(`入口焓 ${a.h.toFixed(1)} 已低於設定出口狀態`);
    } else {
      if (a.t <= db + 1e-6) return off(`入口 ${a.t.toFixed(1)} °C 已低於設定 ${db} °C`);
      o = mk(db, Math.min(a.W, Wrh(db, num(D.basis.rhLeaveMax, 95), P)), P);
    }
    const dW = a.W - o.W, wet = dW > 1e-6;
    const Q = m * ((a.h - o.h) - dW * 4.186 * o.t);
    const Qs = m * cpa(o.W) * (a.t - o.t), Ql = Q - Qs;
    // ADP：入口→出口直線延長與飽和線交點
    let adp = null, bf = null, cross = false;
    if (wet) {
      const at = k => [a.t + k * (o.t - a.t), a.W + k * (o.W - a.W)];
      for (let k = 0.05; k < 0.96; k += 0.05) { const [T, W] = at(k); if (W > Ws(T, P)) { cross = true; break; } }
      if (!cross) {
        let k0 = 1, k1 = null;
        for (let k = 1; k < 80; k += 0.05) { const [T, W] = at(k); if (T < -30) break; if (W >= Ws(T, P)) { k1 = k; break; } k0 = k; }
        if (k1 != null) {
          for (let i = 0; i < 40; i++) { const km = (k0 + k1) / 2, [T, W] = at(km); if (W >= Ws(T, P)) k1 = km; else k0 = km; }
          adp = at(k1)[0]; bf = (o.t - adp) / (a.t - adp);
        }
      }
    }
    const wc = D.water[s.circuit] || D.water.CHW_L, tin = num(wc.tin, 7), tout = num(wc.tout, 12), Tm = (tin + tout) / 2;
    const mw = Q / (cpW(Tm) * Math.max(0.1, tout - tin)), lpm = mw / rhoW(Tm) * 60000;
    const area = areaOf(s), vel = m * a.v / area;
    let ntu, pinch;
    if (wet) {
      const hs = T => hTW(T, Ws(T, P)), cs = (hs(tout) - hs(tin)) / Math.max(0.1, tout - tin);
      const Ca = m, Cw = mw * cpW(Tm) / cs, Cmin = Math.min(Ca, Cw), Cmax = Math.max(Ca, Cw);
      pinch = o.h < hs(tin) || a.h < hs(tout);
      ntu = ntuCF(m * (a.h - o.h) / (Cmin * (a.h - hs(tin))), Cmin / Cmax) * Cmin / Ca;
    } else {
      const Ca = m * cpa(a.W), Cw = mw * cpW(Tm), Cmin = Math.min(Ca, Cw), Cmax = Math.max(Ca, Cw);
      pinch = o.t < tin || a.t < tout;
      ntu = ntuCF(Q / (Cmin * (a.t - tin)), Cmin / Cmax) * Cmin / Ca;
    }
    if (pinch) { r.errs.push(wet ? '水溫條件不足：出口空氣焓低於供水溫飽和焓（熱交換夾點）' : '水溫條件不足：出口空氣溫度低於冰水供水溫度'); ntu = Infinity; }
    if (adp != null && adp - tin < num(D.basis.adpApproach, 1.5)) r.warns.push({ t: 'ADP 與冰水供水逼近不足', d: `ADP ${adp.toFixed(1)} − 供水 ${tin} = ${(adp - tin).toFixed(1)} K < ${D.basis.adpApproach} K` });
    const lim = wet ? num(D.basis.faceVelWet, 2.5) : num(D.basis.faceVelMax, 3.5);
    faceChk(r, vel, lim, wet ? '濕盤管迎風風速過高，易帶水' : '乾盤管迎風風速過高');
    if (cross) r.notes.push('入口→出口直線穿越飽和區：ADP／旁通因子不適用，排數改以濕盤管 NTU 估算');
    Object.assign(r, {
      active: true, outS: o,
      res: { Q, Qs, Ql, shr: Q > 0 ? Qs / Q : 1, dh: m * dW * 3600, adp, bf, cross, wet, dpOut: dpW(o.W, P), ntu, rows: pinch ? null : rowsOf(ntu, num(s.fpi, 12), vel), fpi: num(s.fpi, 12), vel, lim, area, wc, tin, tout, lpm, pipe: pipeSel(lpm, Tm) }
    });
    return r;
  }

  function sHEAT(s, a, m, P, cx) {
    const r = { warns: [], errs: [], notes: [] };
    let tset = num(s.db, 23);
    if (s.ctrl === 'HUM' && !cx.noHum) {
      const wi = findWash(cx);
      if (wi >= 0) {
        const Wt = targetW(P), outW = T => simTo(cx, mk(T, a.W, P), wi).W;
        const w0 = outW(a.t);
        if (w0 >= Wt) return off(`外氣含濕量足夠（不預熱時水洗出口 ${(w0 * 1000).toFixed(2)} ≥ 目標 ${(Wt * 1000).toFixed(2)} g/kg），預熱停機`);
        if (outW(tset) < Wt) r.warns.push({ t: '預熱已達上限，水洗出口仍低於送風目標含濕量', d: `上限 ${tset} °C` });
        else {
          let lo = a.t, hi = tset;
          for (let i = 0; i < 36; i++) { const md = (lo + hi) / 2; if (outW(md) >= Wt) hi = md; else lo = md; }
          tset = hi;
        }
        r.notes.push(`加濕需求重設：預熱至 ${tset.toFixed(1)} °C（上限 ${s.db} °C），水洗出口達 ${(outW(tset) * 1000).toFixed(2)} g/kg`);
      }
    }
    if (a.t >= tset - 1e-6) return off(`入口 ${a.t.toFixed(1)} °C 已達設定 ${+tset.toFixed(1)} °C`);
    const o = mk(tset, a.W, P), Q = m * (o.h - a.h);
    const area = areaOf(s), vel = m * a.v / area, lim = num(D.basis.faceVelMax, 3.5);
    const res = { Q, vel, lim, area, elec: s.src === 'ELEC', fpi: num(s.fpi, 10) };
    if (s.src !== 'ELEC') {
      const wc = D.water.HW, tin = num(wc.tin, 60), tout = num(wc.tout, 50), Tm = (tin + tout) / 2;
      const mw = Q / (cpW(Tm) * Math.max(0.1, tin - tout)), lpm = mw / rhoW(Tm) * 60000;
      const Ca = m * cpa(a.W), Cw = mw * cpW(Tm), Cmin = Math.min(Ca, Cw), Cmax = Math.max(Ca, Cw);
      const bad = !(tin > o.t && tout > a.t);
      if (bad) r.errs.push(`熱水溫度不足（供水 ${tin} 需高於出風 ${o.t.toFixed(1)}、回水 ${tout} 需高於入風 ${a.t.toFixed(1)} °C）`);
      const ntu = bad ? Infinity : ntuCF(Q / (Cmin * (tin - a.t)), Cmin / Cmax) * Cmin / Ca;
      Object.assign(res, { wc, tin, tout, lpm, pipe: pipeSel(lpm, Tm), ntu, rows: bad ? null : rowsOf(ntu, res.fpi, vel) });
    }
    faceChk(r, vel, lim, '乾盤管迎風風速過高');
    return Object.assign(r, { active: true, outS: o, res });
  }

  function sWASH(s, a, m, P) {
    const r = { warns: [], errs: [], notes: [] };
    const rec = s.wmode !== 'TEMP', tw = rec ? wbTW(a.t, a.W, P) : num(D.water.WW.tin, 25);
    const e = Math.min(100, Math.max(0, num(s.eff, 85))) / 100;
    const T = a.t + e * (tw - a.t);
    const W = Math.min(a.W + e * (Ws(tw, P) - a.W), Ws(T, P));
    const o = mk(T, W, P), lg = num(s.lg, 1), banks = +s.banks || 2;
    const area = areaOf(s), vel = m * a.v / area, lim = num(D.basis.faceVelWet, 2.5);
    faceChk(r, vel, lim, '水洗段風速過高，易帶水（需擋水板）');
    const eff = num(s.eff, 85);
    if (banks === 1 && (eff < 65 || eff > 80)) r.warns.push({ t: '飽和效率不在單排常見範圍', d: `${eff}%（單排 65–80%）` });
    if (banks === 2 && (eff < 85 || eff > 95)) r.warns.push({ t: '飽和效率不在雙排常見範圍', d: `${eff}%（雙排 85–95%）` });
    const lgMin = banks === 1 ? 0.3 : 0.6;
    if (lg < lgMin) r.warns.push({ t: '水氣比 L/G 偏低', d: `${lg} < ${lgMin}` });
    r.notes.push(rec ? `循環水絕熱加濕，水溫≈入口濕球 ${tw.toFixed(1)} °C` : `指定噴淋水溫 ${tw} °C${tw < dpW(a.W, P) ? '（低於入口露點：冷卻除濕）' : ''}`);
    return Object.assign(r, { active: true, outS: o, res: { hum: m * (W - a.W) * 3600, tw, rec, circ: lg * m / rhoW(tw) * 60000, lg, dH: m * (o.h - a.h), vel, lim, area } });
  }

  function sSTEAM(s, a, m, P) {
    const r = { warns: [], errs: [], notes: [] };
    let Wt;
    if (s.sctrl === 'LOCAL') {
      Wt = Wrh(a.t, num(s.rh, 45), P);
      for (let i = 0; i < 6; i++) Wt = Wrh(tHW(a.h + (Wt - a.W) * 2676, Wt), num(s.rh, 45), P);
    } else Wt = targetW(P);
    if (a.W >= Wt - 1e-7) return off(s.sctrl === 'LOCAL' ? `入口 RH 已達設定 ${s.rh}%` : `入口含濕量 ${(a.W * 1000).toFixed(2)} g/kg 已達送風目標 ${(Wt * 1000).toFixed(2)} g/kg`);
    const h2 = a.h + (Wt - a.W) * 2676, o = mk(tHW(h2, Wt), Wt, P);
    if (Wt > Ws(o.t, P) * 1.0001) r.errs.push('加濕後過飽和（超過 100% RH）');
    return Object.assign(r, { active: true, outS: o, res: { kg: m * (Wt - a.W) * 3600, Q: m * (Wt - a.W) * (2676 - 62.9), Wt, local: s.sctrl === 'LOCAL' } });
  }

  function sFAN(s, a, m, P) {
    const Vs = m * a.v, shaft = Vs * num(s.dp, 1000) / (num(s.effFan, 70) / 100) / 1000;
    const elec = shaft / (num(s.effMotor, 93) / 100), q = s.motorIn ? elec : shaft;
    return { active: true, warns: [], errs: [], notes: [], outS: mk(a.t + q / (m * cpa(a.W)), a.W, P), res: { q, shaft, elec, cmh: Vs * 3600, dp: num(s.dp, 1000), motorIn: !!s.motorIn } };
  }
  const SOLVE = { COOL: sCOOL, HEAT: sHEAT, WASH: sWASH, STEAM: sSTEAM, FAN: sFAN };

  function findWash(cx) {
    for (let j = cx.i + 1; j < D.stages.length; j++) { const s = D.stages[j]; if (s.on[cx.season] && s.type === 'WASH') return j; }
    return -1;
  }
  function simTo(cx, st, wi) {
    for (let j = cx.i + 1; j <= wi; j++) {
      const s = D.stages[j]; if (!s.on[cx.season]) continue;
      const r = SOLVE[s.type](s, st, cx.m, cx.P, { ...cx, i: j, noHum: true });
      if (r.active) st = r.outS;
    }
    return st;
  }

  function chain(season, oa, m, P) {
    let start = oa, mix = null;
    if (D.system === 'AHU') {
      const ra = raState(season, P), x = Math.min(100, Math.max(0, num(D.oaPct, 30))) / 100;
      const mo = x / oa.v, mr = (1 - x) / ra.v, f = mo / (mo + mr);
      const W = f * oa.W + (1 - f) * ra.W, h = f * oa.h + (1 - f) * ra.h;
      start = mk(tHW(h, W), W, P); mix = { ra, f };
    }
    let cur = start;
    const stages = D.stages.map((s, i) => {
      if (!s.on[season]) return { s, i, on: false };
      const r = SOLVE[s.type](s, cur, m, P, { season, i, m, P });
      r.s = s; r.i = i; r.on = true; r.inS = cur;
      if (r.active) cur = r.outS;
      return r;
    });
    return { season, P, m, oa, start, mix, stages, sup: cur };
  }

  function run(season, opt) {
    const P = patm(), oa = (opt && opt.oa) || oaState(season, P);
    if (opt && opt.m) return chain(season, oa, opt.m, P);
    const flow = Math.max(1, num(D.airflow, 10000));
    let m = flow * 1.2 / 3600, c;
    for (let it = 0; it < 4; it++) {
      c = chain(season, oa, m, P);
      let v;
      if (D.flowBasis === 'std') { m = flow * 1.2 / 3600; break; }
      if (D.flowBasis === 'inlet') v = c.start.v;
      else { const f = c.stages.find(r => r.on && r.active && r.s.type === 'FAN'); v = f ? f.inS.v : c.start.v; }
      const mn = flow / 3600 / v;
      if (Math.abs(mn - m) < 1e-7) { m = mn; break; }
      m = mn;
    }
    c = chain(season, oa, m, P);
    return finish(c);
  }

  function finish(c) {
    const P = c.P, T = { cool: 0, heat: 0, steamQ: 0, steamKg: 0, dehum: 0, hum: 0, fan: 0 };
    c.stages.forEach(r => {
      if (!r.on || !r.active) return;
      const x = r.res;
      if (r.s.type === 'COOL') { T.cool += x.Q; T.dehum += x.dh; }
      if (r.s.type === 'HEAT') T.heat += x.Q;
      if (r.s.type === 'STEAM') { T.steamQ += x.Q; T.steamKg += x.kg; T.hum += x.kg; }
      if (r.s.type === 'WASH') { if (x.hum >= 0) T.hum += x.hum; else T.dehum -= x.hum; }
      if (r.s.type === 'FAN') T.fan += x.elec;
    });
    c.tot = T;
    // 室內負荷：需求送風點
    const L = D.seasons[c.season].load;
    c.demand = null;
    if (D.system === 'AHU' && c.mix && (L.qs !== '' || L.ql !== '')) {
      const ra = c.mix.ra, qs = num(L.qs, 0), ql = num(L.ql, 0);
      c.demand = mk(ra.t - qs / (c.m * cpa(ra.W)), ra.W - ql / (c.m * 2501), P);
      c.room = { qs, ql, capS: c.m * cpa(ra.W) * (ra.t - c.sup.t), capL: c.m * 2501 * (ra.W - c.sup.W) };
    }
    c.checks = buildChecks(c);
    return c;
  }

  function buildChecks(c) {
    const L = [], P = c.P;
    c.stages.forEach(r => {
      if (!r.on || !r.active) return;
      r.errs.forEach(e => L.push({ lv: 'bad', t: `${r.s.name}：${e}`, d: '' }));
      r.warns.forEach(w => L.push({ lv: 'warn', t: `${r.s.name}：${w.t}`, d: w.d }));
    });
    const sp = c.sup, rh = rhTW(sp.t, sp.W, P), tg = D.target;
    const okT = Math.abs(sp.t - num(tg.db, 23)) <= num(tg.dbTol, 1) + 0.05;
    const okR = !tg.checkRh || Math.abs(rh - num(tg.rh, 50)) <= num(tg.rhTol, 5) + 0.05;
    L.push(okT && okR
      ? { lv: 'ok', t: '送風狀態在目標範圍內', d: `${sp.t.toFixed(1)} °C / ${rh.toFixed(1)}%` }
      : { lv: 'bad', t: '送風狀態超出目標範圍', d: `${sp.t.toFixed(1)} °C / ${rh.toFixed(1)}%（目標 ${tg.db}±${tg.dbTol} °C${tg.checkRh ? ` / ${tg.rh}±${tg.rhTol}%` : ''}）` });
    if (c.room) {
      const { qs, ql, capS, capL } = c.room, ok = capS >= qs - 0.05 && capL >= ql - 0.05;
      L.push({ lv: ok ? 'ok' : 'bad', t: ok ? '送風可承擔室內負荷' : '送風無法承擔室內負荷', d: `顯熱 ${capS.toFixed(1)} kW ${capS >= qs ? '≥' : '<'} ${qs} kW・潛熱 ${capL.toFixed(1)} kW ${capL >= ql ? '≥' : '<'} ${ql} kW` });
    }
    c.stages.forEach(r => {
      if (!r.on || !r.active || r.errs.length || r.warns.length) return;
      if ((r.s.type === 'COOL' || (r.s.type === 'HEAT' && !r.res.elec))) L.push({ lv: 'ok', t: `${r.s.name}：水溫與迎風風速合理`, d: `${r.res.wc.name} ${r.res.wc.tin}/${r.res.wc.tout} °C・迎風 ${r.res.vel.toFixed(2)} m/s` });
    });
    const ord = { bad: 0, warn: 1, ok: 2 };
    return L.sort((a, b) => ord[a.lv] - ord[b.lv]);
  }

  /* ───────── 狀態點序列 ───────── */
  function pointsOf(c) {
    const pts = [];
    if (c.mix) {
      pts.push({ k: 'OA', nm: '外氣 OA', s: c.oa, c: '#8a93a8' }, { k: 'RA', nm: '回風 RA', s: c.mix.ra, c: '#8a93a8' });
      pts.push({ k: 1, nm: '混風 MA', s: c.start, c: MIXC });
    } else pts.push({ k: 1, nm: '外氣 OA', s: c.oa, c: '#8a93a8' });
    let n = pts[pts.length - 1].k;
    c.stages.forEach(r => { if (r.on && r.active) pts.push({ k: ++n, nm: r.s.name, s: r.outS, c: TY[r.s.type].c, r }); });
    return pts;
  }

  /* ───────── 線圖 ───────── */
  function chartSVG(c, other) {
    const P = c.P, W = 920, H = 560, ml = 34, mr = 58, mt = 14, mb = 42;
    const allT = [], allW = [];
    [c, other].forEach(cc => { if (!cc) return; pointsOf(cc).forEach(p => { allT.push(p.s.t); allW.push(p.s.W * 1000); }); });
    const t0 = Math.min(0, Math.floor(Math.min(...allT) / 5) * 5), t1 = Math.max(40, Math.ceil(Math.max(...allT) / 5) * 5);
    const w1 = Math.max(30, Math.ceil(Math.max(...allW) / 5) * 5);
    const X = t => ml + (t - t0) / (t1 - t0) * (W - ml - mr), Y = g => H - mb - g / w1 * (H - mt - mb);
    const pl = arr => arr.map(([t, g], i) => (i ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(g).toFixed(1)).join('');
    const satT = g => { let lo = -40, hi = 80; for (let i = 0; i < 40; i++) { const md = (lo + hi) / 2; if (Ws(md, P) * 1000 > g) hi = md; else lo = md; } return lo; };
    let s = `<svg class="pc-svg" id="pc-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="pc-clip"><rect x="${ml}" y="${mt}" width="${W - ml - mr}" height="${H - mt - mb}"/></clipPath>`;
    const cols = new Set([...Object.values(TY).map(v => v.c), MIXC, '#8a93a8']);
    cols.forEach(col => { s += `<marker id="pc-ar-${col.slice(1)}" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${col}"/></marker>`; });
    s += '</defs>';
    // 格線
    for (let t = t0; t <= t1; t += 5) s += `<line class="pc-grid" x1="${X(t)}" y1="${mt}" x2="${X(t)}" y2="${H - mb}"/><text class="pc-axt" x="${X(t)}" y="${H - mb + 15}">${t}</text>`;
    for (let g = 0; g <= w1; g += 2) s += `<line class="pc-grid" x1="${ml}" y1="${Y(g)}" x2="${W - mr}" y2="${Y(g)}"/><text class="pc-axt pc-axt-r" x="${W - mr + 6}" y="${Y(g) + 3}">${g}</text>`;
    s += `<text class="pc-axttl" x="${(ml + W - mr) / 2}" y="${H - 6}">乾球溫度 DB (°C)</text><text class="pc-axttl" transform="translate(${W - 12},${(mt + H - mb) / 2}) rotate(90)">含濕量 W (g/kg 乾空氣)</text>`;
    s += '<g clip-path="url(#pc-clip)">';
    // 送風目標範圍
    const tg = D.target, tl = num(tg.db, 23) - num(tg.dbTol, 1), th = num(tg.db, 23) + num(tg.dbTol, 1);
    if (tg.checkRh) {
      const rl = Math.max(1, num(tg.rh, 50) - num(tg.rhTol, 5)), rh = Math.min(100, num(tg.rh, 50) + num(tg.rhTol, 5)), arr = [];
      for (let t = tl; t <= th + 1e-9; t += (th - tl) / 8) arr.push([t, Wrh(t, rl, P) * 1000]);
      for (let t = th; t >= tl - 1e-9; t -= (th - tl) / 8) arr.push([t, Wrh(t, rh, P) * 1000]);
      s += `<path class="pc-tgt" d="${pl(arr)}Z"/>`;
    } else s += `<path class="pc-tgt" d="${pl([[tl, 0], [th, 0], [th, Ws(th, P) * 1000], [tl, Ws(tl, P) * 1000]])}Z"/>`;
    // 比容線
    if (UI.show.v) for (let v = 0.76; v <= 0.96; v += 0.02) {
      const Wv = t => (v * P / (0.287042 * (t + 273.15)) - 1) / 1.607858 * 1000;
      const ta = v * P / 0.287042 - 273.15; let lo = t0 - 20, hi = ta;
      for (let i = 0; i < 40; i++) { const md = (lo + hi) / 2; if (Wv(md) > Ws(md, P) * 1000) lo = md; else hi = md; }
      s += `<path class="pc-vl" d="${pl([[ta, 0], [hi, Wv(hi)]])}"/><text class="pc-vlab" x="${X(ta) + 2}" y="${H - mb - 4}">${v.toFixed(2)}</text>`;
    }
    // 濕球線
    if (UI.show.wb) for (let tw = Math.ceil(t0 / 5) * 5; tw <= 35; tw += 5) {
      const ws = Ws(tw, P), te = tw + (tw >= 0 ? (2501 - 2.326 * tw) : (2830 - 0.24 * tw)) * ws / 1.006;
      s += `<path class="pc-wbl" d="${pl([[tw, ws * 1000], [te, 0]])}"/><text class="pc-wblab" x="${X(tw) - 4}" y="${Y(ws * 1000) - 4}">${tw}</text>`;
    }
    // 等焓線
    if (UI.show.h) for (let h = 0; h <= 130; h += 10) {
      let lo = -40, hi = 80; for (let i = 0; i < 40; i++) { const md = (lo + hi) / 2; if (hTW(md, Ws(md, P)) > h) hi = md; else lo = md; }
      const ws = Ws(lo, P) * 1000;
      s += `<path class="pc-hl" d="${pl([[lo, ws], [h / 1.006, 0]])}"/>`;
      if (ws <= w1 && lo >= t0) s += `<text class="pc-hlab" x="${X(lo) - 6}" y="${Y(ws) - 5}">${h}</text>`;
    }
    // 相對濕度
    for (let r = 10; r < 100; r += 10) {
      const arr = []; for (let t = t0; t <= t1; t += 0.5) arr.push([t, Wrh(t, r, P) * 1000]);
      s += `<path class="pc-rh" d="${pl(arr)}"/>`;
      let tl2 = t1; for (let t = t0; t <= t1; t += 0.5) if (Wrh(t, r, P) * 1000 > w1 * 0.93) { tl2 = t - 2; break; }
      tl2 = Math.min(tl2, t1 - 1.5);
      s += `<text class="pc-rhlab" x="${X(tl2)}" y="${Y(Wrh(tl2, r, P) * 1000) - 3}">${r}%</text>`;
    }
    const sat = []; for (let t = t0; t <= Math.min(t1, satT(w1) + 1); t += 0.25) sat.push([t, Ws(t, P) * 1000]);
    s += `<path class="pc-sat" d="${pl(sat)}"/>`;
    // 另一季
    if (other && UI.show.other) {
      const op = pointsOf(other);
      s += `<path class="pc-other" d="${pl(op.filter(p => p.k !== 'OA' || !other.mix).map(p => [p.s.t, p.s.W * 1000]))}"/>`;
      op.forEach(p => { s += `<circle class="pc-other-pt" cx="${X(p.s.t)}" cy="${Y(p.s.W * 1000)}" r="4"/>`; });
    }
    // 室內 SHR 線／需求送風
    if (c.demand && c.mix) {
      const a = c.mix.ra, d = c.demand;
      s += `<path class="pc-shr" d="${pl([[a.t, a.W * 1000], [d.t, d.W * 1000]])}"/><path class="pc-dem" d="M${X(d.t)} ${Y(d.W * 1000) - 7}l7 7l-7 7l-7 -7z"><title>需求送風（室內負荷）${d.t.toFixed(1)} °C / ${(d.W * 1000).toFixed(2)} g/kg</title></path>`;
    }
    // 製程
    const pts = pointsOf(c), seg = (a, b, col, dash) => {
      const mx = (a.s.t + b.s.t) / 2, my = (a.s.W + b.s.W) * 500;
      return `<path class="pc-proc${dash ? ' dash' : ''}" stroke="${col}" d="${pl([[a.s.t, a.s.W * 1000], [mx, my]])}" marker-end="url(#pc-ar-${col.slice(1)})"/><path class="pc-proc${dash ? ' dash' : ''}" stroke="${col}" d="${pl([[mx, my], [b.s.t, b.s.W * 1000]])}"/>`;
    };
    if (c.mix) { s += seg(pts[0], pts[2], MIXC, true) + seg(pts[1], pts[2], MIXC, true); }
    const main = c.mix ? pts.slice(2) : pts;
    for (let i = 1; i < main.length; i++) s += seg(main[i - 1], main[i], main[i].c);
    // ADP
    if (UI.show.adp) c.stages.forEach(r => {
      if (!r.on || !r.active || r.s.type !== 'COOL' || r.res.adp == null) return;
      const ad = r.res.adp, aw = Ws(ad, P) * 1000;
      s += `<path class="pc-adpl" d="${pl([[r.outS.t, r.outS.W * 1000], [ad, aw]])}"/><circle class="pc-adp" cx="${X(ad)}" cy="${Y(aw)}" r="3.5"/><text class="pc-adpt" x="${X(ad) - 6}" y="${Y(aw) - 7}">ADP ${ad.toFixed(1)}°</text>`;
    });
    s += '</g>';
    pts.forEach(p => {
      const pr = props(p.s, P), tip = `${p.k} ${p.nm}\nDB ${pr.t.toFixed(1)} °C・RH ${pr.rh.toFixed(0)}%\nWB ${pr.wb.toFixed(1)}・DP ${pr.dp.toFixed(1)} °C\nW ${(pr.W * 1000).toFixed(2)} g/kg・h ${pr.h.toFixed(1)} kJ/kg`;
      s += `<g class="pc-pt"><circle cx="${X(p.s.t)}" cy="${Y(p.s.W * 1000)}" r="${typeof p.k === 'number' ? 9 : 11}" stroke="${p.c}"/><text class="pc-ptn" x="${X(p.s.t)}" y="${Y(p.s.W * 1000) + 3.5}">${p.k}</text><title>${esc(tip)}</title></g>`;
    });
    s += '</svg>';
    UI.map = { t0, t1, w1, ml, mr, mt, mb, W, H };
    return s;
  }

  function hover(e) {
    const svg = $('pc-svg'), out = $('pc-hover'); if (!svg || !out || !UI.map) return;
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const q = pt.matrixTransform(svg.getScreenCTM().inverse()), M = UI.map;
    const t = M.t0 + (q.x - M.ml) / (M.W - M.ml - M.mr) * (M.t1 - M.t0), g = (M.H - M.mb - q.y) / (M.H - M.mt - M.mb) * M.w1;
    const P = patm();
    if (t < M.t0 || t > M.t1 || g < 0 || g > M.w1 || g / 1000 > Ws(t, P)) { out.innerHTML = HINT; return; }
    const p = props(mk(t, g / 1000, P), P);
    out.innerHTML = `<b>DB ${t.toFixed(1)} °C</b>・W ${g.toFixed(2)} g/kg・RH ${p.rh.toFixed(0)}%・WB ${p.wb.toFixed(1)}・DP ${p.dp.toFixed(1)} °C・h ${p.h.toFixed(1)} kJ/kg・v ${p.v.toFixed(3)} m³/kg`;
  }
  const HINT = '滑鼠移到線圖讀取任一點性質・移到編號點看該點狀態';

  /* ───────── 左欄（輸入） ───────── */
  const fld = (lbl, k, val, unit, o = {}) => `<label class="pc-f${o.full ? ' full' : ''}"><span>${lbl}</span><span class="pc-iw"><input class="pc-in" ${o.sid ? `data-sid="${o.sid}" data-f="${k}"` : `data-k="${k}"`} type="${o.type || 'number'}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${o.step ? `step="${o.step}"` : ''} value="${esc(val)}">${unit ? `<i>${unit}</i>` : ''}</span></label>`;
  const sel = (lbl, k, val, opts, o = {}) => `<label class="pc-f${o.full ? ' full' : ''}"><span>${lbl}</span><select class="pc-in" ${o.sid ? `data-sid="${o.sid}" data-f="${k}"` : `data-k="${k}"`} ${o.re ? 'data-re="1"' : ''}>${opts.map(([v, t]) => `<option value="${v}"${String(v) === String(val) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const FPI = [[8, '8 FPI'], [10, '10 FPI'], [12, '12 FPI'], [14, '14 FPI']];

  function stageFields(s) {
    const o = { sid: s.id }, A = `同機組 ${faceA().toFixed(2)}`;
    const area = fld('段斷面積', 'area', s.area || '', 'm²', { ...o, ph: A, step: '0.01' });
    if (s.type === 'HEAT') return sel('控制方式', 'ctrl', s.ctrl || 'DB', [['DB', '固定出風溫度'], ['HUM', '依加濕需求重設']], { ...o, re: 1 })
      + sel('熱源', 'src', s.src || 'HW', [['HW', '熱水 HW'], ['ELEC', '電熱']], { ...o, re: 1 })
      + fld(s.ctrl === 'HUM' ? '最高預熱溫度' : '出風溫度設定', 'db', s.db, '°C', o)
      + sel('鰭片密度', 'fpi', s.fpi || 10, FPI, o) + area
      + `<p class="pc-hint full">${s.ctrl === 'HUM' ? '只預熱到「下游循環水洗出口含濕量＝送風目標」所需的溫度；外氣夠濕時自動停機，避免預熱後再除濕' : '加熱至設定出風溫度；入口已達設定時不作動'}</p>`;
    if (s.type === 'COOL') return sel('控制方式', 'ctrl', s.ctrl || 'DP', [['DP', '露點控制（除濕）'], ['DB', '出風溫度控制'], ['STATE', '固定出口狀態']], { ...o, re: 1 })
      + sel('冰水水路', 'circuit', s.circuit || 'CHW_L', [['CHW_L', '低溫 CHW-L'], ['CHW_M', '中溫 CHW-M']], o)
      + sel('鰭片密度', 'fpi', s.fpi || 12, FPI, o)
      + fld(s.ctrl === 'DB' ? '出風溫度設定' : '出口 DB', 'db', s.db, '°C', o)
      + (s.ctrl === 'DB' ? `<label class="pc-f"><span>出口 RH</span><span class="pc-iw"><input class="pc-in" disabled value="≤ ${D.basis.rhLeaveMax}"><i>%</i></span></label>` : fld('出口 RH', 'rh', s.rh, '%', o))
      + area
      + `<p class="pc-hint full">${s.ctrl === 'DP' ? '入口含濕量高於設定點才作動，出口＝設定 DB/RH（決定露點）' : s.ctrl === 'DB' ? '控制出風溫度；出口 RH 不超過設計基準上限' : '直接採用設定出口 DB/RH'}</p>`;
    if (s.type === 'WASH') return sel('噴淋水', 'wmode', s.wmode || 'RECIRC', [['RECIRC', '循環水（絕熱）'], ['TEMP', '指定水溫 WW']], o)
      + sel('噴淋排數', 'banks', s.banks || 2, [[1, '單排'], [2, '雙排']], o)
      + fld('飽和效率', 'eff', s.eff, '%', o) + fld('水氣比 L/G', 'lg', s.lg, 'kg/kg', { ...o, step: '0.1' }) + area
      + '<p class="pc-hint full">常見飽和效率：單排 65–80%（L/G ≥ 0.3）、雙排 85–95%（L/G ≥ 0.6）</p>';
    if (s.type === 'STEAM') return sel('控制方式', 'sctrl', s.sctrl || 'SUPPLY', [['SUPPLY', '送風目標露點'], ['LOCAL', '就地 RH 設定']], { ...o, re: 1 })
      + (s.sctrl === 'LOCAL' ? fld('加濕設定 RH', 'rh', s.rh, '%', o) : '')
      + `<p class="pc-hint full">${s.sctrl === 'LOCAL' ? '加濕至本段出口相對濕度設定值' : '加濕到「送風目標 DB/RH」對應的含濕量（再熱後送風 RH 剛好達標）'}</p>`;
    if (s.type === 'FAN') return fld('全壓', 'dp', s.dp, 'Pa', o) + fld('風機效率', 'effFan', s.effFan, '%', o) + fld('馬達效率', 'effMotor', s.effMotor, '%', o)
      + `<label class="pc-cb full"><input type="checkbox" data-sid="${s.id}" data-f="motorIn" ${s.motorIn ? 'checked' : ''}> 馬達位於氣流中（Plug fan／風牆：馬達損失也進入氣流）</label>`;
    return '';
  }

  function renderAside() {
    const el = $('pc-aside'); if (!el) return;
    const ss = D.seasons, oaCol = k => {
      const o = ss[k].oa;
      return `<div class="pc-oacol"><div class="pc-oah ${k}">● ${SN[k]}</div>${fld('乾球溫度 DB', `seasons.${k}.oa.db`, o.db, '°C')}
        <label class="pc-f"><select class="pc-in pc-lsel" data-k="seasons.${k}.oa.mode" data-re="1"><option value="rh"${o.mode !== 'wb' ? ' selected' : ''}>相對濕度 RH</option><option value="wb"${o.mode === 'wb' ? ' selected' : ''}>濕球溫度 WB</option></select>
        <span class="pc-iw"><input class="pc-in" type="number" data-k="seasons.${k}.oa.${o.mode === 'wb' ? 'wb' : 'rh'}" value="${o.mode === 'wb' ? o.wb : o.rh}"><i>${o.mode === 'wb' ? '°C' : '%'}</i></span></label>
        <div class="pc-props" id="pc-oap-${k}"></div></div>`;
    };
    const raCol = k => `<div class="pc-oacol"><div class="pc-oah ${k}">${SN[k]}回風</div>${fld('DB', `seasons.${k}.ra.db`, ss[k].ra.db, '°C')}${fld('RH', `seasons.${k}.ra.rh`, ss[k].ra.rh, '%')}${fld('室內顯熱', `seasons.${k}.load.qs`, ss[k].load.qs, 'kW', { ph: '不核對' })}${fld('室內潛熱', `seasons.${k}.load.ql`, ss[k].load.ql, 'kW', { ph: '不核對' })}</div>`;
    const stg = D.stages.map((s, i) => `
      <div class="pc-stg" data-card="${s.id}" style="--sc:${TY[s.type].c}">
        <div class="pc-stg-h"><span class="pc-drag" draggable="true" data-drag="${i}" title="拖曳排序">⋮⋮</span><span class="pc-stg-n">${i + 1}</span>
          <input class="pc-in pc-stg-name" data-sid="${s.id}" data-f="name" value="${esc(s.name)}"><span class="pc-stg-ty">${TY[s.type].n}</span>
          <span class="pc-ssn" title="運轉季節"><label class="${s.on.summer ? 'on' : ''}"><input type="checkbox" data-sid="${s.id}" data-f="on.summer" data-re="1" ${s.on.summer ? 'checked' : ''}>夏</label><label class="${s.on.winter ? 'on' : ''}"><input type="checkbox" data-sid="${s.id}" data-f="on.winter" data-re="1" ${s.on.winter ? 'checked' : ''}>冬</label></span>
          <button class="pc-ib" title="上移" onclick="PSY.mv('${s.id}',-1)">↑</button><button class="pc-ib" title="下移" onclick="PSY.mv('${s.id}',1)">↓</button><button class="pc-ib del" title="刪除" onclick="PSY.del('${s.id}')">✕</button></div>
        <div class="pc-stg-g">${stageFields(s)}</div>
        <div class="pc-stg-r" id="pc-sr-${s.id}"></div>
      </div>`).join('');
    const w = D.water, wrow = k => `<tr><td>${w[k].name}</td><td><input class="pc-in" type="number" data-k="water.${k}.tin" value="${w[k].tin}"></td><td><input class="pc-in" type="number" data-k="water.${k}.tout" value="${w[k].tout}"></td></tr>`;
    el.innerHTML = `
      <div class="pc-aside-h"><b>輸入參數</b><small>改動即時重算</small><button class="pc-ib" onclick="PSY.collapse(true)" title="收合輸入欄，放大線圖">« 收合</button></div>
      <section class="pc-sec"><h4>系統與風量<small>型式、設計風量、盤管迎風面、大氣壓力</small></h4>
        <div class="pc-seg full"><button class="${D.system === 'MAU' ? 'on' : ''}" onclick="PSY.sys('MAU')">MAU 全外氣</button><button class="${D.system === 'AHU' ? 'on' : ''}" onclick="PSY.sys('AHU')">AHU 回風混合</button></div>
        <div class="pc-g2">${fld('設計風量', 'airflow', D.airflow, 'CMH')}${sel('風量基準', 'flowBasis', D.flowBasis, [['fan', '送風機入口實際'], ['inlet', '第 1 點（外氣／混風）實際'], ['std', '標準空氣 1.2 kg/m³']])}
        ${fld('盤管迎風寬', 'coilW', D.coilW, 'mm')}${fld('盤管迎風高', 'coilH', D.coilH, 'mm')}
        ${sel('大氣壓力', 'pressureMode', D.pressureMode, [['alt', '依海拔高度'], ['kpa', '直接輸入']], { re: 1 })}
        ${D.pressureMode === 'kpa' ? fld('大氣壓力', 'pressure', D.pressure, 'kPa', { step: '0.001' }) : fld('海拔高度', 'altitude', D.altitude, 'm')}</div>
        <div class="pc-props" id="pc-sysinfo"></div></section>
      <section class="pc-sec"><h4>外氣設計條件<small>夏季、冬季兩個工況同時核算</small></h4>
        <div class="pc-g2">${oaCol('summer')}${oaCol('winter')}</div>
        <p class="pc-hint">外氣設計值請依專案氣象資料（如 ASHRAE 0.4% 冷卻／99.6% 加熱）輸入；預設值僅為範例。</p></section>
      ${D.system === 'AHU' ? `<section class="pc-sec"><h4>回風與混風<small>回風＝室內狀態；外氣比以體積計，混風以乾空氣質量平衡</small></h4>
        <div class="pc-g2">${fld('外氣比（體積）', 'oaPct', D.oaPct, '%')}<span></span>${raCol('summer')}${raCol('winter')}</div>
        <p class="pc-hint">室內負荷（正值＝需冷卻）填入後，會核對送風能否吸收該負荷並在線圖上畫出室內 SHR 線。</p></section>` : ''}
      <section class="pc-sec"><h4>送風目標<small>處理後送風狀態的允許範圍（兩季皆核對）</small></h4>
        <div class="pc-g2">${fld('送風乾球 DB', 'target.db', D.target.db, '°C')}${fld('允許偏差 ±', 'target.dbTol', D.target.dbTol, '°C')}
        ${fld('送風相對濕度 RH', 'target.rh', D.target.rh, '%')}${fld('允許偏差 ±', 'target.rhTol', D.target.rhTol, '%')}</div>
        <label class="pc-cb"><input type="checkbox" data-k="target.checkRh" ${D.target.checkRh ? 'checked' : ''}> 核對送風相對濕度（一般 AHU 只控溫可取消）</label></section>
      <section class="pc-sec"><h4>處理段序列<small>依氣流方向排列；拖曳 ⋮⋮ 或用 ↑↓ 調整順序</small></h4>
        <div id="pc-stages">${stg}</div>
        <div class="pc-addrow">${Object.keys(TY).map(k => `<button style="--sc:${TY[k].c}" onclick="PSY.add('${k}')">＋ ${TY[k].n}</button>`).join('')}</div>
        <p class="pc-hint"><b>夏／冬</b>：該處理段在哪一季運轉。盤管依<b>設定點控制</b>：入口已達設定值時自動停機（例如夏季外氣已高於預熱設定，預熱盤管不作動）。</p></section>
      <details class="pc-sec pc-det"><summary>水路設定<small>CHW-L ${w.CHW_L.tin}/${w.CHW_L.tout}・CHW-M ${w.CHW_M.tin}/${w.CHW_M.tout}・HW ${w.HW.tin}/${w.HW.tout} °C</small></summary>
        <table class="pc-wt"><thead><tr><th></th><th>進水 °C</th><th>出水 °C</th></tr></thead><tbody>${wrow('CHW_L')}${wrow('CHW_M')}${wrow('HW')}${wrow('WW')}</tbody></table>
        <p class="pc-hint">冰水：進水＝供水（低溫）、出水＝回水；熱水：進水＝供水（高溫）。噴淋水溫只用於「指定水溫」的水洗段。</p></details>
      <details class="pc-sec pc-det"><summary>全年能耗（EPW 逐時）<small id="pc-epw-st">${EPW ? esc(EPW.name) : '未載入氣象檔'}</small></summary>
        <button class="pc-btn" onclick="document.getElementById('pc-epw').click()">載入 EPW 氣象檔</button>
        <div class="pc-g2">${fld('換季溫度', 'annual.changeover', D.annual.changeover, '°C')}${fld('電價', 'annual.price', D.annual.price, '元/kWh', { step: '0.1' })}
        ${fld('低溫冰水 COP', 'annual.copL', D.annual.copL, '', { step: '0.1' })}${fld('中溫冰水 COP', 'annual.copM', D.annual.copM, '', { step: '0.1' })}
        ${fld('熱水熱源 COP', 'annual.copHW', D.annual.copHW, '', { step: '0.1' })}${fld('蒸汽加濕效率', 'annual.steamEff', D.annual.steamEff, '', { step: '0.05' })}</div>
        <p class="pc-hint">外氣 ≥ 換季溫度用「夏」啟用設定。熱泵≈3、電熱=1。COP 與電價為估算假設；冰水 COP 宜為冷凍站整體（含泵與冷卻水塔）。</p></details>
      <details class="pc-sec pc-det"><summary>設計基準與管徑準則<small>迎風風速、出口 RH 上限、ADP 逼近、管摩擦</small></summary>
        <div class="pc-g2">${fld('濕盤管迎風風速上限', 'basis.faceVelWet', D.basis.faceVelWet, 'm/s', { step: '0.1' })}${fld('乾盤管迎風風速上限', 'basis.faceVelMax', D.basis.faceVelMax, 'm/s', { step: '0.1' })}
        ${fld('冷卻盤管出口 RH 上限', 'basis.rhLeaveMax', D.basis.rhLeaveMax, '%')}${fld('ADP − 冰水供水 最小逼近', 'basis.adpApproach', D.basis.adpApproach, 'K', { step: '0.1' })}
        ${fld('水側／管壁熱阻折減 φ', 'basis.coilPhi', D.basis.coilPhi, '', { step: '0.05' })}${fld('水管摩擦上限', 'basis.maxPaPerM', D.basis.maxPaPerM, 'Pa/m')}
        ${fld('水管流速上限（≤50A / 65–250A / ≥300A）', 'basis.vLimits', D.basis.vLimits, 'm/s', { type: 'text', full: 1 })}</div>
        <p class="pc-hint">濕盤管超過約 2.5 m/s 易帶水（ASHRAE）；φ 用於排數估算：總 NTU＝空氣側 NTU × φ（常用 0.7–0.8）；水管摩擦 ASHRAE 建議 100–400 Pa/m。</p></details>`;
  }

  const getP = (o, p) => p.split('.').reduce((a, k) => a && a[k], o);
  function setP(o, p, v) { const ks = p.split('.'), last = ks.pop(); const t = ks.reduce((a, k) => (a[k] = a[k] || {}), o); t[last] = v; }
  function readVal(e) {
    if (e.type === 'checkbox') return e.checked;
    if (e.type === 'number') return e.value === '' ? '' : +e.value;
    return e.value;
  }
  function onInput(ev) {
    const e = ev.target; if (!e.matches('input,select')) return;
    if (ev.type === 'input' && (e.type === 'checkbox' || e.tagName === 'SELECT')) return;
    const v = readVal(e);
    if (e.dataset.k) setP(D, e.dataset.k, v);
    else if (e.dataset.sid) { const s = D.stages.find(x => x.id === e.dataset.sid); if (s) setP(s, e.dataset.f, (e.dataset.f === 'banks' || e.dataset.f === 'fpi') ? +v : v); }
    else return;
    if (ev.type === 'change' && e.dataset.re) renderAside();
    compute();
  }

  /* ───────── 主區渲染 ───────── */
  function compute() {
    R = { summer: run('summer'), winter: run('winter') };
    ANN = null;
    try { localStorage.setItem(LS_KEY, JSON.stringify(D)); } catch (e) { /* ignore */ }
    paint();
  }

  function paint() {
    if (!R) return;
    const c = R[UI.season], o = R[UI.season === 'summer' ? 'winter' : 'summer'], P = c.P;
    // 左欄即時資訊
    const si = $('pc-sysinfo');
    if (si) si.innerHTML = `<span>迎風面積 m²<b>${faceA().toFixed(2)}</b></span><span>大氣壓力 kPa<b>${P.toFixed(2)}</b></span><span>乾空氣 kg/s（夏）<b>${R.summer.m.toFixed(2)}</b></span>`;
    ['summer', 'winter'].forEach(k => {
      const e = $('pc-oap-' + k); if (!e) return;
      const p = props(R[k].oa, P);
      e.innerHTML = `<span>WB °C<b>${p.wb.toFixed(1)}</b></span><span>DP °C<b>${p.dp.toFixed(1)}</b></span><span>W g/kg<b>${(p.W * 1000).toFixed(2)}</b></span><span>h kJ/kg<b>${p.h.toFixed(1)}</b></span>`;
    });
    D.stages.forEach((s, i) => {
      const e = $('pc-sr-' + s.id); if (!e) return;
      e.innerHTML = ['summer', 'winter'].map(k => {
        const r = R[k].stages[i];
        if (!r.on) return `<span class="off">${S1[k]} 停用</span>`;
        if (!r.active) return `<span class="off">${S1[k]} 未作動</span>`;
        const x = r.res, v = s.type === 'COOL' ? `${fx(x.Q)} kW・${fx(x.dh)} kg/h` : s.type === 'HEAT' ? `${fx(x.Q)} kW` : s.type === 'WASH' ? `${x.hum >= 0 ? '加濕' : '凝結'} ${fx(Math.abs(x.hum))} kg/h` : s.type === 'STEAM' ? `${fx(x.kg)} kg/h` : `${fx(x.q)} kW`;
        return `<span class="${r.errs.length ? 'bad' : r.warns.length ? 'warn' : ''}">${S1[k]} <b>${v}</b></span>`;
      }).join('<i>｜</i>');
    });
    // 季節切換、可行性
    document.querySelectorAll('#tab-psychart .pc-season').forEach(b => b.classList.toggle('on', b.dataset.s === UI.season));
    const bad = c.checks.filter(x => x.lv === 'bad').length, warn = c.checks.filter(x => x.lv === 'warn').length;
    const fe = $('pc-feas');
    fe.className = 'pc-feas ' + (bad ? 'bad' : warn ? 'warn' : 'ok');
    fe.textContent = bad ? `✕ 無法達成・${bad} 項問題` : warn ? `! 可達成・${warn} 項注意` : '✓ 送風達標・過程合理';
    // 指標
    const T = c.tot, sp = props(c.sup, P), tg = D.target;
    const tile = (lbl, val, unit, sub, cls) => `<div class="pc-tile ${cls || ''}"><span class="pc-tile-lbl">${lbl}</span><b>${val}<small>${unit}</small></b><span class="pc-tile-sub">${sub}</span></div>`;
    $('pc-dash').innerHTML =
      tile('冷卻', fx(T.cool), 'kW', `${fx(T.cool / 3.5169)} RT`, 'c') +
      tile('加熱', fx(T.heat + T.steamQ), 'kW', T.steamKg > 0 ? `蒸汽 ${fx(T.steamKg)} kg/h` : '盤管合計', 'h') +
      (T.dehum > 0.05 ? tile('除濕', fx(T.dehum), 'kg/h', `除 ${fx(T.dehum)}／加 ${fx(T.hum)}`, 'w') : tile('加濕', fx(T.hum), 'kg/h', '≈ L/h', 'w')) +
      tile('風機', fx(T.fan), 'kW', `ṁ ${c.m.toFixed(2)} kg/s`, '') +
      tile('送風', `${sp.t.toFixed(1)}<small>°C</small> ${sp.rh.toFixed(0)}`, '%', `目標 ${tg.db}±${tg.dbTol}${tg.checkRh ? ` / ${tg.rh}±${tg.rhTol}%` : ''}`, 's');
    // 注意事項列
    const iss = c.checks.filter(x => x.lv !== 'ok');
    $('pc-warnbar').innerHTML = iss.length ? iss.slice(0, 3).map(x => `<span class="${x.lv}">${x.lv === 'bad' ? '✕' : '!'} ${esc(x.t)}</span>`).join('') + (iss.length > 3 ? `<a onclick="PSY.tab('checks')">點選查看全部 ${iss.length} 項</a>` : '') : '';
    $('pc-warnbar').style.display = iss.length ? '' : 'none';
    // 線圖
    $('pc-svg-wrap').innerHTML = chartSVG(c, o);
    $('pc-ov-title').textContent = `${SN[UI.season]}・狀態點`;
    $('pc-ptlist').innerHTML = pointsOf(c).map(p => { const rh = rhTW(p.s.t, p.s.W, P); return `<div class="pc-ov-row"><span class="pc-dot" style="border-color:${p.c};color:${p.c}">${p.k}</span><span class="pc-ov-nm">${esc(p.nm)}</span><span class="pc-ov-v">${p.s.t.toFixed(1)}° / ${rh.toFixed(0)}%</span></div>`; }).join('');
    const used = new Set(c.stages.filter(r => r.on && r.active).map(r => r.s.type));
    $('pc-legend').innerHTML = (c.mix ? `<span class="pc-lg"><i style="background:${MIXC}"></i>混風</span>` : '') + Object.keys(TY).filter(k => used.has(k)).map(k => `<span class="pc-lg"><i style="background:${TY[k].c}"></i>${TY[k].n}</span>`).join('');
    $('pc-hover').innerHTML = HINT;
    $('pc-patm').textContent = `大氣壓力 ${P.toFixed(2)} kPa`;
    $('pc-other-lbl').textContent = UI.season === 'summer' ? '冬季過程' : '夏季過程';
    document.querySelectorAll('#tab-psychart [data-show]').forEach(e => { e.checked = !!UI.show[e.dataset.show]; });
    // 分頁
    const nIss = iss.length;
    document.querySelectorAll('#tab-psychart .pc-tabs button').forEach(b => {
      b.classList.toggle('on', b.dataset.tab === UI.tab);
      if (b.dataset.tab === 'checks') b.innerHTML = `檢核${nIss ? ` <span class="pc-tag ${bad ? 'bad' : 'warn'}">${nIss}</span>` : ''}`;
    });
    $('pc-panel').innerHTML = ({ process: pProcess, states: pStates, water: pWater, select: pSelect, annual: pAnnual, checks: pChecks })[UI.tab](c);
    $('pc-body').classList.toggle('collapsed', UI.collapsed);
  }

  const box = (s, P) => `<div class="pc-sbox"><b>${s.t.toFixed(1)}°</b> / ${rhTW(s.t, s.W, P).toFixed(0)}%<small>W ${(s.W * 1000).toFixed(2)} g/kg・h ${s.h.toFixed(1)}</small></div>`;
  const kv = (lbl, val, unit, sub, cls) => `<div class="pc-kv ${cls || ''}"><span>${lbl}</span><b>${val}<small>${unit}</small></b><em>${sub || ''}</em></div>`;
  const pipeTxt = x => x.pipe ? `${x.pipe.nm}・${x.pipe.v.toFixed(2)} m/s・${x.pipe.dp.toFixed(0)} Pa/m${x.pipe.over ? '（超限）' : ''}` : '';
  const velKv = x => kv('迎風風速', x.vel.toFixed(2), 'm/s', `上限 ${x.lim}・${x.area.toFixed(2)} m²`, x.vel > x.lim ? 'warn' : '');
  const CTRL = { COOL: { DP: '露點控制', DB: '溫度控制', STATE: '固定出口' }, HEAT: { DB: '', HUM: '加濕需求重設' } };

  function pProcess(c) {
    const P = c.P;
    return c.stages.map(r => {
      const s = r.s, ty = TY[s.type], head = `<div class="pc-ph"><span class="pc-pn" style="background:${ty.c}">${r.i + 1}</span><b>${esc(s.name)}</b>`;
      if (!r.on) return `<div class="pc-pc dim">${head}<span class="pc-pill">本季停用</span><small>${ty.n}</small></div></div>`;
      if (!r.active) return `<div class="pc-pc dim">${head}<span class="pc-pill">未作動</span><small>${ty.n}</small></div><p class="pc-pmsg">${esc(r.msg)}</p></div>`;
      const a = r.inS, o = r.outS, x = r.res, dT = o.t - a.t, dW = (o.W - a.W) * 1000;
      const ctl = CTRL[s.type] && CTRL[s.type][s.ctrl] ? `・${CTRL[s.type][s.ctrl]}` : '';
      let k = '';
      if (s.type === 'COOL') {
        k = kv('冷卻負荷', fx(x.Q), 'kW', `${fx(x.Q / 3.5169)} RT`) + kv('顯熱／潛熱', `${fx(x.Qs)}/${fx(x.Ql)}`, 'kW', `SHR ${x.shr.toFixed(3)}`) + kv('除濕量', fx(x.dh), 'kg/h', '≈ L/h 凝結水')
          + (x.adp != null ? kv('ADP／旁通因子', x.adp.toFixed(1), '°C', `BF ${x.bf.toFixed(3)}`) : kv('出口露點', x.dpOut.toFixed(1), '°C', x.cross ? '直線過程穿越飽和區' : '乾盤管（無除濕）'))
          + kv('估計排數', x.rows ?? '—', '排', `NTU ${isFinite(x.ntu) ? x.ntu.toFixed(2) : '—'}・${x.fpi} FPI・${x.wet ? '濕' : '乾'}盤管`) + velKv(x)
          + kv(`${x.wc.name.split(' ')[0]}水量`, fx(x.lpm, 0), 'LPM', pipeTxt(x));
      } else if (s.type === 'HEAT') {
        k = kv('加熱負荷', fx(x.Q), 'kW', x.elec ? '電熱' : '熱水盤管') + (x.elec ? '' : kv('估計排數', x.rows ?? '—', '排', `NTU ${isFinite(x.ntu) ? x.ntu.toFixed(2) : '—'}・${x.fpi} FPI・乾盤管`)) + velKv(x)
          + (x.elec ? '' : kv('熱水水量', fx(x.lpm, 0), 'LPM', pipeTxt(x)));
      } else if (s.type === 'WASH') {
        k = kv(x.hum >= 0 ? '加濕量' : '凝結量', fx(Math.abs(x.hum)), 'kg/h', '蒸發／凝結水量') + kv('噴淋水溫', x.tw.toFixed(1), '°C', x.rec ? '循環水≈入口濕球' : '指定水溫')
          + kv('循環水量', fx(x.circ, 0), 'LPM', `L/G ${x.lg}`) + kv('焓變化', fx(x.dH), 'kW', '絕熱時≈0') + velKv(x);
      } else if (s.type === 'STEAM') {
        k = kv('蒸汽量', fx(x.kg), 'kg/h', '加濕量') + kv('產汽熱量', fx(x.Q), 'kW', '15 °C 補給水') + kv('目標含濕量', (x.Wt * 1000).toFixed(2), 'g/kg', x.local ? `就地 RH ${s.rh}%` : '依送風目標露點');
      } else if (s.type === 'FAN') {
        k = kv('風機熱', fx(x.q), 'kW', x.motorIn ? '含馬達損失' : '僅軸功率') + kv('軸／電功率', `${fx(x.shaft)}/${fx(x.elec)}`, 'kW', `η 風機 ${s.effFan}%・馬達 ${s.effMotor}%`) + kv('實際風量', fx(x.cmh, 0), 'm³/h', `全壓 ${x.dp} Pa`);
      }
      const msgs = r.errs.map(e => `<span class="bad">✕ ${esc(e)}</span>`).concat(r.warns.map(w => `<span class="warn">! ${esc(w.t)}</span>`), r.notes.map(n => `<span>${esc(n)}</span>`)).join('');
      return `<div class="pc-pc" style="--sc:${ty.c}">${head}<small>${ty.n}${ctl}</small></div>
        <div class="pc-flow">${box(a, P)}<div class="pc-arrow"><span>${sg(dT)} K</span><i></i><span>${Math.abs(dW) < 0.005 ? 'W 不變' : sg(dW, 2) + ' g/kg'}</span></div>${box(o, P)}</div>
        <div class="pc-kvs">${k}</div>${msgs ? `<div class="pc-msgs">${msgs}</div>` : ''}</div>`;
    }).join('') + '<p class="pc-foot">冷卻負荷已扣除凝結水焓（ASHRAE 式 47）；顯熱以出口含濕量的濕空氣比熱計。排數以 ε-NTU 估算（濕盤管用焓勢法；每排 NTU 取 Carrier 旁通因子並乘 φ），正式選型請以盤管廠商軟體確認。</p>';
  }

  function pStates(c) {
    const P = c.P, rows = pointsOf(c).map(p => ({ k: p.k, nm: p.nm, s: p.s }));
    if (c.demand) rows.push({ k: '◇', nm: '需求送風（室內負荷）', s: c.demand });
    return `<table class="pc-tbl"><thead><tr><th>狀態點</th><th>DB °C</th><th>WB °C</th><th>DP °C</th><th>RH %</th><th>W g/kg</th><th>h kJ/kg</th><th>v m³/kg</th></tr></thead><tbody>${rows.map(r => {
      const p = props(r.s, P);
      return `<tr><td><b>${r.k}</b> ${esc(r.nm)}</td><td>${p.t.toFixed(2)}</td><td>${p.wb.toFixed(2)}</td><td>${p.dp.toFixed(2)}</td><td>${p.rh.toFixed(1)}</td><td>${(p.W * 1000).toFixed(3)}</td><td>${p.h.toFixed(2)}</td><td>${p.v.toFixed(4)}</td></tr>`;
    }).join('')}</tbody></table><p class="pc-foot">W、h、v 皆以每 kg 乾空氣計；大氣壓力 ${P.toFixed(3)} kPa；乾空氣質量流率 ${c.m.toFixed(3)} kg/s（全程守恆）。</p>`;
  }

  function waterRows() {
    const out = [];
    [['CHW_L', 'COOL'], ['CHW_M', 'COOL'], ['HW', 'HEAT']].forEach(([k, ty]) => {
      const uses = D.stages.map((s, i) => ({ s, i })).filter(({ s }) => s.type === ty && (ty === 'COOL' ? (s.circuit || 'CHW_L') === k : s.src !== 'ELEC'));
      if (!uses.length) return;
      const sum = season => uses.reduce((a, { i }) => { const r = R[season].stages[i]; return a + (r.on && r.active ? r.res.Q : 0); }, 0);
      const qs = sum('summer'), qw = sum('winter'), q = Math.max(qs, qw), wc = D.water[k];
      const tin = num(wc.tin, 7), tout = num(wc.tout, 12), Tm = (tin + tout) / 2;
      const lpm = q / (cpW(Tm) * Math.max(0.1, Math.abs(tin - tout))) / rhoW(Tm) * 60000;
      out.push({ wc, names: uses.map(u => u.s.name).join('、'), tin, tout, qs, qw, lpm, by: qs >= qw ? '夏季' : '冬季', pipe: pipeSel(lpm, Tm) });
    });
    return out;
  }
  function pWater() {
    const rows = waterRows();
    if (!rows.length) return '<p class="pc-empty">目前沒有使用水路的盤管。</p>';
    const lim = vLim();
    return `<table class="pc-tbl"><thead><tr><th>水路</th><th>進→出 °C</th><th>夏季 kW</th><th>冬季 kW</th><th>設計水量 LPM</th><th>建議管徑</th><th>流速 m/s</th><th>摩擦 Pa/m</th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${r.wc.name}</b><small>${esc(r.names)}</small></td><td>${r.tin} → ${r.tout}</td><td>${r.qs > 0 ? fx(r.qs) : '—'}</td><td>${r.qw > 0 ? fx(r.qw) : '—'}</td><td>${fx(r.lpm, 0)}<small>${r.by}決定</small></td><td><b>${r.pipe ? r.pipe.nm : '—'}</b></td><td>${r.pipe ? r.pipe.v.toFixed(2) : '—'}</td><td>${r.pipe ? r.pipe.dp.toFixed(0) : '—'}</td></tr>`).join('')}</tbody></table>
      <p class="pc-foot">管徑：碳鋼 SCH40，取同時滿足流速上限（≤50A ${lim[0]}／65–250A ${lim[1]}／≥300A ${lim[2]} m/s）與摩擦 ≤ ${D.basis.maxPaPerM} Pa/m 的最小管徑；水性質依平均水溫。此為單台主管，分支管請依盤管接管尺寸。</p>`;
  }

  function selRows() {
    const mx = (i, f) => { let best = null; ['summer', 'winter'].forEach(k => { const r = R[k].stages[i]; if (!r.on || !r.active) return; const v = f(r.res); if (v != null && (best == null || Math.abs(v) > Math.abs(best.v))) best = { v, k }; }); return best; };
    return D.stages.map((s, i) => {
      const t = s.type;
      return {
        s, i,
        load: mx(i, x => t === 'COOL' || t === 'HEAT' || t === 'STEAM' ? x.Q : t === 'FAN' ? x.q : t === 'WASH' ? x.dH : null),
        hum: mx(i, x => t === 'COOL' ? x.dh : t === 'WASH' ? x.hum : t === 'STEAM' ? x.kg : null),
        lpm: mx(i, x => x.lpm != null ? x.lpm : null),
        rows: mx(i, x => x.rows != null ? x.rows : null),
        vel: mx(i, x => x.vel != null ? x.vel : null)
      };
    });
  }
  function pSelect() {
    const cell = (b, d, tag = true) => b ? `${fx(b.v, d)}${tag ? `<small>${SN[b.k]}</small>` : ''}` : '—';
    return `<table class="pc-tbl"><thead><tr><th>處理段</th><th>選型負荷 kW</th><th>RT</th><th>除／加濕 kg/h</th><th>水量 LPM</th><th>估計排數</th><th>迎風 m/s</th></tr></thead><tbody>${selRows().map(r => `<tr><td><b>${r.i + 1}</b> ${esc(r.s.name)}<small>${TY[r.s.type].n}</small></td><td>${cell(r.load, 1)}</td><td>${r.s.type === 'COOL' && r.load ? fx(r.load.v / 3.5169) : '—'}</td><td>${cell(r.hum, 1)}</td><td>${cell(r.lpm, 0)}</td><td>${r.rows ? r.rows.v + ' 排' : '—'}</td><td>${cell(r.vel, 2, false)}</td></tr>`).join('')}</tbody></table>
      <p class="pc-foot">每一段取夏、冬兩工況中較大者作為選型值，並標示由哪一季決定。</p>`;
  }

  function pChecks(c) {
    return `<div class="pc-cks">${c.checks.map(x => `<div class="pc-ck ${x.lv}"><i>${x.lv === 'ok' ? '✓' : x.lv === 'warn' ? '!' : '✕'}</i><div><b>${esc(x.t)}</b><small>${esc(x.d)}</small></div><em>${x.lv === 'ok' ? '通過' : x.lv === 'warn' ? '注意' : '不通過'}</em></div>`).join('')}</div>`;
  }

  /* ───────── 全年能耗（EPW） ───────── */
  function parseEPW(text, name) {
    const lines = text.split(/\r?\n/), hrs = [];
    for (let i = 8; i < lines.length; i++) {
      const c = lines[i].split(','); if (c.length < 8) continue;
      const db = parseFloat(c[6]), dp = parseFloat(c[7]), mo = parseInt(c[1], 10);
      if (isFinite(db) && isFinite(dp) && db < 70 && dp < 70) hrs.push({ mo, db, dp: Math.min(dp, db) });
    }
    const loc = (lines[0] || '').split(',');
    return { name, loc: [loc[1], loc[3]].filter(Boolean).join(', '), hrs };
  }
  function annualRun() {
    const P = patm(), A = D.annual, co = num(A.changeover, 18), sel = selRows();
    const st = D.stages.map(() => ({ h: 0, e: 0, pk: 0, over: 0 }));
    const T = { coolL: 0, coolM: 0, hw: 0, eh: 0, steamQ: 0, steamKg: 0, washKg: 0, cond: 0, fan: 0 };
    const mon = Array.from({ length: 12 }, () => ({ cool: 0, heat: 0, hum: 0, elec: 0 }));
    EPW.hrs.forEach(hr => {
      const season = hr.db >= co ? 'summer' : 'winter';
      const oa = mk(hr.db, Math.min(Wpw(pws(hr.dp), P), Ws(hr.db, P)), P);
      const c = chain(season, oa, R[season].m, P), M = mon[(hr.mo - 1 + 12) % 12];
      let el = 0;
      c.stages.forEach((r, i) => {
        if (!r.on || !r.active) return;
        const x = r.res, s = r.s, q = s.type === 'FAN' ? x.elec : s.type === 'WASH' ? Math.abs(x.hum) : s.type === 'STEAM' ? x.kg : x.Q;
        const a = st[i]; a.h++; a.e += q; a.pk = Math.max(a.pk, q);
        const des = sel[i].load ? Math.abs(sel[i].load.v) : 0;
        if (s.type !== 'WASH' && s.type !== 'STEAM' && des > 0 && x.Q != null && x.Q > des * 1.001) a.over++;
        if (s.type === 'COOL') { if ((s.circuit || 'CHW_L') === 'CHW_M') { T.coolM += x.Q; el += x.Q / num(A.copM, 6); } else { T.coolL += x.Q; el += x.Q / num(A.copL, 5); } T.cond += x.dh; M.cool += x.Q; }
        if (s.type === 'HEAT') { if (x.elec) { T.eh += x.Q; el += x.Q; } else { T.hw += x.Q; el += x.Q / num(A.copHW, 3); } M.heat += x.Q; }
        if (s.type === 'STEAM') { T.steamQ += x.Q; T.steamKg += x.kg; el += x.Q / num(A.steamEff, 1); M.heat += x.Q; M.hum += x.kg; }
        if (s.type === 'WASH') { if (x.hum > 0) { T.washKg += x.hum; M.hum += x.hum; } else T.cond -= x.hum; }
        if (s.type === 'FAN') { T.fan += x.elec; el += x.elec; }
      });
      M.elec += el;
    });
    const elec = mon.reduce((a, m) => a + m.elec, 0);
    return { st, T, mon, elec, cost: elec * num(A.price, 4), n: EPW.hrs.length };
  }
  function pAnnual() {
    if (!EPW) return `<div class="pc-empty"><b>尚未載入氣象檔</b><p>載入 EPW 逐時氣象檔（8760 小時）後，會以同一套控制邏輯逐時模擬，算出全年冷卻、加熱、加濕、凝結水與耗電，並統計超過設計選型的時數。</p><button class="pc-btn" onclick="document.getElementById('pc-epw').click()">載入 EPW 氣象檔</button><p class="pc-hint">可使用 climate.onebuilding.org 的 TMYx 檔。</p></div>`;
    if (!ANN) ANN = annualRun();
    const a = ANN, T = a.T, MWh = x => fx(x / 1000, 1);
    const tiles = [['冷卻（CHW-L）', MWh(T.coolL), 'MWh'], ['冷卻（CHW-M）', MWh(T.coolM), 'MWh'], ['熱水加熱', MWh(T.hw), 'MWh'], ['電熱', MWh(T.eh), 'MWh'], ['蒸汽', fx(T.steamKg / 1000, 1), 't'], ['水洗加濕', fx(T.washKg / 1000, 1), 't'], ['凝結水', fx(T.cond / 1000, 1), 't'], ['風機', MWh(T.fan), 'MWh'], ['總耗電', MWh(a.elec), 'MWh'], ['電費', fx(a.cost / 10000, 1), '萬元']]
      .map(([l, v, u]) => `<div class="pc-kv"><span>${l}</span><b>${v}<small>${u}</small></b></div>`).join('');
    const rows = D.stages.map((s, i) => { const x = a.st[i], u = s.type === 'WASH' || s.type === 'STEAM' ? 'kg/h' : 'kW', eu = s.type === 'WASH' || s.type === 'STEAM' ? 't' : 'MWh'; return `<tr><td><b>${i + 1}</b> ${esc(s.name)}</td><td>${fx(x.h, 0)}</td><td>${fx(x.e / 1000, 1)} ${eu}</td><td>${fx(x.pk, 1)} ${u}</td><td>${x.over ? `<span class="pc-tag warn">${x.over}</span>` : '0'}</td></tr>`; }).join('');
    const mrows = a.mon.map((m, i) => `<tr><td>${i + 1} 月</td><td>${fx(m.cool / 1000, 1)}</td><td>${fx(m.heat / 1000, 1)}</td><td>${fx(m.hum / 1000, 2)}</td><td>${fx(m.elec / 1000, 1)}</td></tr>`).join('');
    return `<p class="pc-foot">氣象檔：<b>${esc(EPW.name)}</b> ${esc(EPW.loc)}・${a.n} 小時・換季 ${D.annual.changeover} °C・定風量（各季設計 ṁ）</p>
      <div class="pc-kvs">${tiles}</div>
      <div class="pc-g2t"><table class="pc-tbl"><thead><tr><th>處理段</th><th>運轉時數 h</th><th>全年量</th><th>尖峰</th><th>超過選型 h</th></tr></thead><tbody>${rows}</tbody></table>
      <table class="pc-tbl"><thead><tr><th>月份</th><th>冷卻 MWh</th><th>加熱 MWh</th><th>加濕 t</th><th>耗電 MWh</th></tr></thead><tbody>${mrows}</tbody></table></div>
      <p class="pc-foot">耗電＝冷卻量／冰水 COP＋熱水加熱／熱源 COP＋電熱＋蒸汽熱量／效率＋風機電功率；電費依 ${D.annual.price} 元/kWh 估算。</p>`;
  }
  function loadEPW(ev) {
    const f = ev.target.files && ev.target.files[0]; if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      const e = parseEPW(String(rd.result), f.name);
      if (e.hrs.length < 100) { alert('無法解析 EPW 檔（逐時資料不足）'); return; }
      EPW = e; ANN = null; UI.tab = 'annual';
      const stl = $('pc-epw-st'); if (stl) stl.textContent = `${f.name}（${e.hrs.length} h）`;
      $('pc-panel').innerHTML = '<p class="pc-empty">逐時模擬中…</p>';
      setTimeout(paint, 30);
    };
    rd.readAsText(f);
    ev.target.value = '';
  }

  /* ───────── Excel（CSV）匯出 ───────── */
  function exportCSV() {
    if (!R) return;
    const L = [], q = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }, row = (...a) => L.push(a.map(q).join(','));
    row('空氣線圖 — 空調箱處理過程・盤管負荷・水路核算'); row('專案', D.project.name); row('系統編號／備註', D.project.sub);
    row('系統型式', D.system === 'AHU' ? `AHU 回風混合（外氣比 ${D.oaPct}%）` : 'MAU 全外氣'); row('設計風量 CMH', D.airflow); row('風量基準', { fan: '送風機入口實際', inlet: '第 1 點實際', std: '標準空氣 1.2 kg/m³' }[D.flowBasis]);
    row('盤管迎風 mm', `${D.coilW} × ${D.coilH}`, '面積 m²', faceA().toFixed(2)); row('大氣壓力 kPa', patm().toFixed(3));
    row('送風目標', `${D.target.db}±${D.target.dbTol} °C`, D.target.checkRh ? `${D.target.rh}±${D.target.rhTol} %` : '不核對 RH');
    ['summer', 'winter'].forEach(k => {
      const c = R[k], P = c.P;
      row(''); row(`【${SN[k]}】`, `乾空氣 ${c.m.toFixed(3)} kg/s`, `冷卻 ${c.tot.cool.toFixed(1)} kW`, `加熱 ${(c.tot.heat + c.tot.steamQ).toFixed(1)} kW`, `除濕 ${c.tot.dehum.toFixed(1)} kg/h`, `加濕 ${c.tot.hum.toFixed(1)} kg/h`, `風機 ${c.tot.fan.toFixed(1)} kW`);
      row('狀態點', '名稱', 'DB °C', 'WB °C', 'DP °C', 'RH %', 'W g/kg', 'h kJ/kg', 'v m³/kg');
      const pts = pointsOf(c).map(p => [p.k, p.nm, p.s]); if (c.demand) pts.push(['◇', '需求送風（室內負荷）', c.demand]);
      pts.forEach(([kk, nm, s]) => { const p = props(s, P); row(kk, nm, p.t.toFixed(2), p.wb.toFixed(2), p.dp.toFixed(2), p.rh.toFixed(1), (p.W * 1000).toFixed(3), p.h.toFixed(2), p.v.toFixed(4)); });
      row('處理段', '類型', '狀態', '負荷 kW', '顯熱 kW', '潛熱 kW', '除/加濕 kg/h', 'ADP °C', 'BF', '排數', '迎風 m/s', '水量 LPM', '管徑', '備註');
      c.stages.forEach(r => {
        const s = r.s;
        if (!r.on || !r.active) { row(`${r.i + 1} ${s.name}`, TY[s.type].n, r.on ? '未作動' : '本季停用', '', '', '', '', '', '', '', '', '', '', r.msg || ''); return; }
        const x = r.res;
        row(`${r.i + 1} ${s.name}`, TY[s.type].n, '運轉', (x.Q ?? x.q ?? x.dH ?? 0).toFixed(1), x.Qs != null ? x.Qs.toFixed(1) : '', x.Ql != null ? x.Ql.toFixed(1) : '',
          x.dh != null ? x.dh.toFixed(1) : x.hum != null ? x.hum.toFixed(1) : x.kg != null ? x.kg.toFixed(1) : '', x.adp != null ? x.adp.toFixed(1) : '', x.bf != null ? x.bf.toFixed(3) : '',
          x.rows ?? '', x.vel != null ? x.vel.toFixed(2) : '', x.lpm != null ? x.lpm.toFixed(0) : '', x.pipe ? x.pipe.nm : '', [...r.errs, ...r.warns.map(w => w.t), ...r.notes].join('；'));
      });
      row('檢核', '結果', '說明'); c.checks.forEach(x => row(x.t, { ok: '通過', warn: '注意', bad: '不通過' }[x.lv], x.d));
    });
    row(''); row('【水路與管徑】'); row('水路', '盤管', '進→出 °C', '夏季 kW', '冬季 kW', '設計水量 LPM', '決定季', '管徑', '流速 m/s', '摩擦 Pa/m');
    waterRows().forEach(r => row(r.wc.name, r.names, `${r.tin}→${r.tout}`, r.qs.toFixed(1), r.qw.toFixed(1), r.lpm.toFixed(0), r.by, r.pipe ? r.pipe.nm : '', r.pipe ? r.pipe.v.toFixed(2) : '', r.pipe ? r.pipe.dp.toFixed(0) : ''));
    row(''); row('【選型彙總（兩季取大）】'); row('處理段', '選型負荷 kW', '季', '除/加濕 kg/h', '水量 LPM', '排數', '迎風 m/s');
    selRows().forEach(r => row(`${r.i + 1} ${r.s.name}`, r.load ? r.load.v.toFixed(1) : '', r.load ? SN[r.load.k] : '', r.hum ? r.hum.v.toFixed(1) : '', r.lpm ? r.lpm.v.toFixed(0) : '', r.rows ? r.rows.v : '', r.vel ? r.vel.v.toFixed(2) : ''));
    if (EPW) {
      if (!ANN) ANN = annualRun();
      const T = ANN.T; row(''); row('【全年能耗】', EPW.name, `${ANN.n} h`);
      row('冷卻 CHW-L MWh', (T.coolL / 1000).toFixed(1), '冷卻 CHW-M MWh', (T.coolM / 1000).toFixed(1), '熱水 MWh', (T.hw / 1000).toFixed(1), '電熱 MWh', (T.eh / 1000).toFixed(1));
      row('蒸汽 t', (T.steamKg / 1000).toFixed(1), '水洗加濕 t', (T.washKg / 1000).toFixed(1), '凝結水 t', (T.cond / 1000).toFixed(1), '風機 MWh', (T.fan / 1000).toFixed(1));
      row('總耗電 MWh', (ANN.elec / 1000).toFixed(1), '電費 元', ANN.cost.toFixed(0));
    }
    const blob = new Blob(['﻿' + L.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `空氣線圖_${D.project.sub || D.project.name || D.system}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ───────── 操作 ───────── */
  const PSY = window.PSY = {
    season(s) { UI.season = s; paint(); },
    tab(t) { UI.tab = t; paint(); },
    show(k, v) { UI.show[k] = v; paint(); },
    sys(s) { D.system = s; renderAside(); compute(); },
    collapse(v) { UI.collapsed = v; paint(); },
    add(t) { const s = NEW[t](); s.id = uid(); D.stages.push(s); renderAside(); compute(); },
    del(id) { D.stages = D.stages.filter(s => s.id !== id); renderAside(); compute(); },
    mv(id, d) { const i = D.stages.findIndex(s => s.id === id), j = i + d; if (i < 0 || j < 0 || j >= D.stages.length) return; [D.stages[i], D.stages[j]] = [D.stages[j], D.stages[i]]; renderAside(); compute(); },
    tpl(k) { if (!TPL[k]) return; const keep = { project: D.project, flowBasis: D.flowBasis, pressureMode: D.pressureMode, altitude: D.altitude, pressure: D.pressure, water: D.water, basis: D.basis, annual: D.annual }; D = fromTpl(k, keep); renderAside(); compute(); },
    proj(k, v) { D.project[k] = v; try { localStorage.setItem(LS_KEY, JSON.stringify(D)); } catch (e) { /* ignore */ } },
    exportCSV, render: compute
  };
  window.psyExportCSV = exportCSV;

  function init() {
    const root = $('tab-psychart'); if (!root || !$('pc-aside')) return;
    $('pc-pname').value = D.project.name || ''; $('pc-psub').value = D.project.sub || '';
    const tp = $('pc-tpl');
    tp.innerHTML = '<option value="">範本 ▾</option>' + Object.entries(TPL).map(([k, t]) => `<option value="${k}">${t.label} — ${t.sub}</option>`).join('');
    tp.addEventListener('change', () => { if (tp.value && confirm(`套用範本「${TPL[tp.value].label}」？目前的處理段與條件會被取代（水路、設計基準保留）。`)) PSY.tpl(tp.value); tp.value = ''; });
    const as = $('pc-aside');
    as.addEventListener('input', onInput); as.addEventListener('change', onInput);
    // 拖曳排序
    let dragI = null;
    as.addEventListener('dragstart', e => { const h = e.target.closest('[data-drag]'); if (!h) return; dragI = +h.dataset.drag; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragI)); });
    as.addEventListener('dragover', e => { if (dragI == null) return; const c = e.target.closest('.pc-stg'); if (c) { e.preventDefault(); as.querySelectorAll('.pc-stg.over').forEach(x => x.classList.remove('over')); c.classList.add('over'); } });
    as.addEventListener('drop', e => {
      const c = e.target.closest('.pc-stg'); if (dragI == null || !c) return; e.preventDefault();
      const j = D.stages.findIndex(s => s.id === c.dataset.card); const [m] = D.stages.splice(dragI, 1); D.stages.splice(j, 0, m); dragI = null; renderAside(); compute();
    });
    as.addEventListener('dragend', () => { dragI = null; as.querySelectorAll('.pc-stg.over').forEach(x => x.classList.remove('over')); });
    $('pc-svg-wrap').addEventListener('mousemove', hover);
    $('pc-svg-wrap').addEventListener('mouseleave', () => { $('pc-hover').innerHTML = HINT; });
    $('pc-epw').addEventListener('change', loadEPW);
    renderAside(); compute();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
