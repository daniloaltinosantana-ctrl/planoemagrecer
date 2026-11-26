/* app.js — interface, armazenamento e backup */
(function () {
  'use strict';
  const M = window.Modelo;
  const $ = id => document.getElementById(id);

  const DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const VISTAS = [['frente', 'Frente'], ['lado', 'Lado'], ['costas', 'Costas']];
  /* dentro do visualizador do Claude (ponte) ou instalado como app (GitHub Pages) */
  const EMBUTIDO = (() => { try { return window.self !== window.top; } catch (e) { return true; } })() || !!window.claude;
  const LEMBRETE_BACKUP_DIAS = EMBUTIDO ? 7 : 14;
  const downloadsPronto = (window.claude && window.claude.use) ? window.claude.use('downloads').catch(() => null) : Promise.resolve(null);

  /* ================= utilidades ================= */
  const num = v => v.toFixed(1).replace('.', ',');
  const kg = v => (Number.isInteger(v) ? String(v) : num(v));
  /* valor para campo de edição: sem arredondar, para não regravar 116,75 como 116,8 */
  const campo = v => String(v).replace('.', ',');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function dec(v) {
    if (v == null) return null;
    const x = parseFloat(String(v).trim().replace(',', '.'));
    return Number.isFinite(x) ? x : null;
  }
  const isoData = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const deIso = s => new Date(s + 'T12:00:00');
  const fmtData = d => d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
  const fmtMes = d => d.toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('. de ', '/').replace(' de ', '/');
  const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);
  function adiar(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  /* URLs de blobs, liberadas por grupo para não vazar memória */
  const pools = {};
  function urlDe(pool, blob) { const u = URL.createObjectURL(blob); (pools[pool] = pools[pool] || []).push(u); return u; }
  function liberar(pool) { (pools[pool] || []).forEach(u => URL.revokeObjectURL(u)); pools[pool] = []; }

  /* confirmação em dois toques */
  function doisToques(btn, textoConfirma, acao) {
    const original = btn.textContent;
    btn.addEventListener('click', async () => {
      if (btn.dataset.armado !== '1') {
        btn.dataset.armado = '1'; btn.textContent = textoConfirma; btn.classList.add('confirma');
        setTimeout(() => { if (btn.dataset.armado === '1') { btn.dataset.armado = ''; btn.textContent = original; btn.classList.remove('confirma'); } }, 4000);
        return;
      }
      btn.dataset.armado = ''; btn.textContent = original; btn.classList.remove('confirma');
      await acao();
    });
  }

  /* ================= IndexedDB ================= */
  let db;
  function abrirDB() {
    return new Promise((ok, erro) => {
      const r = indexedDB.open('registro', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('semanas')) d.createObjectStore('semanas', { keyPath: 'n' });
        if (!d.objectStoreNames.contains('fotos')) d.createObjectStore('fotos', { keyPath: 'id' }).createIndex('n', 'n');
        if (!d.objectStoreNames.contains('mini')) d.createObjectStore('mini', { keyPath: 'n' });
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => erro(r.error);
    });
  }
  const pr = r => new Promise((ok, erro) => { r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });
  const ler = (loja, fn) => pr(fn(db.transaction(loja, 'readonly').objectStore(loja)));
  function escrever(lojas, fn) {
    return new Promise((ok, erro) => {
      const t = db.transaction(lojas, 'readwrite');
      fn(Array.isArray(lojas) ? n => t.objectStore(n) : t.objectStore(lojas));
      t.oncomplete = () => ok();
      t.onerror = () => erro(t.error);
      t.onabort = () => erro(t.error || new Error('transação abortada'));
    });
  }

  /* ================= estado ================= */
  let perfil = null, semanas = {}, minis = {}, ultimoBackup = null;

  async function carregarTudo() {
    perfil = (await ler('kv', s => s.get('perfil'))) || null;
    /* completa campos ausentes (perfil de versão antiga ou backup incompleto) para o app não travar */
    if (perfil) {
      const pad = perfilPadrao();
      for (const k in pad) if (perfil[k] === undefined || (Array.isArray(pad[k]) && !Array.isArray(perfil[k]))) perfil[k] = pad[k];
    }
    ultimoBackup = (await ler('kv', s => s.get('ultimoBackup'))) || null;
    semanas = {}; (await ler('semanas', s => s.getAll())).forEach(x => { semanas[x.n] = x; });
    minis = {}; (await ler('mini', s => s.getAll())).forEach(x => { minis[x.n] = x.blob; });
    const bp = await ler('kv', s => s.get('backupPronto'));
    arquivoBackup = bp ? new File([bp.blob], bp.nome, { type: 'application/zip' }) : null;
    backupGerado = bp ? bp.gerado : null;
  }

  /* ================= modelo aplicado ================= */
  const pontos = () => Object.values(semanas).filter(s => typeof s.peso === 'number').sort((a, b) => a.n - b.n);
  const med = (s, k) => (s && s.medidas ? s.medidas[k] : null);
  const gordura = s => (s ? M.gorduraPct(perfil, s.cintura, med(s, 'pescoco'), med(s, 'quadril')) : null);

  function massaMagra() {
    for (const s of pontos()) { const g = gordura(s); if (g !== null) return s.peso * (1 - g / 100); }
    return M.magraBoer(perfil, perfil.pesoInicial);
  }
  function horizonte() {
    const s = M.semanasAte(perfil, perfil.pesoInicial, massaMagra(), perfil.zonaMin);
    let h = Math.min(104, Math.max(26, Math.ceil(((s == null ? 52 : s) + 2) / 13) * 13));
    const p = pontos();
    if (p.length) h = Math.max(h, p[p.length - 1].n + 4);
    return h;
  }
  function dataDaSemana(n) { const d = deIso(perfil.inicio); d.setDate(d.getDate() + Math.round(n * 7)); return d; }

  function previsao(alvo) {
    const m = massaMagra(), p = pontos();
    if (!p.length) {
      const s = M.semanasAte(perfil, perfil.pesoInicial, m, alvo);
      return s === null ? { tipo: 'travada' } : { tipo: 'plano', semana: s };
    }
    const u = p[p.length - 1];
    if (u.peso <= alvo) return { tipo: 'batida', semana: p.find(x => x.peso <= alvo).n };
    if (estagnado()) return { tipo: 'travada' };
    const r = tendencia();
    if (r) { const s = (alvo - r.b) / r.m; if (s > u.n && s < u.n + 260) return { tipo: 'real', semana: s }; }
    const s = M.semanasAte(perfil, u.peso, m, alvo);
    return s === null ? { tipo: 'travada' } : { tipo: 'modelo', semana: u.n + s };
  }
  /* tendência recente: 6 semanas para projetar, 4 para detectar platô */
  const tendencia = () => M.regressao(pontos().slice(-6));
  function estagnado() { const r = M.regressao(pontos().slice(-4)); return !!(r && r.m > -0.08); }
  const FONTE = { plano: 'pelo plano', modelo: 'pelo modelo, a partir do peso atual', real: 'pelo seu ritmo real' };

  function medidasDoPerfil() {
    const base = [['pescoco', 'Pescoço'], ['peito', 'Peito'], ['braco', 'Braço D'], ['coxa', 'Coxa D'], ['panturrilha', 'Panturrilha D']];
    if (perfil.sexo === 'F') base.splice(1, 0, ['quadril', 'Quadril']);
    return base;
  }

  /* layout de fotos: quais slots existem em cada dia */
  function slotsDoDia(i) {
    const out = [];
    for (let k = 1; k <= perfil.refeicoes; k++) out.push(['d' + i + '.r' + k, perfil.refeicoes === 1 ? 'Refeição' : 'Ref ' + k]);
    if (perfil.academia.includes(i)) out.push(['d' + i + '.ac', 'Academia']);
    if (perfil.cardio.includes(i)) out.push(['d' + i + '.cd', 'Cardio']);
    return out;
  }
  function slotsValidos() {
    const set = new Set(VISTAS.map(([k]) => 'prog.' + k));
    for (let i = 0; i < 7; i++) slotsDoDia(i).forEach(([k]) => set.add(k));
    return set;
  }
  const esperado = () => ({ ref: perfil.refeicoes * 7, ac: perfil.academia.length, cd: perfil.cardio.length, prog: 3 });
  function contar(slots) {
    const val = slotsValidos(), c = { ref: 0, ac: 0, cd: 0, prog: 0 };
    slots.forEach(s => {
      if (!val.has(s)) return;
      if (s.startsWith('prog.')) c.prog++;
      else { const k = s.split('.')[1]; if (k[0] === 'r') c.ref++; else if (k === 'ac') c.ac++; else if (k === 'cd') c.cd++; }
    });
    return c;
  }
  function aderencia(s) {
    const e = esperado(), total = e.ref + e.ac + e.cd + e.prog;
    const c = s.contagens || { ref: 0, ac: 0, cd: 0, prog: 0 };
    const feitos = Math.min(c.ref, e.ref) + Math.min(c.ac, e.ac) + Math.min(c.cd, e.cd) + Math.min(c.prog, 3);
    return total ? feitos / total : 0;
  }

  function proximaSemana() {
    const ns = Object.keys(semanas).map(Number).sort((a, b) => a - b);
    const aberta = ns.find(n => typeof semanas[n].peso !== 'number');
    if (aberta !== undefined) return { n: aberta, aberta: true };
    return { n: ns.length ? ns[ns.length - 1] + 1 : 0, aberta: false };
  }

  /* ================= painel ================= */
  async function renderPainel() {
    liberar('painel');
    $('painel').hidden = false; $('barra').hidden = false;
    $('subtitulo').textContent = [perfil.nome || null, perfil.altura + ' cm', perfil.idade + ' anos', 'início em ' + num(perfil.pesoInicial) + ' kg'].filter(Boolean).join(' · ');
    const px = proximaSemana();
    $('abrir').textContent = (px.aberta ? 'Continuar semana ' : 'Registrar semana ') + px.n;
    lembreteBackup();
    faixa();
    conteudo();
  }

  function lembreteBackup() {
    const el = $('lembrete');
    const temDados = Object.keys(semanas).length > 0;
    const dias = ultimoBackup ? Math.floor((Date.now() - ultimoBackup) / 864e5) : null;
    if (!temDados || (dias !== null && dias < LEMBRETE_BACKUP_DIAS)) { el.innerHTML = ''; return; }
    el.innerHTML = `<button class="lembrete" type="button" id="irBackup"><span>${dias === null ? 'Nenhum backup feito ainda' : 'Último backup há ' + plural(dias, 'dia', 'dias')}</span><b>Fazer agora</b></button>`;
    $('irBackup').onclick = () => { const b = $('secBackup'); if (b) b.scrollIntoView({ behavior: 'smooth' }); };
  }

  /* ---------- faixa de fotos de frente ---------- */
  function faixa() {
    const el = $('faixaBloco');
    const ns = Object.keys(minis).map(Number).filter(n => semanas[n]).sort((a, b) => a - b);
    if (!ns.length) {
      el.innerHTML = '<div class="faixa-vazia"><p>A linha do tempo aparece aqui assim que você registrar a primeira foto de frente.</p></div>';
      return;
    }
    const comPeso = ns.filter(n => typeof semanas[n].peso === 'number');
    const base = comPeso.length ? semanas[comPeso[0]] : null;
    const ult = ns[ns.length - 1];
    el.innerHTML = '<div class="faixa">' + ns.map(n => {
      const s = semanas[n];
      const temPeso = typeof s.peso === 'number';
      let v;
      if (!temPeso) v = '<span class="neutro">em andamento</span>';
      else if (!base || n === base.n) v = '<span class="neutro">ponto de partida</span>';
      else { const d = s.peso - base.peso; v = `<span class="${d < 0 ? 'dn' : d > 0 ? 'up' : 'neutro'}">${d > 0 ? '+' : d < 0 ? '−' : ''}${num(Math.abs(d))} kg</span>`; }
      return `<button class="quadro${n === ult ? ' hoje' : ''}" type="button" data-ver="${n}">
        <figure><img src="${urlDe('painel', minis[n])}" alt="Semana ${n}"><figcaption><b>Semana ${n}</b>${temPeso ? num(s.peso) + ' kg' : '—'}</figcaption></figure>
        <div class="var">${v}</div></button>`;
    }).join('') + '</div>' + placar(comPeso);
    el.querySelectorAll('[data-ver]').forEach(b => b.addEventListener('click', () => abrirVisor(+b.dataset.ver)));
    const f = el.querySelector('.faixa'); if (f) requestAnimationFrame(() => { f.scrollLeft = f.scrollWidth; });
  }

  function placar(ns) {
    if (ns.length < 2) return '';
    const a = semanas[ns[0]], b = semanas[ns[ns.length - 1]], partes = [];
    const dk = b.peso - a.peso;
    if (Math.abs(dk) >= 0.05) partes.push(`<b>${dk < 0 ? '−' : '+'}${num(Math.abs(dk))} kg</b>`);
    if (a.cintura && b.cintura && Math.abs(b.cintura - a.cintura) >= 0.05) partes.push(`<b>${b.cintura < a.cintura ? '−' : '+'}${num(Math.abs(b.cintura - a.cintura))} cm</b> de cintura`);
    const ga = gordura(a), gb = gordura(b);
    if (ga !== null && gb !== null && Math.abs(gb - ga) >= 0.05) partes.push(`<b>${gb < ga ? '−' : '+'}${num(Math.abs(gb - ga))} p.p.</b> de gordura`);
    if (!partes.length) return '';
    return `<div class="placar">${partes.join(' · ')} entre a semana ${a.n} e a ${b.n}</div>`;
  }

  /* ---------- coluna de descida ---------- */
  function colunaDescida() {
    const p = pontos(), atual = p.length ? p[p.length - 1].peso : perfil.pesoInicial;
    const topo = Math.max(perfil.pesoInicial, atual) + 1.5, base = Math.min(perfil.zonaMin, atual) - 2.5;
    const H = 300, X = 4, W = 26;
    const y = v => 14 + ((topo - v) / (topo - base)) * H;
    const yIni = y(perfil.pesoInicial), yAt = y(atual);
    const naZona = atual <= perfil.zonaMax, metaOk = atual <= perfil.meta;
    const yZa = y(perfil.zonaMax), yZb = y(perfil.zonaMin);
    return `<svg width="96" height="${H + 28}" viewBox="0 0 96 ${H + 28}" aria-hidden="true">
      <rect x="${X}" y="14" width="${W}" height="${H}" rx="${W / 2}" fill="var(--trilho)"/>
      <rect x="${X - 8}" y="${yZa}" width="${W + 16}" height="${yZb - yZa}" rx="6" fill="var(--win)" opacity="${naZona ? 0.28 : 0.14}"/>
      <text x="${X + W + 12}" y="${(yZa + yZb) / 2 + 4}" fill="${naZona ? 'var(--win)' : 'var(--mut)'}" font-size="12" font-weight="500">${kg(perfil.zonaMin)}–${kg(perfil.zonaMax)}</text>
      <line x1="${X - 8}" y1="${y(perfil.meta)}" x2="${X + W + 50}" y2="${y(perfil.meta)}" stroke="${metaOk ? 'var(--win)' : 'var(--mut)'}" stroke-dasharray="3 4"/>
      <text x="${X + W + 12}" y="${y(perfil.meta) - 6}" fill="${metaOk ? 'var(--win)' : 'var(--mut)'}" font-size="12" font-weight="500">${kg(perfil.meta)} kg</text>
      <rect x="${X}" y="${yIni}" width="${W}" height="${Math.max(W, yAt - yIni + W / 2)}" rx="${W / 2}" fill="var(--accent)"/>
      <circle cx="${X + W / 2}" cy="${yAt}" r="9" fill="var(--accent)" stroke="#fff" stroke-width="3"/>
    </svg>`;
  }

  /* ---------- gráfico ---------- */
  function grafico() {
    const p = pontos(), HZ = horizonte();
    const W = 300, H = 158, PL = 30, PR = 30, PB = 22;
    const x = s => PL + (s / HZ) * (W - PL - PR);
    const lo = Math.floor(Math.min(perfil.zonaMin, ...p.map(d => d.peso)) - 2);
    const hi = Math.ceil(Math.max(perfil.pesoInicial, ...p.map(d => d.peso)) + 2);
    const y = v => 8 + ((hi - v) / (hi - lo)) * (H - PB - 8);

    const cints = p.filter(d => d.cintura).map(d => d.cintura);
    let yc = null, cLo, cHi;
    if (cints.length) { cHi = Math.ceil(Math.max(...cints) + 6); cLo = Math.floor(Math.min(...cints) - 24); yc = v => 8 + ((cHi - v) / (cHi - cLo)) * (H - PB - 8); }

    let ax = `<rect x="${PL}" y="${y(perfil.zonaMax)}" width="${W - PL - PR}" height="${y(perfil.zonaMin) - y(perfil.zonaMax)}" fill="var(--win)" opacity=".10"/>`;
    for (let k = Math.ceil(lo / 10) * 10; k <= hi; k += 10) {
      ax += `<line x1="${PL}" y1="${y(k)}" x2="${W - PR}" y2="${y(k)}" stroke="var(--rule)"/><text x="${PL - 6}" y="${y(k) + 4}" fill="var(--mut)" font-size="10" text-anchor="end">${k}</text>`;
    }
    if (yc) for (let c = Math.ceil(cLo / 10) * 10; c <= cHi; c += 10) ax += `<text x="${W - PR + 6}" y="${yc(c) + 4}" fill="var(--teal)" font-size="10">${c}</text>`;
    const passo = HZ <= 26 ? 6 : HZ <= 52 ? 13 : 26;
    for (let s = 0; s <= HZ; s += passo) ax += `<text x="${x(s)}" y="${H - 4}" fill="var(--mut)" font-size="10" text-anchor="middle">${s}</text>`;

    const curva = M.simular(perfil, perfil.pesoInicial, massaMagra(), HZ);
    const dPlano = curva.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(Math.max(lo, v)).toFixed(1)).join(' ');
    const dReal = p.map((d, i) => (i ? 'L' : 'M') + x(d.n).toFixed(1) + ' ' + y(d.peso).toFixed(1)).join(' ');
    const bolas = p.map(d => `<circle cx="${x(d.n).toFixed(1)}" cy="${y(d.peso).toFixed(1)}" r="3.2" fill="var(--accent)" stroke="var(--base)" stroke-width="1.2"/>`).join('');
    let cint = '';
    if (yc) {
      const pc = p.filter(d => d.cintura);
      cint = `<path d="${pc.map((d, i) => (i ? 'L' : 'M') + x(d.n).toFixed(1) + ' ' + yc(d.cintura).toFixed(1)).join(' ')}" fill="none" stroke="var(--teal)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` +
        pc.map(d => `<circle cx="${x(d.n).toFixed(1)}" cy="${yc(d.cintura).toFixed(1)}" r="2.2" fill="var(--base)" stroke="var(--teal)" stroke-width="1.8"/>`).join('');
    }
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Peso e cintura por semana">${ax}
      <path d="${dPlano}" fill="none" stroke="var(--plan)" stroke-width="1.6" stroke-dasharray="3 5" stroke-linecap="round"/>
      ${cint}${p.length ? `<path d="${dReal}" fill="none" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>` : ''}${bolas}</svg>`;
  }

  /* ---------- cartões de meta ---------- */
  function textoPrev(pv) {
    const p = pontos(), agora = p.length ? p[p.length - 1].n : 0;
    const rest = Math.max(0, Math.ceil(pv.semana - agora));
    return fmtMes(dataDaSemana(pv.semana)) + ' · ' + (rest === 0 ? 'esta semana' : 'faltam ' + plural(rest, 'semana', 'semanas'));
  }
  function cartaoMeta() {
    const pv = previsao(perfil.meta);
    let cls = '', txt;
    if (pv.tipo === 'batida') { cls = 'batida'; txt = 'Alcançada na semana ' + pv.semana; }
    else if (pv.tipo === 'travada') { cls = 'travada'; txt = 'Peso estável nos últimos registros. Sem previsão até a tendência mudar.'; }
    else txt = textoPrev(pv) + '<br>' + FONTE[pv.tipo];
    return `<div class="meta ${cls}"><div class="rot">Primeira meta</div><div class="alvo">${kg(perfil.meta)}<span> kg</span></div><div class="quando">${txt}</div></div>`;
  }
  function cartaoZona() {
    const lo = perfil.zonaMin, hi = perfil.zonaMax, p = pontos(), u = p[p.length - 1];
    const cab = `<div class="rot">Zona de chegada</div><div class="alvo">${kg(lo)}–${kg(hi)}<span> kg</span></div>`;
    if (u && u.peso <= hi) {
      return u.peso >= lo
        ? `<div class="meta batida">${cab}<div class="quando">Você está na zona de chegada.</div></div>`
        : `<div class="meta abaixo">${cab}<div class="quando">Abaixo da zona. Hora de pensar em manutenção.</div></div>`;
    }
    const a = previsao(hi), b = previsao(lo);
    if (a.tipo === 'travada' || b.tipo === 'travada') return `<div class="meta travada">${cab}<div class="quando">Peso estável nos últimos registros. Sem previsão até a tendência mudar.</div></div>`;
    return `<div class="meta">${cab}<div class="quando">${fmtMes(dataDaSemana(a.semana))} a ${fmtMes(dataDaSemana(b.semana))}<br>${FONTE[a.tipo]}</div></div>`;
  }

  /* ---------- composição e fita ---------- */
  function composicao(p) {
    const ult = p[p.length - 1], gAt = gordura(ult);
    if (gAt === null) return '';
    const prim = p.find(s => gordura(s) !== null);
    const mg = ult.peso * gAt / 100, mm = ult.peso - mg;
    const dv = (v, bom) => `<div class="dv ${Math.abs(v) < 0.05 ? 'neutro' : bom ? 'dn' : 'up'}">${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v))}`;
    let d1 = '', d2 = '', d3 = '';
    if (prim && prim.n !== ult.n) {
      const gI = gordura(prim), mgI = prim.peso * gI / 100, mmI = prim.peso - mgI;
      d1 = dv(gAt - gI, gAt < gI) + ' p.p.</div>';
      d2 = dv(mg - mgI, mg < mgI) + ' kg</div>';
      d3 = dv(mm - mmI, mm >= mmI) + ' kg</div>';
    }
    return `<section class="b"><div class="titulo">Composição corporal <em>Estimada por fita</em></div><div class="comp">
      <div class="cel"><div class="n">${num(gAt)}<span> %</span></div><div class="r">gordura</div>${d1}</div>
      <div class="cel"><div class="n">${num(mg)}<span> kg</span></div><div class="r">massa gorda</div>${d2}</div>
      <div class="cel"><div class="n">${num(mm)}<span> kg</span></div><div class="r">massa magra</div>${d3}</div></div></section>`;
  }
  function fita(p) {
    const ult = p[p.length - 1], prim = p[0];
    const lista = [['cintura', 'Cintura']].concat(medidasDoPerfil());
    const val = (s, k) => (k === 'cintura' ? s.cintura : med(s, k));
    const linhas = lista.map(([k, rot]) => {
      const v = val(ult, k);
      if (!v) return '';
      const i = val(prim, k);
      let d = '<span class="neutro">—</span>';
      if (i && prim.n !== ult.n) {
        const x = v - i, bom = (k === 'cintura' || k === 'quadril') ? x < 0 : x > 0;
        d = Math.abs(x) < 0.05 ? '<span class="neutro">0</span>' : `<span class="${bom ? 'dn' : 'up'}">${x > 0 ? '+' : '−'}${num(Math.abs(x))}</span>`;
      }
      return `<tr><td>${rot}</td><td>${i ? num(i) : '—'}</td><td class="at">${num(v)}</td><td>${d}</td></tr>`;
    }).join('');
    if (!linhas) return '';
    return `<section class="b"><div class="titulo">Medidas de fita <em>em centímetros</em></div><table class="fita">
      <tr><th>Local</th><th>Semana ${prim.n}</th><th>Agora</th><th>Var.</th></tr>${linhas}</table></section>`;
  }

  /* ---------- alvos e percurso ---------- */
  function alvos(ult) {
    const m = massaMagra(), peso = ult ? ult.peso : perfil.pesoInicial;
    const travado = estagnado();
    return `<section class="b"><div class="titulo">Alvos para esta semana <em>No peso atual</em></div><div class="alvos">
      <div class="linha"><span class="k">Metabolismo basal</span><span class="v">${Math.round(M.tmb(perfil, peso))} kcal</span></div>
      <div class="linha"><span class="k">Gasto diário estimado</span><span class="v">${Math.round(M.gastoDia(perfil, peso))} kcal</span></div>
      <div class="linha"><span class="k">Comer por dia</span><span class="v">${M.alvoKcal(perfil, peso, m)} kcal</span></div>
      <div class="linha"><span class="k">Déficit do dia</span><span class="v">${Math.round(M.deficitDia(perfil, peso, m))} kcal</span></div>
      <div class="linha"><span class="k">Perda prevista</span><span class="v">${num(M.ritmoSem(perfil, peso, m))} kg/sem</span></div>
      <div class="linha"><span class="k">Proteína</span><span class="v">${M.proteina(perfil)} g</span></div>
      <div class="linha"><span class="k">Água</span><span class="v">${num(M.agua(peso))} L</span></div>
      ${travado ? '<div class="linha alerta"><span class="k">Peso parado nas últimas 4 semanas</span><span class="v">−200 kcal</span></div>' : ''}
    </div></section>`;
  }
  function marcos() {
    const set = new Set([perfil.meta, perfil.zonaMax, perfil.zonaMin]);
    for (let v = Math.floor((perfil.pesoInicial - 0.01) / 5) * 5; v > perfil.zonaMin; v -= 5) set.add(v);
    let lista = [...set].filter(v => v < perfil.pesoInicial).sort((a, b) => b - a);
    if (lista.length > 8) lista = lista.filter(v => v % 10 === 0 || v === perfil.meta || v === perfil.zonaMax || v === perfil.zonaMin);
    return lista;
  }
  function percurso() {
    const p = pontos(), u = p[p.length - 1], m = massaMagra();
    const linhas = marcos().map(v => {
      if (u && u.peso <= v) return `<tr><td>${kg(v)} kg</td><td colspan="3" class="ok">alcançado</td></tr>`;
      const pv = previsao(v);
      if (pv.tipo === 'travada') return `<tr><td>${kg(v)} kg</td><td colspan="3" class="ruim">sem previsão</td></tr>`;
      return `<tr><td>${kg(v)} kg</td><td>${M.alvoKcal(perfil, v, m)}</td><td>${num(M.ritmoSem(perfil, v, m))}</td><td class="at">${fmtMes(dataDaSemana(pv.semana))}</td></tr>`;
    }).join('');
    return `<section class="b"><div class="titulo">Percurso <em>Calorias e ritmo em cada marco</em></div><table class="fita">
      <tr><th>Marco</th><th>kcal/dia</th><th>kg/sem</th><th>Previsão</th></tr>${linhas}</table>
      <p class="obs">As calorias sobem conforme você emagrece: o teto do que a gordura sustenta cai mais rápido do que o gasto diário.</p></section>`;
  }

  /* ---------- lista de semanas ---------- */
  function listaSemanas() {
    const lista = Object.values(semanas).sort((a, b) => b.n - a.n);
    if (!lista.length) return '';
    return '<section class="b"><div class="titulo">Semanas</div>' + lista.map(s => {
      const g = gordura(s), temPeso = typeof s.peso === 'number';
      const extra = g !== null ? `<small>${num(g)} % gordura</small>` : s.cintura ? `<small>cintura ${num(s.cintura)} cm</small>` : '';
      return `<div class="semana" data-n="${s.n}"><div class="cab" role="button" tabindex="0">
        <span class="num">${String(s.n).padStart(2, '0')}</span>
        <span class="p">${temPeso ? num(s.peso) + ' kg' + extra : '<span class="andamento">em andamento</span>'}</span>
        <span class="aderencia" title="Fotos registradas"><i style="width:${Math.round(aderencia(s) * 100)}%"></i></span>
        <span class="seta">›</span></div><div class="corpo"></div></div>`;
    }).join('') + '</section>';
  }
  async function expandirSemana(bloco) {
    const n = +bloco.dataset.n, corpo = bloco.querySelector('.corpo');
    bloco.classList.toggle('aberta');
    if (!bloco.classList.contains('aberta') || corpo.dataset.pronto) return;
    corpo.innerHTML = '<p class="rotulo">Carregando fotos…</p>';
    const fotos = await ler('fotos', st => st.index('n').getAll(n));
    const val = slotsValidos(), porSlot = {};
    fotos.forEach(f => { if (val.has(f.slot)) porSlot[f.slot] = f.blob; });
    const s = semanas[n];
    const img = b => `<img src="${urlDe('painel', b)}" alt="">`;
    let h = '';
    const prog = VISTAS.map(([k]) => porSlot['prog.' + k]).filter(Boolean);
    if (prog.length) h += `<p class="rotulo">Progresso</p><div class="galeria">${prog.map(img).join('')}</div>`;
    const ref = [], treino = [];
    for (let i = 0; i < 7; i++) slotsDoDia(i).forEach(([k]) => { if (porSlot[k]) (k.includes('.r') ? ref : treino).push(porSlot[k]); });
    const e = esperado();
    if (ref.length) h += `<p class="rotulo">Refeições · ${ref.length} de ${e.ref}</p><div class="galeria">${ref.map(img).join('')}</div>`;
    if (treino.length) h += `<p class="rotulo">Treinos · ${treino.length} de ${e.ac + e.cd}</p><div class="galeria">${treino.map(img).join('')}</div>`;
    const md = [['cintura', 'Cintura']].concat(medidasDoPerfil()).map(([k, r]) => {
      const v = k === 'cintura' ? s.cintura : med(s, k);
      return v ? `<tr><td>${r}</td><td class="at">${num(v)} cm</td></tr>` : '';
    }).join('');
    if (md) h += `<p class="rotulo">Medidas</p><table class="fita" style="margin-top:6px">${md}</table>`;
    if (!h) h = '<p class="rotulo">Nada anexado nesta semana ainda.</p>';
    if (s.obs) h += `<p class="obs">${esc(s.obs)}</p>`;
    h += `<div style="margin-top:16px"><button class="ghost" type="button" data-editar="${n}">Editar semana ${n}</button></div>`;
    corpo.innerHTML = h; corpo.dataset.pronto = '1';
    corpo.querySelector('[data-editar]').addEventListener('click', ev => { ev.stopPropagation(); abrirSemana(n); });
  }

  /* ---------- backup (seção) ---------- */
  function secaoBackup() {
    return `<section class="b" id="secBackup"><div class="titulo">Backup</div>
      <div class="cartao"><p class="obs">${EMBUTIDO ? 'Versão provisória: os dados ficam neste navegador e o iOS pode apagá-los. Faça backup toda semana — é ele que leva tudo para o app definitivo.' : 'Seus dados ficam só neste aparelho.'} ${ultimoBackup ? 'Último backup em ' + fmtData(new Date(ultimoBackup)) + '.' : 'Nenhum backup feito ainda.'}</p>
      <div class="botoes2"><button class="ghost" type="button" id="bExport">Gerar backup</button><button class="ghost" type="button" id="bImport">Restaurar</button></div>
      <input type="file" id="fImport" accept=".zip,application/zip" hidden>
      <p class="status" id="statusBackup" style="margin-bottom:0"></p></div></section>`;
  }

  function conteudo() {
    const el = $('conteudo'), p = pontos(), ult = p[p.length - 1];
    let h = '';
    if (!p.length) {
      h += `<div class="descida"><div class="leitura"><div class="peso-atual">${num(perfil.pesoInicial)}<span> kg</span></div>
        <div class="sub">Ponto de partida</div></div>${colunaDescida()}</div>
        <div class="metas">${cartaoMeta()}${cartaoZona()}</div>
        <section class="b"><div class="vazio"><p>Nada registrado ainda. Comece pela semana 0: peso, cintura, pescoço e as três fotos de progresso.</p></div></section>`;
    } else {
      const perdido = perfil.pesoInicial - ult.peso;
      const faltaMeta = ult.peso - perfil.meta, faltaZona = ult.peso - perfil.zonaMax;
      h += `<div class="descida"><div class="leitura">
        <div class="peso-atual">${num(ult.peso)}<span> kg</span></div>
        <div class="sub">Semana ${ult.n}${ult.data ? ' · ' + fmtData(deIso(ult.data)) : ''}</div>
        <div class="delta">
          ${perdido > 0.04 ? `<b>−${num(perdido)} kg</b> desde o início` : perdido < -0.04 ? `+${num(-perdido)} kg desde o início` : 'Sem variação desde o início'}
          <br>${faltaMeta > 0 ? num(faltaMeta) + ' kg até ' + kg(perfil.meta) : `<span class="feito">${kg(perfil.meta)} kg alcançado</span>`}
          <br>${faltaZona > 0 ? num(faltaZona) + ' kg até a zona' : '<span class="feito">na zona de chegada</span>'}
        </div></div>${colunaDescida()}</div>
        <div class="metas">${cartaoMeta()}${cartaoZona()}</div>`;
      h += composicao(p) + fita(p);
      h += `<section class="b"><div class="titulo">Real contra o plano</div><div class="grafico">${grafico()}
        <div class="legenda"><span><i style="background:var(--accent)"></i>seu peso (kg)</span><span><i style="background:var(--plan)"></i>plano</span>${p.some(d => d.cintura) ? '<span><i style="background:var(--teal)"></i>cintura (cm)</span>' : ''}</div></div></section>`;
    }
    h += alvos(ult) + percurso() + listaSemanas() + secaoBackup();
    el.innerHTML = h;

    el.querySelectorAll('.semana .cab').forEach(c => {
      c.addEventListener('click', () => expandirSemana(c.parentElement));
      c.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); expandirSemana(c.parentElement); } });
    });
    ligarBackup();
  }

  /* ================= visor ================= */
  let visorN = null;
  const nsVisor = () => Object.keys(minis).map(Number).filter(n => semanas[n]).sort((a, b) => a - b);
  async function abrirVisor(n) {
    visorN = n; liberar('visor');
    const s = semanas[n], ns = nsVisor(), i = ns.indexOf(n);
    $('visorTitulo').innerHTML = `Semana ${n}<small>${s && s.data ? fmtData(deIso(s.data)) : 'sem data'}</small>`;
    $('visorImg').src = urlDe('visor', minis[n]);
    $('visorAnt').disabled = i <= 0; $('visorProx').disabled = i >= ns.length - 1;
    const d = [];
    if (s && typeof s.peso === 'number') {
      d.push(`<span><b>${num(s.peso)}</b> kg</span>`);
      if (s.cintura) d.push(`<span>cintura <b>${num(s.cintura)}</b> cm</span>`);
      const g = gordura(s); if (g !== null) d.push(`<span><b>${num(g)}</b>% gordura</span>`);
      const prim = pontos()[0];
      if (prim && prim.n !== n) { const dk = s.peso - prim.peso; d.push(`<span class="${dk < 0 ? 'dn' : dk > 0 ? 'up' : 'neutro'}">${dk < 0 ? '−' : dk > 0 ? '+' : ''}${num(Math.abs(dk))} kg desde a semana ${prim.n}</span>`); }
    }
    $('visorDados').innerHTML = d.join('');
    $('visor').classList.add('on'); document.body.style.overflow = 'hidden';
    const alta = await ler('fotos', st => st.get(n + '|prog.frente'));
    if (visorN === n && alta) $('visorImg').src = urlDe('visor', alta.blob);
  }
  function fecharVisor() { $('visor').classList.remove('on'); document.body.style.overflow = ''; visorN = null; liberar('visor'); }
  function passoVisor(d) { const ns = nsVisor(), i = ns.indexOf(visorN) + d; if (i >= 0 && i < ns.length) abrirVisor(ns[i]); }

  /* ================= imagens ================= */
  function carregarImagem(file) {
    return new Promise((ok, erro) => {
      const u = URL.createObjectURL(file), img = new Image();
      img.onload = () => ok({ img, u });
      img.onerror = () => { URL.revokeObjectURL(u); erro(new Error('não foi possível ler a imagem')); };
      img.src = u;
    });
  }
  async function comprimir(img, maxDim, q) {
    const esc2 = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * esc2)), h = Math.max(1, Math.round(img.naturalHeight * esc2));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', q));
    c.width = c.height = 0;
    if (!blob) throw new Error('falha ao comprimir');
    return blob;
  }

  /* ================= formulário da semana ================= */
  let formN = null, formFotos = {};

  async function garantirSemana() {
    if (semanas[formN]) return;
    const s = { n: formN, data: $('fData').value || isoData(dataDaSemana(formN)), medidas: {}, contagens: { ref: 0, ac: 0, cd: 0, prog: 0 } };
    await escrever('semanas', st => st.put(s));
    semanas[formN] = s; $('apagar').hidden = false;
  }

  async function salvarCampos() {
    if (formN === null) return;
    const antes = JSON.stringify(semanas[formN] || null);
    const s = Object.assign({ n: formN, medidas: {} }, semanas[formN] || {});
    s.data = $('fData').value || s.data || isoData(dataDaSemana(formN));
    const p = dec($('fPeso').value);
    if (p !== null && p >= 30 && p <= 400) s.peso = p; else delete s.peso;
    const c = dec($('fCint').value);
    if (c !== null && c >= 30 && c <= 250) s.cintura = c; else delete s.cintura;
    /* preserva medidas que não estão no perfil atual (ex.: quadril após trocar o sexo) */
    const meds = Object.assign({}, s.medidas || {});
    medidasDoPerfil().forEach(([k]) => { const v = dec($('m_' + k).value); if (v !== null && v >= 10 && v <= 250) meds[k] = v; else delete meds[k]; });
    s.medidas = meds;
    s.obs = $('fObs').value.trim();
    s.contagens = contar(Object.keys(formFotos));
    const temAlgo = typeof s.peso === 'number' || s.cintura || Object.keys(s.medidas).length || s.obs || Object.keys(formFotos).length;
    if (!temAlgo && !semanas[formN]) return;
    semanas[formN] = s;
    await escrever('semanas', st => st.put(s));
    if (JSON.stringify(s) !== antes) await invalidarBackup();
    $('apagar').hidden = false;
    atualizarContagem();
  }
  const salvarAdiado = adiar(() => salvarCampos().catch(() => erroForm('Não deu para salvar. Tente de novo.')), 500);

  function erroForm(msg) { const el = $('contagem'); el.textContent = msg; el.classList.add('erro'); }

  function atualizarContagem() {
    const c = contar(Object.keys(formFotos)), e = esperado();
    const n = c.ref + c.ac + c.cd + c.prog, t = e.ref + e.ac + e.cd + e.prog;
    const partes = [`${n} de ${t} fotos`, `${c.ref}/${e.ref} refeições`];
    if (e.ac) partes.push(`${c.ac}/${e.ac} academia`);
    if (e.cd) partes.push(`${c.cd}/${e.cd} cardio`);
    const el = $('contagem'); el.classList.remove('erro'); el.textContent = partes.join(' · ');
  }

  function slotHTML(chave, rotulo, grande) {
    return `<div class="slot${grande ? ' g' : ''}" data-slot="${chave}">
      <label><input type="file" accept="image/*" data-alvo="${chave}"><span>${rotulo}</span></label>
      <button class="remover" type="button" data-remover="${chave}" aria-label="Remover foto">✕</button></div>`;
  }
  function montarSlots() {
    $('slotsProg').innerHTML = VISTAS.map(([k, r]) => slotHTML('prog.' + k, r, true)).join('');
    const cols = Math.max(...Array.from({ length: 7 }, (_, i) => slotsDoDia(i).length), 1);
    $('slotsDias').innerHTML = DIAS.map((d, i) => {
      const sl = slotsDoDia(i);
      const vazios = Array.from({ length: cols - sl.length }, () => '<div class="slot fora"></div>').join('');
      return `<div class="dia"><span class="d">${d}</span><span class="slots">${sl.map(([k, r]) => slotHTML(k, r, false)).join('')}${vazios}</span></div>`;
    }).join('');
    document.querySelectorAll('#form input[type=file]').forEach(inp => inp.addEventListener('change', e => {
      const f = e.target.files && e.target.files[0]; const alvo = e.target.dataset.alvo; e.target.value = '';
      if (f) anexar(alvo, f);
    }));
    document.querySelectorAll('#form [data-remover]').forEach(b => b.addEventListener('click', () => remover(b.dataset.remover)));
    Object.keys(formFotos).forEach(pintarSlot);
  }
  function pintarSlot(chave) {
    const el = document.querySelector(`#form [data-slot="${chave}"]`);
    if (!el) return;
    let img = el.querySelector('img');
    if (formFotos[chave]) {
      if (!img) { img = document.createElement('img'); img.alt = ''; el.querySelector('label').appendChild(img); }
      img.src = urlDe('form', formFotos[chave]); el.classList.add('cheio');
    } else { if (img) img.remove(); el.classList.remove('cheio'); }
  }

  async function anexar(chave, file) {
    const el = document.querySelector(`#form [data-slot="${chave}"]`);
    if (el) el.classList.add('processando');
    const n = formN;
    try {
      const { img, u } = await carregarImagem(file);
      const prog = chave.startsWith('prog.');
      const blob = await comprimir(img, prog ? 1200 : 340, prog ? 0.82 : 0.62);
      const mini = chave === 'prog.frente' ? await comprimir(img, 300, 0.7) : null;
      URL.revokeObjectURL(u);
      if (formN !== n) return;
      await garantirSemana();
      await escrever(['fotos', 'mini'], loja => {
        loja('fotos').put({ id: n + '|' + chave, n, slot: chave, blob });
        if (mini) loja('mini').put({ n, blob: mini });
      });
      if (mini) minis[n] = mini;
      formFotos[chave] = blob;
      await invalidarBackup();
      pintarSlot(chave);
      await salvarCampos();
    } catch (e) {
      erroForm(e && e.name === 'QuotaExceededError' ? 'Sem espaço para mais fotos. Faça um backup e libere espaço no aparelho.' : 'Não foi possível usar essa foto. Tente outra.');
    } finally { if (el) el.classList.remove('processando'); }
  }

  async function remover(chave) {
    const n = formN;
    await escrever(['fotos', 'mini'], loja => {
      loja('fotos').delete(n + '|' + chave);
      if (chave === 'prog.frente') loja('mini').delete(n);
    });
    if (chave === 'prog.frente') delete minis[n];
    delete formFotos[chave];
    await invalidarBackup();
    pintarSlot(chave);
    await salvarCampos();
  }

  async function abrirSemana(n) {
    formN = n; liberar('form');
    const s = semanas[n] || {};
    $('tituloForm').textContent = 'Semana ' + n;
    $('fData').value = s.data || isoData(dataDaSemana(n));
    $('fPeso').value = typeof s.peso === 'number' ? campo(s.peso) : '';
    $('fCint').value = s.cintura ? campo(s.cintura) : '';
    $('fObs').value = s.obs || '';
    $('camposMed').innerHTML = medidasDoPerfil().map(([k, r]) =>
      `<label class="lf"><span>${r}</span><input id="m_${k}" inputmode="decimal" placeholder="—" value="${med(s, k) ? campo(med(s, k)) : ''}"><em>cm</em></label>`).join('');
    $('camposMed').querySelectorAll('input').forEach(i => { i.addEventListener('input', salvarAdiado); i.addEventListener('change', salvarAdiado); });
    const fotos = await ler('fotos', st => st.index('n').getAll(n));
    formFotos = {}; fotos.forEach(f => { formFotos[f.slot] = f.blob; });
    montarSlots();
    atualizarContagem();
    $('apagar').hidden = !semanas[n];
    mostrarTela('form');
  }

  async function concluirSemana() {
    await salvarCampos().catch(() => {});
    fecharTela('form'); liberar('form'); formN = null; formFotos = {};
    await renderPainel();
  }

  async function apagarSemana(n) {
    const ids = await ler('fotos', st => st.index('n').getAllKeys(n));
    await escrever(['fotos', 'mini', 'semanas'], loja => {
      ids.forEach(id => loja('fotos').delete(id));
      loja('mini').delete(n); loja('semanas').delete(n);
    });
    delete semanas[n]; delete minis[n];
    await invalidarBackup();
  }

  /* ================= telas ================= */
  function mostrarTela(id) { $(id).classList.add('on'); $(id).scrollTop = 0; document.body.style.overflow = 'hidden'; }
  function fecharTela(id) { $(id).classList.remove('on'); document.body.style.overflow = ''; }

  /* ================= perfil ================= */
  const perfilPadrao = () => ({ nome: '', sexo: 'M', altura: null, idade: null, pesoInicial: null, inicio: isoData(new Date()),
    atividade: 1.55, deficit: 0.25, refeicoes: 2, academia: [0, 2, 4], cardio: [0, 1, 2, 3, 4, 5, 6], meta: null, zonaMin: null, zonaMax: null });

  function chips(elId, marcados) {
    $(elId).innerHTML = DIAS.map((d, i) => `<button type="button" class="chip" data-dia="${i}" aria-pressed="${marcados.includes(i)}">${d}</button>`).join('');
    $(elId).querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true')));
  }
  const lerChips = elId => [...$(elId).querySelectorAll('.chip')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => +b.dataset.dia);

  function atualizarSugestoes() {
    const s = M.sugestoes(dec($('pAltura').value), dec($('pPeso').value));
    $('pMeta').placeholder = s && s.meta ? String(s.meta) : '—';
    $('pZonaMax').placeholder = s ? String(s.zonaMax) : '—';
    $('pZonaMin').placeholder = s ? String(s.zonaMin) : '—';
  }

  let primeiroUso = false;
  function abrirPerfil(primeiro) {
    primeiroUso = primeiro;
    const p = perfil || perfilPadrao();
    $('pNome').value = p.nome || '';
    $('pSexo' + p.sexo).checked = true;
    $('pAltura').value = p.altura || '';
    $('pIdade').value = p.idade || '';
    $('pPeso').value = p.pesoInicial ? num(p.pesoInicial) : '';
    $('pInicio').value = p.inicio;
    $('pAtividade').value = String(p.atividade);
    ($('pD' + Math.round(p.deficit * 100)) || $('pD25')).checked = true;
    $('pRefeicoes').value = String(p.refeicoes);
    $('pMeta').value = p.meta ? kg(p.meta) : '';
    $('pZonaMax').value = p.zonaMax ? kg(p.zonaMax) : '';
    $('pZonaMin').value = p.zonaMin ? kg(p.zonaMin) : '';
    chips('pAcademia', p.academia); chips('pCardio', p.cardio);
    atualizarSugestoes();
    $('tituloPerfil').textContent = primeiro ? 'Antes de começar' : 'Perfil';
    $('introPerfil').hidden = !primeiro;
    $('cancelarPerfil').hidden = primeiro;
    $('zonaPerigo').hidden = primeiro;
    $('salvarPerfil').textContent = primeiro ? 'Começar' : 'Salvar perfil';
    $('statusPerfil').textContent = ''; $('statusPerfil').classList.remove('erro');
    if (!primeiro) infoArmazenamento();
    mostrarTela('telaPerfil');
  }

  async function salvarPerfil() {
    const st = $('statusPerfil'); st.classList.remove('erro');
    const falha = m => { st.textContent = m; st.classList.add('erro'); };
    const altura = dec($('pAltura').value), idade = dec($('pIdade').value), peso = dec($('pPeso').value);
    if (!altura || altura < 120 || altura > 230) return falha('Confira a altura: entre 120 e 230 cm.');
    if (!idade || idade < 18 || idade > 99) return falha('Confira a idade: o app é para maiores de 18 anos.');
    if (!peso || peso < 35 || peso > 350) return falha('Confira o peso inicial.');
    const sug = M.sugestoes(altura, peso) || {};
    const zonaMax = dec($('pZonaMax').value) ?? sug.zonaMax;
    const zonaMin = dec($('pZonaMin').value) ?? sug.zonaMin;
    const meta = dec($('pMeta').value) ?? sug.meta;
    if (!(zonaMin > 30 && zonaMin < zonaMax)) return falha('A zona de chegada precisa ter o “de” menor que o “até”.');
    if (!(zonaMax < peso)) return falha('A zona de chegada precisa estar abaixo do peso inicial.');
    if (!meta || !(meta > zonaMax && meta < peso)) return falha('A primeira meta precisa ficar entre a zona de chegada e o peso inicial.');
    const novo = {
      nome: $('pNome').value.trim().slice(0, 40),
      sexo: document.querySelector('input[name=pSexo]:checked').value,
      altura: Math.round(altura), idade: Math.round(idade), pesoInicial: Math.round(peso * 10) / 10,
      inicio: $('pInicio').value || isoData(new Date()),
      atividade: parseFloat($('pAtividade').value),
      deficit: parseFloat(document.querySelector('input[name=pDeficit]:checked').value),
      refeicoes: parseInt($('pRefeicoes').value, 10),
      academia: lerChips('pAcademia'), cardio: lerChips('pCardio'),
      meta, zonaMin, zonaMax
    };
    await escrever('kv', s => s.put(novo, 'perfil'));
    perfil = novo;
    await invalidarBackup();
    if (primeiroUso && navigator.storage && navigator.storage.persist) { try { await navigator.storage.persist(); } catch (e) {} }
    fecharTela('telaPerfil');
    await renderPainel();
  }

  async function infoArmazenamento() {
    const el = $('infoArmazenamento'); const partes = [];
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const e = await navigator.storage.estimate();
        partes.push(`Usando ${(e.usage / 1048576).toFixed(1).replace('.', ',')} MB neste aparelho.`);
      }
      if (navigator.storage && navigator.storage.persisted) {
        partes.push((await navigator.storage.persisted()) ? 'Armazenamento persistente ativo.' : 'O sistema pode liberar esses dados se o aparelho ficar sem espaço — mantenha o backup em dia.');
      }
    } catch (e) {}
    el.textContent = partes.join(' ') || 'Os dados ficam só neste aparelho.';
  }

  async function apagarTudo() {
    await escrever(['kv', 'semanas', 'fotos', 'mini'], loja => ['kv', 'semanas', 'fotos', 'mini'].forEach(n => loja(n).clear()));
    perfil = null; semanas = {}; minis = {}; ultimoBackup = null; arquivoBackup = null; backupGerado = null;
    fecharTela('telaPerfil'); $('painel').hidden = true; $('barra').hidden = true;
    abrirPerfil(true);
  }

  /* ================= backup ================= */
  let zipPronto = null, arquivoBackup = null, backupGerado = null, importPendente = null;
  /* um backup pronto e não salvo deixa de valer quando qualquer dado muda */
  async function invalidarBackup() {
    if (!arquivoBackup) return;
    arquivoBackup = null; backupGerado = null;
    try { await escrever('kv', s => s.delete('backupPronto')); } catch (e) {}
  }
  function carregarZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    return zipPronto || (zipPronto = new Promise((ok, erro) => {
      const s = document.createElement('script'); s.src = 'vendor/jszip.min.js';
      s.onload = () => ok(window.JSZip); s.onerror = () => { zipPronto = null; erro(new Error('jszip')); };
      document.head.appendChild(s);
    }));
  }
  function statusBk(m, erro) { const el = $('statusBackup'); if (!el) return; el.textContent = m; el.classList.toggle('erro', !!erro); }

  function ligarBackup() {
    const bE = $('bExport'), bI = $('bImport');
    if (arquivoBackup) {
      const d = backupGerado ? new Date(backupGerado) : null;
      const quando = !d ? '' : (isoData(d) === isoData(new Date()) ? ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ' em ' + fmtData(d));
      bE.textContent = 'Salvar backup';
      statusBk(`Backup gerado${quando}, ${(arquivoBackup.size / 1048576).toFixed(1).replace('.', ',')} MB. Toque em Salvar backup.`);
    }
    bE.onclick = () => (arquivoBackup ? compartilharBackup() : gerarBackup());
    if (importPendente) { bI.textContent = 'Confirmar restauração'; bI.classList.add('perigo'); }
    bI.onclick = () => (importPendente ? aplicarImport() : $('fImport').click());
    $('fImport').onchange = e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) lerImport(f); };
  }

  async function gerarBackup() {
    const bE = $('bExport'); bE.disabled = true; statusBk('Preparando backup…');
    try {
      const JSZip = await carregarZip();
      const zip = new JSZip();
      const fotos = await ler('fotos', s => s.getAll());
      const minisL = await ler('mini', s => s.getAll());
      zip.file('dados.json', JSON.stringify({ app: 'registro-semanal', versao: 1, exportado: new Date().toISOString(), perfil, semanas: Object.values(semanas), fotos: fotos.map(f => ({ id: f.id, n: f.n, slot: f.slot })) }));
      for (let i = 0; i < fotos.length; i++) zip.file('fotos/' + i + '.jpg', new Uint8Array(await fotos[i].blob.arrayBuffer()));
      for (const m of minisL) zip.file('mini/' + m.n + '.jpg', new Uint8Array(await m.blob.arrayBuffer()));
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      const nome = 'registro-backup-' + isoData(new Date()) + '.zip';
      arquivoBackup = new File([blob], nome, { type: 'application/zip' });
      backupGerado = Date.now();
      try { await escrever('kv', s => s.put({ blob, nome, gerado: backupGerado }, 'backupPronto')); } catch (e) { /* fica só na memória */ }
      bE.textContent = 'Salvar backup';
      statusBk(`Pronto: ${(blob.size / 1048576).toFixed(1).replace('.', ',')} MB, ${plural(fotos.length, 'foto', 'fotos')}. Toque para salvar.`);
    } catch (e) { statusBk('Não foi possível gerar o backup.', true); }
    finally { bE.disabled = false; }
  }

  async function compartilharBackup() {
    const f = arquivoBackup; if (!f) return;
    try {
      /* no iPhone, a folha de compartilhar precisa abrir direto do toque: sem await antes dela */
      const dl = EMBUTIDO ? await downloadsPronto : null;
      if (dl) {
        await dl.save({ filename: f.name, data: f });
      } else if (EMBUTIDO) {
        statusBk('Salvar arquivos não está disponível neste visualizador.', true); return;
      } else if (navigator.canShare && navigator.canShare({ files: [f] })) {
        await navigator.share({ files: [f], title: f.name });
      } else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name;
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
      ultimoBackup = Date.now();
      await escrever('kv', s => s.put(ultimoBackup, 'ultimoBackup'));
      await invalidarBackup();
      await renderPainel();
      statusBk('Backup salvo.');
    } catch (e) {
      const c = e && (e.code || e.name);
      if (c === 'AbortError' || c === 'declined') statusBk('Salvamento cancelado. O arquivo continua pronto.');
      else if (c === 'rate_limited') statusBk('Já há uma janela de salvamento aberta. Feche-a e toque de novo.');
      else if (c === 'too_large') statusBk('O backup ficou grande demais para este destino.', true);
      else statusBk('Não foi possível salvar o arquivo.', true);
    }
  }

  async function lerImport(file) {
    statusBk('Lendo backup…');
    try {
      const JSZip = await carregarZip();
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const dj = zip.file('dados.json');
      if (!dj) throw new Error('formato');
      const dados = JSON.parse(await dj.async('string'));
      if (dados.app !== 'registro-semanal' || !dados.perfil) throw new Error('formato');
      importPendente = { zip, dados };
      const quando = dados.exportado ? fmtData(new Date(dados.exportado)) : 'data desconhecida';
      $('bImport').textContent = 'Confirmar restauração'; $('bImport').classList.add('perigo');
      statusBk(`Backup de ${quando}: ${plural(dados.semanas.length, 'semana', 'semanas')}, ${plural(dados.fotos.length, 'foto', 'fotos')}. Confirmar substitui tudo o que está no aparelho.`);
    } catch (e) { importPendente = null; statusBk('Esse arquivo não é um backup deste app.', true); }
  }

  async function aplicarImport() {
    const { zip, dados } = importPendente; importPendente = null;
    $('bImport').disabled = true; statusBk('Restaurando…');
    try {
      const fotos = [];
      for (let i = 0; i < dados.fotos.length; i++) {
        const z = zip.file('fotos/' + i + '.jpg');
        if (z) fotos.push(Object.assign({}, dados.fotos[i], { blob: new Blob([await z.async('arraybuffer')], { type: 'image/jpeg' }) }));
      }
      const minisL = [];
      for (const z of zip.file(/^mini\/\d+\.jpg$/)) minisL.push({ n: parseInt(z.name.slice(5), 10), blob: new Blob([await z.async('arraybuffer')], { type: 'image/jpeg' }) });
      await escrever(['kv', 'semanas', 'fotos', 'mini'], loja => {
        ['semanas', 'fotos', 'mini'].forEach(n => loja(n).clear());
        loja('kv').put(dados.perfil, 'perfil');
        dados.semanas.forEach(s => loja('semanas').put(s));
        fotos.forEach(f => loja('fotos').put(f));
        minisL.forEach(m => loja('mini').put(m));
      });
      await carregarTudo();
      await invalidarBackup();
      await renderPainel();
      statusBk('Restauração concluída.');
    } catch (e) {
      statusBk(e && e.name === 'QuotaExceededError' ? 'Sem espaço no aparelho para restaurar.' : 'A restauração falhou. Nada foi alterado.', true);
      $('bImport').disabled = false; $('bImport').textContent = 'Restaurar'; $('bImport').classList.remove('perigo');
    }
  }

  /* ================= atualização do app ================= */
  function registrarSW() {
    if (EMBUTIDO || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('./sw.js').then(reg => {
      const avisar = w => {
        const a = $('aviso'); a.hidden = false;
        a.innerHTML = '<span>Nova versão disponível</span><button type="button" id="bAtualizar">Atualizar</button>';
        $('bAtualizar').onclick = () => w.postMessage('pular');
      };
      if (reg.waiting && navigator.serviceWorker.controller) avisar(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) avisar(w); });
      });
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
    let recarregando = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!recarregando) { recarregando = true; location.reload(); } });
  }

  /* ================= eventos ================= */
  function ligarEventos() {
    $('abrir').addEventListener('click', () => abrirSemana(proximaSemana().n));
    $('btnPerfil').addEventListener('click', () => abrirPerfil(false));
    $('cancelarPerfil').addEventListener('click', () => fecharTela('telaPerfil'));
    $('salvarPerfil').addEventListener('click', () => salvarPerfil().catch(() => { $('statusPerfil').textContent = 'Não deu para salvar o perfil.'; $('statusPerfil').classList.add('erro'); }));
    $('pAltura').addEventListener('input', atualizarSugestoes);
    $('pPeso').addEventListener('input', atualizarSugestoes);
    doisToques($('apagarTudo'), 'Tocar de novo apaga tudo', apagarTudo);

    ['fPeso', 'fCint', 'fData', 'fObs'].forEach(id => { $(id).addEventListener('input', salvarAdiado); $(id).addEventListener('change', salvarAdiado); });
    $('concluir').addEventListener('click', concluirSemana);
    $('concluir2').addEventListener('click', concluirSemana);
    doisToques($('apagar'), 'Tocar de novo apaga a semana', async () => {
      const n = formN; fecharTela('form'); liberar('form'); formN = null; formFotos = {};
      await apagarSemana(n); await renderPainel();
    });

    $('visorFechar').addEventListener('click', fecharVisor);
    $('visorAnt').addEventListener('click', () => passoVisor(-1));
    $('visorProx').addEventListener('click', () => passoVisor(1));
    let x0 = null;
    $('visorArea').addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
    $('visorArea').addEventListener('touchend', e => {
      if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 50) passoVisor(dx < 0 ? 1 : -1);
    });
    document.addEventListener('keydown', e => {
      if (!$('visor').classList.contains('on')) return;
      if (e.key === 'Escape') fecharVisor();
      if (e.key === 'ArrowLeft') passoVisor(-1);
      if (e.key === 'ArrowRight') passoVisor(1);
    });
    /* salva o que estiver pendente se o iOS mandar o app para segundo plano */
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && formN !== null) salvarCampos().catch(() => {}); });
  }

  /* ================= início ================= */
  async function iniciar() {
    ligarEventos();
    registrarSW();
    try { db = await abrirDB(); }
    catch (e) {
      document.body.innerHTML = '<p class="falha">Este navegador não permitiu guardar dados. Abra o endereço no Safari, fora do modo privado, e adicione à Tela de Início.</p>';
      return;
    }
    await carregarTudo();
    if (!perfil) abrirPerfil(true); else await renderPainel();
  }
  iniciar();
})();
