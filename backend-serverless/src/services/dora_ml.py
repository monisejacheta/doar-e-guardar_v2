# backend-serverless/src/services/dora_ml.py
"""
Motor de Machine Learning e NLP da Assistente Virtual Dora (Python puro / compatível com AWS Lambda).

Algoritmos implementados:
1. ClassificadorIntencaoDoraML:
   - Vetorização TF-IDF (unigramas, bigramas e n-gramas de caracteres)
   - Classificador Multinomial Naive Bayes com suavização de Laplace
   - Similaridade de Cosseno contra centroides semânticos e extração difusa de entidades do estoque
2. PreditorConsumoEstoqueML (executar_predicao_consumo_ml):
   - Suavização Exponencial Dupla de Holt (nível + tendência) com shrinkage Bayesiano por categoria
   - Regressão Linear Ordinária (OLS) para inclinação da demanda
   - Detecção de Anomalias via Z-Score sobre saídas históricas
   - Classificação Logística (sigmoide) de probabilidade de risco de desperdício vs. validade FEFO
3. RecomendadorReceitasML (ranquear_receitas_ml):
   - Filtragem baseada em conteúdo (Content-Based Filtering) via Similaridade de Cosseno TF-IDF
   - Pontuação combinada de cobertura de ingredientes do estoque, urgência FEFO, risco de desperdício
     e penalidade anti-repetição
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import date, datetime
from difflib import SequenceMatcher
from typing import Any, Dict, Iterable, List, Optional, Tuple


STOPWORDS_PT = {
    "a", "o", "as", "os", "um", "uma", "uns", "umas", "de", "do", "da", "dos", "das",
    "em", "no", "na", "nos", "nas", "por", "para", "pra", "pro", "com", "sem", "sob",
    "sobre", "entre", "e", "ou", "mas", "que", "se", "como", "qual", "quais", "quando",
    "onde", "quem", "quanto", "quantos", "quantas", "me", "te", "lhe", "nos", "eu", "tu",
    "ele", "ela", "voce", "voces", "meu", "minha", "meus", "minhas", "seu", "sua",
    "esse", "essa", "isso", "este", "esta", "isto", "aquele", "aquela", "aqui", "ali",
    "la", "tem", "temos", "tenho", "ter", "ha", "esta", "estao", "estou", "sao", "ser",
    "foi", "era", "vai", "vao", "vou", "pode", "posso", "podemos", "fazer", "faco",
    "dora", "porfavor", "favor", "ai", "ola", "oi", "bom", "boa",
}

TERMOS_NAO_ALIMENTICIOS = (
    "sabonete",
    "sabao",
    "detergente",
    "desinfetante",
    "agua sanitaria",
    "alvejante",
    "amaciante",
    "papel higienico",
    "pasta de dente",
    "creme dental",
    "escova de dente",
    "shampoo",
    "condicionador",
    "esponja",
    "limpador",
    "multiuso",
    "alcool",
    "inseticida",
    "saco de lixo",
    "luva",
    "fralda",
    "absorvente",
    "higiene",
    "limpeza",
)

TERMOS_INGREDIENTES_IRRELEVANTES = {
    "agua", "sal", "gosto", "pitada", "colher", "colheres", "sopa", "cha", "xicara",
    "xicaras", "gramas", "quilo", "quilos", "litro", "litros", "ml", "unidade",
    "unidades", "pacote", "pacotes", "lata", "latas", "caixa", "caixas", "dente",
    "dentes", "fio", "fios", "punhado", "opcional", "filtrada", "fervente", "quente",
    "fria", "gelada", "morna", "natural", "naturais", "picado", "picada", "picados",
    "ralado", "ralada", "inteiro", "inteira", "branco", "branca", "preto", "preta",
    "caseiro", "caseira", "fresco", "fresca", "fresquinhos", "a", "de", "da", "do",
    "tipo", "marca", "integral", "desnatado", "semidesnatado", "tradicional",
    "especial", "extra", "uht", "neutro", "carioca", "mimoso",
}

TERMOS_INGREDIENTES_BASICOS_COZINHA = (
    "agua", "sal", "pimenta", "cheiro verde", "salsinha", "cebolinha",
    "alho", "cebola", "louro", "oregano",
)

SINONIMOS_CULINARIOS_PT: Dict[str, Tuple[str, ...]] = {
    "massas": (
        "macarrao", "espaguete", "penne", "parafuso", "fusilli",
        "talharim", "massa", "ninho", "rigatoni", "lamen", "lasanha",
    ),
    "molho_tomate": (
        "molho de tomate", "extrato de tomate", "polpa de tomate", "passata", "pomarola",
    ),
    "milho_seco": (
        "fuba", "flocao", "milharina", "cuscuz", "farinha de milho",
    ),
    "biscoito": (
        "biscoito", "bolacha", "maisena", "cream cracker", "wafer",
    ),
    "achocolatado": (
        "achocolatado", "chocolate em po", "cacau em po", "nescau", "toddy",
    ),
    "oleo": (
        "oleo", "azeite", "gordura",
    ),
    "manteiga": (
        "manteiga", "margarina",
    ),
    "feijao": (
        "feijao", "feijao carioca", "feijao preto", "feijao fradinho", "feijao mulatinho",
    ),
    "leite": (
        "leite", "laticinio", "lacteo", "composto lacteo",
    ),
    "peixe_lata": (
        "sardinha", "atum",
    ),
    "acucar": (
        "acucar", "acucar cristal", "acucar refinado", "acucar demerara", "acucar mascavo",
    ),
}


def normalizar_texto(texto: Any) -> str:
    """Remove acentos, converte para minúsculas e normaliza espaços."""
    bruto = str(texto or "").strip()
    if not bruto:
        return ""
    sem_acento = "".join(
        ch for ch in unicodedata.normalize("NFD", bruto) if unicodedata.category(ch) != "Mn"
    )
    limpo = re.sub(r"[^a-z0-9\s]", " ", sem_acento.lower())
    return re.sub(r"\s+", " ", limpo).strip()


def _stem_leve_pt(palavra: str) -> str:
    """Redução morfológica leve em PT-BR preservando radicais alimentícios e operacionais."""
    if palavra == "paes":
        return "pao"
    if len(palavra) <= 4:
        return palavra
    if palavra.endswith("oes") and len(palavra) > 5:
        return palavra[:-3] + "ao"
    if palavra.endswith("aes") and len(palavra) > 5:
        return palavra[:-3] + "ao"
    if palavra.endswith("eis") and len(palavra) > 5:
        return palavra[:-3] + "el"
    if palavra.endswith("ns") and len(palavra) > 4:
        return palavra[:-2] + "m"
    for sufixo in ("mente", "acoes", "acao", "ando", "endo", "indo", "aram", "eram", "iram"):
        if palavra.endswith(sufixo) and len(palavra) - len(sufixo) >= 3:
            return palavra[: -len(sufixo)]
    if palavra.endswith("s") and not palavra.endswith(("ss", "us", "is")) and len(palavra) > 4:
        return palavra[:-1]
    return palavra


def tokenizar_palavras(texto: Any, remover_stopwords: bool = True, aplicar_stem: bool = True) -> List[str]:
    norm = normalizar_texto(texto)
    if not norm:
        return []
    tokens: List[str] = []
    for tok in norm.split():
        if remover_stopwords and tok in STOPWORDS_PT:
            continue
        if len(tok) <= 1 and not tok.isdigit():
            continue
        tokens.append(_stem_leve_pt(tok) if aplicar_stem else tok)
    return tokens


def extrair_features_texto(texto: Any) -> List[str]:
    """Extrai unigramas, bigramas e trigramas de caracteres para robustez contra erros de digitação."""
    palavras = tokenizar_palavras(texto, remover_stopwords=True, aplicar_stem=True)
    if not palavras:
        norm = normalizar_texto(texto)
        palavras = norm.split() if norm else []

    features: List[str] = []
    for p in palavras:
        features.append(f"w:{p}")
        features.append(f"w:{p}")  # peso dobrado para palavras exatas/stemizadas
    for i in range(len(palavras) - 1):
        features.append(f"bi:{palavras[i]}_{palavras[i + 1]}")

    compacto = " ".join(palavras)
    if len(compacto) >= 3:
        for i in range(len(compacto) - 2):
            gram = compacto[i : i + 3]
            if " " not in gram:
                features.append(f"c3:{gram}")
    return features


def eh_item_alimenticio(lote: Dict[str, Any]) -> bool:
    """Garante que itens de higiene/limpeza nunca sejam incluídos em receitas culinárias."""
    texto = normalizar_texto(
        f"{lote.get('nome_produto', '')} {lote.get('categoria', '')}"
    )
    if not texto:
        return False
    return not any(termo in texto for termo in TERMOS_NAO_ALIMENTICIOS)


def _parse_int_quantidade(valor: Any, padrao: int = 0) -> int:
    try:
        return int(float(valor))
    except (TypeError, ValueError):
        return padrao


def filtrar_lotes_validos_receita(
    lotes: Optional[List[Dict[str, Any]]],
    permitir_fallback_data_antiga: bool = False,
    exigir_quantidade_explicita: bool = False,
) -> List[Dict[str, Any]]:
    """
    Retorna apenas lotes alimentícios aptos para receitas, ordenados por FEFO:
    - exclui estritamente itens zerados (quantidade_atual_pacote <= 0)
    - exclui estritamente itens vencidos (dias < 0 ou status 'vencido')
    - exclui itens de higiene e limpeza
    """
    validos: List[Dict[str, Any]] = []
    for lote in lotes or []:
        if not isinstance(lote, dict):
            continue
        if "quantidade_atual_pacote" in lote:
            qtd = _parse_int_quantidade(lote.get("quantidade_atual_pacote"), padrao=0)
        else:
            qtd = 0 if exigir_quantidade_explicita else 1
        if qtd <= 0:
            continue
        if not eh_item_alimenticio(lote):
            continue

        status_norm = normalizar_texto(lote.get("status_validade_lote") or "")
        if "vencid" in status_norm:
            continue

        dias = calcular_dias_ate_vencimento(lote.get("data_validade_lote"))
        if dias < 0:
            if not (permitir_fallback_data_antiga and status_norm == "proximo do vencimento"):
                continue

        validos.append(lote)

    validos.sort(key=lambda l: calcular_dias_ate_vencimento(l.get("data_validade_lote")))
    return validos


RADICAIS_PRATOS_CULINARIOS: Tuple[str, ...] = (
    "pao de queijo", "pao caseiro", "pao frances", "pao doce", "pao integral", "pao", "paes",
    "bolo", "bolos", "torta", "tortas", "panqueca", "panquecas", "lasanha", "pizza",
    "pudim", "brigadeiro", "beijinho", "mousse", "pave", "tapioca", "cuscuz", "mingau",
    "canjica", "curau", "pamonha", "polenta", "risoto", "strogonoff", "estrogonofe",
    "macarronada", "nhoque", "feijoada", "tutu", "baiao", "farofa", "omelete", "fritada",
    "sufle", "empada", "empadao", "pastel", "coxinha", "esfiha", "enroladinho",
    "cookie", "brownie", "waffle", "crepe", "vitamina", "sopa", "caldo", "caldinho",
    "ensopado", "picadinho", "escondidinho", "rocambole", "quindim", "manjar",
    "arroz doce", "arroz carreteiro", "arroz de forno", "feijao tropeiro", "salpicao",
    "vinagrete", "pate", "geleia", "compota", "broa", "rosca", "sonho", "churros",
    "bolinho", "muffin", "cupcake", "biscoitinho",
)

TERMOS_BLOQUEIO_CONSULTA_ESTOQUE = (
    "quanto", "quantos", "quantas", "saldo", "vence", "validade", "vencido", "vencida",
    "vencendo", "prateleira", "armario", "geladeira", "onde ", "lote", "entrada",
    "saida", "baixa", "perda", "descart", "relatorio", "previsao", "autonomia",
    "durar", "acabar", "auditoria", "contagem", "transfer", "mover", "campanha",
    "temos ", "guardado", "disponivel",
)

TERMOS_OPERACAO_APP_ESTOQUE = (
    "estoque", "entrada", "saida", "baixa", "perda", "descart", "auditoria",
    "contagem", "conferencia", "relatorio", "campanha", "transfer", "mover",
    "prateleira", "armario", "geladeira", "lote", "validade", "venc",
    "codigo de barras", "camera", "acessibilidade", "contraste", "escuro",
    "notificacao", "notificacoes", "diagnostico", "perfil", "conta", "logout",
    "login", "senha", "aplicativo", "app", "tela", "menu", "sistema", "doador",
)

TERMOS_GENERICOS_NAO_PRATO = {
    "receita", "receitas", "prato", "pratos", "comida", "comidas", "refeicao",
    "refeicoes", "cardapio", "alimento", "alimentos", "produto", "produtos",
    "item", "itens", "ingrediente", "ingredientes", "coisa", "algo", "opcao",
    "opcoes", "ideia", "ideias", "sugestao", "sugestoes", "alternativa", "preparo",
    "doce", "doces", "salgada", "salgado", "salgados", "sobremesa", "sobremesas",
    "almoco", "jantar", "lanche", "lanches", "cafe", "manha", "tarde", "noite",
    "simples", "rapida", "rapido", "facil", "economica", "economico", "barata",
    "saudavel", "fit", "nutritiva", "nutritivo", "gostosa", "gostoso", "boa",
    "bom", "nova", "novo", "outra", "outro", "diferente", "caseira", "caseiro",
    "hoje", "aqui", "casa", "crianca", "criancas", "aproveitar", "usar",
    "utilizar", "gastar", "consumir", "evitar", "desperdicio", "fazer",
    "preparar", "cozinhar", "assar", "verdadeira", "real", "internet",
}

MODIFICADORES_ESTILO_PRATO = {
    "caseir", "caseira", "caseiro", "simpl", "facil", "rapid", "econom",
    "fof", "fofinh", "cremos", "tradicional", "delicios", "pratic", "especial",
    "nutritiv", "fit", "saudavel", "gost",
}

_PREPOSICOES_TITULO_PT = {
    "a", "ao", "aos", "as", "com", "da", "das", "de", "do", "dos", "e", "em", "na", "no", "para",
}

_REGEX_CORTE_CAUDA_PRATO = re.compile(
    r"\b(?:usando|aproveitando|utilizando|com o que|com os itens|com os produtos|"
    r"com itens|com produtos|do estoque|no estoque|da despensa|na despensa|da casa|"
    r"para o almoco|para o jantar|para o lanche|para o cafe|pro almoco|pro jantar|"
    r"pro lanche|pra hoje|para hoje|por favor|pfv|obrigad\w*|dora|na internet|"
    r"da internet|no chat|com o estoque|sem desperdicio|que vence|perto de vencer)\b.*$"
)


def _recuperar_titulo_prato_acentuado(mensagem_original: str, prato_norm: str) -> str:
    tokens_norm = prato_norm.split()
    if not tokens_norm:
        return ""
    palavras_orig = re.findall(r"[A-Za-zÀ-ÖØ-öø-ÿ0-9]+", str(mensagem_original or ""))
    pares_orig = [(normalizar_texto(p), p) for p in palavras_orig if normalizar_texto(p)]

    selecionadas: Optional[List[str]] = None
    tam = len(tokens_norm)
    for i in range(len(pares_orig) - tam + 1):
        janela = [pares_orig[j][0] for j in range(i, i + tam)]
        if janela == tokens_norm:
            selecionadas = [pares_orig[j][1] for j in range(i, i + tam)]
            break

    base = selecionadas or tokens_norm
    formatadas: List[str] = []
    for idx, tok in enumerate(base):
        norm_tok = normalizar_texto(tok)
        low = tok.lower()
        if idx > 0 and norm_tok in _PREPOSICOES_TITULO_PT:
            formatadas.append(low)
        else:
            formatadas.append(low.capitalize())
    return " ".join(formatadas)


def _limpar_candidato_prato(bruto: str) -> Optional[str]:
    texto = normalizar_texto(bruto)
    if not texto:
        return None
    texto = _REGEX_CORTE_CAUDA_PRATO.sub("", texto).strip()
    # Corta conectivos de alternativa genérica ("bolo ou sobremesa")
    texto = re.split(r"\bou\s+(?:algo|alguma|outro|outra|sobremesa|refeicao|lanche|prato)\b", texto)[0].strip()
    texto = re.sub(
        r"^(?:uma?|uns|umas|o|a|os|as|de|do|da|dos|das|a\s+fazer)\s+",
        "",
        texto,
    ).strip()
    texto = re.sub(r"^(?:uma?|o|a)\s+", "", texto).strip()

    palavras = texto.split()
    if len(palavras) > 6:
        palavras = palavras[:6]
    while palavras and palavras[-1] in {"de", "do", "da", "dos", "das", "com", "e", "para", "pra"}:
        palavras.pop()

    candidato = " ".join(palavras).strip()
    if len(candidato) < 3:
        return None
    if any(termo in candidato for termo in TERMOS_OPERACAO_APP_ESTOQUE):
        return None
    if palavras[0] in {"aproveitar", "usar", "utilizar", "gastar", "consumir", "evitar"}:
        return None

    significativas = [p for p in palavras if p not in STOPWORDS_PT]
    if not significativas:
        return None
    if all(p in TERMOS_GENERICOS_NAO_PRATO for p in significativas):
        return None
    return candidato


def extrair_prato_solicitado_detalhado(mensagem: str) -> Tuple[Optional[str], Optional[str]]:
    """
    Identifica quando o usuário pede uma receita/prato específico (ex.: 'pão caseiro',
    'como fazer bolo de cenoura', 'receita de lasanha'), retornando (normalizado, exibição).
    Retorna (None, None) para pedidos genéricos ou consultas de estoque/app.
    """
    msg_norm = normalizar_texto(mensagem)
    if not msg_norm:
        return None, None

    padrao_1 = re.search(
        r"\breceitas?\s+(?:de|do|da|dos|das|para|pra)\s+([a-z0-9\s]{3,70})",
        msg_norm,
    )
    if padrao_1:
        cand = _limpar_candidato_prato(padrao_1.group(1))
        if cand:
            return cand, _recuperar_titulo_prato_acentuado(mensagem, cand)

    padrao_2 = re.search(
        r"\b(?:"
        r"como\s+(?:fazer|faco|faz|preparar|preparo|cozinhar|assar)|"
        r"quero\s+(?:fazer|preparar|cozinhar|assar)|"
        r"vamos\s+(?:fazer|preparar|cozinhar|assar)|"
        r"vou\s+(?:fazer|preparar|cozinhar|assar)|"
        r"me\s+ensina(?:\s+a)?\s+(?:fazer|preparar|cozinhar|assar)?|"
        r"preparo\s+(?:de|do|da)|"
        r"sugestao\s+(?:de|para)\s+(?:fazer\s+)?|"
        r"sugiro\s+(?:fazer\s+)?|"
        r"ideia\s+(?:de|para)\s+(?:fazer\s+)?"
        r")\s*(?:uma?|uns|umas|o|a|os|as)?\s*([a-z0-9\s]{3,70})",
        msg_norm,
    )
    if padrao_2:
        cand = _limpar_candidato_prato(padrao_2.group(1))
        if cand:
            return cand, _recuperar_titulo_prato_acentuado(mensagem, cand)

    bloqueado_estoque = any(t in msg_norm for t in TERMOS_BLOQUEIO_CONSULTA_ESTOQUE) or any(
        t in msg_norm for t in TERMOS_OPERACAO_APP_ESTOQUE
    )
    if not bloqueado_estoque:
        for radical in sorted(RADICAIS_PRATOS_CULINARIOS, key=len, reverse=True):
            m = re.search(rf"\b({re.escape(radical)}(?:\s+[a-z0-9]+){{0,4}})", msg_norm)
            if m:
                cand = _limpar_candidato_prato(m.group(1))
                if cand:
                    return cand, _recuperar_titulo_prato_acentuado(mensagem, cand)

    return None, None


def extrair_prato_solicitado(mensagem: str) -> Optional[str]:
    prato_norm, _ = extrair_prato_solicitado_detalhado(mensagem)
    return prato_norm


def calcular_dias_ate_vencimento(data_str: Any) -> int:
    if not data_str:
        return 999
    limpo = str(data_str).split("T")[0].strip()
    try:
        if "/" in limpo:
            partes = limpo.split("/")
            if len(partes) == 3:
                dt = date(int(partes[2]), int(partes[1]), int(partes[0]))
                return (dt - date.today()).days
        elif "-" in limpo:
            dt = date.fromisoformat(limpo[:10])
            return (dt - date.today()).days
    except (ValueError, TypeError):
        pass
    return 999


def _parse_data_iso_ou_br(data_str: Any) -> Optional[date]:
    if not data_str:
        return None
    limpo = str(data_str).strip()
    if not limpo:
        return None
    try:
        if "T" in limpo:
            return datetime.fromisoformat(limpo.replace("Z", "+00:00")).date()
        if "/" in limpo:
            partes = limpo.split("/")
            if len(partes) == 3:
                return date(int(partes[2]), int(partes[1]), int(partes[0]))
        return date.fromisoformat(limpo[:10])
    except (ValueError, TypeError):
        return None


def _similaridade_cosseno(v1: Dict[str, float], v2: Dict[str, float]) -> float:
    if not v1 or not v2:
        return 0.0
    if len(v1) > len(v2):
        v1, v2 = v2, v1
    dot = sum(val * v2[k] for k, val in v1.items() if k in v2)
    if dot <= 0:
        return 0.0
    norm1 = math.sqrt(sum(val * val for val in v1.values()))
    norm2 = math.sqrt(sum(val * val for val in v2.values()))
    if norm1 <= 0 or norm2 <= 0:
        return 0.0
    return dot / (norm1 * norm2)


# ==============================================================================
# ALGORITMO 1: CLASSIFICADOR DE INTENÇÃO E ENTIDADES (TF-IDF + NAIVE BAYES + COS)
# ==============================================================================

CORPUS_INTENCOES_DORA: Dict[str, List[str]] = {
    "receitas": [
        "me sugere uma receita com o que temos no estoque",
        "o que posso cozinhar hoje com os ingredientes disponiveis",
        "quero uma ideia de prato para o almoco ou jantar",
        "receita economica usando alimentos perto de vencer",
        "tem alguma receita doce ou lanche da tarde com leite",
        "monta um cardapio comunitario aproveitando a despensa",
        "como aproveitar o arroz e o feijao na cozinha",
        "sugestao culinaria real da internet com nossos produtos",
        "preparo gostoso com macarrao e molho",
        "quero cozinhar algo para as criancas aproveitando o estoque",
        "outra ideia de receita diferente da anterior",
        "me indica uma sopa ou refeicao nutritiva",
        "receita de bolo mingau ou sobremesa com ingredientes da casa",
        "quais pratos combinam com o que esta guardado",
        "busca uma receita na web com o que temos aqui",
        "receita de pao caseiro",
        "como fazer pao caseiro fofinho",
        "quero fazer bolo de cenoura",
        "me ensina a fazer panqueca simples",
        "sugestao de receita de lasanha ou torta",
    ],
    "predicao_consumo": [
        "qual a previsao de consumo do estoque",
        "quanto tempo os alimentos vao durar",
        "quando vai acabar o leite e o arroz",
        "faz uma predicao de autonomia dos produtos",
        "quais itens precisamos repor ou comprar em breve",
        "qual o ritmo de saida e tendencia de consumo da cozinha",
        "existe risco de algum alimento vencer antes de acabar",
        "analise de machine learning sobre o gasto diario",
        "previsao de reposicao e estoque minimo",
        "em quantos dias acaba o estoque de feijao",
        "estimativa de duracao dos pacotes na despensa",
        "media diaria de uso dos alimentos e alertas de reposicao",
    ],
    "validade_estoque": [
        "quais produtos vencem esta semana ou nos proximos dias",
        "o que esta perto do vencimento para usar primeiro",
        "tem algum alimento vencido na despensa",
        "alertas de validade e prioridade fefo",
        "qual lote vence mais cedo hoje",
        "lista de validades criticas do estoque",
        "tem algum item que ja passou da data de validade",
        "o que vence logo para evitar desperdicio",
        "verifique as datas de vencimento das prateleiras",
        "quais lotes estao com prazo curto",
    ],
    "consulta_produto": [
        "como esta o saldo de arroz no estoque",
        "quantos pacotes de leite temos guardados",
        "temos macarrao ou oleo disponivel hoje",
        "onde esta guardado o feijao e quantos lotes tem",
        "consultar produto especifico na despensa",
        "qual a quantidade atual de biscoito ou acucar",
        "tem sabonete ou detergente no estoque",
        "me fala detalhes do produto e validade dele",
        "procurar alimento especifico nas prateleiras",
    ],
    "localizacao_prateleira": [
        "o que esta guardado nas prateleiras e armarios",
        "mostra o mapa das prateleiras e geladeiras",
        "o que tem na geladeira 1 ou armario a",
        "como estao distribuidos os pacotes nos locais de armazenamento",
        "onde ficam os alimentos armazenados na despensa",
        "quais prateleiras estao ocupadas ou livres",
        "listar compartimentos e armarios cadastrados",
        "ver estoque separado por local e prateleira",
    ],
    "resumo_estoque": [
        "como esta o nosso estoque hoje no geral",
        "me da um panorama completo da despensa",
        "quantos pacotes e lotes temos no total",
        "resumo geral de todos os produtos cadastrados",
        "quais alimentos temos atualmente no aplicativo",
        "inventario resumido da casa da crianca",
        "situacao atual do estoque inteiro",
        "me conta tudo o que tem no estoque agora",
    ],
    "campanhas_doacoes": [
        "quais campanhas de doacao estao ativas",
        "como funcionam as campanhas e metas de arrecadacao",
        "temos doadores ou campanhas pendentes de analise",
        "o que falta arrecadar nas campanhas solidarias",
        "onde vejo os doadores e apoiadores cadastrados",
        "status das campanhas da instituicao",
    ],
    "movimentacoes_historico": [
        "quais foram as ultimas movimentacoes do estoque",
        "o que entrou ou saiu recentemente na despensa",
        "historico de entradas saidas e transferencias",
        "quem registrou a ultima baixa ou ajuste de auditoria",
        "resumo do historico e log de movimentacoes",
        "ver registro de perdas e consumos recentes",
    ],
    "relatorios": [
        "onde vejo os relatorios e graficos do estoque",
        "quero analisar o balanco por categoria em grafico",
        "relatorio de validades movimentacoes e perdas",
        "como exportar ou conferir o relatorio completo",
        "estatisticas e indicadores visuais da despensa",
    ],
    "funcionalidades_app": [
        "como uso o aplicativo doar e guardar",
        "como cadastro uma entrada lendo o codigo de barras",
        "como dou baixa ou registro saida de alimentos",
        "por que preciso digitar perda em maiusculas ao descartar",
        "como transfiro pacotes entre armario e geladeira",
        "como faco a contagem fisica e ajuste na auditoria",
        "como cadastrar uma nova prateleira ou categoria",
        "como ativo modo escuro alto contraste ou tamanho da fonte",
        "para que serve cada tela do aplicativo",
        "tutorial passo a passo das funcoes do app",
        "onde configuro notificacoes perfil ou diagnostico aws",
        "me explica todas as funcionalidades do sistema",
        "como faco para descartar um item que venceu",
        "como registrar descarte ou perda de produto vencido",
        "como dar baixa no estoque quando um alimento estraga",
    ],
    "saudacao": [
        "oi dora tudo bem",
        "ola bom dia boa tarde boa noite",
        "quem e voce e o que voce faz",
        "e ai dora como voce pode me ajudar",
        "oi assistente virtual",
    ],
    "agradecimento": [
        "obrigado pela ajuda dora",
        "valeu ajudou muito perfeito",
        "muito obrigada excelente trabalho",
        "show era isso mesmo obrigado",
    ],
}


class ClassificadorIntencaoDoraML:
    """
    Classificador híbrido de intenção e extrator de entidades em Python puro.
    Combina Multinomial Naive Bayes + TF-IDF Cosine Similarity.
    """

    def __init__(self, corpus: Optional[Dict[str, List[str]]] = None) -> None:
        self.corpus = corpus or CORPUS_INTENCOES_DORA
        self.classes = list(self.corpus.keys())
        self.idf: Dict[str, float] = {}
        self.log_priors: Dict[str, float] = {}
        self.log_likelihoods: Dict[str, Dict[str, float]] = {}
        self.default_log_prob: Dict[str, float] = {}
        self.centroides_tfidf: Dict[str, Dict[str, float]] = {}
        self._treinar()

    def _treinar(self) -> None:
        docs_por_classe: Dict[str, List[List[str]]] = {}
        df_tokens: Counter[str] = Counter()
        total_docs = 0

        for classe, frases in self.corpus.items():
            docs_classe: List[List[str]] = []
            for frase in frases:
                feats = extrair_features_texto(frase)
                docs_classe.append(feats)
                total_docs += 1
                for tok in set(feats):
                    df_tokens[tok] += 1
            docs_por_classe[classe] = docs_classe

        vocab = list(df_tokens.keys())
        vocab_size = max(1, len(vocab))

        for tok, df in df_tokens.items():
            self.idf[tok] = math.log((total_docs + 1.0) / (df + 1.0)) + 1.0

        alpha = 1.0
        for classe, docs in docs_por_classe.items():
            self.log_priors[classe] = math.log(len(docs) / max(1, total_docs))
            contagem_classe: Counter[str] = Counter()
            total_feats_classe = 0
            vetor_soma: defaultdict[str, float] = defaultdict(float)

            for feats in docs:
                contagem_classe.update(feats)
                total_feats_classe += len(feats)
                vec_doc = self._vetorizar_tfidf(feats)
                for k, val in vec_doc.items():
                    vetor_soma[k] += val

            denominador = total_feats_classe + alpha * vocab_size
            self.default_log_prob[classe] = math.log(alpha / denominador)
            self.log_likelihoods[classe] = {
                tok: math.log((cnt + alpha) / denominador) for tok, cnt in contagem_classe.items()
            }

            num_docs_c = max(1, len(docs))
            self.centroides_tfidf[classe] = {
                k: val / num_docs_c for k, val in vetor_soma.items()
            }

    def _vetorizar_tfidf(self, features: Iterable[str]) -> Dict[str, float]:
        contagem = Counter(features)
        total = sum(contagem.values())
        if total == 0:
            return {}
        vec: Dict[str, float] = {}
        for tok, cnt in contagem.items():
            idf = self.idf.get(tok, 1.0)
            vec[tok] = (cnt / total) * idf
        return vec

    def extrair_entidades(
        self,
        mensagem: str,
        lotes: Optional[List[Dict[str, Any]]] = None,
        locais: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        msg_norm = normalizar_texto(mensagem)
        tokens_msg = set(tokenizar_palavras(mensagem, remover_stopwords=True, aplicar_stem=True))

        # 1. Produtos do estoque mencionados (match lexical ou fuzzy token-a-token contra typos)
        produtos_encontrados: List[str] = []
        vistos_prod = set()
        tokens_msg_raw = [t for t in msg_norm.split() if len(t) >= 4 and t not in STOPWORDS_PT]
        palavras_genericas_prod = {
            "tipo", "marca", "integral", "neutro", "liquido", "tradicional", "pacote", "uht",
        }
        for lote in lotes or []:
            nome = str(lote.get("nome_produto") or "").strip()
            if not nome:
                continue
            chave = normalizar_texto(nome)
            if chave in vistos_prod:
                continue

            tokens_prod = [
                t for t in tokenizar_palavras(nome, remover_stopwords=True, aplicar_stem=True)
                if len(t) >= 3 and not t.isdigit() and t not in palavras_genericas_prod
            ]
            tokens_prod_raw = [
                t for t in normalizar_texto(nome).split()
                if len(t) >= 4 and not t.isdigit() and t not in palavras_genericas_prod
            ]
            match_direto = any(t in tokens_msg or t in msg_norm for t in tokens_prod)
            match_fuzzy = False
            if not match_direto and tokens_prod_raw and tokens_msg_raw:
                for tp in tokens_prod_raw:
                    if any(SequenceMatcher(None, tp, tm).ratio() >= 0.78 for tm in tokens_msg_raw):
                        match_fuzzy = True
                        break

            if match_direto or match_fuzzy:
                vistos_prod.add(chave)
                produtos_encontrados.append(nome)

        # 2. Prateleiras / locais mencionados
        prateleiras_encontradas: List[str] = []
        vistos_loc = set()
        candidatos_locais: List[str] = []
        for lote in lotes or []:
            desc = str(lote.get("local_descricao") or "").strip()
            if desc:
                candidatos_locais.append(desc)
        for loc in locais or []:
            desc = str(loc.get("local_descricao") or "").strip()
            if desc:
                candidatos_locais.append(desc)

        for desc in candidatos_locais:
            chave = normalizar_texto(desc)
            if not chave or chave in vistos_loc:
                continue
            tokens_loc = [
                t for t in tokenizar_palavras(desc, remover_stopwords=True, aplicar_stem=True)
                if len(t) >= 2
            ]
            if chave in msg_norm or (
                len(tokens_loc) >= 2 and sum(1 for t in tokens_loc if t in msg_norm) >= 2
            ):
                vistos_loc.add(chave)
                prateleiras_encontradas.append(desc)

        # 3. Tipo de refeição
        tipo_refeicao = None
        if any(k in msg_norm for k in ("doce", "sobremesa", "bolo", "mingau", "pudin")):
            tipo_refeicao = "doce"
        elif any(k in msg_norm for k in ("sopa", "caldo", "caldinho")):
            tipo_refeicao = "sopa"
        elif any(k in msg_norm for k in ("lanche", "cafe", "manha", "tarde")):
            tipo_refeicao = "lanche"
        elif any(k in msg_norm for k in ("almoco", "jantar", "salgad", "refeicao")):
            tipo_refeicao = "salgada"

        # 4. Tópico específico do aplicativo
        topico_app = None
        mapa_topicos = [
            ("perda", ("perda", "descart", "estrag", "lixo")),
            ("entrada", ("entrada", "cadastrar alimento", "novo lote", "codigo de barras", "escanear", "camera")),
            ("saida", ("saida", "baixa", "retirar", "dar saida")),
            ("movimentacao", ("moviment", "transfer", "mudar de prateleira", "mover")),
            ("auditoria", ("auditoria", "contagem", "ajuste", "conferencia")),
            ("relatorios", ("relatorio", "grafico", "proporcao", "balanco")),
            ("campanhas", ("campanha", "arrecad", "doador", "doacao")),
            ("prateleiras", ("prateleira", "armario", "geladeira", "local de armazenamento")),
            ("categorias", ("categoria", "tipos de alimento")),
            ("acessibilidade", ("acessibilidade", "alto contraste", "modo escuro", "fonte", "leitor")),
            ("notificacoes", ("notificacao", "notificacoes", "aviso", "alerta")),
            ("diagnostico", ("diagnostico", "status do app", "conexao", "aws")),
            ("perfil", ("perfil", "conta", "sair", "logout")),
        ]
        for topico, termos in mapa_topicos:
            if any(t in msg_norm for t in termos):
                topico_app = topico
                break

        prato_solicitado, prato_exibicao = extrair_prato_solicitado_detalhado(mensagem)

        return {
            "produtos_mencionados": produtos_encontrados,
            "prateleiras_mencionadas": prateleiras_encontradas,
            "tipo_refeicao": tipo_refeicao,
            "topico_app": topico_app,
            "prato_solicitado": prato_solicitado,
            "prato_solicitado_exibicao": prato_exibicao,
        }

    def classificar(
        self,
        mensagem: str,
        lotes: Optional[List[Dict[str, Any]]] = None,
        locais: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        if not isinstance(mensagem, str) or not mensagem.strip():
            return {
                "intencao": "saudacao",
                "intencao_legada": "auxilio",
                "confianca": 1.0,
                "probabilidades": {"saudacao": 1.0},
                "entidades": self.extrair_entidades("", lotes, locais),
                "algoritmos": ["TF-IDF", "Multinomial Naive Bayes", "Cosseno"],
            }

        feats = extrair_features_texto(mensagem)
        entidades = self.extrair_entidades(mensagem, lotes, locais)
        msg_norm = normalizar_texto(mensagem)

        # 1. Multinomial Naive Bayes
        log_scores: Dict[str, float] = {}
        for classe in self.classes:
            s = self.log_priors[classe]
            ll = self.log_likelihoods[classe]
            default_ll = self.default_log_prob[classe]
            for f in feats:
                s += ll.get(f, default_ll)
            log_scores[classe] = s

        max_log = max(log_scores.values())
        temperatura = max(1.5, len(feats) * 0.18)
        exp_nb = {c: math.exp((v - max_log) / temperatura) for c, v in log_scores.items()}
        soma_nb = sum(exp_nb.values()) or 1.0
        probs_nb = {c: v / soma_nb for c, v in exp_nb.items()}

        # 2. Similaridade de Cosseno TF-IDF contra centroides
        vec_msg = self._vetorizar_tfidf(feats)
        cos_scores = {
            c: _similaridade_cosseno(vec_msg, self.centroides_tfidf[c]) for c in self.classes
        }
        soma_cos = sum(cos_scores.values())
        probs_cos = (
            {c: v / soma_cos for c, v in cos_scores.items()}
            if soma_cos > 0
            else {c: 1.0 / len(self.classes) for c in self.classes}
        )

        # 3. Combinação Ensemble + Refinamento por entidades reais extraídas
        combinado = {c: 0.58 * probs_nb[c] + 0.42 * probs_cos[c] for c in self.classes}

        if entidades["produtos_mencionados"] and not any(
            k in msg_norm for k in ("receit", "cozinh", "previs", "predi", "acabar", "durar", "venc", "validade")
        ):
            combinado["consulta_produto"] += 0.22

        if entidades["prateleiras_mencionadas"] and not any(
            k in msg_norm for k in ("receit", "cozinh", "como ", "cadastr")
        ):
            combinado["localizacao_prateleira"] += 0.20

        if any(k in msg_norm for k in ("receit", "cozinh", "cardapio", "prato", "almoco", "jantar", "lanche", "sobremesa")):
            combinado["receitas"] += 0.25

        if entidades.get("prato_solicitado"):
            combinado["receitas"] += 0.55

        if any(k in msg_norm for k in ("predi", "previs", "autonomia", "ritmo", "durar", "acabar", "repor", "consumo")):
            combinado["predicao_consumo"] += 0.22

        eh_pedido_prato_sem_topico_app = bool(entidades.get("prato_solicitado")) and not entidades.get("topico_app")
        eh_pergunta_culinaria = not entidades.get("topico_app") and any(
            k in msg_norm
            for k in ("receit", "cozinh", "assar", "bolo", "pao", "torta", "sopa", "panqueca", "lasanha", "pizza", "pudim")
        )
        eh_procedimento_app = False
        if not eh_pedido_prato_sem_topico_app and not eh_pergunta_culinaria:
            eh_procedimento_app = any(
                k in msg_norm
                for k in (
                    "como faco",
                    "como faz",
                    "como uso",
                    "como usar",
                    "como cadastr",
                    "como registr",
                    "como dar baixa",
                    "como descart",
                    "como transfer",
                    "como mover",
                    "como confer",
                    "passo a passo",
                    "tutorial",
                    "funcionalidade",
                    "funcoes do app",
                )
            )
        if eh_procedimento_app:
            combinado["funcionalidades_app"] += 0.45

        soma_final = sum(combinado.values()) or 1.0
        probs_finais = {c: round(v / soma_final, 4) for c, v in combinado.items()}
        ordenadas = sorted(probs_finais.items(), key=lambda item: item[1], reverse=True)
        melhor_intencao, confianca = ordenadas[0]

        return {
            "intencao": melhor_intencao,
            "intencao_legada": mapear_intencao_legada(melhor_intencao),
            "confianca": confianca,
            "top_intencoes": [{"intencao": c, "probabilidade": p} for c, p in ordenadas[:3]],
            "probabilidades": probs_finais,
            "entidades": entidades,
            "algoritmos": [
                "TF-IDF (Unigramas + Bigramas + Char-3gram)",
                "Multinomial Naive Bayes (Laplace)",
                "Similaridade de Cosseno",
            ],
        }


def mapear_intencao_legada(intencao_granular: str) -> str:
    """Mapeia intenções detalhadas para as 5 categorias compatíveis com os testes legados."""
    if intencao_granular == "receitas":
        return "receitas"
    if intencao_granular == "predicao_consumo":
        return "predicao_consumo"
    if intencao_granular in (
        "validade_estoque",
        "consulta_produto",
        "localizacao_prateleira",
        "resumo_estoque",
    ):
        return "validade_estoque"
    if intencao_granular == "relatorios":
        return "relatorios"
    return "auxilio"


# ==============================================================================
# ALGORITMO 2: PREDITOR DE CONSUMO ML (HOLT + OLS + Z-SCORE + RISCO LOGÍSTICO)
# ==============================================================================

def _obter_prior_categoria(nome_produto: str, categoria: str) -> float:
    texto = normalizar_texto(f"{nome_produto} {categoria}")
    if "leite" in texto or "latic" in texto or "iogurte" in texto:
        return 2.2
    if "arroz" in texto:
        return 1.8
    if "macarr" in texto or "massa" in texto or "espaguete" in texto:
        return 1.5
    if "feij" in texto or "lentilha" in texto or "grao" in texto:
        return 1.4
    if "oleo" in texto or "azeite" in texto or "gordura" in texto:
        return 0.6
    if "sardinha" in texto or "atum" in texto or "molho" in texto or "enlat" in texto:
        return 1.0
    if any(t in texto for t in TERMOS_NAO_ALIMENTICIOS):
        return 0.8
    return 1.2


def _regressao_linear_inclinacao(serie: List[float]) -> float:
    n = len(serie)
    if n < 2:
        return 0.0
    media_x = (n - 1) / 2.0
    media_y = sum(serie) / n
    num = sum((i - media_x) * (y - media_y) for i, y in enumerate(serie))
    den = sum((i - media_x) ** 2 for i in range(n))
    if den <= 1e-9:
        return 0.0
    return num / den


def _suavizacao_holt(serie: List[float], alpha: float = 0.45, beta: float = 0.25) -> Tuple[float, float]:
    """Suavização Exponencial Dupla de Holt (nível + tendência)."""
    if not serie:
        return 0.0, 0.0
    if len(serie) == 1:
        return serie[0], 0.0
    nivel = serie[0]
    tendencia = serie[1] - serie[0]
    for valor in serie[1:]:
        nivel_ant = nivel
        nivel = alpha * valor + (1.0 - alpha) * (nivel + tendencia)
        tendencia = beta * (nivel - nivel_ant) + (1.0 - beta) * tendencia
    return max(0.1, nivel + tendencia), tendencia


def executar_predicao_consumo_ml(
    lotes_disponiveis: List[Dict[str, Any]],
    movimentacoes: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Executa predição de consumo e risco de desperdício combinando:
    - Suavização Exponencial Dupla de Holt
    - Shrinkage Bayesiano com prior da categoria
    - Regressão Linear OLS de tendência
    - Detecção de anomalias por Z-Score
    - Pontuação logística (sigmoide) de risco de desperdício antes da validade
    """
    itens_ativos = [
        lote for lote in (lotes_disponiveis or [])
        if int(lote.get("quantidade_atual_pacote", 0) or 0) > 0
    ]

    if not itens_ativos:
        return {
            "predicoes": [],
            "resumo_ml": {
                "algoritmos": [
                    "Suavização Exponencial Dupla de Holt",
                    "Shrinkage Bayesiano por Categoria",
                    "Regressão Linear (OLS)",
                    "Z-Score (Anomalias)",
                    "Score Logístico FEFO",
                ],
                "total_produtos_analisados": 0,
                "produtos_em_risco_desperdicio": 0,
                "produtos_repor_breve": 0,
                "anomalias_detectadas": 0,
            },
        }

    agrupado: Dict[str, Dict[str, Any]] = {}
    for lote in itens_ativos:
        nome = str(lote.get("nome_produto") or "Alimento").strip()
        chave = normalizar_texto(nome)
        qtd = int(lote.get("quantidade_atual_pacote", 0) or 0)
        dias = calcular_dias_ate_vencimento(lote.get("data_validade_lote"))
        local = str(lote.get("local_descricao") or lote.get("local") or "Despensa").strip()
        minimo = int(lote.get("estoque_minimo_pacote") or 10)
        cat = str(lote.get("categoria") or "Alimentos").strip()

        if chave not in agrupado:
            agrupado[chave] = {
                "nome_produto": nome,
                "categoria": cat,
                "saldo_total": qtd,
                "menor_validade_dias": dias,
                "estoque_minimo": minimo,
                "prateleiras": {local},
            }
        else:
            agrupado[chave]["saldo_total"] += qtd
            if dias < agrupado[chave]["menor_validade_dias"]:
                agrupado[chave]["menor_validade_dias"] = dias
            agrupado[chave]["prateleiras"].add(local)

    # Constrói séries diárias reais de saídas por produto
    saidas_por_dia: Dict[str, Dict[date, float]] = defaultdict(lambda: defaultdict(float))
    ordem_fallback = date.today()
    for idx, mov in enumerate(movimentacoes or []):
        tipo = normalizar_texto(
            f"{mov.get('tipo_operacao', '')} {mov.get('tipo_movimentacao', '')} {mov.get('operacao', '')}"
        )
        if "transfer" in tipo or "movimentacao interna" in tipo:
            continue
        if not any(k in tipo for k in ("saida", "consumo", "doacao", "baixa", "retirada", "perda")):
            continue
        nome_mov = str(mov.get("nome_produto") or mov.get("nome") or "").strip()
        chave_mov = normalizar_texto(nome_mov)
        qtd_mov = float(
            mov.get("quantidade_movimentada_pacote")
            or mov.get("quantidade")
            or mov.get("qtd")
            or 0
        )
        if not chave_mov or qtd_mov <= 0:
            continue
        dt_mov = _parse_data_iso_ou_br(
            mov.get("data_hora_movimentacao") or mov.get("data_movimentacao") or mov.get("data")
        ) or ordem_fallback
        saidas_por_dia[chave_mov][dt_mov] += qtd_mov

    predicoes: List[Dict[str, Any]] = []
    for chave, info in agrupado.items():
        prior = _obter_prior_categoria(info["nome_produto"], info["categoria"])
        mapa_dias = saidas_por_dia.get(chave, {})
        dias_ordenados = sorted(mapa_dias.keys())
        serie = [mapa_dias[d] for d in dias_ordenados]
        n_obs = len(serie)

        taxa_estimada = prior
        inclinacao = 0.0
        tendencia = "estavel"
        anomalia = False
        z_score = 0.0

        if n_obs > 0:
            if n_obs >= 2:
                nivel_holt, tend_holt = _suavizacao_holt(serie)
                inclinacao = _regressao_linear_inclinacao(serie)
                estimativa_obs = max(0.3, 0.75 * nivel_holt + 0.25 * (sum(serie) / n_obs))
                if inclinacao > 0.15 or tend_holt > 0.2:
                    tendencia = "crescente"
                elif inclinacao < -0.15 or tend_holt < -0.2:
                    tendencia = "decrescente"
            else:
                estimativa_obs = serie[0]

            # Shrinkage Bayesiano entre observação real e prior da categoria
            peso_obs = min(0.80, n_obs * 0.20)
            taxa_estimada = peso_obs * estimativa_obs + (1.0 - peso_obs) * prior

            if n_obs >= 3:
                janela_base = serie[:-1]
                media_base = sum(janela_base) / len(janela_base)
                variancia_base = sum((x - media_base) ** 2 for x in janela_base) / len(janela_base)
                desvio_base = max(0.3, math.sqrt(variancia_base))
                z_score = round((serie[-1] - media_base) / desvio_base, 2)
                anomalia = abs(z_score) >= 2.0

        taxa_estimada = round(max(0.4, taxa_estimada), 1)
        dias_autonomia = max(1, round(info["saldo_total"] / taxa_estimada))
        menor_val = info["menor_validade_dias"]

        risco_vencer = (
            (menor_val < 0 and info["saldo_total"] > 0)
            or (0 <= menor_val <= 30 and dias_autonomia > menor_val)
        )
        precisa_repor = dias_autonomia <= 7 or info["saldo_total"] < info["estoque_minimo"]

        # Probabilidade Logística (0..100) de sobra/desperdício antes do vencimento
        if menor_val < 0:
            prob_desperdicio = 99
        elif menor_val > 90:
            prob_desperdicio = 2
        else:
            razao = dias_autonomia / max(1, menor_val)
            ajuste_tend = -0.35 if tendencia == "crescente" else (0.35 if tendencia == "decrescente" else 0.0)
            logit = 2.6 * (razao - 1.0) + (0.6 if menor_val <= 10 else 0.0) + ajuste_tend
            logit = max(-12.0, min(12.0, logit))
            prob_desperdicio = round((1.0 / (1.0 + math.exp(-logit))) * 100)

        nivel_confianca = "alta" if n_obs >= 5 else ("media" if n_obs >= 2 else "inicial")

        predicoes.append(
            {
                "nome_produto": info["nome_produto"],
                "categoria": info["categoria"],
                "saldo_total": info["saldo_total"],
                "consumo_diario_estimado": taxa_estimada,
                "dias_autonomia": dias_autonomia,
                "menor_validade_dias": menor_val,
                "risco_vencer_antes_de_acabar": risco_vencer,
                "precisa_reposicao_breve": precisa_repor,
                "probabilidade_desperdicio": prob_desperdicio,
                "tendencia": tendencia,
                "inclinacao_ols": round(inclinacao, 2),
                "anomalia_consumo": anomalia,
                "z_score": z_score,
                "nivel_confianca": nivel_confianca,
                "observacoes_historico": n_obs,
                "prateleiras": sorted(info["prateleiras"]),
            }
        )

    predicoes.sort(
        key=lambda p: (
            0 if p["risco_vencer_antes_de_acabar"] else 1,
            -p["probabilidade_desperdicio"],
            p["dias_autonomia"],
        )
    )

    return {
        "predicoes": predicoes,
        "resumo_ml": {
            "algoritmos": [
                "Suavização Exponencial Dupla de Holt",
                "Shrinkage Bayesiano por Categoria",
                "Regressão Linear (OLS)",
                "Z-Score (Anomalias)",
                "Score Logístico FEFO",
            ],
            "total_produtos_analisados": len(predicoes),
            "produtos_em_risco_desperdicio": sum(1 for p in predicoes if p["risco_vencer_antes_de_acabar"]),
            "produtos_repor_breve": sum(1 for p in predicoes if p["precisa_reposicao_breve"]),
            "anomalias_detectadas": sum(1 for p in predicoes if p["anomalia_consumo"]),
        },
    }


