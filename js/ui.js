/* Sortematica — interface. Nunca usa innerHTML com dados externos (tudo via textContent). */
(function () {
  "use strict";
  const SM = self.SM, JOGOS = SM.JOGOS, SLUGS = SM.SLUGS;
  const APP_VERSAO = "1.0";
  const $ = id => document.getElementById(id);

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function limpar(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function aviso(alvo, texto, tipo) { limpar(alvo); if (texto) alvo.appendChild(el("div", "msg" + (tipo ? " " + tipo : ""), texto)); }
  const pad = (n, slug) => slug === "super-sete" ? String(n) : String(n).padStart(2, "0");
  const brl = v => "R$ " + Number(v).toLocaleString("pt-BR", {minimumFractionDigits: 2, maximumFractionDigits: 2});
  function setCor(slug) { document.documentElement.style.setProperty("--cor", JOGOS[slug].cor); }
  function tempoRel(ts) {
    if (!ts) return null;
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 90) return "agora há pouco"; if (s < 3600) return "há " + Math.round(s / 60) + " min";
    if (s < 86400) return "há " + Math.round(s / 3600) + " h"; return "há " + Math.round(s / 86400) + " dia(s)";
  }
  async function copiar(texto, btn) {
    const t = btn.textContent;
    try { await navigator.clipboard.writeText(texto); btn.textContent = "Copiado ✓"; } catch (e) { btn.textContent = "Não foi possível copiar"; }
    setTimeout(() => btn.textContent = t, 1600);
  }
  function baixarTxt(nome, texto) {
    const url = URL.createObjectURL(new Blob([texto], {type: "text/plain;charset=utf-8"}));
    const a = document.createElement("a"); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function bolas(nums, slug, cls) {
    const w = el("div", "bolas");
    nums.forEach(n => w.appendChild(el("div", "bola" + (cls ? " " + cls : ""), pad(n, slug))));
    return w;
  }

  /* ───────── abas ───────── */
  function irAba(nome) {
    document.querySelectorAll("nav button").forEach(x => x.classList.toggle("on", x.dataset.tab === nome));
    document.querySelectorAll(".tab").forEach(t => t.classList.toggle("on", t.id === "t-" + nome));
    window.scrollTo(0, 0);
  }
  document.querySelectorAll("nav button").forEach(b => b.onclick = () => irAba(b.dataset.tab));

  /* ───────── estado dos dados (selo no topo + tags) ───────── */
  function estadoJogo(slug) {
    const m = SM.getMeta(slug), st = SM.getStats(slug);
    const verificado = m && m.verificadoEm ? m.verificadoEm : null;
    const ref = (m && m.aoVivo === false && m.baseEm) ? m.baseEm : verificado;
    const fresco = ref && (Date.now() - ref) < 36 * 3600e3;
    const sufixo = m && m.aoVivo === false ? " (arquivo diário, sem consulta ao vivo)" : "";
    const lac = st ? st.lacunas : 0;
    if (!st) return {nivel: "bad", texto: "Sem dados"};
    if (verificado && lac === 0) return {nivel: fresco ? "ok" : "warn", texto: (fresco ? "Em dia · verificado " : "Verificado ") + tempoRel(verificado) + sufixo};
    if (verificado && lac > 0) return {nivel: "warn", texto: `Verificado ${tempoRel(verificado)}${sufixo} · faltam ${lac} concurso(s) no histórico`};
    if (m && m.importadoEm) return {nivel: "info", texto: "Importado em " + new Date(m.importadoEm).toLocaleDateString("pt-BR") + " · até o concurso " + st.ultimoConcurso + (lac ? ` · faltam ${lac}` : "")};
    return {nivel: "bad", texto: "Base antiga embutida (até o concurso " + st.ultimoConcurso + ") — atualize ou importe"};
  }
  function pintarChip() {
    let ok = 0; SLUGS.forEach(s => { if (estadoJogo(s).nivel === "ok") ok++; });
    const chip = $("chip");
    chip.className = "chip " + (ok === SLUGS.length ? "ok" : ok > 0 ? "warn" : "bad");
    chip.textContent = ok === SLUGS.length ? "✓ Dados em dia" : `Dados: ${ok}/${SLUGS.length} em dia`;
  }
  $("chip").onclick = () => irAba("res");

  /* ═══ GERADOR ═══ */
  let gJogo = "mega-sena", ultimos = [];
  function pintarJogos() {
    const box = $("gJogos"); limpar(box);
    SLUGS.forEach(s => {
      const b = el("button", "jogo" + (s === gJogo ? " on" : "")); b.style.setProperty("--cor", JOGOS[s].cor);
      b.appendChild(el("span", null, JOGOS[s].icone)); b.appendChild(document.createTextNode(JOGOS[s].nome));
      b.onclick = () => { gJogo = s; setCor(s); pintarJogos(); ajustarQtd(); pintarBase(); };
      box.appendChild(b);
    });
  }
  function ajustarQtd() {
    const j = JOGOS[gJogo], i = $("gQtdNums"), fixo = j.minPick === j.maxPick;
    i.min = j.minPick; i.max = j.maxPick; i.value = j.minPick; i.disabled = fixo;
  }
  function pintarBase() {
    const e = $("gBase"), est = $("gEstr").value, st = SM.getStats(gJogo);
    if (!["quente", "fria", "atrasada", "tendencia"].includes(est)) { e.textContent = ""; return; }
    const es = estadoJogo(gJogo);
    e.textContent = st ? `Base: ${st.total} concursos, último ${st.ultimoConcurso}. ${es.nivel === "bad" ? "⚠ Base antiga — atualize na aba Resultados." : es.texto + "."}`
                       : "Sem histórico: usando uma curva padrão.";
  }
  $("gEstr").onchange = pintarBase;

  function textoPalpite(p, slug) {
    let t = p.numeros.map(n => pad(n, slug)).join(slug === "super-sete" ? " " : " ");
    if (p.mes) t += " | Mês: " + p.mes;
    if (p.trevos) t += " | Trevos: " + p.trevos.join(" e ");
    return t;
  }
  function listaTexto(titulo, lista, slug) { return titulo + "\n" + lista.map((p, i) => "Jogo " + String(i + 1).padStart(2, "0") + ": " + textoPalpite(p, slug)).join("\n") + "\n"; }

  function mostrarPalpites(box, lista, slug, limite) {
    limpar(box);
    lista.slice(0, limite).forEach((p, i) => {
      const d = el("div", "palpite"); d.appendChild(el("div", "meta", "Jogo " + (i + 1)));
      const w = bolas(p.numeros, slug);
      if (p.trevos) p.trevos.forEach(t => w.appendChild(el("div", "bola trevo", "☘" + t)));
      d.appendChild(w);
      const extra = []; if (p.mes) extra.push("Mês da sorte: " + p.mes);
      if (p.analise && p.analise.pares != null) extra.push("Soma " + p.analise.soma + " · " + p.analise.pares + " pares / " + p.analise.impares + " ímpares");
      if (extra.length) d.appendChild(el("div", "meta", extra.join("  ·  ")));
      box.appendChild(d);
    });
    if (lista.length > limite) box.appendChild(el("div", "meta", `Mostrando ${limite} de ${lista.length}. Use “Copiar todos” ou “Baixar .txt” para levar a lista completa.`));
  }

  $("gGerar").onclick = () => {
    const btn = $("gGerar"); btn.disabled = true; btn.textContent = "Gerando…"; aviso($("gMsg"), "");
    setTimeout(() => {
      try {
        const qj = Math.min(200, Math.max(1, parseInt($("gQtdJogos").value, 10) || 1));
        const qn = parseInt($("gQtdNums").value, 10) || JOGOS[gJogo].minPick;
        ultimos = SM.gerar(gJogo, qj, qn, $("gEstr").value, SM.getStats(gJogo));
        mostrarPalpites($("gRes"), ultimos, gJogo, 40); $("gResCard").hidden = false;
        salvarHist(ultimos);
      } catch (e) { aviso($("gMsg"), "Erro ao gerar: " + e.message, "err"); }
      btn.disabled = false; btn.textContent = "Gerar palpites";
    }, 20);
  };
  const tituloGerado = () => JOGOS[gJogo].nome + " — estratégia " + $("gEstr").value;
  $("gCopiar").onclick = e => copiar(listaTexto(tituloGerado(), ultimos, gJogo), e.target);
  $("gTxt").onclick = () => baixarTxt(`sortematica_${gJogo}_${ultimos.length}jogos.txt`, listaTexto(tituloGerado(), ultimos, gJogo));

  /* histórico local (só neste aparelho) */
  const HK = "sortematica_hist_v1";
  function lerHist() { try { return JSON.parse(localStorage.getItem(HK) || "[]"); } catch (e) { return []; } }
  function salvarHist(lista) {
    try { const h = lerHist(); h.unshift({t: Date.now(), jogo: gJogo, estr: $("gEstr").value, p: lista.slice(0, 10).map(p => textoPalpite(p, gJogo)), n: lista.length});
          localStorage.setItem(HK, JSON.stringify(h.slice(0, 15))); } catch (e) { /* sem armazenamento */ }
    pintarHist();
  }
  function pintarHist() {
    const h = lerHist(); $("gHistCard").hidden = !h.length; const box = $("gHist"); limpar(box);
    h.forEach(x => {
      const d = el("div", "hist-item");
      d.appendChild(el("strong", null, (JOGOS[x.jogo] ? JOGOS[x.jogo].nome : x.jogo) + " · " + x.estr + " · " + new Date(x.t).toLocaleString("pt-BR")));
      x.p.slice(0, 3).forEach(l => d.appendChild(el("div", null, l)));
      if ((x.n || x.p.length) > 3) d.appendChild(el("div", null, "+ " + ((x.n || x.p.length) - 3) + " jogos"));
      box.appendChild(d);
    });
  }
  $("gLimpar").onclick = () => { try { localStorage.removeItem(HK); } catch (e) { /* ignore */ } pintarHist(); };

  /* ═══ FECHAMENTO ═══ */
  const FJ = SLUGS.filter(s => SM.FECHAMENTO[s]);
  let fSel = new Set(), fJogos = [];
  FJ.forEach(s => { const o = el("option", null, JOGOS[s].icone + " " + JOGOS[s].nome); o.value = s; $("fJogo").appendChild(o); });
  function fCfg() { return Object.assign({}, JOGOS[$("fJogo").value], SM.FECHAMENTO[$("fJogo").value]); }
  function atualizarSel() {
    const c = fCfg(), n = fSel.size;
    let t = "Selecionados: " + n;
    if (n >= c.sorteadas + 1) { const x = SM.custoFechamento($("fJogo").value, n); t += ` · ${x.qtdJogos.toLocaleString("pt-BR")} jogos · ${brl(x.custo)}` + (x.viavel ? "" : " · acima do limite de " + x.limite.toLocaleString("pt-BR")); }
    $("fSel").textContent = t;
  }
  function pintarFech() {
    const c = fCfg(), slug = $("fJogo").value; setCor(slug); fSel = new Set();
    $("fInfo").textContent = "Escolha de " + c.fechMin + " a " + c.fechMax + " números (jogo de " + c.sorteadas + "). Custo estimado por jogo: " + brl(c.custo);
    const box = $("fVol"); limpar(box);
    const g = el("div", "bolas"); g.style.marginTop = "12px";
    for (let n = c.min; n <= c.max; n++) {
      const b = el("div", "bola", pad(n, slug)); b.style.cursor = "pointer"; b.style.opacity = ".35"; b.dataset.n = n;
      b.onclick = () => { fSel.has(n) ? fSel.delete(n) : fSel.add(n); b.style.opacity = fSel.has(n) ? "1" : ".35"; atualizarSel(); };
      g.appendChild(b);
    }
    box.appendChild(g); atualizarSel();
  }
  $("fJogo").onchange = pintarFech;
  $("fSugerir").onclick = () => {
    const c = fCfg(), slug = $("fJogo").value;
    fSel = new Set(SM.sugerirNumeros(slug, c.fechMin, "balanceada", SM.getStats(slug)));
    [...$("fVol").querySelectorAll(".bola")].forEach(b => b.style.opacity = fSel.has(parseInt(b.dataset.n, 10)) ? "1" : ".35");
    atualizarSel();
  };
  $("fGerar").onclick = () => {
    const slug = $("fJogo").value, c = fCfg(); aviso($("fMsg"), "");
    if (fSel.size < c.fechMin || fSel.size > c.fechMax) { aviso($("fMsg"), `Selecione de ${c.fechMin} a ${c.fechMax} números (selecionados: ${fSel.size}).`, "err"); return; }
    const d = SM.gerarFechamento(slug, [...fSel]);
    if (d.erro) { aviso($("fMsg"), d.erro, "err"); return; }
    fJogos = d.jogos; $("fResTit").textContent = d.qtdJogos.toLocaleString("pt-BR") + " jogos · custo estimado " + brl(d.custo);
    mostrarPalpites($("fRes"), d.jogos, slug, 50); $("fResCard").hidden = false;
  };
  const tituloFech = () => JOGOS[$("fJogo").value].nome + " — fechamento";
  $("fCopiar").onclick = e => copiar(listaTexto(tituloFech(), fJogos, $("fJogo").value), e.target);
  $("fTxt").onclick = () => baixarTxt(`sortematica_fechamento_${$("fJogo").value}_${fJogos.length}jogos.txt`, listaTexto(tituloFech(), fJogos, $("fJogo").value));

  /* ═══ RESULTADOS / DADOS ═══ */
  function proximoTxt(v) { return typeof v === "number" ? brl(v) : String(v); }
  function listaTop(slug, titulo, nums) { const w = el("div"); w.appendChild(el("b", null, titulo)); w.appendChild(bolas(nums, slug)); return w; }

  function pintarResultados() {
    const box = $("rLista"); limpar(box);
    SLUGS.forEach(slug => {
      const rows = SM.getRows(slug), last = rows[rows.length - 1], j = JOGOS[slug], st = SM.getStats(slug);
      const c = el("div", "card res"); c.style.setProperty("--cor", j.cor);
      c.appendChild(el("h3", null, j.icone + " " + j.nome));
      if (!last) { c.appendChild(el("div", "meta", "Sem dados.")); box.appendChild(c); return; }
      c.appendChild(el("div", "meta", "Concurso " + last.c + (last.dt ? " — " + last.dt : "")));
      const b = bolas(last.d, slug); b.style.margin = "8px 0";
      if (last.x && Array.isArray(last.x)) last.x.forEach(t => b.appendChild(el("div", "bola trevo", "☘" + t)));
      c.appendChild(b);
      if (last.d2) { c.appendChild(el("div", "meta", "2º sorteio")); const b2 = bolas(last.d2, slug); b2.style.margin = "4px 0 8px"; c.appendChild(b2); }
      const ex = []; if (typeof last.x === "string") ex.push("Mês da sorte: " + last.x);
      if (last.ac) ex.push("🔥 Acumulou"); if (last.px) ex.push("Próximo: " + proximoTxt(last.px));
      if (ex.length) c.appendChild(el("div", "meta", ex.join("  ·  ")));
      const es = estadoJogo(slug); c.appendChild(el("span", "tag " + es.nivel, es.texto));
      if (st) {
        const dt = el("details"); dt.appendChild(el("summary", null, "Estatísticas do histórico (" + st.total + " concursos)"));
        const e = el("div", "estat");
        e.appendChild(el("div", "meta", "Média da soma: " + st.mediaSoma + " · média de pares: " + st.mediaPares));
        e.appendChild(listaTop(slug, "Mais sorteados", SM.topN(st.frequencia, 10, true)));
        e.appendChild(listaTop(slug, "Menos sorteados", SM.topN(st.frequencia, 10, false)));
        e.appendChild(listaTop(slug, "Mais atrasados", SM.topN(st.atraso, 10, true)));
        dt.appendChild(e); c.appendChild(dt);
      }
      box.appendChild(c);
    });
    box.appendChild(el("p", "meta center", "Sortematica v" + APP_VERSAO + " · uso pessoal · Histórico: ValorFinal (CC BY 4.0), a partir de dados da Caixa Econômica Federal – Loterias."));
  }

  function pintarStatus() {
    const tent = Math.max(0, ...SLUGS.map(s => (SM.getMeta(s) || {}).tentativaEm || 0));
    const ver = Math.max(0, ...SLUGS.map(s => (SM.getMeta(s) || {}).verificadoEm || 0));
    $("rStatus").textContent = (ver ? "Última verificação bem-sucedida: " + tempoRel(ver) + ". " : "Nenhuma verificação online ainda. ")
      + (tent && tent !== ver ? "Última tentativa: " + tempoRel(tent) + ". " : "")
      + "Se as fontes online não responderem, baixe o arquivo de resultados no site da Caixa e use “Importar arquivo”.";
    if (!SM.persistente()) $("rStatus").textContent += " ⚠ Este navegador não está guardando os dados entre sessões.";
  }
  function pintarTudo() { pintarChip(); pintarStatus(); pintarResultados(); pintarBase(); }

  let atualizando = false;
  async function atualizar(manual) {
    if (atualizando) return; atualizando = true;
    const btn = $("rAtualizar"); btn.disabled = true; btn.textContent = "Atualizando…"; limpar($("rLog"));
    const linhas = {};
    const res = await SM.atualizarTodos((slug, r) => {
      if (!r) { linhas[slug] = el("div", "log", JOGOS[slug].nome + ": consultando…"); $("rLog").appendChild(linhas[slug]); return; }
      const ln = linhas[slug]; limpar(ln); ln.appendChild(el("b", null, JOGOS[slug].nome + ": "));
      const t = r.status === "em-dia" ? "já está em dia (" + r.fonte + ")" + (r.soArquivo ? " — sem consulta ao vivo" : "") : r.status === "atualizado" ? "+" + r.novos + " concurso(s) (" + r.fonte + ")" + (r.soArquivo ? " — sem consulta ao vivo" : "")
              : r.status === "parcial" ? "só o último concurso veio; o histórico tem lacuna — importe o arquivo (" + r.fonte + ")"
              : "não consegui atualizar — " + (r.erros || []).join(" · ");
      ln.appendChild(document.createTextNode(t));
    });
    atualizando = false; btn.disabled = false; btn.textContent = "Atualizar agora"; pintarTudo();
    const falhas = res.filter(r => r.status === "falhou").length;
    if (manual && falhas === res.length) $("rLog").insertBefore(el("div", "msg err", "Nenhuma fonte online respondeu. Use “Importar arquivo” com o arquivo de resultados da Caixa."), $("rLog").firstChild);
  }
  $("rAtualizar").onclick = () => atualizar(true);

  /* onde baixar os arquivos (para o botão Importar) */
  (function () {
    const box = $("rBaixar"); if (!box) return;
    SLUGS.forEach(sl => {
      const a = el("a", null, JOGOS[sl].icone + " " + JOGOS[sl].nome);
      a.href = "https://valorfinal.com.br/dados/loteria-" + JOGOS[sl].key; a.target = "_blank"; a.rel = "noopener";
      a.style.cssText = "display:block;padding:6px 0;color:var(--green-d)"; box.appendChild(a);
    });
  })();

  /* importação */
  let imp = null;
  SLUGS.forEach(s => { const o = el("option", null, JOGOS[s].icone + " " + JOGOS[s].nome); o.value = s; $("rImpJogo").appendChild(o); });
  $("rImportar").onclick = () => $("rArquivo").click();
  $("rArquivo").onchange = async () => {
    const f = $("rArquivo").files[0]; if (!f) return;
    $("rImpCard").hidden = false; $("rImpNome").textContent = "Lendo " + f.name + "…"; $("rImpResumo").textContent = ""; $("rImpOk").disabled = true;
    try {
      const info = await SM.lerArquivo(f); imp = {info, rows: []};
      const guess = SM.detectarJogo(info);
      $("rImpJogo").value = guess || "mega-sena";
      $("rImpNome").textContent = f.name + (guess ? "" : " — não identifiquei o jogo; escolha abaixo.");
      recalcImp();
    } catch (e) { imp = null; $("rImpNome").textContent = f.name; $("rImpResumo").textContent = "Não consegui ler este arquivo: " + e.message; }
    $("rArquivo").value = "";
  };
  function recalcImp() {
    if (!imp) return;
    const slug = $("rImpJogo").value, r = SM.interpretar(imp.info, slug); imp.rows = r.rows; imp.slug = slug;
    $("rImpResumo").textContent = r.rows.length
      ? `${r.rows.length} concursos válidos (do ${r.de} ao ${r.ate})` + (r.invalidas ? ` · ${r.invalidas} linha(s) ignorada(s) por não bater com o formato de ${JOGOS[slug].nome}` : "") + ". Os concursos que já existem serão substituídos pelos do arquivo."
      : `Nenhum concurso válido para ${JOGOS[slug].nome}. Confira se o jogo escolhido está certo.`;
    $("rImpOk").disabled = !r.rows.length;
  }
  $("rImpJogo").onchange = recalcImp;
  $("rImpCancel").onclick = () => { imp = null; $("rImpCard").hidden = true; };
  $("rImpOk").onclick = async () => {
    if (!imp || !imp.rows.length) return;
    const {slug, rows} = imp; imp = null;
    $("rImpCard").hidden = true; limpar($("rLog")); $("rLog").appendChild(el("div", "msg", "Importando…"));
    const r = await SM.aplicarImportacao(slug, rows);
    pintarTudo(); limpar($("rLog"));
    $("rLog").appendChild(el("div", "msg ok", `${JOGOS[slug].nome}: ${r.adicionadas} concurso(s) novo(s). Histórico agora com ${r.total} concursos, até o ${r.ultimo}.`));
  };

  /* ═══ CALCULADORA ═══ */
  SLUGS.filter(s => s !== "super-sete").forEach(s => { const o = el("option", null, JOGOS[s].icone + " " + JOGOS[s].nome); o.value = s; $("cJogo").appendChild(o); });
  function ajustarCalc() { const j = JOGOS[$("cJogo").value]; $("cQtd").min = j.minPick; $("cQtd").max = j.maxPick; $("cQtd").value = j.minPick; setCor($("cJogo").value); }
  $("cJogo").onchange = ajustarCalc;
  $("cCalc").onclick = () => {
    aviso($("cMsg"), "");
    const d = SM.calcularProbabilidade($("cJogo").value, parseInt($("cQtd").value, 10));
    if (!d || d.erro) { aviso($("cMsg"), d ? d.erro : "Jogo inválido.", "err"); return; }
    const box = $("cRes"); limpar(box);
    box.appendChild(el("div", "meta", d.jogo + " · " + d.apostados + " números apostados de " + d.total + " · " + SM.milhares(d.totalComb) + " combinações possíveis"));
    d.faixas.forEach(f => { const r = el("div", "faixa"); r.appendChild(el("span", null, f.nome)); r.appendChild(el("strong", null, f.display)); box.appendChild(r); });
    $("cResCard").hidden = false;
  };

  /* ═══ rede, instalação, service worker ═══ */
  function estadoRede() { document.body.classList.toggle("offline", !navigator.onLine); }
  addEventListener("online", () => { estadoRede(); atualizarSeNecessario(); }); addEventListener("offline", estadoRede); estadoRede();
  let evInstalar = null;
  addEventListener("beforeinstallprompt", e => { e.preventDefault(); evInstalar = e; $("btnInstalar").hidden = false; });
  $("btnInstalar").onclick = async () => { if (!evInstalar) return; evInstalar.prompt(); await evInstalar.userChoice; evInstalar = null; $("btnInstalar").hidden = true; };
  addEventListener("appinstalled", () => { $("btnInstalar").hidden = true; });
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol))
    addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));

  function atualizarSeNecessario() {
    if (!navigator.onLine || atualizando) return;
    const velho = SLUGS.some(s => { const m = SM.getMeta(s); return !m.tentativaEm || (Date.now() - m.tentativaEm) > 6 * 3600e3; });
    if (velho) atualizar(false);
  }

  /* ═══ início ═══ */
  (async function () {
    await SM.iniciar();
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* opcional */ }
    pintarJogos(); ajustarQtd(); pintarHist(); pintarFech(); ajustarCalc(); setCor(gJogo); pintarTudo();
    atualizarSeNecessario();
  })();
})();
