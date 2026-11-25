# backend-serverless/src/services/dora_receitas_web.py
"""
Módulo de Busca de Receitas Reais na Internet (Schema.org JSON-LD) e Catálogo Brasileiro Verificado.

Consulta sites brasileiros de culinária (Receiteria, TudoReceitas, TudoGostoso e fallback DuckDuckGo)
com base nos alimentos disponíveis no estoque, extrai receitas estruturadas reais e disponibiliza
fallback offline curado para ambientes sem acesso externo.
"""

from __future__ import annotations

import gzip
import html
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Dict, List, Optional, Tuple

try:
    import requests
except ImportError:
    requests = None  # type: ignore[assignment]

from src.services.dora_ml import (
    _lote_casa_ingrediente,
    calcular_dias_ate_vencimento,
    eh_item_alimenticio,
    extrair_prato_solicitado,
    filtrar_lotes_validos_receita,
    normalizar_texto,
)

USER_AGENT_WEB = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

DOMINIOS_RECEITAS_CONFIAVEIS: Dict[str, str] = {
    "receiteria.com.br": "Receiteria",
    "tudoreceitas.com": "TudoReceitas",
    "tudogostoso.com.br": "TudoGostoso",
    "receitas.globo.com": "Receitas Globo",
    "panelinha.com.br": "Panelinha",
    "receitasnestle.com.br": "Receitas Nestlé",
    "cybercook.com.br": "CyberCook",
    "guiadacozinha.com.br": "Guia da Cozinha",
}

CACHE_TTL_SEGUNDOS = 900  # 15 minutos
_CACHE_BUSCA_WEB: Dict[str, Tuple[float, List[Dict[str, Any]]]] = {}

REGEX_JSONLD = re.compile(
    r'<script[^>]*type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
    re.IGNORECASE | re.DOTALL,
)
REGEX_TAGS = re.compile(r"<[^>]+>")


def limpar_cache_receitas_web() -> None:
    _CACHE_BUSCA_WEB.clear()


def _limpar_html_texto(valor: Any) -> str:
    if valor is None:
        return ""
    texto = html.unescape(str(valor))
    texto = REGEX_TAGS.sub(" ", texto)
    return re.sub(r"\s+", " ", texto).strip()


def _formatar_duracao_iso(duracao: Any) -> str:
    if not duracao:
        return ""
    s = str(duracao).strip().upper()
    m = re.match(r"^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?", s)
    if not m:
        return _limpar_html_texto(duracao)
    dias, horas, minutos = m.groups()
    partes = []
    if dias and int(dias) > 0:
        partes.append(f"{int(dias)}d")
    if horas and int(horas) > 0:
        partes.append(f"{int(horas)}h")
    if minutos and int(minutos) > 0:
        partes.append(f"{int(minutos)} min")
    return " ".join(partes) if partes else ""


def _eh_tipo_recipe(tipo: Any) -> bool:
    if isinstance(tipo, str):
        return tipo.strip().lower().endswith("recipe")
    if isinstance(tipo, list):
        return any(_eh_tipo_recipe(item) for item in tipo)
    return False


def _encontrar_nos_recipe(dados: Any) -> List[Dict[str, Any]]:
    encontrados: List[Dict[str, Any]] = []
    if isinstance(dados, dict):
        if _eh_tipo_recipe(dados.get("@type")):
            encontrados.append(dados)
        if "@graph" in dados:
            encontrados.extend(_encontrar_nos_recipe(dados["@graph"]))
        for chave, val in dados.items():
            if chave != "@graph" and isinstance(val, (dict, list)):
                encontrados.extend(_encontrar_nos_recipe(val))
    elif isinstance(dados, list):
        for item in dados:
            encontrados.extend(_encontrar_nos_recipe(item))
    return encontrados


def _extrair_passos_instrucoes(instrucoes: Any) -> List[str]:
    passos: List[str] = []
    if isinstance(instrucoes, str):
        for linha in re.split(r"\r?\n+", instrucoes):
            limpo = _limpar_html_texto(linha)
            if limpo and len(limpo) > 3:
                passos.append(limpo)
    elif isinstance(instrucoes, list):
        for item in instrucoes:
            if isinstance(item, str):
                limpo = _limpar_html_texto(item)
                if limpo and len(limpo) > 3:
                    passos.append(limpo)
            elif isinstance(item, dict):
                tipo = str(item.get("@type", "")).lower()
                if "howtosection" in tipo and isinstance(item.get("itemListElement"), list):
                    passos.extend(_extrair_passos_instrucoes(item["itemListElement"]))
                else:
                    texto = _limpar_html_texto(item.get("text") or item.get("name") or "")
                    if texto and len(texto) > 3:
                        passos.append(texto)
    elif isinstance(instrucoes, dict):
        passos.extend(_extrair_passos_instrucoes(instrucoes.get("itemListElement") or instrucoes.get("text") or ""))
    return passos


def _inferir_fonte_nome(url_fonte: str, recipe_node: Dict[str, Any]) -> str:
    dominio = urllib.parse.urlparse(url_fonte).netloc.lower().replace("www.", "")
    for dom, nome_bonito in DOMINIOS_RECEITAS_CONFIAVEIS.items():
        if dominio.endswith(dom):
            return nome_bonito
    pub = recipe_node.get("publisher")
    if isinstance(pub, dict) and pub.get("name"):
        return _limpar_html_texto(pub["name"])
    return dominio or "Site de Receitas"


def _inferir_tipo_receita(titulo: str, categoria: str = "") -> str:
    txt = normalizar_texto(f"{titulo} {categoria}")
    if any(k in txt for k in ("doce", "bolo", "pudim", "torta doce", "sobremesa", "mousse", "pav", "brigadeiro")):
        return "doce"
    if any(k in txt for k in ("mingau", "lanche", "vitamina", "sanduiche", "panqueca", "pao")):
        return "lanche"
    return "salgada"