# ==============================================================================
# ALGORITMO 3: RECOMENDADOR DE RECEITAS (CONTENT-BASED TF-IDF + FEFO + RISCO ML)
# ==============================================================================

def _extrair_palavras_ingrediente(texto: str) -> List[str]:
    palavras = tokenizar_palavras(texto, remover_stopwords=True, aplicar_stem=True)
    return [p for p in palavras if p not in TERMOS_INGREDIENTES_IRRELEVANTES and not p.isdigit() and len(p) >= 3]


def _tem_termo_culinario(texto_norm: str, termo: str) -> bool:
    if " " in termo:
        return termo in texto_norm
    return re.search(rf"\b{re.escape(termo)}\w*\b", texto_norm) is not None


def _eh_tempero_ou_agua_trivial(linha_ingrediente: str) -> bool:
    ing_norm = normalizar_texto(linha_ingrediente)
    if not ing_norm:
        return True
    palavras = [p for p in _extrair_palavras_ingrediente(ing_norm) if p]
    if not palavras:
        return True
    return all(any(bas in p or p in bas for bas in TERMOS_INGREDIENTES_BASICOS_COZINHA) for p in palavras)


def _lote_casa_ingrediente(lote: Dict[str, Any], linha_ingrediente: str) -> bool:
    nome_lote = normalizar_texto(lote.get("nome_produto", ""))
    ing_norm = normalizar_texto(linha_ingrediente)
    if not nome_lote or not ing_norm:
        return False

    # Evita falsos positivos clássicos (leites derivados, amido vs milho verde, tipos distintos de farinha)
    if ("leite de coco" in ing_norm) != ("leite de coco" in nome_lote):
        return False
    if ("leite condensado" in ing_norm) != ("leite condensado" in nome_lote):
        return False
    if ("creme de leite" in ing_norm) != ("creme de leite" in nome_lote):
        return False
    if ("doce de leite" in ing_norm) != ("doce de leite" in nome_lote):
        return False
    if ("farinha lactea" in ing_norm) != ("farinha lactea" in nome_lote):
        return False
    if "amido" in ing_norm and "amido" not in nome_lote and "maizena" not in nome_lote:
        return False

    if "farinha" in nome_lote and "farinha" in ing_norm:
        tipos_farinha = ("trigo", "mandioca", "rosca", "lactea", "milho", "aveia", "arroz")
        tipos_lote = {t for t in tipos_farinha if t in nome_lote}
        tipos_ing = {t for t in tipos_farinha if t in ing_norm}
        if tipos_lote and tipos_ing and tipos_lote.isdisjoint(tipos_ing):
            return False

    # Verifica grupos de sinônimos culinários brasileiros (ex.: espaguete <-> macarrão, flocão <-> fubá)
    for grupo_nome, termos in SINONIMOS_CULINARIOS_PT.items():
        if grupo_nome == "milho_seco" and ("milho verde" in nome_lote or "enlat" in nome_lote):
            continue
        if grupo_nome == "leite" and any(
            deriv in nome_lote for deriv in ("condensado", "creme de leite", "leite de coco")
        ):
            continue
        lote_no_grupo = any(_tem_termo_culinario(nome_lote, t) for t in termos)
        ing_no_grupo = any(_tem_termo_culinario(ing_norm, t) for t in termos)
        if lote_no_grupo and ing_no_grupo:
            return True

    tokens_lote = set(_extrair_palavras_ingrediente(lote.get("nome_produto", "")))
    tokens_ing = set(_extrair_palavras_ingrediente(linha_ingrediente))
    if not tokens_lote or not tokens_ing:
        return False

    if not tokens_lote.isdisjoint(tokens_ing):
        return True
    return False


