# backend-serverless/src/services/dora_llm.py
"""
Cliente e Roteador Multi-IA plugável para a Assistente Virtual Dora.

Suporta failover automático em cascata entre múltiplos provedores e modelos gratuitos:
- Google Gemini API (`GEMINI_API_KEY`): gemini-2.5-flash -> gemini-2.5-flash-lite -> gemini-2.0-flash -> gemini-2.0-flash-lite
- Groq API (`GROQ_API_KEY`): llama-3.3-70b-versatile -> llama-3.1-8b-instant -> qwen/qwen3-32b
- OpenRouter (`OPENROUTER_API_KEY`): openrouter/free -> meta-llama/llama-3.3-70b-instruct:free -> google/gemma-3-27b-it:free -> mistralai/mistral-small-3.1-24b-instruct:free
- Cerebras (`CEREBRAS_API_KEY`): llama-3.3-70b -> llama3.1-8b
- Mistral AI (`MISTRAL_API_KEY`): mistral-small-latest -> open-mistral-nemo
- SambaNova (`SAMBANOVA_API_KEY`): Meta-Llama-3.3-70B-Instruct -> Meta-Llama-3.1-8B-Instruct
- Hugging Face Router (`HF_TOKEN` / `HUGGINGFACE_API_KEY`): meta-llama/Llama-3.3-70B-Instruct -> Qwen/Qwen2.5-72B-Instruct
- Cloudflare Workers AI (`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`)
- Endpoint OpenAI-compatível customizado (`DORA_CUSTOM_LLM_URL`)
- OpenAI (`OPENAI_API_KEY`) e AWS Bedrock (`DORA_BEDROCK_MODEL_ID`)
- Fallback local inteligente (`ml_local`) caso nenhuma IA externa responda
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

try:
    import requests
except ImportError:
    requests = None  # type: ignore[assignment]

ORDEM_FALLBACK_PADRAO = (
    "gemini",
    "groq",
    "openrouter",
    "cerebras",
    "mistral",
    "sambanova",
    "huggingface",
    "cloudflare",
    "custom",
    "openai",
    "bedrock",
)

PROVEDORES_IA_SUPORTADOS = list(ORDEM_FALLBACK_PADRAO) + ["ml_local"]


def _dividir_modelos(primario: str, fallbacks_csv: str, defaults_fallback: List[str]) -> List[str]:
    modelos: List[str] = []
    if primario and primario.strip():
        modelos.append(primario.strip())
    lista_fb = (
        [m.strip() for m in fallbacks_csv.split(",") if m.strip()]
        if fallbacks_csv and fallbacks_csv.strip()
        else defaults_fallback
    )
    for m in lista_fb:
        if m and m not in modelos:
            modelos.append(m)
    return modelos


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


def _modelos_por_provedor(provedor: str) -> Optional[Dict[str, Any]]:
    if provedor == "gemini":
        key = os.getenv("GEMINI_API_KEY", "").strip()
        if not key:
            return None
        modelos = _dividir_modelos(
            os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
            os.getenv("GEMINI_FALLBACK_MODELS", ""),
            ["gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-2.0-flash-lite"],
        )
        return {"provedor": "gemini", "modelos": modelos, "api_key": key, "tipo": "gemini"}

    if provedor == "groq":
        key = os.getenv("GROQ_API_KEY", "").strip()
        if not key:
            return None
        modelos = _dividir_modelos(
            os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile"),
            os.getenv("GROQ_FALLBACK_MODELS", ""),
            ["llama-3.1-8b-instant", "qwen/qwen3-32b"],
        )
        return {
            "provedor": "groq",
            "modelos": modelos,
            "api_key": key,
            "endpoint": "https://api.groq.com/openai/v1/chat/completions",
            "tipo": "openai_compativel",
        }

    if provedor == "openrouter":
        key = os.getenv("OPENROUTER_API_KEY", "").strip()
        if not key:
            return None
        modelos = _dividir_modelos(
            os.getenv("OPENROUTER_MODEL", "openrouter/free"),
            os.getenv("OPENROUTER_FALLBACK_MODELS", ""),
            [
                "meta-llama/llama-3.3-70b-instruct:free",
                "google/gemma-3-27b-it:free",
                "mistralai/mistral-small-3.1-24b-instruct:free",
            ],
        )
        return {
            "provedor": "openrouter",
            "modelos": modelos,
            "api_key": key,
            "endpoint": "https://openrouter.ai/api/v1/chat/completions",
            "extra_headers": {
                "HTTP-Referer": os.getenv("OPENROUTER_SITE_URL", "https://doar-e-guardar.app"),
                "X-Title": os.getenv("OPENROUTER_APP_NAME", "Doar e Guardar - Dora 2.0"),
            },
            "tipo": "openai_compativel",
        }

    if provedor == "cerebras":
        key = os.getenv("CEREBRAS_API_KEY", "").strip()
        if not key:
            return None
        modelos = _dividir_modelos(
            os.getenv("CEREBRAS_MODEL", "llama-3.3-70b"),
            os.getenv("CEREBRAS_FALLBACK_MODELS", ""),
            ["llama3.1-8b"],
        )
        return {
            "provedor": "cerebras",
            "modelos": modelos,
            "api_key": key,
            "endpoint": "https://api.cerebras.ai/v1/chat/completions",
            "tipo": "openai_compativel",
        }

    if provedor == "mistral":
        key = os.getenv("MISTRAL_API_KEY", "").strip()
        if not key:
            return None
        modelos = _dividir_modelos(
            os.getenv("MISTRAL_MODEL", "mistral-small-latest"),
            os.getenv("MISTRAL_FALLBACK_MODELS", ""),
            ["open-mistral-nemo"],
        )
        return {
            "provedor": "mistral",
            "modelos": modelos,
            "api_key": key,
            "endpoint": "https://api.mistral.ai/v1/chat/completions",
            "tipo": "openai_compativel",
        }

    if provedor == "sambanova":
        key = os.getenv("SAMBANOVA_API_KEY", "").strip()
        if not key:
            return None
        modelos = _dividir_modelos(
            os.getenv("SAMBANOVA_MODEL", "Meta-Llama-3.3-70B-Instruct"),
            os.getenv("SAMBANOVA_FALLBACK_MODELS", ""),
            ["Meta-Llama-3.1-8B-Instruct"],
        )
        return {
            "provedor": "sambanova",
            "modelos": modelos,
            "api_key": key,
            "endpoint": "https://api.sambanova.ai/v1/chat/completions",
            "tipo": "openai_compativel",
        }

    if provedor == "huggingface":
        key = (os.getenv("HF_TOKEN", "") or os.getenv("HUGGINGFACE_API_KEY", "")).strip()
        if not key:
            return None
        modelos = _dividir_modelos(
            os.getenv("HF_MODEL", "meta-llama/Llama-3.3-70B-Instruct"),
            os.getenv("HF_FALLBACK_MODELS", ""),
            ["Qwen/Qwen2.5-72B-Instruct"],
        )
        return {
            "provedor": "huggingface",
            "modelos": modelos,
            "api_key": key,
            "endpoint": "https://router.huggingface.co/v1/chat/completions",
            "tipo": "openai_compativel",
        }

    if provedor == "cloudflare":
        token = os.getenv("CLOUDFLARE_API_TOKEN", "").strip()
        account_id = os.getenv("CLOUDFLARE_ACCOUNT_ID", "").strip()
        if not token or not account_id:
            return None
        modelos = _dividir_modelos(
            os.getenv("CLOUDFLARE_MODEL", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"),
            os.getenv("CLOUDFLARE_FALLBACK_MODELS", ""),
            ["@cf/meta/llama-3.1-8b-instruct"],
        )
        return {
            "provedor": "cloudflare",
            "modelos": modelos,
            "api_key": token,
            "endpoint": f"https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1/chat/completions",
            "tipo": "openai_compativel",
        }

    if provedor == "custom":
        base_url = os.getenv("DORA_CUSTOM_LLM_URL", "").strip()
        if not base_url:
            return None
        endpoint = (
            base_url
            if base_url.rstrip("/").endswith("/chat/completions")
            else base_url.rstrip("/") + "/chat/completions"
        )
        modelos = _dividir_modelos(
            os.getenv("DORA_CUSTOM_LLM_MODEL", "llama3.2"),
            os.getenv("DORA_CUSTOM_LLM_FALLBACK_MODELS", ""),
            [],
        )
        return {
            "provedor": "custom",
            "modelos": modelos,
            "api_key": os.getenv("DORA_CUSTOM_LLM_API_KEY", "").strip() or "custom-local",
            "endpoint": endpoint,
            "tipo": "openai_compativel",
        }

    if provedor == "openai":
        key = os.getenv("OPENAI_API_KEY", "").strip()
        if not key:
            return None
        modelos = _dividir_modelos(
            os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
            os.getenv("OPENAI_FALLBACK_MODELS", ""),
            [],
        )
        return {
            "provedor": "openai",
            "modelos": modelos,
            "api_key": key,
            "endpoint": "https://api.openai.com/v1/chat/completions",
            "tipo": "openai_compativel",
        }

    if provedor == "bedrock":
        bedrock_model = os.getenv("DORA_BEDROCK_MODEL_ID", "").strip()
        if not bedrock_model:
            return None
        return {
            "provedor": "bedrock",
            "modelos": [bedrock_model],
            "api_key": "",
            "tipo": "bedrock",
        }

    return None


def listar_candidatos_ia() -> List[Dict[str, Any]]:
    """Retorna a fila ordenada de candidatos (provedor, modelo) configurados para failover."""
    preferido = os.getenv("DORA_AI_PROVIDER", "auto").strip().lower()
    if preferido in ("local", "ml_local", "offline"):
        return []

    estrito = os.getenv("DORA_AI_STRICT_PROVIDER", "false").strip().lower() == "true"
    ordem_csv = os.getenv("DORA_AI_FALLBACK_ORDER", "").strip()
    ordem = (
        [p.strip().lower() for p in ordem_csv.split(",") if p.strip()]
        if ordem_csv
        else list(ORDEM_FALLBACK_PADRAO)
    )
    for p in ORDEM_FALLBACK_PADRAO:
        if p not in ordem:
            ordem.append(p)

    if preferido != "auto" and preferido in ordem:
        ordem = [preferido] if estrito else [preferido] + [p for p in ordem if p != preferido]
    elif preferido != "auto" and preferido not in ordem:
        cfg_extra = _modelos_por_provedor(preferido)
        if cfg_extra is None and estrito:
            return []

    candidatos: List[Dict[str, Any]] = []
    for nome_prov in ordem:
        cfg = _modelos_por_provedor(nome_prov)
        if not cfg:
            continue
        for modelo in cfg["modelos"]:
            candidatos.append(
                {
                    "provedor": cfg["provedor"],
                    "modelo": modelo,
                    "tipo": cfg["tipo"],
                    "api_key": cfg.get("api_key", ""),
                    "endpoint": cfg.get("endpoint", ""),
                    "extra_headers": cfg.get("extra_headers") or {},
                }
            )
    return candidatos


def listar_provedores_configurados() -> List[Dict[str, Any]]:
    """Resumo seguro (sem chaves) dos provedores e modelos gratuitos ativos no ambiente."""
    agrupado: Dict[str, List[str]] = {}
    for cand in listar_candidatos_ia():
        agrupado.setdefault(cand["provedor"], []).append(cand["modelo"])
    return [{"provedor": p, "modelos": ms} for p, ms in agrupado.items()]


def resolver_provedor_ia() -> Tuple[str, str]:
    """Determina o provedor e modelo primários com base nas variáveis de ambiente."""
    candidatos = listar_candidatos_ia()
    if candidatos:
        return (candidatos[0]["provedor"], candidatos[0]["modelo"])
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
    temperatura: float = 0.45,
) -> Tuple[Optional[str], List[Dict[str, str]], int]:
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
            "temperature": temperatura,
            "maxOutputTokens": 1100,
        },
    }
    if usar_google_search:
        payload["tools"] = [{"google_search": {}}]

    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": api_key,
    }
    status, dados = _http_post_json(url, headers=headers, payload=payload, timeout_s=timeout_s)

    # Alguns modelos gratuitos (ex: flash-lite) ou versões podem recusar tool google_search -> tenta sem tool
    if status in (400, 403, 404) and usar_google_search:
        payload_sem_tools = {k: v for k, v in payload.items() if k != "tools"}
        status, dados = _http_post_json(
            url, headers=headers, payload=payload_sem_tools, timeout_s=timeout_s
        )

    if status != 200 or not isinstance(dados, dict):
        return None, [], status

    candidatos = dados.get("candidates") or []
    if not candidatos:
        return None, [], status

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

    return texto_final, links_grounding, status


def _chamar_openai_compativel(
    endpoint: str,
    modelo: str,
    api_key: str,
    system_prompt: str,
    historico: List[Dict[str, str]],
    mensagem_com_contexto: str,
    timeout_s: float,
    extra_headers: Optional[Dict[str, str]] = None,
    temperatura: float = 0.45,
) -> Tuple[Optional[str], int]:
    messages: List[Dict[str, str]] = [{"role": "system", "content": system_prompt}]
    messages.extend(historico)
    messages.append({"role": "user", "content": mensagem_com_contexto})

    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
        **(extra_headers or {}),
    }

    status, dados = _http_post_json(
        endpoint,
        headers=headers,
        payload={
            "model": modelo,
            "messages": messages,
            "temperature": temperatura,
            "max_tokens": 1100,
        },
        timeout_s=timeout_s,
    )
    if status != 200 or not isinstance(dados, dict):
        return None, status
    choices = dados.get("choices") or []
    if not choices:
        return None, status
    msg = (choices[0] or {}).get("message") or {}
    texto = str(msg.get("content") or "").strip()
    return (texto or None), status


def _chamar_bedrock(
    modelo: str,
    system_prompt: str,
    historico: List[Dict[str, str]],
    mensagem_com_contexto: str,
    temperatura: float = 0.45,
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
        inferenceConfig={"temperature": temperatura, "maxTokens": 1100},
    )
    partes = (((resp.get("output") or {}).get("message") or {}).get("content")) or []
    textos = [str(p.get("text", "")).strip() for p in partes if isinstance(p, dict) and p.get("text")]
    return "\n".join(t for t in textos if t).strip() or None


def _executar_cascata_llm(
    system_prompt: str,
    mensagem_usuario_ou_prompt: str,
    historico: Optional[List[Dict[str, Any]]] = None,
    usar_google_search: bool = False,
    permitir_rede: Optional[bool] = None,
    temperatura: float = 0.45,
) -> Dict[str, Any]:
    candidatos = listar_candidatos_ia()
    if not candidatos:
        return {
            "texto": None,
            "provedor": "ml_local",
            "modelo": "dora-ml-v2",
            "links_grounding": [],
            "tentativas_ia": [],
            "erro": None,
        }

    if permitir_rede is False:
        return {
            "texto": None,
            "provedor": "ml_local",
            "modelo": "dora-ml-v2",
            "links_grounding": [],
            "tentativas_ia": [],
            "erro": None,
        }

    if permitir_rede is None and os.getenv("PYTEST_CURRENT_TEST") and os.getenv("USE_REAL_LLM_IN_TESTS") != "true":
        return {
            "texto": None,
            "provedor": "ml_local",
            "modelo": "dora-ml-v2",
            "links_grounding": [],
            "tentativas_ia": [],
            "erro": None,
        }

    try:
        orcamento_s = float(os.getenv("DORA_LLM_TIMEOUT_SEGUNDOS", "14.0"))
    except ValueError:
        orcamento_s = 14.0

    inicio = time.monotonic()
    turnos = _normalizar_historico_turnos(historico)
    tentativas_ia: List[Dict[str, Any]] = []
    ultimo_erro: Optional[str] = None

    for cand in candidatos:
        decorrido = time.monotonic() - inicio
        restante = orcamento_s - decorrido
        if restante <= 0.8:
            break
        timeout_tentativa = min(8.0, max(2.5, restante))
        prov = cand["provedor"]
        mod = cand["modelo"]
        tipo = cand["tipo"]

        try:
            if tipo == "gemini":
                texto, links, status = _chamar_gemini(
                    modelo=mod,
                    api_key=cand["api_key"],
                    system_prompt=system_prompt,
                    historico=turnos,
                    mensagem_com_contexto=mensagem_usuario_ou_prompt,
                    timeout_s=timeout_tentativa,
                    usar_google_search=usar_google_search,
                    temperatura=temperatura,
                )
                if texto:
                    tentativas_ia.append({"provedor": prov, "modelo": mod, "status": "ok"})
                    return {
                        "texto": texto,
                        "provedor": prov,
                        "modelo": mod,
                        "links_grounding": links,
                        "tentativas_ia": tentativas_ia,
                        "erro": None,
                    }
                tentativas_ia.append({"provedor": prov, "modelo": mod, "status": f"http_{status}"})
                ultimo_erro = f"{prov}/{mod} retornou status {status}"

            elif tipo == "openai_compativel":
                texto, status = _chamar_openai_compativel(
                    endpoint=cand["endpoint"],
                    modelo=mod,
                    api_key=cand["api_key"],
                    system_prompt=system_prompt,
                    historico=turnos,
                    mensagem_com_contexto=mensagem_usuario_ou_prompt,
                    timeout_s=timeout_tentativa,
                    extra_headers=cand.get("extra_headers"),
                    temperatura=temperatura,
                )
                if texto:
                    tentativas_ia.append({"provedor": prov, "modelo": mod, "status": "ok"})
                    return {
                        "texto": texto,
                        "provedor": prov,
                        "modelo": mod,
                        "links_grounding": [],
                        "tentativas_ia": tentativas_ia,
                        "erro": None,
                    }
                tentativas_ia.append({"provedor": prov, "modelo": mod, "status": f"http_{status}"})
                ultimo_erro = f"{prov}/{mod} retornou status {status}"

            elif tipo == "bedrock":
                texto = _chamar_bedrock(
                    modelo=mod,
                    system_prompt=system_prompt,
                    historico=turnos,
                    mensagem_com_contexto=mensagem_usuario_ou_prompt,
                    temperatura=temperatura,
                )
                if texto:
                    tentativas_ia.append({"provedor": prov, "modelo": mod, "status": "ok"})
                    return {
                        "texto": texto,
                        "provedor": prov,
                        "modelo": mod,
                        "links_grounding": [],
                        "tentativas_ia": tentativas_ia,
                        "erro": None,
                    }
                tentativas_ia.append({"provedor": prov, "modelo": mod, "status": "sem_texto"})
        except Exception as erro:
            tentativas_ia.append({"provedor": prov, "modelo": mod, "status": "erro"})
            ultimo_erro = f"{prov}/{mod}: {str(erro)[:120]}"

    return {
        "texto": None,
        "provedor": "ml_local",
        "modelo": "dora-ml-v2",
        "links_grounding": [],
        "tentativas_ia": tentativas_ia,
        "erro": ultimo_erro or "Nenhum provedor LLM respondeu; fallback local acionado.",
    }


def gerar_resposta_llm(
    system_prompt: str,
    mensagem_usuario: str,
    contexto_rag: str,
    historico: Optional[List[Dict[str, Any]]] = None,
    usar_google_search: bool = False,
    permitir_rede: Optional[bool] = None,
) -> Dict[str, Any]:
    """
    Executa a chamada com failover em cascata aos LLMs configurados com RAG e histórico de conversa.
    Retorna texto=None quando estiver em modo local ou em caso de indisponibilidade.
    """
    mensagem_com_contexto = (
        f"CONTEXTO ATUAL DO SISTEMA (DADOS REAIS DO ESTOQUE, ML E WEB):\n{contexto_rag}\n\n"
        f"PERGUNTA DA PESSOA USUÁRIA:\n{mensagem_usuario}"
    )
    return _executar_cascata_llm(
        system_prompt=system_prompt,
        mensagem_usuario_ou_prompt=mensagem_com_contexto,
        historico=historico,
        usar_google_search=usar_google_search,
        permitir_rede=permitir_rede,
        temperatura=0.45,
    )


def _extrair_json_texto(texto: str) -> Optional[Dict[str, Any]]:
    if not texto:
        return None
    limpo = texto.strip()
    limpo = re.sub(r"^```(?:json)?\s*", "", limpo, flags=re.IGNORECASE)
    limpo = re.sub(r"\s*```$", "", limpo)
    try:
        obj = json.loads(limpo)
        return obj if isinstance(obj, dict) else None
    except Exception:
        m = re.search(r"\{.*\}", limpo, flags=re.DOTALL)
        if m:
            try:
                obj = json.loads(m.group(0))
                return obj if isinstance(obj, dict) else None
            except Exception:
                return None
    return None


def gerar_json_estruturado_llm(
    system_prompt: str,
    prompt_usuario: str,
    usar_google_search: bool = False,
    permitir_rede: Optional[bool] = None,
) -> Dict[str, Any]:
    """
    Solicita saída JSON estruturada usando a cascata multi-IA (para geração de receitas
    baseadas nos lotes reais do estoque quando sites externos bloqueiam scraping).
    """
    res = _executar_cascata_llm(
        system_prompt=system_prompt,
        mensagem_usuario_ou_prompt=prompt_usuario,
        historico=None,
        usar_google_search=usar_google_search,
        permitir_rede=permitir_rede,
        temperatura=0.3,
    )
    dados = _extrair_json_texto(res.get("texto") or "") if res.get("texto") else None
    return {
        "dados": dados,
        "provedor": res.get("provedor", "ml_local"),
        "modelo": res.get("modelo", "dora-ml-v2"),
        "links_grounding": res.get("links_grounding") or [],
        "tentativas_ia": res.get("tentativas_ia") or [],
        "erro": res.get("erro"),
    }
