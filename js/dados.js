/* Sortematica — dados locais: armazenamento (IndexedDB), atualização online e importação de arquivos.
 * Linha de histórico: {c:concurso, d:[dezenas], d2?:[2º sorteio da Dupla Sena], x?:mês|trevos,
 *                      dt?:"dd/mm/aaaa", ac?:acumulou, px?:próximo prêmio} */
(function (root) {
  "use strict";
  const SM = root.SM, JOGOS = SM.JOGOS, SLUGS = SM.SLUGS, MESES = SM.MESES;
  const LIMITE_LACUNA = 60;           // acima disso, busca a lista completa (ou pede importação)

  /* ───────── armazenamento ───────── */
  const Store = {
    db: null, mem: {},
    abrir() {
      return new Promise(res => {
        try {
          const rq = indexedDB.open("sortematica", 1);
          rq.onupgradeneeded = () => rq.result.createObjectStore("jogos", {keyPath: "slug"});
          rq.onsuccess = () => { this.db = rq.result; res(true); };
          rq.onerror = () => res(false);
          rq.onblocked = () => res(false);
        } catch (e) { res(false); }
      });
    },
    ler(slug) {
      if (!this.db) return Promise.resolve(this.mem[slug] || null);
      return new Promise(res => {
        try { const rq = this.db.transaction("jogos").objectStore("jogos").get(slug);
              rq.onsuccess = () => res(rq.result || null); rq.onerror = () => res(null); }
        catch (e) { res(null); }
      });
    },
    gravar(rec) {
      this.mem[rec.slug] = rec;
      if (!this.db) return Promise.resolve(false);
      return new Promise(res => {
        try { const tx = this.db.transaction("jogos", "readwrite"); tx.objectStore("jogos").put(rec);
              tx.oncomplete = () => res(true); tx.onerror = () => res(false); tx.onabort = () => res(false); }
        catch (e) { res(false); }
      });
    }
  };

  const estado = {};                  // slug → {slug, rows, meta}
  const cacheStats = {};
  let persistente = false;

  const ultimoC = rows => rows.length ? rows[rows.length - 1].c : 0;
  const nums = v => Array.isArray(v) ? v.map(x => parseInt(x, 10)).filter(Number.isFinite) : [];
  const norm = s => String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const mesCanonico = s => { const n = norm(s); const i = MESES.findIndex(m => norm(m) === n); return i >= 0 ? MESES[i] : null; };

  function rowDeSeed(slug, a) {
    const c = a[0];
    if (slug === "dia-de-sorte") return {c, d: a.slice(1, 8).sort(SM.asc || ((x, y) => x - y)), x: mesCanonico(a[8]) || a[8]};
    if (slug === "mais-milionaria") return {c, d: a.slice(1, 7).sort((x, y) => x - y), x: a.slice(7, 9).sort((x, y) => x - y)};
    if (slug === "dupla-sena") return {c, d: a.slice(1, 7).sort((x, y) => x - y), d2: a.slice(7, 13).sort((x, y) => x - y)};
    return {c, d: slug === "super-sete" ? a.slice(1) : a.slice(1).sort((x, y) => x - y)};
  }

  /* ───────── validação ───────── */
  function distintos(a) { return new Set(a).size === a.length; }
  function validarRow(slug, r) {
    const cfg = JOGOS[slug];
    if (!r || !Number.isInteger(r.c) || r.c < 1) return false;
    const dentro = (a, n, lo, hi, unico) => Array.isArray(a) && a.length === n && a.every(x => Number.isInteger(x) && x >= lo && x <= hi) && (!unico || distintos(a));
    if (!dentro(r.d, cfg.sorteadas, cfg.min, cfg.max, !cfg.colunas)) return false;
    if (cfg.doisSorteios && !dentro(r.d2, 6, cfg.min, cfg.max, true)) return false;
    if (cfg.extra === "mes" && !(r.x && MESES.includes(r.x))) return false;
    if (cfg.extra === "trevos" && !dentro(r.x, 2, 1, 6, true)) return false;
    return true;
  }

  /* ───────── normalização de respostas das APIs ───────── */
  function normalizarRegistro(slug, raw) {
    if (!raw || typeof raw !== "object") return null;
    const cfg = JOGOS[slug];
    const c = parseInt(raw.concurso != null ? raw.concurso : raw.numero, 10);
    let d = nums(raw.dezenas || raw.listaDezenas);
    const r = {c};
    if (cfg.doisSorteios) {
      const k = Object.keys(raw).find(k => /segund|dezenas2|2[ºo°]/i.test(k) && !/ordem/i.test(k) && Array.isArray(raw[k]));
      let d2 = k ? nums(raw[k]) : null;
      if (!d2 && d.length === 12) { d2 = d.slice(6); d = d.slice(0, 6); }
      if (d2) r.d2 = d2.sort((a, b) => a - b);
    }
    r.d = cfg.colunas ? d : d.sort((a, b) => a - b);
    if (cfg.extra === "mes") r.x = mesCanonico(raw.mesSorte || raw.nomeTimeCoracaoMesSorte || raw.nomeMesSorte || raw.mes_sorte);
    if (cfg.extra === "trevos") r.x = nums(raw.trevos || raw.trevosSorteados).sort((a, b) => a - b);
    const dt = raw.data || raw.dataApuracao; if (dt) r.dt = String(dt);
    const ac = raw.acumulou != null ? raw.acumulou : raw.acumulado; if (ac != null) r.ac = !!ac;
    const px = raw.valorEstimadoProximoConcurso != null ? raw.valorEstimadoProximoConcurso
             : raw.acumuladaProxConcurso != null ? raw.acumuladaProxConcurso : raw.valorAcumuladoProximoConcurso;
    if (px != null) r.px = px;
    return validarRow(slug, r) ? r : null;
  }

  /* ───────── fontes de atualização ─────────
   * Rodam direto no navegador, então precisam permitir CORS. Se uma falhar, a próxima é tentada. */
  const FONTES = [
    {id: "comunidade", nome: "API da comunidade (Heroku)",
     latest: k => `https://loteriascaixa-api.herokuapp.com/api/${k}/latest`,
     one: (k, n) => `https://loteriascaixa-api.herokuapp.com/api/${k}/${n}`,
     all: k => `https://loteriascaixa-api.herokuapp.com/api/${k}`},
    {id: "guidi", nome: "API guidi.dev.br",
     latest: k => `https://api.guidi.dev.br/loteria/${k}/ultimo`,
     one: (k, n) => `https://api.guidi.dev.br/loteria/${k}/${n}`, all: null},
    {id: "caixa", nome: "Caixa (oficial)",
     latest: k => `https://servicebus2.caixa.gov.br/portaldeloterias/api/${k}`,
     one: (k, n) => `https://servicebus2.caixa.gov.br/portaldeloterias/api/${k}/${n}`, all: null}
  ];

  async function fetchJson(url, ms) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms || 12000);
    try {
      const r = await fetch(url, {signal: ctl.signal, cache: "no-store"});
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) {
      if (e.name === "AbortError") throw new Error("tempo esgotado");
      if (e instanceof TypeError) throw new Error("sem acesso (rede ou bloqueio do navegador)");
      throw e;
    } finally { clearTimeout(t); }
  }
  async function pool(itens, n, fn) {
    const out = new Array(itens.length); let i = 0;
    await Promise.all(Array.from({length: Math.min(n, itens.length)}, async () => {
      while (i < itens.length) { const k = i++; out[k] = await fn(itens[k]); }
    }));
    return out;
  }

  /* ───────── estado ───────── */
  async function iniciar() {
    persistente = await Store.abrir();
    for (const slug of SLUGS) {
      let rec = await Store.ler(slug);
      if (!rec || !rec.rows || !rec.rows.length) {
        const sd = (root.SM_SEED && root.SM_SEED[slug]) || [];
        rec = {slug, rows: sd.map(a => rowDeSeed(slug, a)),
               meta: {origem: "embutido", verificadoEm: null, tentativaEm: null, fonte: null, erro: null, importadoEm: null}};
        await Store.gravar(rec);
      }
      estado[slug] = rec;
    }
    return persistente;
  }

  async function salvar(slug) { delete cacheStats[slug]; return Store.gravar(estado[slug]); }

  async function mesclar(slug, novas, metaParcial, substituir) {
    const st = estado[slug], mapa = new Map(substituir ? [] : st.rows.map(r => [r.c, r]));
    let adicionadas = 0;
    const antes = new Set(st.rows.map(r => r.c));
    for (const r of novas) { if (!antes.has(r.c)) adicionadas++; mapa.set(r.c, r); }
    st.rows = [...mapa.values()].sort((a, b) => a.c - b.c);
    Object.assign(st.meta, metaParcial || {});
    await salvar(slug);
    return adicionadas;
  }

  const getRows = slug => estado[slug] ? estado[slug].rows : [];
  const getMeta = slug => estado[slug] ? estado[slug].meta : null;
  function getStats(slug) {
    const rows = getRows(slug);
    if (!rows.length) return null;
    const c = cacheStats[slug];
    if (c && c.n === rows.length && c.u === ultimoC(rows)) return c.s;
    const s = SM.calcularStats(slug, rows);
    cacheStats[slug] = {n: rows.length, u: ultimoC(rows), s};
    return s;
  }

  /* ───────── formato em tuplas [concurso, data, dezenas, extra] (arquivo diário e ValorFinal) ───────── */
  const porNum = (a, b) => a - b;
  function isoParaBR(v) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || "")); return m ? `${m[3]}/${m[2]}/${m[1]}` : (v ? String(v) : undefined); }
  function celulaNums(v) { return Array.isArray(v) ? nums(v) : String(v == null ? "" : v).split(/[\s,]+/).filter(Boolean).map(x => parseInt(x, 10)); }
  function montarRow(slug, c, dt, d, ex) {
    const cfg = JOGOS[slug], r = {c: parseInt(c, 10), d: celulaNums(d)};
    if (!cfg.colunas) r.d.sort(porNum);
    const dd = isoParaBR(dt); if (dd) r.dt = dd;
    if (cfg.doisSorteios) r.d2 = celulaNums(ex).sort(porNum);
    if (cfg.extra === "mes") { const m = parseInt(ex, 10); r.x = (m >= 1 && m <= 12 && String(m) === String(ex).trim()) ? MESES[m - 1] : mesCanonico(ex); }
    if (cfg.extra === "trevos") r.x = celulaNums(ex).sort(porNum);
    return r;
  }
  function rowsDeTuplas(slug, lista) {
    const rows = []; let invalidas = 0;
    for (const t of lista) {
      const r = Array.isArray(t) ? montarRow(slug, t[0], t[1], t[2], t[3]) : null;
      if (r && validarRow(slug, r)) rows.push(r); else invalidas++;
    }
    return {rows, invalidas};
  }

  /* ───────── atualização online ───────── */
  const ARQ = "data/";                   // arquivos diários publicados junto com o app (mesma origem, sem bloqueio de CORS)
  let metaArq = null;
  async function carregarMetaArquivo() {
    try { metaArq = await fetchJson(ARQ + "meta.json?t=" + Date.now(), 10000); }
    catch (e) { metaArq = {erro: e.message}; }
    return metaArq;
  }
  async function viaArquivo(slug) {
    const m = metaArq && metaArq.jogos && metaArq.jogos[slug];
    if (!m) return {ok: false, erro: "Arquivo diário: " + ((metaArq && metaArq.erro) || "sem dados deste jogo")};
    const meu = ultimoC(estado[slug].rows), st = getStats(slug);
    let novos = 0;
    if (m.ultimo > meu || (st && st.lacunas > 0)) {
      const j = await fetchJson(ARQ + slug + ".json?t=" + Date.now(), 60000);
      const {rows} = rowsDeTuplas(slug, j.linhas || j.concursos || []);
      if (!rows.length) throw new Error("arquivo diário veio vazio ou em formato inesperado");
      const substituir = rows.length >= estado[slug].rows.length;     // arquivo completo e maior: ele manda
      novos = await mesclar(slug, rows, {origem: "online"}, substituir);
    }
    return {ok: true, novos, ultimo: m.ultimo, baseEm: metaArq.atualizadoEm ? Date.parse(metaArq.atualizadoEm) : null};
  }

  /* consulta direta às APIs de resultado (ao vivo) — não grava falhas, quem chama decide */
  async function viaAPIs(slug) {
    const cfg = JOGOS[slug], meu = ultimoC(estado[slug].rows), erros = [];
    let parcial = null;
    for (const f of FONTES) {
      try {
        const rawL = await fetchJson(f.latest(cfg.key), 8000);
        const latest = normalizarRegistro(slug, Array.isArray(rawL) ? rawL[0] : rawL);
        if (!latest) throw new Error("resposta em formato desconhecido");
        if (latest.c <= meu) return {status: "em-dia", fonte: f.nome, novos: 0, erros};
        const falta = latest.c - meu;
        let novas = [latest];
        if (falta > 1 && falta <= LIMITE_LACUNA) {
          const ns = []; for (let n = meu + 1; n < latest.c; n++) ns.push(n);
          const got = await pool(ns, 4, n => fetchJson(f.one(cfg.key, n)).then(r => normalizarRegistro(slug, r)).catch(() => null));
          novas.push(...got.filter(Boolean));
        } else if (falta > LIMITE_LACUNA) {
          if (!f.all) { erros.push(`${f.nome}: só entrega o último concurso (faltam ${falta})`); if (!parcial) parcial = {latest, f}; continue; }
          const arr = await fetchJson(f.all(cfg.key), 60000);
          const lista = (Array.isArray(arr) ? arr : Object.values(arr)).map(r => normalizarRegistro(slug, r)).filter(Boolean);
          if (!lista.length) throw new Error("lista completa veio vazia");
          novas = lista;
        }
        const add = await mesclar(slug, novas, {origem: "online"});
        return {status: "atualizado", fonte: f.nome, novos: add, erros};
      } catch (e) { erros.push(`${f.nome}: ${e.message}`); }
    }
    if (parcial) { const add = await mesclar(slug, [parcial.latest], {origem: "online"}); return {status: "parcial", fonte: parcial.f.nome, novos: add, erros}; }
    return {status: "falhou", erros};
  }

  async function atualizarJogo(slug) {
    const agora = Date.now(), erros = [];
    let arq = null, api = null;
    try { arq = await viaArquivo(slug); if (!arq.ok) { erros.push(arq.erro); arq = null; } }
    catch (e) { erros.push("Arquivo diário: " + e.message); arq = null; }
    api = await viaAPIs(slug);
    if (api.status === "falhou") erros.push(...api.erros);
    const aoVivo = api.status !== "falhou";
    const novos = (arq ? arq.novos : 0) + (aoVivo ? api.novos : 0);
    if (!arq && !aoVivo) {
      await mesclar(slug, [], {tentativaEm: agora, erro: erros.join(" · ")});
      return {slug, status: "falhou", erros};
    }
    const fontes = [arq ? "arquivo diário" : null, aoVivo ? api.fonte : null].filter(Boolean).join(" + ");
    const status = api.status === "parcial" ? "parcial" : novos > 0 ? "atualizado" : "em-dia";
    await mesclar(slug, [], {verificadoEm: agora, tentativaEm: agora, fonte: fontes, aoVivo, baseEm: arq ? arq.baseEm : null,
                             erro: status === "parcial" ? erros.join(" · ") : null});
    return {slug, status, fonte: fontes, novos, erros: aoVivo ? [] : erros, soArquivo: !aoVivo};
  }

  async function atualizarTodos(onProgresso) {
    await carregarMetaArquivo();
    if (onProgresso) SLUGS.forEach(sl => onProgresso(sl, null));
    return Promise.all(SLUGS.map(async sl => {
      const r = await atualizarJogo(sl);
      if (onProgresso) onProgresso(sl, r);
      return r;
    }));
  }

  /* ───────── importação de arquivos ───────── */
  function csvLinha(linha, sep) {
    const out = []; let cur = "", q = false;
    for (let i = 0; i < linha.length; i++) {
      const ch = linha[i];
      if (q) { if (ch === '"') { if (linha[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true; else if (ch === sep) { out.push(cur); cur = ""; } else cur += ch;
    }
    out.push(cur); return out;
  }

  async function carregarXlsx() {
    if (root.XLSX) return root.XLSX;
    await new Promise((ok, err) => { const s = document.createElement("script"); s.src = "vendor/xlsx.full.min.js"; s.onload = ok; s.onerror = () => err(new Error("não consegui carregar o leitor de planilhas")); document.head.appendChild(s); });
    return root.XLSX;
  }

  /* Lê o arquivo e devolve {kind, nome, ...} sem decidir o jogo ainda. */
  async function lerArquivo(file) {
    const nome = file.name || "arquivo";
    if (/\.(xlsx|xls|xlsm|ods)$/i.test(nome)) {
      const X = await carregarXlsx();
      const wb = X.read(await file.arrayBuffer(), {type: "array"});
      for (const sn of wb.SheetNames) {
        const linhas = X.utils.sheet_to_json(wb.Sheets[sn], {header: 1, defval: "", raw: false, blankrows: false});
        const t = tabelaDeLinhas(linhas); if (t) return {kind: "tabela", nome, planilha: sn, ...t};
      }
      throw new Error("não achei uma coluna \"Concurso\" na planilha");
    }
    const texto = await file.text();
    const t0 = texto.replace(/^\uFEFF/, "").trim();
    if (/^[\[{]/.test(t0)) { try { return {kind: "json", nome, json: JSON.parse(t0)}; } catch (e) { /* cai para texto */ } }
    if (/<table/i.test(t0)) {                       // arquivos .htm antigos da Caixa
      const X = await carregarXlsx();
      const wb = X.read(t0, {type: "string"});
      const linhas = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {header: 1, defval: "", raw: false, blankrows: false});
      const t = tabelaDeLinhas(linhas); if (t) return {kind: "tabela", nome, ...t};
    }
    const linhas = t0.split(/\r?\n/);
    const iHead = linhas.findIndex(l => /concurso/i.test(l) && /[;\t,]/.test(l));
    if (iHead >= 0) {
      const sep = linhas[iHead].includes(";") ? ";" : linhas[iHead].includes("\t") ? "\t" : ",";
      const t = tabelaDeLinhas(linhas.slice(iHead).filter(l => l.trim()).map(l => csvLinha(l, sep)));
      if (t) return {kind: "tabela", nome, ...t};
    }
    return {kind: "texto", nome, linhas};
  }

  function tabelaDeLinhas(linhas) {
    const i = linhas.findIndex(l => l.some(c => /^concurso$/.test(norm(c))));
    if (i < 0) return null;
    return {header: linhas[i].map(norm), linhas: linhas.slice(i + 1)};
  }

  const numEm = t => { const m = /\d+/.exec(t); return m ? parseInt(m[0], 10) : 0; };
  function mapaColunas(h) {
    const pri = [], sec = [], trev = [], col = []; let mes = -1, iC = -1, iData = -1;
    h.forEach((t, i) => {
      if (/^concurso$/.test(t)) { iC = i; return; }
      if (/^data/.test(t)) { iData = i; return; }
      if (/ganhador|premio|rateio|valor|arrecad|acumul|cidade|\buf\b|estimativa|time|local/.test(t)) return;
      if (/trevo/.test(t)) { trev.push([numEm(t), i]); return; }
      if (/^mes/.test(t) && /sorte/.test(t)) { mes = i; return; }
      if (/^coluna\s*\d/.test(t)) { col.push([numEm(t), i]); return; }
      if (/(bola|dezena)/.test(t)) { const seg = /(2\s*[ºo°ª]?\s*sorteio|segundo)/.test(t); (seg ? sec : pri).push([numEm(t), i]); }
    });
    const ordem = a => a.sort((x, y) => x[0] - y[0]).map(x => x[1]);
    return {iC, iData, pri: ordem(pri), sec: ordem(sec), trev: ordem(trev), col: ordem(col), mes};
  }

  const ehVF = h => h.includes("dezenas") || h.includes("sorteio1") || h.includes("colunas");
  function detectarJogo(info) {
    const nome = norm(info.nome || "");
    const dica = SLUGS.find(s => nome.includes(norm(JOGOS[s].key)) || nome.includes(s) || nome.includes(norm(JOGOS[s].nome).replace(/[^a-z]/g, "")));
    if (info.kind === "json") {
      const lista = jsonTuplas(info.json);
      if (lista && lista.length) {
        const t = lista[lista.length - 1], ex = t[3];
        if (Array.isArray(t[2]) && Array.isArray(ex) && ex.length === 2 && t[2].length === 6 && ex.every(v => v >= 1 && v <= 6)) return "mais-milionaria";
        if (Array.isArray(ex) && ex.length === 6) return "dupla-sena";
        if (typeof ex === "number" && ex >= 1 && ex <= 12) return "dia-de-sorte";
        if (Array.isArray(t[2])) { const n = t[2].length; if (n === 15) return "lotofacil"; if (n === 20) return "lotomania"; if (n === 5) return "quina"; if (n === 7) return "super-sete"; if (n === 6) return "mega-sena"; }
      }
      if (info.json && info.json.jogo && JOGOS[info.json.jogo]) return info.json.jogo;
    }
    if (info.kind === "tabela" && ehVF(info.header)) {
      const h = info.header;
      if (h.includes("sorteio1")) return "dupla-sena";
      if (h.includes("colunas")) return "super-sete";
      if (h.includes("trevos")) return "mais-milionaria";
      if (h.includes("mes_da_sorte")) return "dia-de-sorte";
      const k = info.linhas.find(l => String(l[h.indexOf("dezenas")] || "").trim());
      const n = k ? celulaNums(k[h.indexOf("dezenas")]).length : 0;
      return n === 15 ? "lotofacil" : n === 20 ? "lotomania" : n === 5 ? "quina" : n === 6 ? "mega-sena" : (dica || null);
    }
    if (info.kind === "tabela") {
      const m = mapaColunas(info.header);
      if (m.trev.length) return "mais-milionaria";
      if (m.mes >= 0) return "dia-de-sorte";
      if (m.col.length >= 7) return "super-sete";
      if (m.pri.length === 15) return "lotofacil";
      if (m.pri.length === 20) return "lotomania";
      if (m.pri.length === 5) return "quina";
      if (m.pri.length === 7) return "dia-de-sorte";
      if (m.sec.length || m.pri.length === 12) return "dupla-sena";
      if (m.pri.length === 6) return dica === "dupla-sena" ? "dupla-sena" : "mega-sena";
    }
    if (info.kind === "texto") {
      const cont = {}; let max = 0, n = 0;
      for (const l of info.linhas.slice(0, 200)) { const t = tokens(l); if (t.length < 4) continue; cont[t.length] = (cont[t.length] || 0) + 1; n++; for (const v of t.slice(1)) max = Math.max(max, v); }
      const mod = Object.keys(cont).sort((a, b) => cont[b] - cont[a])[0];
      if (mod) {
        const q = parseInt(mod, 10) - 1;
        if (q === 15) return "lotofacil"; if (q === 20) return "lotomania"; if (q === 5) return "quina"; if (q === 12) return "dupla-sena"; if (q === 8) return "mais-milionaria";
        if (q === 7) return max <= 9 ? "super-sete" : "dia-de-sorte";
        if (q === 6) return dica === "dupla-sena" ? "dupla-sena" : "mega-sena";
      }
    }
    return dica || null;
  }

  function tokens(l) {
    return (String(l).replace(/\d{1,2}\/\d{1,2}\/\d{2,4}/g, " ").replace(/\d{4}-\d{2}-\d{2}/g, " ").match(/\d+/g) || []).map(Number);
  }

  function jsonTuplas(j) {
    const l = Array.isArray(j) ? j : j && (j.concursos || j.linhas);
    return Array.isArray(l) && l.length && Array.isArray(l[0]) ? l : null;
  }

  /* Converte o arquivo já lido em linhas válidas para o jogo escolhido. */
  function interpretar(info, slug) {
    const cfg = JOGOS[slug], rows = []; let total = 0, invalidas = 0;
    const aceitar = r => { total++; if (validarRow(slug, r)) rows.push(r); else invalidas++; };

    if (info.kind === "tabela" && ehVF(info.header)) {
      const h = info.header, ix = n => h.indexOf(n);
      for (const l of info.linhas) {
        const c = parseInt(l[ix("concurso")], 10); if (!Number.isFinite(c)) continue;
        const d = cfg.colunas ? l[ix("colunas")] : cfg.doisSorteios ? l[ix("sorteio1")] : l[ix("dezenas")];
        const ex = cfg.doisSorteios ? l[ix("sorteio2")] : cfg.extra === "mes" ? l[ix("mes_da_sorte")] : cfg.extra === "trevos" ? l[ix("trevos")] : undefined;
        aceitar(montarRow(slug, c, ix("data") >= 0 ? l[ix("data")] : null, d, ex));
      }
    } else if (info.kind === "tabela") {
      const m = mapaColunas(info.header);
      for (const l of info.linhas) {
        const c = parseInt(String(l[m.iC]).replace(/\D/g, ""), 10);
        if (!Number.isFinite(c)) continue;                              // linhas de continuação (rateio por cidade)
        const get = idxs => idxs.map(i => parseInt(String(l[i]).replace(/\D/g, ""), 10));
        let d, d2;
        if (cfg.colunas) d = get(m.col);
        else { d = get(m.pri); if (cfg.doisSorteios) { if (m.sec.length) d2 = get(m.sec); else if (d.length === 12) { d2 = d.slice(6); d = d.slice(0, 6); } } }
        if (!cfg.colunas) d.sort((a, b) => a - b); if (d2) d2.sort((a, b) => a - b);
        const r = {c, d}; if (d2) r.d2 = d2;
        if (cfg.extra === "mes") r.x = mesCanonico(l[m.mes]);
        if (cfg.extra === "trevos") r.x = get(m.trev).sort((a, b) => a - b);
        if (m.iData >= 0 && l[m.iData]) r.dt = String(l[m.iData]);
        aceitar(r);
      }
    } else if (info.kind === "json" && jsonTuplas(info.json)) {
      for (const t of jsonTuplas(info.json)) aceitar(Array.isArray(t) ? montarRow(slug, t[0], t[1], t[2], t[3]) : null);
    } else if (info.kind === "json") {
      let j = info.json;
      if (!Array.isArray(j) && j && typeof j === "object") {
        const arr = Object.values(j).find(v => Array.isArray(v) && v.length && typeof v[0] === "object" && !Array.isArray(v[0]));
        if (arr) j = arr;
      }
      if (Array.isArray(j)) { for (const o of j) { total++; const r = normalizarRegistro(slug, o); if (r) rows.push(r); else invalidas++; } }
      else if (j && typeof j === "object") {          // formato {"1":[...],"2":[...]} (espelho antigo do GitHub)
        for (const [k, v] of Object.entries(j)) {
          if (!Array.isArray(v) || !/^\d+$/.test(k)) continue;
          total++;
          const mesTxt = v.find(x => typeof x === "string" && mesCanonico(x));
          const n = v.filter(x => !(typeof x === "string" && mesCanonico(x))).map(x => parseInt(x, 10));
          const base = [parseInt(k, 10)];
          const r = rowDeSeed(slug, mesTxt ? base.concat(n, [mesTxt]) : base.concat(n));
          if (validarRow(slug, r)) rows.push(r); else invalidas++;
        }
      }
    } else {                                           // texto livre: "3246 01 02 03 ..." (uma linha por concurso)
      for (const l of info.linhas) {
        const t = tokens(l); if (t.length < 4) continue;
        total++;
        const mes = MESES.find(mm => norm(l).includes(norm(mm)));
        const [c, ...resto] = t;
        let r = null;
        if (cfg.extra === "mes" && resto.length === 7 && mes) r = {c, d: resto.sort((a, b) => a - b), x: mes};
        else if (cfg.extra === "trevos" && resto.length === 8) r = {c, d: resto.slice(0, 6).sort((a, b) => a - b), x: resto.slice(6).sort((a, b) => a - b)};
        else if (cfg.doisSorteios && resto.length === 12) r = {c, d: resto.slice(0, 6).sort((a, b) => a - b), d2: resto.slice(6).sort((a, b) => a - b)};
        else if (!cfg.extra && !cfg.doisSorteios && resto.length === cfg.sorteadas) r = {c, d: cfg.colunas ? resto : resto.sort((a, b) => a - b)};
        if (r && validarRow(slug, r)) rows.push(r); else invalidas++;
      }
    }
    rows.sort((a, b) => a.c - b.c);
    return {rows, total, invalidas, de: rows.length ? rows[0].c : null, ate: rows.length ? rows[rows.length - 1].c : null};
  }

  async function aplicarImportacao(slug, rows) {
    const add = await mesclar(slug, rows, {origem: "importado", importadoEm: Date.now(), erro: null});
    return {adicionadas: add, total: estado[slug].rows.length, ultimo: ultimoC(estado[slug].rows)};
  }

  Object.assign(SM, {iniciar, getRows, getMeta, getStats, atualizarJogo, atualizarTodos, lerArquivo, detectarJogo,
                     interpretar, aplicarImportacao, normalizarRegistro, validarRow, FONTES,
                     persistente: () => persistente, ultimoC});
  if (typeof module !== "undefined" && module.exports) module.exports = SM;
})(typeof self !== "undefined" ? self : this);
