# backend-serverless/src/handlers/dora_handler.py
import json
from typing import Any, Dict, List

from src.handlers import configuracoes_handler, estoque_handler
from src.services.dora_ia import (
    conversar_com_dora_ia,
    obter_status_motor_dora,
)
from src.utils.response import formatar_resposta_http


def _invocar_handler_seguro(
    handler_mod: Any,
    modulo: str,
    acao: str,
    chaves_lista: tuple[str, ...],
) -> List[Dict[str, Any]]:
    try:
        fn = getattr(handler_mod, "lambda_handler", None)
        if not callable(fn):
            return []
        resp = fn(
            {"httpMethod": "POST", "body": json.dumps({"modulo": modulo, "acao": acao})},
            None,
        )
        dados = json.loads(resp.get("body") or "{}")
        for chave in chaves_lista:
            valor = dados.get(chave)
            if isinstance(valor, list):
                return valor
    except Exception:
        pass
    return []


def _carregar_lotes_seguro() -> List[Dict[str, Any]]:
    fn = getattr(estoque_handler, "obter_lotes_estoque", None)
    if callable(fn):
        try:
            res = fn()
            if isinstance(res, list):
                return res
        except Exception:
            pass
    return _invocar_handler_seguro(
        estoque_handler, "estoque", "consultar_estoque", ("lotes", "dados")
    )


def _carregar_movimentacoes_seguro() -> List[Dict[str, Any]]:
    fn = getattr(estoque_handler, "obter_historico_movimentacoes", None)
    if callable(fn):
        try:
            res = fn()
            if isinstance(res, list):
                return res
        except Exception:
            pass
    return _invocar_handler_seguro(
        estoque_handler, "estoque", "consultar_movimentacoes", ("movimentacoes", "dados")
    )


def _carregar_locais_seguro() -> List[Dict[str, Any]]:
    fn = getattr(configuracoes_handler, "listar_locais_armazenamento_aws", None)
    if callable(fn):
        try:
            res = fn()
            if isinstance(res, list):
                return res
        except Exception:
            pass
    return _invocar_handler_seguro(
        configuracoes_handler, "configuracoes", "listar_locais", ("locais", "dados")
    )


def _carregar_categorias_seguro() -> List[Dict[str, Any]]:
    fn = getattr(configuracoes_handler, "listar_categorias_alimentos_aws", None)
    if callable(fn):
        try:
            res = fn()
            if isinstance(res, list):
                return res
        except Exception:
            pass
    return _invocar_handler_seguro(
        configuracoes_handler, "configuracoes", "listar_categorias", ("categorias", "dados")
    )


def _carregar_campanhas_seguro() -> List[Dict[str, Any]]:
    return _invocar_handler_seguro(
        estoque_handler, "estoque", "consultar_campanhas", ("campanhas", "dados")
    )


def lambda_handler(event: Dict[str, Any], context: Any) -> Dict[str, Any]:
    """
    Ponto de entrada AWS Lambda para a Assistente Virtual Dora 2.0 (/api/dora).
    Suporta `acao: "ping"` e conversação completa com ML, LLM e receitas web reais.
    """
    corpo_requisicao: Dict[str, Any] = {}
    if "body" in event and event["body"]:
        try:
            corpo_requisicao = (
                json.loads(event["body"])
                if isinstance(event["body"], str)
                else event["body"]
            )
            if not isinstance(corpo_requisicao, dict):
                corpo_requisicao = {}
        except Exception:
            return formatar_resposta_http(400, {"sucesso": False, "erro": "Payload JSON inválido."})
    elif isinstance(event, dict) and ("acao" in event or "mensagem" in event or "pergunta" in event):
        corpo_requisicao = event

    acao = str(corpo_requisicao.get("acao") or "").strip().lower()
    if acao in ("ping", "status", "health"):
        status_motor = obter_status_motor_dora()
        return formatar_resposta_http(
            200,
            {
                "sucesso": True,
                "status_code": 200,
                "status": "online",
                **status_motor,
            },
        )

    comando_texto = str(
        corpo_requisicao.get("mensagem")
        or corpo_requisicao.get("pergunta")
        or ""
    ).strip()

    lotes_contexto = corpo_requisicao.get("lotes_estoque")
    if lotes_contexto is None:
        lotes_contexto = _carregar_lotes_seguro()

    movimentacoes_ctx = corpo_requisicao.get("movimentacoes")
    if movimentacoes_ctx is None:
        movimentacoes_ctx = _carregar_movimentacoes_seguro()

    locais_ctx = corpo_requisicao.get("locais")
    if locais_ctx is None:
        locais_ctx = _carregar_locais_seguro()

    categorias_ctx = corpo_requisicao.get("categorias")
    if categorias_ctx is None:
        categorias_ctx = _carregar_categorias_seguro()

    campanhas_ctx = corpo_requisicao.get("campanhas")
    if campanhas_ctx is None:
        campanhas_ctx = _carregar_campanhas_seguro()

    historico = corpo_requisicao.get("historico")
    if not isinstance(historico, list):
        historico = []

    ultimas_receitas_ids = corpo_requisicao.get("ultimas_receitas_ids")
    if not isinstance(ultimas_receitas_ids, list):
        ultima_id = corpo_requisicao.get("ultima_receita_id")
        ultimas_receitas_ids = [str(ultima_id)] if ultima_id else []

    permitir_busca_web = corpo_requisicao.get("permitir_busca_web")
    if permitir_busca_web is not None:
        permitir_busca_web = bool(permitir_busca_web)

    resposta = conversar_com_dora_ia(
        mensagem=comando_texto,
        lotes_estoque=lotes_contexto or [],
        movimentacoes=movimentacoes_ctx or [],
        locais=locais_ctx or [],
        categorias=categorias_ctx or [],
        campanhas=campanhas_ctx or [],
        historico=historico,
        ultimas_receitas_ids=ultimas_receitas_ids,
        permitir_busca_web=permitir_busca_web,
    )

    return formatar_resposta_http(200, resposta)
