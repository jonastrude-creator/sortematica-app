#!/usr/bin/env python3
"""Atualiza data/*.json com o histórico completo de cada jogo.

Fonte: ValorFinal (https://valorfinal.com.br/dados/), licença CC BY 4.0, dados originais da
Caixa Econômica Federal – Loterias. Só usa a biblioteca padrão do Python.

Roda sozinho pelo GitHub Actions (.github/workflows/atualizar-dados.yml) ou na mão:
    python scripts/atualizar_dados.py
Variável opcional VF_BASE troca o endereço da fonte (usado nos testes).
"""
import csv, io, json, os, sys, time, datetime, urllib.request

BASE = os.environ.get("VF_BASE", "https://valorfinal.com.br").rstrip("/")
DATA = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data"))
FONTE = "ValorFinal (CC BY 4.0) — dados originais da Caixa Econômica Federal – Loterias"

# slug: (nome no arquivo, tipo, dezenas, menor, maior)
JOGOS = {
    "mega-sena":       ("megasena",       "simples", 6,  1, 60),
    "lotofacil":       ("lotofacil",      "simples", 15, 1, 25),
    "quina":           ("quina",          "simples", 5,  1, 80),
    "dupla-sena":      ("duplasena",      "dupla",   6,  1, 50),
    "lotomania":       ("lotomania",      "simples", 20, 0, 99),
    "dia-de-sorte":    ("diadesorte",     "mes",     7,  1, 31),
    "super-sete":      ("supersete",      "colunas", 7,  0, 9),
    "mais-milionaria": ("maismilionaria", "trevos",  6,  1, 50),
}


def baixar(url):
    ultimo = None
    for tentativa in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "sortematica-app-atualizador/1.0"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read().decode("utf-8-sig")
        except Exception as e:  # noqa: BLE001
            ultimo = e
            time.sleep(3 * (tentativa + 1))
    raise RuntimeError(f"não consegui baixar {url}: {ultimo}")


def nums(txt):
    return [int(x) for x in str(txt or "").replace(",", " ").split()]


def converter(slug, texto):
    key, tipo, n, lo, hi = JOGOS[slug]
    leitor = csv.DictReader(io.StringIO(texto), delimiter=";")
    leitor.fieldnames = [(c or "").strip().lower() for c in (leitor.fieldnames or [])]
    campos = set(leitor.fieldnames)
    obrig = {"concurso", "data"} | {"dupla": {"sorteio1", "sorteio2"}, "colunas": {"colunas"}}.get(tipo, {"dezenas"})
    if tipo == "mes":
        obrig |= {"mes_da_sorte"}
    if tipo == "trevos":
        obrig |= {"trevos"}
    faltando = obrig - campos
    if faltando:
        raise RuntimeError(f"colunas esperadas não encontradas: {sorted(faltando)} (veio: {sorted(campos)})")

    def ok(lista, qtd, a, b, unico=True):
        return len(lista) == qtd and all(a <= x <= b for x in lista) and (not unico or len(set(lista)) == qtd)

    linhas, ruins = {}, 0
    for r in leitor:
        try:
            c = int(r["concurso"])
            if tipo == "dupla":
                d, ex = sorted(nums(r["sorteio1"])), sorted(nums(r["sorteio2"]))
                valido = ok(d, 6, lo, hi) and ok(ex, 6, lo, hi)
            elif tipo == "colunas":
                d, ex = nums(r["colunas"]), None
                valido = ok(d, 7, 0, 9, unico=False)
            else:
                d = sorted(nums(r["dezenas"]))
                ex = None
                valido = ok(d, n, lo, hi)
                if tipo == "mes":
                    ex = int(r["mes_da_sorte"]); valido = valido and 1 <= ex <= 12
                if tipo == "trevos":
                    ex = sorted(nums(r["trevos"])); valido = valido and ok(ex, 2, 1, 6)
            if not valido:
                raise ValueError("linha fora do formato")
        except (ValueError, KeyError, TypeError):
            ruins += 1
            continue
        t = [c, (r.get("data") or "").strip(), d]
        if ex is not None:
            t.append(ex)
        linhas[c] = t
    if not linhas:
        raise RuntimeError("nenhuma linha válida no arquivo")
    if ruins > max(5, len(linhas) // 100):
        raise RuntimeError(f"{ruins} linhas inválidas — formato mudou?")
    return [linhas[c] for c in sorted(linhas)], ruins


def ler_json(caminho):
    try:
        with open(caminho, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def gravar(slug, linhas, agora):
    corpo = ",\n".join(json.dumps(l, ensure_ascii=False, separators=(",", ":")) for l in linhas)
    cab = json.dumps({"jogo": slug, "atualizadoEm": agora, "fonte": FONTE, "ultimo": linhas[-1][0]}, ensure_ascii=False)[:-1]
    with open(os.path.join(DATA, slug + ".json"), "w", encoding="utf-8") as f:
        f.write(cab + ',"linhas":[\n' + corpo + "\n]}\n")


def main():
    os.makedirs(DATA, exist_ok=True)
    agora = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    meta_antigo = (ler_json(os.path.join(DATA, "meta.json")) or {}).get("jogos", {})
    meta, erros = dict(meta_antigo), []
    for slug, (key, *_r) in JOGOS.items():
        try:
            linhas, ruins = converter(slug, baixar(f"{BASE}/dados/loterias/{key}.csv"))
            antigo = ler_json(os.path.join(DATA, slug + ".json"))
            if antigo and antigo.get("linhas"):
                if len(linhas) < len(antigo["linhas"]) or linhas[-1][0] < antigo["linhas"][-1][0]:
                    raise RuntimeError(f"arquivo novo tem menos dados que o atual ({len(linhas)} < {len(antigo['linhas'])}); mantive o antigo")
            if not antigo or antigo.get("linhas") != linhas:
                gravar(slug, linhas, agora)
                print(f"{slug}: atualizado, {len(linhas)} concursos, último {linhas[-1][0]} ({linhas[-1][1]})" + (f", {ruins} linhas ignoradas" if ruins else ""))
            else:
                print(f"{slug}: sem novidades (último {linhas[-1][0]})")
            meta[slug] = {"ultimo": linhas[-1][0], "total": len(linhas), "dataUltimo": linhas[-1][1]}
        except Exception as e:  # noqa: BLE001
            erros.append(slug)
            print(f"ERRO {slug}: {e}", file=sys.stderr)
    with open(os.path.join(DATA, "meta.json"), "w", encoding="utf-8") as f:
        json.dump({"atualizadoEm": agora, "fonte": FONTE, "jogos": meta}, f, ensure_ascii=False, indent=1)
        f.write("\n")
    if erros:
        print(f"Falharam: {', '.join(erros)}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