def extrair_receita_jsonld_html(html_texto: str, url_fonte: str) -> Optional[Dict[str, Any]]:
    """Extrai dados estruturados Schema.org Recipe de uma página HTML real."""
    if not html_texto:
        return None

    for bloco in REGEX_JSONLD.findall(html_texto):
        bruto = bloco.strip()
        if not bruto:
            continue
        try:
            dados = json.loads(bruto)
        except Exception:
            try:
                dados = json.loads(html.unescape(bruto))
            except Exception:
                continue

        nos_recipe = _encontrar_nos_recipe(dados)
        for no in nos_recipe:
            titulo = _limpar_html_texto(no.get("name"))
            ingredientes_raw = no.get("recipeIngredient") or no.get("ingredients") or []
            if isinstance(ingredientes_raw, str):
                ingredientes_raw = [i.strip() for i in ingredientes_raw.split("\n") if i.strip()]
            ingredientes = [_limpar_html_texto(i) for i in ingredientes_raw if _limpar_html_texto(i)]
            passos = _extrair_passos_instrucoes(no.get("recipeInstructions"))

            if not titulo or len(ingredientes) < 2 or not passos:
                continue

            tempo = (
                _formatar_duracao_iso(no.get("totalTime"))
                or _formatar_duracao_iso(no.get("prepTime"))
                or _formatar_duracao_iso(no.get("cookTime"))
                or "30 min"
            )
            rend_raw = no.get("recipeYield")
            if isinstance(rend_raw, list):
                rend_raw = rend_raw[0] if rend_raw else ""
            rendimento = _limpar_html_texto(rend_raw) or "Porções familiares"
            if rendimento.isdigit():
                rendimento = f"{rendimento} porções"

            fonte_nome = _inferir_fonte_nome(url_fonte, no)
            descricao_bruta = _limpar_html_texto(no.get("description") or "")
            dica_dora = (
                descricao_bruta[:160].rstrip(" ,;.") + "..."
                if len(descricao_bruta) > 160
                else (
                    descricao_bruta
                    or f"Receita real encontrada em {fonte_nome}, priorizando ingredientes do seu estoque!"
                )
            )
            slug = re.sub(r"[^a-z0-9]+", "-", normalizar_texto(titulo)).strip("-")[:48]
            modo_preparo = "\n".join(
                f"{idx + 1}. {re.sub(r'^\d+[.)\s]+', '', passo)}"
                for idx, passo in enumerate(passos[:10])
            )

            return {
                "id": f"web-{slug or abs(hash(url_fonte))}",
                "titulo": titulo,
                "tipo": _inferir_tipo_receita(titulo, str(no.get("recipeCategory") or "")),
                "rendimento": rendimento,
                "tempo_preparo": tempo,
                "ingredientes_lista": ingredientes[:14],
                "modo_preparo": modo_preparo,
                "dica_dora": dica_dora,
                "fonte_nome": f"{fonte_nome} - {titulo}",
                "fonte_url": url_fonte,
                "origem_busca": "web_tempo_real",
            }
    return None