def _calcular_aderencia_prato(prato_solicitado: str, receita: Dict[str, Any]) -> float:
    """Mede se uma receita candidata corresponde genuinamente ao prato pedido pelo usuário."""
    prato_norm = normalizar_texto(prato_solicitado)
    titulo_norm = normalizar_texto(receita.get("titulo", ""))
    if not prato_norm or not titulo_norm:
        return 0.0
    if prato_norm in titulo_norm:
        return 1.0

    tokens_prato = tokenizar_palavras(prato_norm, remover_stopwords=True, aplicar_stem=True)
    tokens_titulo = tokenizar_palavras(titulo_norm, remover_stopwords=True, aplicar_stem=True)
    if not tokens_prato or not tokens_titulo:
        return 0.0

    def _casa_tok(tp: str) -> bool:
        return any(
            tp == tt
            or (
                len(tp) >= 4
                and len(tt) >= 4
                and (tp in tt or tt in tp or SequenceMatcher(None, tp, tt).ratio() >= 0.84)
            )
            for tt in tokens_titulo
        )

    substantivos = [t for t in tokens_prato if t not in MODIFICADORES_ESTILO_PRATO]
    alvo_obrigatorio = substantivos if substantivos else [tokens_prato[0]]
    casados_sub = sum(1 for t in alvo_obrigatorio if _casa_tok(t))

    if len(alvo_obrigatorio) == 1:
        if casados_sub < 1:
            return 0.0
    elif len(alvo_obrigatorio) == 2:
        if casados_sub < 2:
            return 0.0
    else:
        if casados_sub < len(alvo_obrigatorio) - 1 or not _casa_tok(alvo_obrigatorio[0]):
            return 0.0

    casados_todos = sum(1 for t in tokens_prato if _casa_tok(t))
    return round(0.55 + 0.45 * (casados_todos / len(tokens_prato)), 4)


