# backend-serverless/src/services/dora_llm.py
"""
Cliente LLM plugável para a Assistente Virtual Dora.

Provedores suportados:
- Google Gemini API (padrão recomendado via GEMINI_API_KEY)
- Groq API (via GROQ_API_KEY)
- OpenAI API (via OPENAI_API_KEY)
- AWS Bedrock (via DORA_BEDROCK_MODEL_ID + boto3)
- Fallback local inteligente (ml_local) sem falha quando não há chave ou rede
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

try:
    import requests
except ImportError:
    requests = None  # type: ignore[assignment]


def _http_post_json(
    url: str,
    headers: Dict[str, str],
    payload: Dict[str, Any],
    timeout_s: float,
) -> Tuple[int, Optional[Dict[str, Any]]]:
    """Executa POST JSON via requests (local/dev) ou urllib.request (AWS Lambda stdlib)."""
    if requests is not None:
        resp = requests.post(url, headers=headers, json=payload, timeout=timeout_s)
        if resp.status_code != 200:
            return resp.status_code, None
        return 200, resp.json()

    dados_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=dados_bytes, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            status = int(getattr(resp, "status", 200))
            if status != 200:
                return status, None
            texto = resp.read().decode("utf-8", errors="ignore")
            return 200, json.loads(texto) if texto else None
    except urllib.error.HTTPError as http_err:
        return int(getattr(http_err, "code", 500)), None


def resolver_provedor_ia() -> Tuple[str, str]:
    """Determina o provedor e modelo ativos com base nas variáveis de ambiente."""
    preferido = os.getenv("DORA_AI_PROVIDER", "auto").strip().lower()
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    groq_key = os.getenv("GROQ_API_KEY", "").strip()
    openai_key = os.getenv("OPENAI_API_KEY", "").strip()
    bedrock_model = os.getenv("DORA_BEDROCK_MODEL_ID", "").strip()

    gemini_model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    groq_model = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile").strip() or "llama-3.3-70b-versatile"
    openai_model = os.getenv("OPENAI_MODEL", "gpt-4o-mini").strip() or "gpt-4o-mini"

    if preferido in ("local", "ml_local", "offline"):
        return ("ml_local", "dora-ml-v2")
    if preferido == "gemini" and gemini_key:
        return ("gemini", gemini_model)
    if preferido == "groq" and groq_key:
        return ("groq", groq_model)
    if preferido == "openai" and openai_key:
        return ("openai", openai_model)
    if preferido == "bedrock" and bedrock_model:
        return ("bedrock", bedrock_model)

    # Modo automático (prioriza Google Gemini)
    if gemini_key:
        return ("gemini", gemini_model)
    if groq_key:
        return ("groq", groq_model)
    if openai_key:
        return ("openai", openai_model)
    if bedrock_model:
        return ("bedrock", bedrock_model)

    return ("ml_local", "dora-ml-v2")


def _normalizar_historico_turnos(historico: Optional[List[Dict[str, Any]]], limite: int = 10) -> List[Dict[str, str]]:
    turnos: List[Dict[str, str]] = []
    for item in (historico or [])[-limite:]:
        if not isinstance(item, dict):
            continue
        autor = str(item.get("autor") or item.get("role") or "").strip().lower()
        texto = str(item.get("texto") or item.get("content") or "").strip()
        if not texto:
            continue
        role = "user" if autor in ("usuario", "user") else "assistant"
        turnos.append({"role": role, "content": texto[:1500]})
    return turnos


def _chamar_gemini(
    modelo: str,
    api_key: str,
    system_prompt: str,
    historico: List[Dict[str, str]],
    mensagem_com_contexto: str,
    timeout_s: float,
    usar_google_search: bool = False,
) -> Tuple[Optional[str], List[Dict[str, str]]]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent"
    contents: List[Dict[str, Any]] = []
    for turno in historico:
        role_gemini = "user" if turno["role"] == "user" else "model"
        contents.append({"role": role_gemini, "parts": [{"text": turno["content"]}]})
    contents.append({"role": "user", "parts": [{"text": mensagem_com_contexto}]})

    payload: Dict[str, Any] = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": contents,
        "generationConfig": {
            "temperature": 0.45,
            "maxOutputTokens": 1100,
        },
    }
    if usar_google_search:
        payload["tools"] = [{"google_search": {}}]

    status, dados = _http_post_json(
        url,
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        },
        payload=payload,
        timeout_s=timeout_s,
    )
    if status != 200 or not isinstance(dados, dict):
        return None, []

    candidatos = dados.get("candidates") or []
    if not candidatos:
        return None, []

    primeiro = candidatos[0] or {}
    partes = ((primeiro.get("content") or {}).get("parts")) or []
    textos = [str(p.get("text", "")).strip() for p in partes if isinstance(p, dict) and p.get("text")]
    texto_final = "\n".join(t for t in textos if t).strip() or None

    links_grounding: List[Dict[str, str]] = []
    grounding = primeiro.get("groundingMetadata") or {}
    for chunk in (grounding.get("groundingChunks") or []):
        web = (chunk or {}).get("web") or {}
        uri = str(web.get("uri") or "").strip()
        titulo = str(web.get("title") or "").strip()
        if uri.startswith("http"):
            links_grounding.append({"titulo": titulo or uri, "url": uri})

    return texto_final, links_grounding


def _chamar_openai_compativel(
    endpoint: str,
    modelo: str,
    api_key: str,
    system_prompt: str,
    historico: List[Dict[str, str]],
    mensagem_com_contexto: str,
    timeout_s: float,
) -> Optional[str]:
    messages: List[Dict[str, str]] = [{"role": "system", "content": system_prompt}]
    messages.extend(historico)
    messages.append({"role": "user", "content": mensagem_com_contexto})

    status, dados = _http_post_json(
        endpoint,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        payload={
            "model": modelo,
            "messages": messages,
            "temperature": 0.45,
            "max_tokens": 1100,
        },
        timeout_s=timeout_s,
    )
    if status != 200 or not isinstance(dados, dict):
        return None
    choices = dados.get("choices") or []
    if not choices:
        return None
    msg = (choices[0] or {}).get("message") or {}
    texto = str(msg.get("content") or "").strip()
    return texto or None


def _chamar_bedrock(
    modelo: str,
    system_prompt: str,
    historico: List[Dict[str, str]],
    mensagem_com_contexto: str,
) -> Optional[str]:
    import boto3

    regiao = os.getenv("AWS_REGION", "us-east-1")
    client = boto3.client("bedrock-runtime", region_name=regiao)
    messages: List[Dict[str, Any]] = []
    for turno in historico:
        messages.append({"role": turno["role"], "content": [{"text": turno["content"]}]})
    messages.append({"role": "user", "content": [{"text": mensagem_com_contexto}]})

    resp = client.converse(
        modelId=modelo,
        system=[{"text": system_prompt}],
        messages=messages,
        inferenceConfig={"temperature": 0.45, "maxTokens": 1100},
    )
    partes = (((resp.get("output") or {}).get("message") or {}).get("content")) or []
    textos = [str(p.get("text", "")).strip() for p in partes if isinstance(p, dict) and p.get("text")]
    return "\n".join(t for t in textos if t).strip() or None


def gerar_resposta_llm(
    system_prompt: str,
    mensagem_usuario: str,
    contexto_rag: str,
    historico: Optional[List[Dict[str, Any]]] = None,
    usar_google_search: bool = False,
    permitir_rede: Optional[bool] = None,
) -> Dict[str, Any]:
    """
    Executa a chamada ao LLM configurado com RAG e histórico de conversa.
    Retorna texto=None quando estiver em modo local ou em caso de indisponibilidade.
    """
    provedor, modelo = resolver_provedor_ia()

    if provedor == "ml_local":
        return {
            "texto": None,
            "provedor": "ml_local",
            "modelo": modelo,
            "links_grounding": [],
            "erro": None,
        }

    if permitir_rede is False:
        return {
            "texto": None,
            "provedor": "ml_local",
            "modelo": "dora-ml-v2",
            "links_grounding": [],
            "erro": None,
        }

    if permitir_rede is None and os.getenv("PYTEST_CURRENT_TEST") and os.getenv("USE_REAL_LLM_IN_TESTS") != "true":
        return {
            "texto": None,
            "provedor": "ml_local",
            "modelo": "dora-ml-v2",
            "links_grounding": [],
            "erro": None,
        }

    try:
        timeout_s = float(os.getenv("DORA_LLM_TIMEOUT_SEGUNDOS", "12.0"))
    except ValueError:
        timeout_s = 12.0

    turnos = _normalizar_historico_turnos(historico)
    mensagem_com_contexto = (
        f"CONTEXTO ATUAL DO SISTEMA (DADOS REAIS DO ESTOQUE, ML E WEB):\n{contexto_rag}\n\n"
        f"PERGUNTA DA PESSOA USUÁRIA:\n{mensagem_usuario}"
    )

    try:
        if provedor == "gemini":
            texto, links = _chamar_gemini(
                modelo=modelo,
                api_key=os.getenv("GEMINI_API_KEY", "").strip(),
                system_prompt=system_prompt,
                historico=turnos,
                mensagem_com_contexto=mensagem_com_contexto,
                timeout_s=timeout_s,
                usar_google_search=usar_google_search,
            )
            if texto:
                return {
                    "texto": texto,
                    "provedor": "gemini",
                    "modelo": modelo,
                    "links_grounding": links,
                    "erro": None,
                }

        elif provedor == "groq":
            texto = _chamar_openai_compativel(
                endpoint="https://api.groq.com/openai/v1/chat/completions",
                modelo=modelo,
                api_key=os.getenv("GROQ_API_KEY", "").strip(),
                system_prompt=system_prompt,
                historico=turnos,
                mensagem_com_contexto=mensagem_com_contexto,
                timeout_s=timeout_s,
            )
            if texto:
                return {
                    "texto": texto,
                    "provedor": "groq",
                    "modelo": modelo,
                    "links_grounding": [],
                    "erro": None,
                }

        elif provedor == "openai":
            texto = _chamar_openai_compativel(
                endpoint="https://api.openai.com/v1/chat/completions",
                modelo=modelo,
                api_key=os.getenv("OPENAI_API_KEY", "").strip(),
                system_prompt=system_prompt,
                historico=turnos,
                mensagem_com_contexto=mensagem_com_contexto,
                timeout_s=timeout_s,
            )
            if texto:
                return {
                    "texto": texto,
                    "provedor": "openai",
                    "modelo": modelo,
                    "links_grounding": [],
                    "erro": None,
                }

        elif provedor == "bedrock":
            texto = _chamar_bedrock(
                modelo=modelo,
                system_prompt=system_prompt,
                historico=turnos,
                mensagem_com_contexto=mensagem_com_contexto,
            )
            if texto:
                return {
                    "texto": texto,
                    "provedor": "bedrock",
                    "modelo": modelo,
                    "links_grounding": [],
                    "erro": None,
                }
    except Exception as erro:
        return {
            "texto": None,
            "provedor": "ml_local",
            "modelo": "dora-ml-v2",
            "links_grounding": [],
            "erro": str(erro)[:180],
        }

    return {
        "texto": None,
        "provedor": "ml_local",
        "modelo": "dora-ml-v2",
        "links_grounding": [],
        "erro": "Provedor LLM não retornou texto; fallback local acionado.",
    }
