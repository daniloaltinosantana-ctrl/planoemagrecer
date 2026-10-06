/* modelo.js — cálculos puros, sem DOM nem armazenamento */
(function (g) {
  'use strict';

  const KCAL_KG = 7700;          // kcal por kg de gordura
  const TETO_KCAL_KG = 31;       // kcal/dia que cada kg de gordura sustenta (Alpert)

  /* Mifflin-St Jeor */
  function tmb(perfil, peso) {
    const base = 10 * peso + 6.25 * perfil.altura - 5 * perfil.idade;
    return perfil.sexo === 'F' ? base - 161 : base + 5;
  }
  const gastoDia = (perfil, peso) => tmb(perfil, peso) * perfil.atividade;

  /* Fórmula da Marinha americana; mulheres exigem quadril */
  function gorduraPct(perfil, cintura, pescoco, quadril) {
    if (!cintura || !pescoco) return null;
    let v;
    if (perfil.sexo === 'F') {
      if (!quadril) return null;
      const d = cintura + quadril - pescoco;
      if (d <= 0) return null;
      v = 495 / (1.29579 - 0.35004 * Math.log10(d) + 0.221 * Math.log10(perfil.altura)) - 450;
    } else {
      const d = cintura - pescoco;
      if (d <= 0) return null;
      v = 495 / (1.0324 - 0.19077 * Math.log10(d) + 0.15456 * Math.log10(perfil.altura)) - 450;
    }
    return v > 2 && v < 65 ? v : null;
  }

  /* estimativa de massa magra (Boer) quando ainda não há fita */
  function magraBoer(perfil, peso) {
    return perfil.sexo === 'F'
      ? 0.252 * peso + 0.473 * perfil.altura - 48.3
      : 0.407 * peso + 0.267 * perfil.altura - 19.2;
  }

  /* déficit percentual pela fase (gordura estimada), limitado ao escolhido */
  function pctFase(perfil, peso, magra) {
    const bf = (peso - magra) / peso;
    const [alto, medio] = perfil.sexo === 'F' ? [0.32, 0.25] : [0.25, 0.18];
    const fase = bf > alto ? 0.30 : bf > medio ? 0.25 : 0.20;
    return Math.min(perfil.deficit, fase);
  }

  /* déficit diário: nunca acima do que a massa gorda sustenta */
  function deficitDia(perfil, peso, magra) {
    const teto = TETO_KCAL_KG * Math.max(0.5, peso - magra);
    return Math.min(gastoDia(perfil, peso) * pctFase(perfil, peso, magra), teto);
  }
  const alvoKcal = (perfil, peso, magra) =>
    Math.round((gastoDia(perfil, peso) - deficitDia(perfil, peso, magra)) / 10) * 10;
  const ritmoSem = (perfil, peso, magra) => (deficitDia(perfil, peso, magra) * 7) / KCAL_KG;

  /* curva simulada semana a semana */
  function simular(perfil, pesoIni, magra, semanas) {
    const out = [pesoIni];
    let p = pesoIni;
    for (let i = 1; i <= semanas; i++) { p -= ritmoSem(perfil, p, magra); out.push(p); }
    return out;
  }
  /* quantas semanas até cruzar o alvo (null se não cruza no limite) */
  function semanasAte(perfil, pesoIni, magra, alvo, limite) {
    const lim = limite || 260;
    let p = pesoIni, i = 0;
    while (p > alvo && i < lim) { p -= ritmoSem(perfil, p, magra); i++; }
    return p <= alvo ? i : null;
  }

  /* regressão linear sobre {n, peso}; exige 4 pontos */
  function regressao(pts) {
    if (!pts || pts.length < 4) return null;
    const n = pts.length;
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (const d of pts) { sx += d.n; sy += d.peso; sxy += d.n * d.peso; sxx += d.n * d.n; }
    const den = n * sxx - sx * sx;
    if (!den) return null;
    const m = (n * sxy - sx * sy) / den;
    return { m, b: (sy - m * sx) / n };
  }

  /* proteína: 2 g por kg do limite inferior da zona de chegada */
  const proteina = perfil => Math.round((2 * perfil.zonaMin) / 5) * 5;
  const agua = peso => peso * 0.035;

  /* sugestões para o primeiro uso */
  function sugestoes(altura, peso) {
    if (!altura || !peso) return null;
    const h2 = (altura / 100) ** 2;
    let zonaMin = Math.round(h2 * 25), zonaMax = Math.round(h2 * 27.5);
    if (zonaMax >= peso) { zonaMax = Math.floor(peso - 2); zonaMin = Math.min(zonaMin, zonaMax - 3); }
    const meta = Math.round((peso + zonaMax) / 2 / 5) * 5;
    return { zonaMin, zonaMax, meta: meta > zonaMax && meta < peso ? meta : null };
  }

  g.Modelo = {
    tmb, gastoDia, gorduraPct, magraBoer, pctFase, deficitDia, alvoKcal, ritmoSem,
    simular, semanasAte, regressao, proteina, agua, sugestoes
  };
})(typeof window !== 'undefined' ? window : globalThis);
