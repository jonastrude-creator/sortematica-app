/* Sortematica — motor local (gerador, fechamento, probabilidades, estatísticas).
 * Porte do código Python do site (utils/gerador.py, fechamento.py, probabilidades.py,
 * historico.py). Roda inteiro no aparelho, sem servidor.
 *
 * Correções em relação à versão Python:
 *  - atraso: o cálculo antigo marcava errado números que saíram no último concurso;
 *  - Dia de Sorte e +Milionária: o mês e os trevos não entram mais na contagem das dezenas;
 *  - Super Sete: as estratégias quente/fria/atrasada/tendência agora usam o histórico de cada coluna;
 *  - +Milionária: a faixa "6 + 2 trevos" agora considera os trevos (1 em 238.360.500).
 */
(function (root) {
  "use strict";

  const MESES = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho",
                 "Agosto","Setembro","Outubro","Novembro","Dezembro"];

  /* min/max: universo; minPick/maxPick: quantas dezenas se pode marcar;
   * sorteadas: quantas saem no sorteio; key: nome nas APIs de resultado. */
  const JOGOS = {
    "mega-sena":       {nome:"Mega-Sena",    icone:"🍀", cor:"#209869", key:"megasena",       min:1, max:60,  minPick:6,  maxPick:15, sorteadas:6},
    "lotofacil":       {nome:"Lotofácil",    icone:"🎯", cor:"#930089", key:"lotofacil",      min:1, max:25,  minPick:15, maxPick:20, sorteadas:15},
    "quina":           {nome:"Quina",        icone:"⭐", cor:"#260085", key:"quina",          min:1, max:80,  minPick:5,  maxPick:7,  sorteadas:5},
    "dupla-sena":      {nome:"Dupla Sena",   icone:"🎲", cor:"#a7001e", key:"duplasena",      min:1, max:50,  minPick:6,  maxPick:15, sorteadas:6, doisSorteios:true},
    "lotomania":       {nome:"Lotomania",    icone:"🌟", cor:"#f78100", key:"lotomania",      min:0, max:99,  minPick:50, maxPick:50, sorteadas:20},
    "dia-de-sorte":    {nome:"Dia de Sorte", icone:"📅", cor:"#f70000", key:"diadesorte",     min:1, max:31,  minPick:7,  maxPick:7,  sorteadas:7,  extra:"mes"},
    "super-sete":      {nome:"Super Sete",   icone:"7️⃣", cor:"#7ab000", key:"supersete",      min:0, max:9,   minPick:7,  maxPick:7,  sorteadas:7,  colunas:7},
    "mais-milionaria": {nome:"+Milionária",  icone:"💎", cor:"#0d7e36", key:"maismilionaria", min:1, max:50,  minPick:6,  maxPick:6,  sorteadas:6,  extra:"trevos"}
  };
  const SLUGS = Object.keys(JOGOS);

  /* Fechamento: só onde faz sentido (como no site). */
  const FECHAMENTO = {
    "mega-sena":       {fechMin:7,  fechMax:15, custo:5.00},
    "lotofacil":       {fechMin:16, fechMax:20, custo:3.00},
    "quina":           {fechMin:6,  fechMax:12, custo:2.50},
    "dupla-sena":      {fechMin:7,  fechMax:13, custo:2.50},
    "dia-de-sorte":    {fechMin:8,  fechMax:15, custo:2.00},
    "mais-milionaria": {fechMin:7,  fechMax:15, custo:6.00}
  };
  const MAX_COMBINACOES = 3000;

  /* Faixas exibidas na calculadora. fator = [mult, div] aplicado à probabilidade. */
  const FAIXAS = {
    "mega-sena":  [["Sena (6)",6],["Quina (5)",5],["Quadra (4)",4]],
    "lotofacil":  [["15 acertos",15],["14 acertos",14],["13 acertos",13],["12 acertos",12],["11 acertos",11]],
    "quina":      [["Quina (5)",5],["Quadra (4)",4],["Terno (3)",3],["Duque (2)",2]],
    "dupla-sena": [["Sena (6)",6],["Quina (5)",5],["Quadra (4)",4],["Terno (3)",3]],
    "lotomania":  [["20 acertos",20],["19 acertos",19],["18 acertos",18],["0 acertos",0]],
    "dia-de-sorte": [["7 acertos",7],["6 acertos",6],["5 acertos",5],["4 acertos",4]],
    "mais-milionaria": [["6 números + 2 trevos",6,1,15],["6 números (sem os 2 trevos)",6,14,15],
                        ["5 números",5],["4 números",4]]
  };

  /* ───────── utilidades ───────── */
  const rnd = () => Math.random();
  const randInt = (a, b) => a + Math.floor(rnd() * (b - a + 1));   // inclusivo
  function embaralhar(a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function amostra(pop, k) { return embaralhar(pop).slice(0, k); }
  const asc = (a, b) => a - b;
  function soma(a) { let s = 0; for (const x of a) s += x; return s; }

  function amostraPonderada(pop, k, pesos) {
    pop = pop.slice(); pesos = pesos.map(p => Math.max(0, p));
    const out = [];
    for (let n = 0; n < k && pop.length; n++) {
      let total = soma(pesos);
      if (total <= 0) { out.push(...amostra(pop, k - out.length)); break; }
      let r = rnd() * total, acum = 0, idx = pop.length - 1;
      for (let i = 0; i < pop.length; i++) { acum += pesos[i]; if (r <= acum) { idx = i; break; } }
      out.push(pop[idx]); pop.splice(idx, 1); pesos.splice(idx, 1);
    }
    return out;
  }

  const FIB = (() => { const f = []; let a = 1, b = 1; while (a <= 100) { f.push(a); [a, b] = [b, a + b]; } return f; })();

  function maxConsecutivos(nums) {
    if (!nums.length) return 0;
    let maior = 1, atual = 1;
    for (let i = 1; i < nums.length; i++) {
      if (nums[i] === nums[i - 1] + 1) { atual++; if (atual > maior) maior = atual; } else atual = 1;
    }
    return maior;
  }

  function analisar(nums, cfg) {
    if (!nums.length) return {};
    const pares = nums.filter(n => n % 2 === 0).length;
    const s = soma(nums), meio = (cfg.min + cfg.max) / 2;
    const baixos = nums.filter(n => n <= meio).length;
    const ord = nums.slice().sort(asc);
    return {soma: s, media: Math.round(s / nums.length * 10) / 10, pares, impares: nums.length - pares,
            baixos, altos: nums.length - baixos, consec: maxConsecutivos(ord)};
  }

  /* ───────── estatísticas do histórico ─────────
   * rows: [{c:concurso, d:[dezenas], d2?:[2º sorteio], x?:extra}] */
  function bolasDe(r) { return r.d2 ? r.d.concat(r.d2) : r.d; }

  function calcularStats(slug, rows) {
    const cfg = JOGOS[slug];
    if (!rows || !rows.length) return null;
    rows = rows.slice().sort((a, b) => a.c - b.c);
    const total = rows.length, ultimo = rows[total - 1];

    const out = {slug, total, primeiro: rows[0].c, ultimoConcurso: ultimo.c, ultimoResultado: ultimo.d,
                 lacunas: Math.max(0, (ultimo.c - rows[0].c + 1) - total)};
    let somas = 0, pares = 0;
    for (const r of rows) { somas += soma(r.d); pares += r.d.filter(n => n % 2 === 0).length; }
    out.mediaSoma = Math.round(somas / total * 10) / 10;
    out.mediaPares = Math.round(pares / total * 10) / 10;

    const ult30 = rows.slice(-30), ult60 = rows.slice(-60);

    if (cfg.colunas) {                      // Super Sete: estatística por coluna
      const novo = () => Array.from({length: cfg.colunas}, () => new Array(10).fill(0));
      const freq = novo(), f30 = novo(), f60 = novo();
      for (const r of rows) r.d.forEach((v, c) => { if (c < cfg.colunas) freq[c][v]++; });
      for (const r of ult30) r.d.forEach((v, c) => { if (c < cfg.colunas) f30[c][v]++; });
      for (const r of ult60) r.d.forEach((v, c) => { if (c < cfg.colunas) f60[c][v]++; });
      const atraso = novo().map(a => a.map(() => -1));
      for (let i = total - 1, k = 0; i >= 0; i--, k++)
        rows[i].d.forEach((v, c) => { if (c < cfg.colunas && atraso[c][v] < 0) atraso[c][v] = k; });
      out.colFreq = freq; out.colF30 = f30; out.colF60 = f60;
      out.colAtraso = atraso.map(a => a.map(x => x < 0 ? total : x));
      // resumo geral (soma das colunas) para a tela de estatísticas
      out.frequencia = {}; out.atraso = {}; out.ultimos_30 = {}; out.ultimos_60 = {};
      for (let n = 0; n <= 9; n++) {
        out.frequencia[n] = freq.reduce((s, c) => s + c[n], 0);
        out.ultimos_30[n] = f30.reduce((s, c) => s + c[n], 0);
        out.ultimos_60[n] = f60.reduce((s, c) => s + c[n], 0);
        out.atraso[n] = Math.min(...out.colAtraso.map(c => c[n]));
      }
      return out;
    }

    const freq = {}, f30 = {}, f60 = {}, atraso = {};
    for (let n = cfg.min; n <= cfg.max; n++) { freq[n] = 0; f30[n] = 0; f60[n] = 0; }
    for (const r of rows) for (const n of bolasDe(r)) if (n in freq) freq[n]++;
    for (const r of ult30) for (const n of bolasDe(r)) if (n in f30) f30[n]++;
    for (const r of ult60) for (const n of bolasDe(r)) if (n in f60) f60[n]++;
    // atraso = quantos concursos se passaram desde a última vez que saiu (0 = saiu no último)
    for (let i = total - 1, k = 0; i >= 0; i--, k++)
      for (const n of bolasDe(rows[i])) if (!(n in atraso)) atraso[n] = k;
    for (let n = cfg.min; n <= cfg.max; n++) if (!(n in atraso)) atraso[n] = total;
    out.frequencia = freq; out.ultimos_30 = f30; out.ultimos_60 = f60; out.atraso = atraso;
    out.pct = {};
    for (const n in freq) out.pct[n] = Math.round(freq[n] / total * 10000) / 100;
    return out;
  }

  function topN(obj, n, desc, tie) {
    return Object.entries(obj).map(([k, v]) => [Number(k), v])
      .sort((a, b) => (desc ? b[1] - a[1] : a[1] - b[1]) || a[0] - b[0]).slice(0, n).map(x => x[0]);
  }

  /* ───────── gerador ───────── */
  function pesosEstrategia(estrategia, universo, freq, f30, f60, atraso) {
    if (estrategia === "quente") return universo.map(n => freq[n] || 1);
    if (estrategia === "fria") { const mx = Math.max(...universo.map(n => freq[n] || 0)); return universo.map(n => mx - (freq[n] || 0) + 1); }
    if (estrategia === "atrasada") return universo.map(n => (atraso[n] || 0) + 1);
    return null;
  }

  function balanceada(universo, picks, cfg, iteracoes) {
    let melhor = null, melhorScore = Infinity;
    const ideal = ((universo[0] + universo[universo.length - 1]) / 2) * picks;
    const meio = (universo[0] + universo[universo.length - 1]) / 2;
    for (let i = 0; i < iteracoes; i++) {
      const am = amostra(universo, picks).sort(asc);
      const pares = am.filter(n => n % 2 === 0).length, impares = picks - pares;
      const baixos = am.filter(n => n <= meio).length, altos = picks - baixos;
      const score = Math.abs(pares - impares) + Math.abs(baixos - altos)
                  + Math.abs(soma(am) - ideal) / 10 + Math.max(0, maxConsecutivos(am) - 3) * 5;
      if (score < melhorScore) { melhorScore = score; melhor = am; if (score < 0.5) break; }
    }
    return melhor;
  }

  function tendenciaPool(universo, picks, f30, f60) {
    const t = {};
    for (const n of universo) { const a = f30[n] || 0, ant = (f60[n] || 0) - a; t[n] = a - ant; }
    const ord = universo.slice().sort((x, y) => t[y] - t[x]);
    const folga = Math.max(5, Math.floor(picks / 3));
    const tam = Math.min(universo.length, Math.max(Math.floor(universo.length / 2), picks + folga));
    return ord.slice(0, tam);
  }

  function gerarUm(slug, universo, picks, estrategia, cfg, stats, iter) {
    if (estrategia === "balanceada") return balanceada(universo, picks, cfg, iter);
    if (estrategia === "fibonacci") {
      const u = new Set(universo);
      const fibs = embaralhar([...new Set(FIB.filter(n => u.has(n)))]);
      const base = new Set(fibs.slice(0, Math.min(Math.floor(picks / 2), fibs.length)));
      const resto = universo.filter(n => !base.has(n));
      return [...base, ...amostra(resto, picks - base.size)].sort(asc);
    }
    if (stats && ["quente", "fria", "atrasada", "tendencia"].includes(estrategia)) {
      if (estrategia === "tendencia") {
        const pool = tendenciaPool(universo, picks, stats.ultimos_30, stats.ultimos_60);
        if (pool.length > picks) return amostra(pool, picks).sort(asc);
        return amostra(universo, picks).sort(asc);
      }
      const pesos = pesosEstrategia(estrategia, universo, stats.frequencia, stats.ultimos_30, stats.ultimos_60, stats.atraso);
      return amostraPonderada(universo, picks, pesos).sort(asc);
    }
    if (["quente", "fria"].includes(estrategia)) {           // sem histórico: curva em sino como no site
      const meio = (universo[0] + universo[universo.length - 1]) / 2, sigma = (universo[universo.length - 1] - universo[0]) / 4;
      const g = universo.map(n => Math.exp(-0.5 * ((n - meio) / sigma) ** 2));
      const pesos = estrategia === "quente" ? g : g.map(v => 1 / (v + 0.01));
      return amostraPonderada(universo, picks, pesos).sort(asc);
    }
    return amostra(universo, picks).sort(asc);
  }

  function gerarSuperSete(estrategia, stats) {
    const out = [];
    for (let c = 0; c < 7; c++) {
      const dig = [0,1,2,3,4,5,6,7,8,9];
      let pesos = null;
      if (stats && stats.colFreq && ["quente", "fria", "atrasada", "tendencia"].includes(estrategia)) {
        const fr = stats.colFreq[c], f30 = stats.colF30[c], f60 = stats.colF60[c], at = stats.colAtraso[c];
        if (estrategia === "quente") pesos = dig.map(d => fr[d] || 1);
        else if (estrategia === "fria") { const mx = Math.max(...fr); pesos = dig.map(d => mx - fr[d] + 1); }
        else if (estrategia === "atrasada") pesos = dig.map(d => at[d] + 1);
        else { const sc = dig.map(d => f30[d] - (f60[d] - f30[d])), mn = Math.min(...sc); pesos = sc.map(v => v - mn + 1); }
      }
      out.push(pesos ? amostraPonderada(dig, 1, pesos)[0] : randInt(0, 9));
    }
    return out;
  }

  /* stats: resultado de calcularStats (ou null). */
  function gerar(slug, qtdJogos, qtdNums, estrategia, stats) {
    const cfg = JOGOS[slug];
    if (!cfg) return [];
    const universo = []; for (let n = cfg.min; n <= cfg.max; n++) universo.push(n);
    const picks = Math.max(cfg.minPick, Math.min(cfg.maxPick, qtdNums | 0 || cfg.minPick));
    let iter = 2000;
    if (estrategia === "balanceada") { if (qtdJogos > 200) iter = 300; else if (qtdJogos > 50) iter = 600; else if (qtdJogos > 20) iter = 1000; }
    const temStats = stats && stats.total >= 30;
    const res = [];
    for (let i = 0; i < qtdJogos; i++) {
      const nums = cfg.colunas ? gerarSuperSete(estrategia, temStats ? stats : null)
                               : gerarUm(slug, universo, picks, estrategia, cfg, temStats ? stats : null, iter);
      const e = {numeros: nums};
      if (cfg.extra === "mes") e.mes = MESES[randInt(0, 11)];
      if (cfg.extra === "trevos") e.trevos = amostra([1,2,3,4,5,6], 2).sort(asc);
      e.analise = cfg.colunas ? {soma: soma(nums)} : analisar(nums, cfg);
      res.push(e);
    }
    return res;
  }

  /* ───────── fechamento ───────── */
  function comb(n, k) {
    if (k < 0 || k > n) return 0;
    k = Math.min(k, n - k);
    let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i;
    return Math.round(r);
  }

  function custoFechamento(slug, n) {
    const f = FECHAMENTO[slug], cfg = JOGOS[slug];
    if (!f) return null;
    const k = cfg.sorteadas, qtd = comb(n, k);
    return {n, picks: k, qtdJogos: qtd, custo: Math.round(qtd * f.custo * 100) / 100, viavel: qtd <= MAX_COMBINACOES, limite: MAX_COMBINACOES};
  }

  function gerarFechamento(slug, numeros, opc) {
    opc = opc || {};
    const f = FECHAMENTO[slug], cfg = JOGOS[slug];
    if (!f) return {erro: "Jogo não suportado para fechamento"};
    const nums = [...new Set(numeros.map(Number))].sort(asc);
    if (nums.some(n => !Number.isInteger(n))) return {erro: "A lista de números deve conter apenas valores inteiros."};
    const k = cfg.sorteadas, n = nums.length;
    if (n < k + 1) return {erro: `Mínimo ${k + 1} números para fechamento da ${cfg.nome}`};
    if (n > cfg.max) return {erro: `Máximo ${cfg.max} números disponíveis`};
    if (nums.some(x => x < cfg.min || x > cfg.max)) return {erro: `Números devem estar entre ${cfg.min} e ${cfg.max}`};
    const total = comb(n, k);
    if (total > MAX_COMBINACOES) return {erro: `Este fechamento geraria ${total.toLocaleString("pt-BR")} jogos (limite: ${MAX_COMBINACOES.toLocaleString("pt-BR")}). Reduza a quantidade de números.`};

    const jogos = [], idx = Array.from({length: k}, (_, i) => i), meio = (cfg.min + cfg.max) / 2;
    for (;;) {
      const combo = idx.map(i => nums[i]);
      const s = soma(combo), pares = combo.filter(x => x % 2 === 0).length, baixos = combo.filter(x => x <= meio).length;
      const j = {numeros: combo, analise: {soma: s, media: Math.round(s / k * 10) / 10, pares, impares: k - pares, baixos, altos: k - baixos}};
      if (cfg.extra === "trevos") j.trevos = (opc.trevosFixos && opc.trevosFixos.length === 2) ? opc.trevosFixos.map(Number).sort(asc) : amostra([1,2,3,4,5,6], 2).sort(asc);
      if (cfg.extra === "mes") j.mes = (opc.mesFixo && MESES.includes(opc.mesFixo)) ? opc.mesFixo : MESES[randInt(0, 11)];
      jogos.push(j);
      let i = k - 1;                                 // próxima combinação (ordem lexicográfica)
      while (i >= 0 && idx[i] === n - k + i) i--;
      if (i < 0) break;
      idx[i]++; for (let j2 = i + 1; j2 < k; j2++) idx[j2] = idx[j2 - 1] + 1;
    }
    return {jogo: cfg.nome, numerosBase: nums, picks: k, qtdJogos: total, custo: Math.round(total * f.custo * 100) / 100, jogos};
  }

  function sugerirNumeros(slug, n, estrategia, stats) {
    const cfg = JOGOS[slug];
    const universo = []; for (let i = cfg.min; i <= cfg.max; i++) universo.push(i);
    if (estrategia === "balanceada" || !stats) {
      const meio = Math.floor(universo.length / 2), baixos = universo.slice(0, meio), altos = universo.slice(meio), metade = Math.floor(n / 2);
      return [...amostra(baixos, metade), ...amostra(altos, n - metade)].sort(asc);
    }
    return amostra(universo, n).sort(asc);
  }

  /* ───────── probabilidades (BigInt: C(100,50) passa de 2^53) ───────── */
  function combBig(n, k) {
    if (k < 0 || k > n) return 0n;
    k = Math.min(k, n - k);
    let r = 1n; for (let i = 1; i <= k; i++) r = r * BigInt(n - k + i) / BigInt(i);
    return r;
  }
  function milhares(big) { return big.toString().replace(/\B(?=(\d{3})+(?!\d))/g, "."); }

  function calcularProbabilidade(slug, apostados) {
    const cfg = JOGOS[slug], faixas = FAIXAS[slug];
    if (!cfg || !faixas) return null;
    const n = cfg.max - cfg.min + 1, k = cfg.sorteadas, m = apostados;
    if (!Number.isInteger(m) || m < cfg.minPick || m > cfg.maxPick) return {erro: `Para ${cfg.nome}, aposte de ${cfg.minPick} a ${cfg.maxPick} números.`};
    const den0 = combBig(n, m);
    const lista = faixas.map(([nome, a, mult, div]) => {
      let num = (a > m || a > k) ? 0n : combBig(k, a) * combBig(n - k, m - a);
      let den = den0;
      if (div) { num *= BigInt(mult); den *= BigInt(div); }
      if (num === 0n) return {nome, prob: 0, em1: null, display: "—"};
      const em1 = (den * 2n + num) / (2n * num);          // arredondado
      return {nome, prob: Number(num) / Number(den) * 100, em1, display: "1 em " + milhares(em1)};
    });
    return {jogo: cfg.nome, total: n, sorteados: k, apostados: m, totalComb: den0, faixas: lista};
  }

  const API = {MESES, JOGOS, SLUGS, FECHAMENTO, MAX_COMBINACOES, FAIXAS, calcularStats, topN, gerar, gerarUm,
               custoFechamento, gerarFechamento, sugerirNumeros, calcularProbabilidade, comb, combBig,
               maxConsecutivos, analisar, milhares, bolasDe};
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else root.SM = Object.assign(root.SM || {}, API);
})(typeof self !== "undefined" ? self : this);