def ranquear_receitas_ml(
    receitas_candidatas: List[Dict[str, Any]],
    lotes_ativos: List[Dict[str, Any]],
    pergunta_usuario: str = "",
    predicoes_ml: Optional[List[Dict[str, Any]]] = None,
    ultimas_receitas_ids: Optional[List[str]] = None,
    permitir_fallback_data_antiga: bool = False,
    prato_solicitado: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Ranqueia receitas (da web e/ou do catálogo verificado) usando:
    - Aderência estrita ao prato pedido pelo usuário (quando especificado, inclusive com estoque vazio)
    - Similaridade de Cosseno TF-IDF entre consulta + estoque e texto da receita
    - Taxa de cobertura real de ingredientes no estoque válido (sem zerados nem vencidos)
    - Bônus por urgência FEFO e probabilidade logística de desperdício
    - Penalidade anti-repetição para receitas recém-sugeridas
    """
    prato_efetivo = normalizar_texto(prato_solicitado) if prato_solicitado else (
        extrair_prato_solicitado(pergunta_usuario) or ""
    )

    lotes_culinarios = filtrar_lotes_validos_receita(
        lotes_ativos,
        permitir_fallback_data_antiga=permitir_fallback_data_antiga,
    )
    if not receitas_candidatas:
        return []
    if not lotes_culinarios and not prato_efetivo:
        return []

    mapa_risco = {
        normalizar_texto(p.get("nome_produto", "")): int(p.get("probabilidade_desperdicio", 0))
        for p in (predicoes_ml or [])
    }
    ids_recentes = set(ultimas_receitas_ids or [])

    # Constroi espaço TF-IDF local para comparar consulta+estoque com receitas candidatas
    base_consulta = (
        [prato_efetivo, prato_efetivo, pergunta_usuario]
        if prato_efetivo
        else [pergunta_usuario]
    )
    texto_consulta = " ".join(
        base_consulta + [str(l.get("nome_produto", "")) for l in lotes_culinarios[:6]]
    )
    docs_tokens: List[List[str]] = [tokenizar_palavras(texto_consulta)]
    for rec in receitas_candidatas:
        blob = " ".join(
            [str(rec.get("titulo", ""))]
            + [str(i) for i in (rec.get("ingredientes_lista") or [])]
        )
        docs_tokens.append(tokenizar_palavras(blob))

    df: Counter[str] = Counter()
    for doc in docs_tokens:
        for tok in set(doc):
            df[tok] += 1
    total_d = len(docs_tokens)
    idf_local = {t: math.log((total_d + 1.0) / (c + 1.0)) + 1.0 for t, c in df.items()}

    def _vec(tokens: List[str]) -> Dict[str, float]:
        cnt = Counter(tokens)
        tam = sum(cnt.values()) or 1
        return {t: (v / tam) * idf_local.get(t, 1.0) for t, v in cnt.items()}

    vec_consulta = _vec(docs_tokens[0])
    pergunta_norm = normalizar_texto(pergunta_usuario)

    ranqueadas: List[Dict[str, Any]] = []
    for idx, rec in enumerate(receitas_candidatas):
        aderencia_prato = 0.0
        if prato_efetivo:
            aderencia_prato = _calcular_aderencia_prato(prato_efetivo, rec)
            if aderencia_prato < 0.5:
                continue

        vec_rec = _vec(docs_tokens[idx + 1])
        sim_tfidf = _similaridade_cosseno(vec_consulta, vec_rec)

        ingredientes_brutos: List[str] = list(rec.get("ingredientes_lista") or [])
        grupos_obrig: List[List[str]] = list(rec.get("grupos_obrigatorios") or [])
        proibidos: List[str] = [normalizar_texto(p) for p in (rec.get("proibidos") or [])]

        lotes_casados: List[Dict[str, Any]] = []
        ids_lotes_casados = set()
        linhas_estoque: List[str] = []
        linhas_complementares: List[str] = []

        if grupos_obrig and not prato_efetivo:
            # Receita estruturada com regras gastronômicas explícitas para sugestões abertas
            atende_todos_grupos = True
            for grupo in grupos_obrig:
                encontrado = next(
                    (
                        l for l in lotes_culinarios
                        if not any(p in normalizar_texto(l.get("nome_produto", "")) for p in proibidos)
                        and any(termo in normalizar_texto(f"{l.get('nome_produto', '')} {l.get('categoria', '')}") for termo in grupo)
                    ),
                    None,
                )
                if not encontrado:
                    atende_todos_grupos = False
                    break
                lid = str(encontrado.get("id_lote_produto") or encontrado.get("nome_produto"))
                if lid not in ids_lotes_casados:
                    ids_lotes_casados.add(lid)
                    lotes_casados.append(encontrado)

            if not atende_todos_grupos:
                continue

            for grupo_opc in (rec.get("grupos_opcionais") or []):
                opc = next(
                    (
                        l for l in lotes_culinarios
                        if not any(p in normalizar_texto(l.get("nome_produto", "")) for p in proibidos)
                        and any(termo in normalizar_texto(f"{l.get('nome_produto', '')} {l.get('categoria', '')}") for termo in grupo_opc)
                    ),
                    None,
                )
                if opc:
                    lid = str(opc.get("id_lote_produto") or opc.get("nome_produto"))
                    if lid not in ids_lotes_casados:
                        ids_lotes_casados.add(lid)
                        lotes_casados.append(opc)

            cobertura = len(lotes_casados) / max(1, len(grupos_obrig) + 1)
            cobertura = min(1.0, cobertura)
            for l in lotes_casados:
                dias = calcular_dias_ate_vencimento(l.get("data_validade_lote"))
                qtd = _parse_int_quantidade(l.get("quantidade_atual_pacote", 1), padrao=1)
                local = l.get("local_descricao") or l.get("local") or "Despensa"
                prazo = f"vence em {dias}d" if 0 <= dias < 900 else ("vencido" if dias < 0 else "validade ok")
                linhas_estoque.append(f"• {l.get('nome_produto')}: {qtd} pct(s) em \"{local}\" ({prazo})")
            linhas_complementares = [f"• {c}" for c in (rec.get("complementos_cozinha") or [])]
        else:
            # Receita da web ou prato específico solicitado: cruza cada ingrediente contra o estoque válido
            if not ingredientes_brutos:
                continue
            qtd_ingredientes_casados = 0
            for ing in ingredientes_brutos:
                lote_match = next((l for l in lotes_culinarios if _lote_casa_ingrediente(l, ing)), None)
                if lote_match:
                    qtd_ingredientes_casados += 1
                    lid = str(lote_match.get("id_lote_produto") or lote_match.get("nome_produto"))
                    local = lote_match.get("local_descricao") or lote_match.get("local") or "Despensa"
                    dias_m = calcular_dias_ate_vencimento(lote_match.get("data_validade_lote"))
                    prazo_m = f"vence em {dias_m}d" if 0 <= dias_m < 900 else "validade ok"
                    if lid not in ids_lotes_casados:
                        ids_lotes_casados.add(lid)
                        lotes_casados.append(lote_match)
                    linhas_estoque.append(f"• {ing} — temos {lote_match.get('nome_produto')} em \"{local}\" ({prazo_m})")
                else:
                    linhas_complementares.append(f"• {ing}")

            if not lotes_casados and not prato_efetivo:
                continue
            principais = [ing for ing in ingredientes_brutos if not _eh_tempero_ou_agua_trivial(ing)]
            denominador = max(1, len(principais) or len(ingredientes_brutos))
            cobertura = min(1.0, qtd_ingredientes_casados / denominador)

        # Pontuação composta
        dias_lotes = [max(0, calcular_dias_ate_vencimento(l.get("data_validade_lote"))) for l in lotes_casados]
        menor_prazo = min(dias_lotes) if dias_lotes else 90
        bonus_fefo = max(0.0, 22.0 - min(22.0, float(menor_prazo))) if lotes_casados else 0.0
        bonus_risco = max(
            [mapa_risco.get(normalizar_texto(l.get("nome_produto", "")), 0) * 0.15 for l in lotes_casados] or [0.0]
        )

        bonus_pergunta = 0.0
        for l in lotes_casados:
            for pal in _extrair_palavras_ingrediente(l.get("nome_produto", "")):
                if pal in pergunta_norm:
                    bonus_pergunta += 24.0
                    break
        tipo_rec = normalizar_texto(rec.get("tipo", ""))
        if "doce" in pergunta_norm and tipo_rec == "doce":
            bonus_pergunta += 18.0
        if any(k in pergunta_norm for k in ("almoco", "jantar", "salgad")) and tipo_rec == "salgada":
            bonus_pergunta += 14.0
        if "lanche" in pergunta_norm and tipo_rec in ("lanche", "doce"):
            bonus_pergunta += 14.0

        bonus_prato = (aderencia_prato * 65.0) if prato_efetivo else 0.0
        bonus_web = 28.0 if rec.get("origem_busca") == "web_tempo_real" else 0.0
        penalidade_rep = -80.0 if rec.get("id") in ids_recentes else 0.0

        score_bruto = (
            (sim_tfidf * 32.0)
            + (cobertura * 30.0)
            + (len(lotes_casados) * 7.0)
            + bonus_fefo
            + bonus_risco
            + bonus_pergunta
            + bonus_prato
            + bonus_web
            + penalidade_rep
        )
        score_ml = max(5, min(99, round(score_bruto)))

        limite_comp = 15 if prato_efetivo else 8
        comp_finais = linhas_complementares[:limite_comp]

        ranqueadas.append(
            {
                **rec,
                "lotes_destaque": lotes_casados,
                "ingredientes_estoque_lista": linhas_estoque,
                "ingredientes_complementares_lista": comp_finais,
                "ingredientes_estoque_texto": "\n".join(linhas_estoque),
                "ingredientes_complementares_texto": "\n".join(comp_finais),
                "score_ml": score_ml,
                "_score_ordem": score_bruto,
            }
        )

    ranqueadas.sort(key=lambda r: r["_score_ordem"], reverse=True)
    for r in ranqueadas:
        r.pop("_score_ordem", None)
    return ranqueadas