def _eh_url_receita_confiavel(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
        if parsed.scheme not in ("http", "https"):
            return False
        dom = parsed.netloc.lower().replace("www.", "")
        return any(dom.endswith(d) for d in DOMINIOS_RECEITAS_CONFIAVEIS)
    except Exception:
        return False


def _requisitar_html(url: str, timeout: float = 4.5) -> Optional[str]:
    headers = {
        "User-Agent": USER_AGENT_WEB,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.5",
        "Accept-Encoding": "gzip, deflate",
    }
    try:
        if requests is not None:
            resp = requests.get(url, headers=headers, timeout=timeout)
            if resp.status_code == 200 and resp.text:
                return resp.text
            return None

        req = urllib.request.Request(url, headers=headers, method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if getattr(resp, "status", 200) != 200:
                return None
            bruto = resp.read()
            if not bruto:
                return None
            if bruto.startswith(b"\x1f\x8b") or resp.headers.get("Content-Encoding") == "gzip":
                bruto = gzip.decompress(bruto)
            try:
                return bruto.decode("utf-8")
            except UnicodeDecodeError:
                return bruto.decode("latin-1", errors="ignore")
    except Exception:
        return None


def _requisitar_json(url: str, timeout: float = 4.5) -> Optional[Any]:
    headers = {
        "User-Agent": USER_AGENT_WEB,
        "Accept": "application/json,text/plain,*/*",
        "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.5",
        "Accept-Encoding": "gzip, deflate",
    }
    try:
        if requests is not None:
            resp = requests.get(url, headers=headers, timeout=timeout)
            if resp.status_code == 200 and resp.text:
                return json.loads(resp.text)
            return None

        req = urllib.request.Request(url, headers=headers, method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if getattr(resp, "status", 200) != 200:
                return None
            bruto = resp.read()
            if not bruto:
                return None
            if bruto.startswith(b"\x1f\x8b") or resp.headers.get("Content-Encoding") == "gzip":
                bruto = gzip.decompress(bruto)
            return json.loads(bruto.decode("utf-8", errors="ignore"))
    except Exception:
        return None


def _buscar_links_receiteria(consulta: str, limite: int = 4) -> List[str]:
    q = urllib.parse.quote_plus(consulta)
    vistos: List[str] = []

    # 1. WordPress REST API oficial (retorna URLs reais sem depender de HTML)
    wp_json = _requisitar_json(
        f"https://www.receiteria.com.br/wp-json/wp/v2/search?search={q}&per_page={limite + 2}",
        timeout=4.2,
    )
    if isinstance(wp_json, list):
        for item in wp_json:
            if not isinstance(item, dict):
                continue
            url = str(item.get("url") or "").strip()
            if "/receita/" in url and url not in vistos:
                vistos.append(url)
            if len(vistos) >= limite:
                return vistos

    # 2. Fallback HTML da pesquisa
    html_txt = _requisitar_html(f"https://www.receiteria.com.br/?s={q}", timeout=4.2)
    if not html_txt:
        return vistos

    for link in re.findall(
        r'href=["\'](https://www\.receiteria\.com\.br/receita/[^"\'#?\s]+/?|/receita/[^"\'#?\s]+/?)["\']',
        html_txt,
    ):
        url_full = (
            f"https://www.receiteria.com.br{link}" if link.startswith("/") else link
        )
        if url_full not in vistos:
            vistos.append(url_full)
        if len(vistos) >= limite:
            break
    return vistos


def _buscar_links_tudoreceitas(consulta: str, limite: int = 4) -> List[str]:
    q_path = urllib.parse.quote(consulta.strip())
    q_query = urllib.parse.quote_plus(consulta.strip())
    vistos: List[str] = []

    for url_busca in (
        f"https://www.tudoreceitas.com/pesquisa/q/{q_path}",
        f"https://www.tudoreceitas.com/pesquisa?q={q_query}",
    ):
        html_txt = _requisitar_html(url_busca, timeout=4.2)
        if not html_txt:
            continue
        for link in re.findall(
            r'href=["\'](https://www\.tudoreceitas\.com/receita-[^"\'#?\s]+\.html|/receita-[^"\'#?\s]+\.html)["\']',
            html_txt,
        ):
            url_full = (
                f"https://www.tudoreceitas.com{link}" if link.startswith("/") else link
            )
            if url_full not in vistos:
                vistos.append(url_full)
            if len(vistos) >= limite:
                return vistos
        if vistos:
            break
    return vistos


def _buscar_links_wp_portais(consulta: str, limite: int = 4) -> List[str]:
    q = urllib.parse.quote_plus(consulta)
    vistos: List[str] = []
    for base in ("https://www.guiadacozinha.com.br", "https://panelinha.com.br"):
        wp_json = _requisitar_json(
            f"{base}/wp-json/wp/v2/search?search={q}&per_page=3",
            timeout=4.0,
        )
        if not isinstance(wp_json, list):
            continue
        for item in wp_json:
            if not isinstance(item, dict):
                continue
            url = str(item.get("url") or "").strip()
            if _eh_url_receita_confiavel(url) and url not in vistos:
                vistos.append(url)
            if len(vistos) >= limite:
                return vistos
    return vistos


def _buscar_links_tudogostoso(consulta: str, limite: int = 4) -> List[str]:
    q = urllib.parse.quote_plus(consulta)
    html_txt = _requisitar_html(f"https://www.tudogostoso.com.br/busca?q={q}", timeout=4.2)
    if not html_txt:
        return []
    links = re.findall(
        r'href=["\']((?:https://www\.tudogostoso\.com\.br)?/receita/[^"\'#?\s]+\.html)["\']',
        html_txt,
    )
    vistos: List[str] = []
    for rel in links:
        full = rel if rel.startswith("http") else f"https://www.tudogostoso.com.br{rel}"
        if full not in vistos:
            vistos.append(full)
        if len(vistos) >= limite:
            break
    return vistos


def _buscar_links_duckduckgo(consulta: str, limite: int = 4) -> List[str]:
    q = urllib.parse.quote_plus(
        f"receita {consulta} site:receiteria.com.br OR site:tudoreceitas.com OR site:tudogostoso.com.br"
    )
    html_txt = _requisitar_html(f"https://html.duckduckgo.com/html/?q={q}", timeout=4.2)
    if not html_txt:
        return []
    candidatos: List[str] = []
    for raw_uddg in re.findall(r'uddg=([^&"\']+)', html_txt):
        url_dec = urllib.parse.unquote(raw_uddg)
        if _eh_url_receita_confiavel(url_dec) and url_dec not in candidatos:
            candidatos.append(url_dec)
        if len(candidatos) >= limite:
            break
    return candidatos


def _simplificar_nome_ingrediente_busca(nome_produto: str) -> str:
    norm = normalizar_texto(nome_produto)
    mapeamento_nucleo = [
        ("leite condensado", "leite condensado"),
        ("creme de leite", "creme de leite"),
        ("leite de coco", "leite de coco"),
        ("doce de leite", "doce de leite"),
        ("farinha lactea", "farinha lactea"),
        ("farinha de trigo", "farinha de trigo"),
        ("farinha de mandioca", "farinha de mandioca"),
        ("farinha de rosca", "farinha de rosca"),
        ("molho de tomate", "molho de tomate"),
        ("extrato de tomate", "molho de tomate"),
        ("polpa de tomate", "molho de tomate"),
        ("milho verde", "milho verde"),
        ("grao de bico", "grao de bico"),
        ("amido de milho", "amido de milho"),
        ("arroz", "arroz"),
        ("feijao", "feijao"),
        ("espaguete", "macarrao"),
        ("parafuso", "macarrao"),
        ("penne", "macarrao"),
        ("macarrao", "macarrao"),
        ("massa", "macarrao"),
        ("leite", "leite"),
        ("flocao", "fuba"),
        ("milharina", "fuba"),
        ("cuscuz", "cuscuz"),
        ("fuba", "fuba"),
        ("tapioca", "tapioca"),
        ("farinha", "farinha"),
        ("aveia", "aveia"),
        ("sardinha", "sardinha"),
        ("atum", "atum"),
        ("lentilha", "lentilha"),
        ("ervilha", "ervilha"),
        ("milho", "milho"),
        ("biscoito", "biscoito"),
        ("bolacha", "biscoito"),
        ("achocolatado", "achocolatado"),
        ("chocolate", "chocolate"),
        ("cafe", "cafe"),
        ("acucar", "acucar"),
        ("margarina", "manteiga"),
        ("manteiga", "manteiga"),
        ("azeite", "azeite"),
        ("oleo", "oleo"),
        ("frango", "frango"),
        ("carne", "carne"),
        ("ovo", "ovo"),
        ("batata", "batata"),
        ("cenoura", "cenoura"),
    ]
    for chave, termo_busca in mapeamento_nucleo:
        if chave in norm:
            return termo_busca
    palavras = [p for p in norm.split() if len(p) >= 3 and not p.isdigit()]
    return " ".join(palavras[:2])


def montar_consultas_receitas(
    lotes_ativos: List[Dict[str, Any]],
    pergunta_usuario: str = "",
    entidades: Optional[Dict[str, Any]] = None,
    ultimas_receitas_ids: Optional[List[str]] = None,
    permitir_fallback_data_antiga: bool = False,
) -> List[str]:
    """
    Gera de 1 a 3 consultas gastronômicas:
    - Se o usuário pediu um prato específico (ex.: 'pão caseiro'), busca EXCLUSIVAMENTE esse prato;
    - Caso contrário, gera consultas compatíveis com os alimentos válidos do estoque (sem zerados/vencidos, ordem FEFO).
    """
    entidades = entidades or {}
    prato_solicitado = normalizar_texto(
        entidades.get("prato_solicitado") or extrair_prato_solicitado(pergunta_usuario) or ""
    )
    if prato_solicitado:
        return [prato_solicitado, f"receita de {prato_solicitado}"]

    lotes_food = filtrar_lotes_validos_receita(
        lotes_ativos,
        permitir_fallback_data_antiga=permitir_fallback_data_antiga,
    )
    if not lotes_food:
        return []

    consultas: List[str] = []
    mencionados = [
        _simplificar_nome_ingrediente_busca(p)
        for p in (entidades.get("produtos_mencionados") or [])
    ]
    mencionados = [m for m in mencionados if m]
    if mencionados:
        consultas.append(" ".join(dict.fromkeys(mencionados[:2])))

    nucleos_estoque: List[str] = []
    for lote in lotes_food:
        termo = _simplificar_nome_ingrediente_busca(str(lote.get("nome_produto", "")))
        if termo and termo not in nucleos_estoque:
            nucleos_estoque.append(termo)

    pares_compat = {
        "arroz": {"feijao", "leite", "sardinha", "atum", "milho", "milho verde", "frango", "carne", "cenoura"},
        "feijao": {"arroz", "farinha de mandioca", "farinha"},
        "leite": {"arroz", "fuba", "aveia", "biscoito", "achocolatado", "farinha de trigo", "leite condensado", "cafe"},
        "leite condensado": {"leite", "creme de leite", "biscoito", "milho", "cafe"},
        "creme de leite": {"macarrao", "molho de tomate", "leite condensado", "frango", "atum"},
        "macarrao": {"molho de tomate", "sardinha", "atum", "ervilha", "milho verde", "creme de leite", "frango"},
        "fuba": {"leite", "farinha de trigo", "molho de tomate", "acucar"},
        "aveia": {"leite", "acucar", "achocolatado"},
        "sardinha": {"macarrao", "arroz", "molho de tomate", "farinha de trigo"},
        "atum": {"macarrao", "arroz", "creme de leite", "milho verde"},
        "farinha de trigo": {"leite", "fuba", "acucar", "ovo", "manteiga"},
        "biscoito": {"leite", "leite condensado", "creme de leite", "achocolatado"},
        "lentilha": {"arroz", "cenoura", "batata"},
        "grao de bico": {"arroz", "molho de tomate", "atum"},
        "tapioca": {"leite", "leite de coco", "leite condensado"},
    }

    if nucleos_estoque:
        pares_encontrados: List[str] = []
        for idx_p, base in enumerate(nucleos_estoque[:3]):
            par = next(
                (n for n in nucleos_estoque[idx_p + 1 :] if n in pares_compat.get(base, set())),
                None,
            )
            if par:
                q_par = f"{base} com {par}"
                if q_par not in pares_encontrados:
                    pares_encontrados.append(q_par)

        rotacao = len(ultimas_receitas_ids or [])
        if pares_encontrados:
            q_esc = pares_encontrados[rotacao % len(pares_encontrados)]
            if q_esc not in consultas:
                consultas.append(q_esc)

        tipo_ref = entidades.get("tipo_refeicao")
        for n in nucleos_estoque[:2]:
            q_ind = f"{tipo_ref} com {n}" if tipo_ref and n == nucleos_estoque[0] else n
            if q_ind not in consultas:
                consultas.append(q_ind)

    return consultas[:3] or ["receita simples economica"]


def buscar_receitas_na_internet(
    consultas: List[str],
    permitir_rede: Optional[bool] = None,
    limite_receitas: int = 5,
) -> List[Dict[str, Any]]:
    """
    Busca receitas reais na web brasileira usando cache TTL (apenas para acertos) + parsers Schema.org JSON-LD.
    Respeita guarda de ambiente de testes quando não explicitamente habilitado.
    """
    if permitir_rede is False:
        return []

    if permitir_rede is None:
        if os.getenv("DORA_ENABLE_WEB_RECIPES", "true").lower() == "false":
            return []
        if os.getenv("PYTEST_CURRENT_TEST") and os.getenv("USE_REAL_WEB_RECIPES_IN_TESTS") != "true":
            return []

    agora = time.time()
    receitas_encontradas: List[Dict[str, Any]] = []
    urls_vistas = set()

    for consulta in consultas[:3]:
        chave_cache = normalizar_texto(consulta)
        if chave_cache in _CACHE_BUSCA_WEB:
            ts, cached = _CACHE_BUSCA_WEB[chave_cache]
            if cached and agora - ts <= CACHE_TTL_SEGUNDOS:
                for item in cached:
                    if item["fonte_url"] not in urls_vistas:
                        urls_vistas.add(item["fonte_url"])
                        receitas_encontradas.append(item)
                if len(receitas_encontradas) >= limite_receitas:
                    break
                continue

        # Coleta links em paralelo nos portais brasileiros confiáveis
        links_candidatos: List[str] = []
        buscadores = (
            _buscar_links_receiteria,
            _buscar_links_tudoreceitas,
            _buscar_links_wp_portais,
            _buscar_links_tudogostoso,
        )
        with ThreadPoolExecutor(max_workers=4) as exec_links:
            futuros_links = [exec_links.submit(fn, consulta, 3) for fn in buscadores]
            try:
                for fut in as_completed(futuros_links, timeout=5.2):
                    try:
                        for u in fut.result() or []:
                            if u not in links_candidatos:
                                links_candidatos.append(u)
                    except Exception:
                        continue
            except Exception:
                pass

        if not links_candidatos:
            try:
                links_candidatos.extend(_buscar_links_duckduckgo(consulta, limite=4))
            except Exception:
                pass

        links_para_baixar = [u for u in links_candidatos if u not in urls_vistas][:4]
        if not links_para_baixar:
            continue

        lote_receitas: List[Dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=4) as executor:
            futuros = {executor.submit(_requisitar_html, url, 4.5): url for url in links_para_baixar}
            try:
                for fut in as_completed(futuros, timeout=7.0):
                    url = futuros[fut]
                    try:
                        html_pagina = fut.result()
                        if not html_pagina:
                            continue
                        receita = extrair_receita_jsonld_html(html_pagina, url)
                        if receita and receita["fonte_url"] not in urls_vistas:
                            urls_vistas.add(receita["fonte_url"])
                            lote_receitas.append(receita)
                            receitas_encontradas.append(receita)
                    except Exception:
                        continue
            except Exception:
                pass

        # Nunca armazena falhas vazias no cache (evita travar buscas subsequentes por 15 min)
        if lote_receitas:
            _CACHE_BUSCA_WEB[chave_cache] = (agora, lote_receitas)
        if len(receitas_encontradas) >= limite_receitas:
            break

    return receitas_encontradas[:limite_receitas]


def construir_receita_dinamica_estoque(
    lotes_ativos: List[Dict[str, Any]],
    pergunta_usuario: str = "",
    permitir_fallback_data_antiga: bool = False,
) -> Optional[Dict[str, Any]]:
    """
    Constrói uma sugestão prática usando exclusivamente lotes alimentícios válidos
    (sem itens zerados ou vencidos) quando nenhuma receita externa/catálogo casar.
    """
    lotes_food = filtrar_lotes_validos_receita(
        lotes_ativos,
        permitir_fallback_data_antiga=permitir_fallback_data_antiga,
    )
    if not lotes_food:
        return None
    principal = lotes_food[0]
    nome_p = str(principal.get("nome_produto") or "Alimento").strip()
    local_p = str(principal.get("local_descricao") or principal.get("local") or "Despensa").strip()
    qtd_p = int(float(principal.get("quantidade_atual_pacote", 1) or 1))
    dias_p = calcular_dias_ate_vencimento(principal.get("data_validade_lote"))
    prazo_txt = f"vence em {dias_p}d" if 0 <= dias_p < 900 else "validade ok"

    termo_busca = urllib.parse.quote_plus(_simplificar_nome_ingrediente_busca(nome_p) or nome_p)
    return {
        "id": f"dinamica-{principal.get('id_lote_produto', 'estoque')}",
        "titulo": f"Preparo Caseiro com {nome_p}",
        "rendimento": "20 a 25 porções",
        "tempo_preparo": "30 min",
        "ingredientes_estoque": [f"{nome_p}: {qtd_p} pct(s) em \"{local_p}\" ({prazo_txt})"],
        "ingredientes_estoque_lista": [f"• {nome_p}: {qtd_p} pct(s) em \"{local_p}\" ({prazo_txt})"],
        "ingredientes_complementares_lista": ["• Temperos naturais e água filtrada da cozinha"],
        "ingredientes_estoque_texto": f"• {nome_p}: {qtd_p} pct(s) em \"{local_p}\" ({prazo_txt})",
        "ingredientes_complementares": "• Temperos naturais e água filtrada da cozinha",
        "modo_preparo": (
            f"1. Retire {nome_p} armazenado em \"{local_p}\" priorizando o lote com menor validade.\n"
            f"2. Prepare de acordo com o cardápio da cozinha combinando apenas ingredientes compatíveis.\n"
            "3. Após o preparo, registre a saída no menu Estoque do aplicativo."
        ),
        "dica_dora": f"Sugestão gerada diretamente com base no seu estoque válido ({nome_p}).",
        "fonte_nome": f"Receiteria - Buscar receitas com {nome_p}",
        "fonte_url": f"https://www.receiteria.com.br/?s={termo_busca}",
        "origem_busca": "catalogo_verificado",
        "score_ml": 75,
        "lotes_destaque": [principal],
    }


def construir_receita_prato_solicitado_offline(
    prato_solicitado: str,
    prato_exibicao: Optional[str] = None,
    lotes_validos: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Fallback específico quando o usuário pede um prato próprio (ex.: 'lasanha de frango')
    e não há internet/LLM disponível nem receita exata no catálogo estático.
    Jamais substitui por receitas aleatórias do estoque.
    """
    nome_prato = (prato_exibicao or "").strip() or (
        " ".join(w.capitalize() for w in normalizar_texto(prato_solicitado).split())
        or "Receita Solicitada"
    )
    lotes_food = filtrar_lotes_validos_receita(lotes_validos)

    lotes_casados: List[Dict[str, Any]] = []
    linhas_estoque: List[str] = []
    for lote in lotes_food:
        if _lote_casa_ingrediente(lote, prato_solicitado):
            lotes_casados.append(lote)
            local = lote.get("local_descricao") or lote.get("local") or "Despensa"
            dias = calcular_dias_ate_vencimento(lote.get("data_validade_lote"))
            prazo = f"vence em {dias}d" if 0 <= dias < 900 else "validade ok"
            linhas_estoque.append(f"• {lote.get('nome_produto')} em \"{local}\" ({prazo})")

    complementos = [
        f"• Ingredientes tradicionais para preparar {nome_prato}",
        "• Temperos naturais, água e complementos básicos da cozinha",
    ]
    if not linhas_estoque:
        dica = (
            f"Nenhum ingrediente específico de {nome_prato} foi encontrado no estoque válido atual "
            "(itens zerados e vencidos são sempre excluídos)."
        )
    else:
        dica = (
            f"Encontrei ingredientes válidos no estoque que combinam com {nome_prato}; "
            "complete com os itens faltantes abaixo."
        )

    termo_q = urllib.parse.quote_plus(normalizar_texto(prato_solicitado) or nome_prato)
    slug = normalizar_texto(prato_solicitado).replace(" ", "-")[:48] or "prato-solicitado"
    return {
        "id": f"prato-{slug}",
        "titulo": nome_prato,
        "rendimento": "A definir conforme porções",
        "tempo_preparo": "40 min",
        "ingredientes_estoque": [ln.lstrip("• ").strip() for ln in linhas_estoque],
        "ingredientes_estoque_lista": linhas_estoque,
        "ingredientes_complementares_lista": complementos,
        "ingredientes_estoque_texto": "\n".join(linhas_estoque),
        "ingredientes_complementares": "\n".join(complementos),
        "modo_preparo": (
            f"1. Separe os ingredientes tradicionais da receita de {nome_prato}, aproveitando primeiro eventuais itens válidos do estoque.\n"
            f"2. Siga a ordem de preparo da receita completa de {nome_prato} (massas/bases antes do cozimento ou forno).\n"
            "3. Caso utilize itens da despensa, registre a saída no menu Estoque após finalizar."
        ),
        "dica_dora": dica,
        "fonte_nome": f"Receiteria - Receita completa de {nome_prato}",
        "fonte_url": f"https://www.receiteria.com.br/?s={termo_q}",
        "origem_busca": "prato_solicitado_offline",
        "score_ml": 82,
        "lotes_destaque": lotes_casados,
    }


# ==============================================================================
# CATÁLOGO VERIFICADO DE FALLBACK (14 RECEITAS BRASILEIRAS REAIS E HARMÔNICAS)
# ==============================================================================

CATALOGO_FALLBACK_VERIFICADO: List[Dict[str, Any]] = [
    {
        "id": "arroz-doce-cremoso",
        "titulo": "Arroz Doce Cremoso com Leite",
        "tipo": "doce",
        "rendimento": "25 porções",
        "tempo_preparo": "35 min",
        "grupos_obrigatorios": [["leite", "laticinio", "composto lacteo"]],
        "grupos_opcionais": [["arroz"], ["acucar", "canela"]],
        "proibidos": ["feijao", "macarrao", "oleo", "sardinha", "atum", "molho"],
        "ingredientes_lista": ["leite integral", "arroz branco", "açúcar", "canela em pau ou em pó"],
        "complementos_cozinha": ["Arroz branco (se não estiver listado em outro lote)", "Canela e água filtrada"],
        "modo_preparo": (
            "1. Separe o leite com validade mais próxima na geladeira.\n"
            "2. Cozinhe o arroz em água filtrada até os grãos ficarem bem macios.\n"
            "3. Adicione o leite aos poucos em fogo brando, mexendo sempre até ficar cremoso.\n"
            "4. Finalize com açúcar moderado e canela antes de servir."
        ),
        "dica_dora": "Ótima opção para aproveitar o leite que está mais próximo do vencimento!",
        "fonte_nome": "TudoGostoso - Arroz Doce Cremoso",
        "fonte_url": "https://www.tudogostoso.com.br/receita/10234-arroz-doce-cremoso.html",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "arroz-feijao-caseiro",
        "titulo": "Arroz Soltinho com Feijão Caseiro Nutritivo",
        "tipo": "salgada",
        "rendimento": "30 porções",
        "tempo_preparo": "45 min",
        "grupos_obrigatorios": [["arroz"], ["feijao", "lentilha"]],
        "grupos_opcionais": [["oleo", "azeite"], ["farinha", "fuba"]],
        "proibidos": ["leite", "biscoito", "bolacha", "achocolatado"],
        "ingredientes_lista": ["arroz", "feijão", "óleo", "alho", "cebola"],
        "complementos_cozinha": ["Alho, cebola e cheiro-verde fresquinhos", "Sal moderado"],
        "modo_preparo": (
            "1. Deixe o feijão de molho por algumas horas para cozinhar mais rápido.\n"
            "2. Cozinhe na pressão até amaciar e tempere com alho e cebola dourados no óleo.\n"
            "3. Prepare o arroz soltinho em panela separada e sirva bem quentinho."
        ),
        "dica_dora": "Combinação clássica rica em proteínas e energia para o almoço das crianças.",
        "fonte_nome": "TudoGostoso - Feijão Caseiro",
        "fonte_url": "https://www.tudogostoso.com.br/receita/159949-feijao-caseiro.html",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "macarronada-simples",
        "titulo": "Macarronada Caseira com Molho de Tomate",
        "tipo": "salgada",
        "rendimento": "25 porções",
        "tempo_preparo": "25 min",
        "grupos_obrigatorios": [["macarrao", "massa", "espaguete", "parafuso", "penne"]],
        "grupos_opcionais": [["molho", "extrato", "tomate"], ["oleo", "azeite"], ["sardinha", "atum"]],
        "proibidos": ["leite", "feijao", "biscoito", "achocolatado", "acucar"],
        "ingredientes_lista": ["macarrão", "molho de tomate", "óleo", "alho", "cebola"],
        "complementos_cozinha": ["Água fervente com sal", "Alho, cebola e cheiro-verde"],
        "modo_preparo": (
            "1. Cozinhe o macarrão em água fervente com sal até ficar al dente e escorra.\n"
            "2. Doure alho e cebola no óleo e aqueça o molho de tomate com ervas naturais.\n"
            "3. Envolva toda a massa no molho quente e sirva em seguida."
        ),
        "dica_dora": "Rende bastante, é rápida de preparar e muito bem aceita por todos.",
        "fonte_nome": "TudoGostoso - Macarronada Simples",
        "fonte_url": "https://www.tudogostoso.com.br/receita/82369-macarronada-simples.html",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "macarrao-sardinha-atum",
        "titulo": "Macarrão Cremoso com Sardinha ou Atum",
        "tipo": "salgada",
        "rendimento": "25 porções",
        "tempo_preparo": "25 min",
        "grupos_obrigatorios": [["macarrao", "massa", "espaguete", "parafuso"], ["sardinha", "atum"]],
        "grupos_opcionais": [["molho", "extrato"], ["milho", "ervilha"], ["oleo"]],
        "proibidos": ["leite", "biscoito", "achocolatado", "acucar"],
        "ingredientes_lista": ["macarrão", "sardinha ou atum", "molho de tomate", "cebola", "alho"],
        "complementos_cozinha": ["Cheiro-verde picado", "Alho e cebola da cozinha"],
        "modo_preparo": (
            "1. Cozinhe o macarrão em água e sal até ficar macio e escorra.\n"
            "2. Refogue cebola e alho, adicione o molho de tomate e a sardinha ou atum em lascas.\n"
            "3. Misture delicadamente à massa quente e finalize com cheiro-verde."
        ),
        "dica_dora": "Excelente forma de dar giro simultâneo a massas e enlatados da despensa.",
        "fonte_nome": "Receiteria - Macarrão com Sardinha",
        "fonte_url": "https://www.receiteria.com.br/receita/macarrao-com-sardinha/",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "mingau-cremoso-leite",
        "titulo": "Mingau Quentinho e Nutritivo com Leite",
        "tipo": "lanche",
        "rendimento": "20 porções",
        "tempo_preparo": "15 min",
        "grupos_obrigatorios": [["leite", "laticinio"], ["aveia", "fuba", "amido", "maizena", "farinha"]],
        "grupos_opcionais": [["acucar", "biscoito", "achocolatado"]],
        "proibidos": ["feijao", "macarrao", "oleo", "molho", "sardinha", "atum"],
        "ingredientes_lista": ["leite", "aveia ou fubá", "açúcar", "canela"],
        "complementos_cozinha": ["Pitada de canela em pó", "Amido de milho ou aveia para encorpar"],
        "modo_preparo": (
            "1. Misture a aveia ou fubá em parte do leite ainda frio para não empelotar.\n"
            "2. Leve ao fogo baixo com o restante do leite mexendo sem parar.\n"
            "3. Quando engrossar e ficar aveludado, desligue e sirva morno."
        ),
        "dica_dora": "Ideal para café da manhã ou lanche da tarde quando há leite próximo do vencimento.",
        "fonte_nome": "TudoGostoso - Mingau Cremoso",
        "fonte_url": "https://www.tudogostoso.com.br/receita/305023-mingau-cremoso.html",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "sopa-legumes-macarrao",
        "titulo": "Sopa Caseira Nutritiva de Massa ou Grãos",
        "tipo": "salgada",
        "rendimento": "30 porções",
        "tempo_preparo": "35 min",
        "grupos_obrigatorios": [["macarrao", "massa", "arroz", "feijao", "lentilha"]],
        "grupos_opcionais": [["oleo", "azeite"], ["milho", "ervilha"]],
        "proibidos": ["leite", "biscoito", "bolacha", "achocolatado"],
        "ingredientes_lista": ["macarrão ou arroz", "óleo", "cenoura", "batata", "cheiro-verde"],
        "complementos_cozinha": ["Legumes frescos da cozinha (batata, cenoura, chuchu)", "Temperos naturais"],
        "modo_preparo": (
            "1. Refogue alho e cebola em um fio de óleo e adicione legumes picados.\n"
            "2. Cubra com água quente e cozinhe até os legumes começarem a amaciar.\n"
            "3. Junte a massa ou grão selecionado do estoque e deixe cozinhar até o caldo encorpar."
        ),
        "dica_dora": "Perfeita para aproveitar pacotes menores ou lotes abertos de massas e grãos.",
        "fonte_nome": "TudoGostoso - Sopa de Legumes com Macarrão",
        "fonte_url": "https://www.tudogostoso.com.br/receita/134101-sopa-de-legumes-com-macarrao.html",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "arroz-forno-cremoso",
        "titulo": "Arroz de Panela Especial com Milho e Temperos",
        "tipo": "salgada",
        "rendimento": "25 porções",
        "tempo_preparo": "30 min",
        "grupos_obrigatorios": [["arroz"]],
        "grupos_opcionais": [["milho", "ervilha"], ["molho", "tomate"], ["oleo", "azeite"]],
        "proibidos": ["biscoito", "achocolatado", "leite"],
        "ingredientes_lista": ["arroz", "milho", "ervilha", "óleo", "cebola"],
        "complementos_cozinha": ["Cebola, alho e cenoura ralada", "Água quente para cozimento"],
        "modo_preparo": (
            "1. Refogue cebola, alho e cenoura ralada no óleo.\n"
            "2. Acrescente o arroz, envolva nos temperos e cozinhe com água quente.\n"
            "3. Nos últimos minutos, incorpore milho, ervilha e cheiro-verde."
        ),
        "dica_dora": "Varia o cardápio do almoço usando lotes prioritários de arroz e enlatados.",
        "fonte_nome": "TudoGostoso - Arroz de Forno",
        "fonte_url": "https://www.tudogostoso.com.br/receita/11562-arroz-de-forno.html",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "caldinho-feijao",
        "titulo": "Caldinho de Feijão Cremoso Temperado",
        "tipo": "salgada",
        "rendimento": "25 porções",
        "tempo_preparo": "40 min",
        "grupos_obrigatorios": [["feijao"]],
        "grupos_opcionais": [["oleo", "azeite"], ["farinha", "macarrao"]],
        "proibidos": ["leite", "biscoito", "achocolatado", "acucar"],
        "ingredientes_lista": ["feijão", "óleo", "alho", "cebola", "salsinha"],
        "complementos_cozinha": ["Alho, cebola e salsinha fresca", "Água quente"],
        "modo_preparo": (
            "1. Cozinhe o feijão até os grãos ficarem bem macios.\n"
            "2. Bata parte do feijão com o próprio caldo no liquidificador para dar cremosidade.\n"
            "3. Volte à panela com refogado de alho e cebola, apure e sirva com salsinha."
        ),
        "dica_dora": "Nutritivo, rico em ferro e muito acolhedor para jantares.",
        "fonte_nome": "TudoGostoso - Caldinho de Feijão",
        "fonte_url": "https://www.tudogostoso.com.br/receita/22460-caldinho-de-feijao.html",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "bolo-fuba-simples",
        "titulo": "Bolo Caseiro Fofinho de Fubá com Leite",
        "tipo": "doce",
        "rendimento": "24 fatias",
        "tempo_preparo": "45 min",
        "grupos_obrigatorios": [["fuba"], ["leite", "oleo", "farinha"]],
        "grupos_opcionais": [["acucar"], ["farinha"], ["oleo"]],
        "proibidos": ["feijao", "macarrao", "sardinha", "atum"],
        "ingredientes_lista": ["fubá", "leite", "óleo", "farinha de trigo", "açúcar"],
        "complementos_cozinha": ["Ovos e fermento químico da cozinha"],
        "modo_preparo": (
            "1. Bata os líquidos (leite, óleo e ovos) com o açúcar até homogeneizar.\n"
            "2. Incorpore o fubá e a farinha de trigo aos poucos e finalize com fermento.\n"
            "3. Asse em forma untada a 180°C por cerca de 35 minutos."
        ),
        "dica_dora": "Excelente opção para o lanche da tarde com grande rendimento.",
        "fonte_nome": "Receiteria - Bolo de Fubá Simples",
        "fonte_url": "https://www.receiteria.com.br/receita/bolo-de-fuba-simples/",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "polenta-cremosa-fuba",
        "titulo": "Polenta Cremosa Caseira com Molho de Tomate",
        "tipo": "salgada",
        "rendimento": "25 porções",
        "tempo_preparo": "35 min",
        "grupos_obrigatorios": [["fuba"]],
        "grupos_opcionais": [["molho", "extrato"], ["oleo", "azeite"]],
        "proibidos": ["biscoito", "achocolatado", "acucar"],
        "ingredientes_lista": ["fubá", "molho de tomate", "óleo", "alho", "cebola"],
        "complementos_cozinha": ["Água, sal e cheiro-verde"],
        "modo_preparo": (
            "1. Dissolva o fubá em água fria antes de levar à panela com água fervente e sal.\n"
            "2. Cozinhe em fogo baixo mexendo sempre por cerca de 25 minutos.\n"
            "3. Cubra com molho de tomate refogado com alho e cebola."
        ),
        "dica_dora": "Prato econômico e super reconfortante usando fubá e molho do estoque.",
        "fonte_nome": "TudoReceitas - Polenta Cremosa",
        "fonte_url": "https://www.tudoreceitas.com/receita-de-polenta-cremosa-simples-8312.html",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "torta-sardinha-liquidificador",
        "titulo": "Torta Salgada Prática de Sardinha ou Atum",
        "tipo": "lanche",
        "rendimento": "20 fatias",
        "tempo_preparo": "45 min",
        "grupos_obrigatorios": [["sardinha", "atum"], ["farinha", "leite"]],
        "grupos_opcionais": [["milho", "ervilha"], ["oleo"], ["molho"]],
        "proibidos": ["biscoito", "achocolatado", "acucar"],
        "ingredientes_lista": ["sardinha ou atum", "farinha de trigo", "leite", "óleo", "milho"],
        "complementos_cozinha": ["Ovos, fermento químico e cheiro-verde"],
        "modo_preparo": (
            "1. Prepare o recheio misturando sardinha ou atum desfiados com milho e temperos.\n"
            "2. Bata no liquidificador leite, óleo, ovos, farinha de trigo e fermento.\n"
            "3. Alterne massa e recheio na assadeira e asse até dourar."
        ),
        "dica_dora": "Aproveita enlatados, leite, óleo e farinha em um lanche completo.",
        "fonte_nome": "TudoGostoso - Torta de Sardinha",
        "fonte_url": "https://www.tudogostoso.com.br/receita/1344-torta-de-sardinha.html",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "farofa-nutritiva-caseira",
        "titulo": "Farofa Caseira Crocante com Temperos",
        "tipo": "salgada",
        "rendimento": "25 porções",
        "tempo_preparo": "15 min",
        "grupos_obrigatorios": [["farinha"]],
        "grupos_opcionais": [["oleo", "azeite"], ["milho", "ervilha"]],
        "proibidos": ["leite", "biscoito", "achocolatado"],
        "ingredientes_lista": ["farinha de mandioca", "óleo", "alho", "cebola", "cenoura"],
        "complementos_cozinha": ["Cebola, alho e cenoura ralada"],
        "modo_preparo": (
            "1. Doure bastante cebola e alho no óleo até ficarem perfumados.\n"
            "2. Acrescente cenoura ralada e refogue rapidamente.\n"
            "3. Junte a farinha aos poucos em fogo baixo mexendo até dourar."
        ),
        "dica_dora": "Acompanhamento rápido para dar saída a lotes de farinha próximos do prazo.",
        "fonte_nome": "Receiteria - Farofa Simples",
        "fonte_url": "https://www.receiteria.com.br/receita/farofa-simples/",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "lentilha-caseira-refogada",
        "titulo": "Lentilha Caseira Refogada com Arroz",
        "tipo": "salgada",
        "rendimento": "25 porções",
        "tempo_preparo": "35 min",
        "grupos_obrigatorios": [["lentilha"]],
        "grupos_opcionais": [["arroz"], ["oleo", "azeite"]],
        "proibidos": ["leite", "biscoito", "achocolatado"],
        "ingredientes_lista": ["lentilha", "arroz", "óleo", "alho", "cebola"],
        "complementos_cozinha": ["Folha de louro, alho e cebola"],
        "modo_preparo": (
            "1. Lave a lentilha e cozinhe com água e louro até ficar macia sem desmanchar.\n"
            "2. Refogue alho e cebola no óleo e incorpore à lentilha.\n"
            "3. Sirva acompanhada de arroz soltinho."
        ),
        "dica_dora": "Fonte excelente de ferro e proteínas vegetais.",
        "fonte_nome": "TudoGostoso - Lentilha Simples",
        "fonte_url": "https://www.tudogostoso.com.br/receita/19256-lentilha-simples.html",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "cafe-tarde-biscoito-leite",
        "titulo": "Café da Tarde Aconchegante com Leite e Biscoitos",
        "tipo": "lanche",
        "rendimento": "20 porções",
        "tempo_preparo": "10 min",
        "grupos_obrigatorios": [["biscoito", "bolacha", "achocolatado", "aveia"]],
        "grupos_opcionais": [["leite", "cafe"], ["acucar"]],
        "proibidos": ["feijao", "macarrao", "sardinha", "atum", "molho"],
        "ingredientes_lista": ["biscoito", "leite ou achocolatado", "aveia"],
        "complementos_cozinha": ["Canela ou frutas da estação disponíveis"],
        "modo_preparo": (
            "1. Aqueça o leite com achocolatado ou sirva em temperatura ambiente.\n"
            "2. Organize os biscoitos em porções priorizando os pacotes mais próximos do prazo.\n"
            "3. Sirva no lanche da manhã ou da tarde."
        ),
        "dica_dora": "Lanche prático que ajuda a girar pacotes de biscoito e laticínios rapidamente.",
        "fonte_nome": "TudoGostoso - Lanches Práticos",
        "fonte_url": "https://www.tudogostoso.com.br",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "pao-caseiro-fofinho",
        "titulo": "Pão Caseiro Fofinho Tradicional",
        "tipo": "lanche",
        "rendimento": "2 pães grandes (24 fatias)",
        "tempo_preparo": "1h 45 min",
        "grupos_obrigatorios": [["farinha de trigo", "trigo"]],
        "grupos_opcionais": [["leite"], ["oleo", "manteiga", "margarina"], ["acucar"]],
        "proibidos": ["feijao", "macarrao", "sardinha", "atum", "molho"],
        "ingredientes_lista": [
            "1 kg de farinha de trigo",
            "10g de fermento biológico seco",
            "2 xícaras de leite ou água morna",
            "1/2 xícara de óleo",
            "2 colheres de sopa de açúcar",
            "1 colher de sopa rasa de sal",
            "2 ovos inteiros",
        ],
        "complementos_cozinha": [
            "Farinha de trigo, fermento biológico, ovos e sal",
        ],
        "modo_preparo": (
            "1. Dissolva o fermento e o açúcar no leite ou água morna e junte os ovos e o óleo.\n"
            "2. Adicione o sal e vá incorporando a farinha de trigo aos poucos até a massa desgrudar das mãos.\n"
            "3. Sove por cerca de 10 minutos, cubra e deixe crescer por 45 a 60 minutos até dobrar de volume.\n"
            "4. Modele os pães, coloque em forma untada por mais 20 minutos e asse a 180°C por 35 minutos até dourar."
        ),
        "dica_dora": "Para um pão ainda mais macio, não aqueça demais o líquido (use apenas morno).",
        "fonte_nome": "Receiteria - Pão Caseiro Fofinho",
        "fonte_url": "https://www.receiteria.com.br/receita/pao-caseiro-fofinho/",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "bolo-cenoura-caseiro",
        "titulo": "Bolo de Cenoura Fofinho Caseiro",
        "tipo": "doce",
        "rendimento": "20 fatias",
        "tempo_preparo": "50 min",
        "grupos_obrigatorios": [["cenoura"], ["farinha de trigo", "trigo"]],
        "grupos_opcionais": [["oleo"], ["acucar"], ["achocolatado", "chocolate"]],
        "proibidos": ["feijao", "macarrao", "sardinha", "atum", "molho"],
        "ingredientes_lista": [
            "3 cenouras médias picadas",
            "3 ovos",
            "1/2 xícara de óleo",
            "2 xícaras de açúcar",
            "2 e 1/2 xícaras de farinha de trigo",
            "1 colher de sopa de fermento químico",
        ],
        "complementos_cozinha": [
            "Cenouras frescas, ovos e fermento em pó",
        ],
        "modo_preparo": (
            "1. Bata no liquidificador as cenouras, os ovos, o óleo e o açúcar até ficar liso.\n"
            "2. Transfira para uma tigela, misture a farinha de trigo peneirada e o fermento.\n"
            "3. Asse em forma untada e enfarinhada a 180°C por cerca de 40 minutos."
        ),
        "dica_dora": "Se houver achocolatado ou leite no estoque, prepare uma calda simples de chocolate por cima.",
        "fonte_nome": "TudoGostoso - Bolo de Cenoura",
        "fonte_url": "https://www.tudogostoso.com.br/receita/23-bolo-de-cenoura.html",
        "origem_busca": "catalogo_verificado",
    },
    {
        "id": "panqueca-caseira-simples",
        "titulo": "Panqueca Caseira Simples",
        "tipo": "salgada",
        "rendimento": "16 unidades",
        "tempo_preparo": "30 min",
        "grupos_obrigatorios": [["farinha de trigo", "trigo"], ["leite"]],
        "grupos_opcionais": [["oleo"], ["molho", "extrato"], ["frango", "carne", "sardinha"]],
        "proibidos": ["feijao", "biscoito", "achocolatado"],
        "ingredientes_lista": [
            "2 xícaras de leite",
            "2 xícaras de farinha de trigo",
            "2 ovos",
            "2 colheres de sopa de óleo",
            "1 pitada de sal",
        ],
        "complementos_cozinha": [
            "Ovos e recheio à escolha com molho de tomate",
        ],
        "modo_preparo": (
            "1. Bata no liquidificador o leite, os ovos, o óleo, o sal e a farinha de trigo até formar massa lisa.\n"
            "2. Doure pequenas porções em frigideira antiaderente levemente untada dos dois lados.\n"
            "3. Recheie a gosto, cubra com molho de tomate e leve ao forno por 10 minutos."
        ),
        "dica_dora": "A massa aceita tanto recheios salgados quanto opções doces.",
        "fonte_nome": "Receiteria - Massa de Panqueca Simples",
        "fonte_url": "https://www.receiteria.com.br/receita/massa-de-panqueca-simples/",
        "origem_busca": "catalogo_verificado",
    },
]
