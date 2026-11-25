# backend-serverless/tests/test_dora_ia.py
import json
from datetime import date, timedelta
from unittest.mock import MagicMock

from src.handlers.dora_handler import lambda_handler as dora_lambda_handler
from src.services.dora_ia import (
    conversar_com_dora_ia,
    funcaoSugerirReceitasAntidesperdicioDora,
)
from src.services.dora_llm import gerar_resposta_llm, resolver_provedor_ia
from src.services.dora_ml import (
    ClassificadorIntencaoDoraML,
    eh_item_alimenticio,
    executar_predicao_consumo_ml,
    ranquear_receitas_ml,
)
from src.services.dora_receitas_web import (
    CATALOGO_FALLBACK_VERIFICADO,
    extrair_receita_jsonld_html,
    limpar_cache_receitas_web,
)


def _data_daqui_dias(dias: int) -> str:
    return (date.today() + timedelta(days=dias)).isoformat()


def _lotes_exemplo():
    return [
        {
            "id_lote_produto": "lote-leite-1",
            "nome_produto": "Leite Integral UHT Piracanjuba",
            "categoria": "Laticínios",
            "numero_codigo_lote": "LT-01",
            "quantidade_atual_pacote": 24,
            "estoque_minimo_pacote": 8,
            "data_validade_lote": _data_daqui_dias(4),
            "local_descricao": "Geladeira 1 - Prateleira Central",
        },
        {
            "id_lote_produto": "lote-arroz-1",
            "nome_produto": "Arroz Tipo 1 Camil",
            "categoria": "Grãos e Cereais",
            "numero_codigo_lote": "LT-02",
            "quantidade_atual_pacote": 18,
            "estoque_minimo_pacote": 10,
            "data_validade_lote": _data_daqui_dias(45),
            "local_descricao": "Armário A - Prateleira 1",
        },
        {
            "id_lote_produto": "lote-feijao-1",
            "nome_produto": "Feijão Carioca Kicaldo",
            "categoria": "Grãos e Cereais",
            "numero_codigo_lote": "LT-03",
            "quantidade_atual_pacote": 6,
            "estoque_minimo_pacote": 10,
            "data_validade_lote": _data_daqui_dias(60),
            "local_descricao": "Armário A - Prateleira 2",
        },
        {
            "id_lote_produto": "lote-sabonete-1",
            "nome_produto": "Sabonete Líquido Neutro",
            "categoria": "Higiene e Limpeza",
            "numero_codigo_lote": "LT-04",
            "quantidade_atual_pacote": 12,
            "estoque_minimo_pacote": 5,
            "data_validade_lote": _data_daqui_dias(2),
            "local_descricao": "Armário B - Prateleira 3",
        },
    ]


def test_classificador_ml_intencoes_e_entidades():
    clf = ClassificadorIntencaoDoraML()
    lotes = _lotes_exemplo()

    res_rec = clf.classificar("Quero uma receita doce aproveitando o leite", lotes=lotes)
    assert res_rec["intencao"] == "receitas"
    assert res_rec["intencao_legada"] == "receitas"
    assert res_rec["entidades"]["tipo_refeicao"] == "doce"
    assert any("Leite" in p for p in res_rec["entidades"]["produtos_mencionados"])

    res_prod = clf.classificar("Quantos pacotes de arros temos na despensa?", lotes=lotes)
    assert res_prod["intencao"] == "consulta_produto"
    assert any("Arroz" in p for p in res_prod["entidades"]["produtos_mencionados"])

    res_app = clf.classificar("Como faço para registrar uma perda ou descarte?", lotes=lotes)
    assert res_app["intencao"] == "funcionalidades_app"
    assert res_app["entidades"]["topico_app"] == "perda"

    res_resumo = clf.classificar("Como está o nosso estoque hoje no geral?", lotes=lotes)
    assert res_resumo["intencao"] == "resumo_estoque"


def test_predicao_ml_holt_ols_zscore_e_risco_logistico():
    lotes = _lotes_exemplo()
    hoje = date.today()
    movimentacoes = [
        {
            "nome_produto": "Leite Integral UHT Piracanjuba",
            "tipo_operacao": "saída",
            "quantidade_movimentada_pacote": 2,
            "data_hora_movimentacao": (hoje - timedelta(days=5)).isoformat(),
        },
        {
            "nome_produto": "Leite Integral UHT Piracanjuba",
            "tipo_operacao": "saída",
            "quantidade_movimentada_pacote": 2,
            "data_hora_movimentacao": (hoje - timedelta(days=4)).isoformat(),
        },
        {
            "nome_produto": "Leite Integral UHT Piracanjuba",
            "tipo_operacao": "saída",
            "quantidade_movimentada_pacote": 3,
            "data_hora_movimentacao": (hoje - timedelta(days=3)).isoformat(),
        },
        {
            "nome_produto": "Leite Integral UHT Piracanjuba",
            "tipo_operacao": "saída",
            "quantidade_movimentada_pacote": 8,
            "data_hora_movimentacao": (hoje - timedelta(days=1)).isoformat(),
        },
        # Transferência interna não deve ser contabilizada como consumo
        {
            "nome_produto": "Arroz Tipo 1 Camil",
            "tipo_operacao": "movimentação interna",
            "quantidade_movimentada_pacote": 15,
            "data_hora_movimentacao": hoje.isoformat(),
        },
    ]

    analise = executar_predicao_consumo_ml(lotes, movimentacoes)
    predicoes = analise["predicoes"]
    resumo = analise["resumo_ml"]

    assert resumo["total_produtos_analisados"] == 4
    leite = next(p for p in predicoes if "Leite" in p["nome_produto"])
    assert leite["tendencia"] == "crescente"
    assert leite["inclinacao_ols"] > 0
    assert leite["anomalia_consumo"] is True
    assert leite["z_score"] >= 1.5
    assert leite["probabilidade_desperdicio"] >= 50
    assert leite["risco_vencer_antes_de_acabar"] is True

    feijao = next(p for p in predicoes if "Feijão" in p["nome_produto"])
    assert feijao["precisa_reposicao_breve"] is True


def test_filtro_higiene_e_ranking_anti_repeticao():
    lotes = _lotes_exemplo()
    assert eh_item_alimenticio(lotes[0]) is True
    assert eh_item_alimenticio(lotes[3]) is False

    # Mesmo com Sabonete vencendo em 2 dias, receitas nunca podem incluí-lo
    ranqueadas_1 = ranquear_receitas_ml(
        CATALOGO_FALLBACK_VERIFICADO,
        lotes,
        pergunta_usuario="receita com leite e arroz",
    )
    assert len(ranqueadas_1) >= 2
    assert "Sabonete" not in ranqueadas_1[0]["ingredientes_estoque_texto"]
    top1_id = ranqueadas_1[0]["id"]

    ranqueadas_2 = ranquear_receitas_ml(
        CATALOGO_FALLBACK_VERIFICADO,
        lotes,
        pergunta_usuario="outra receita",
        ultimas_receitas_ids=[top1_id],
    )
    assert ranqueadas_2[0]["id"] != top1_id


def test_extracao_jsonld_e_busca_receitas_web_mockada(monkeypatch):
    limpar_cache_receitas_web()
    html_receita = """
    <html><head>
    <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": ["Recipe", "NewsArticle"],
          "name": "Arroz Doce Especial da Fazenda",
          "totalTime": "PT40M",
          "recipeYield": "12 porções",
          "recipeIngredient": [
            "2 xícaras de arroz branco",
            "1 litro de leite integral",
            "1 xícara de açúcar",
            "Canela em pó a gosto"
          ],
          "recipeInstructions": [
            {"@type": "HowToStep", "text": "Cozinhe o arroz na água até amaciar."},
            {"@type": "HowToSection", "itemListElement": [
              {"@type": "HowToStep", "text": "Adicione o leite integral e mexa até engrossar."}
            ]}
          ]
        }
      ]
    }
    </script>
    </head><body></body></html>
    """
    extraida = extrair_receita_jsonld_html(
        html_receita,
        "https://www.receiteria.com.br/receita/arroz-doce-especial/",
    )
    assert extraida is not None
    assert extraida["titulo"] == "Arroz Doce Especial da Fazenda"
    assert extraida["tempo_preparo"] == "40 min"
    assert extraida["origem_busca"] == "web_tempo_real"
    assert "Receiteria" in extraida["fonte_nome"]

    html_busca = (
        '<a href="https://www.receiteria.com.br/receita/arroz-doce-especial/">Arroz Doce</a>'
    )

    def fake_get(url, headers=None, timeout=None):
        resp = MagicMock()
        resp.status_code = 200
        if "receiteria.com.br/?s=" in url:
            resp.text = html_busca
        elif "receiteria.com.br/receita/arroz-doce-especial" in url:
            resp.text = html_receita
        else:
            resp.status_code = 404
            resp.text = ""
        return resp

    monkeypatch.setattr("src.services.dora_receitas_web.requests.get", fake_get)

    res = funcaoSugerirReceitasAntidesperdicioDora(
        _lotes_exemplo(),
        ingrediente_solicitado="leite",
        permitir_busca_web=True,
    )
    assert res["sucesso"] is True
    assert res["receita"]["origem_busca"] == "web_tempo_real"
    assert res["receita"]["titulo"] == "Arroz Doce Especial da Fazenda"
    assert "receiteria.com.br" in res["receita"]["fonte_url"]
    assert len(res["receita"]["ingredientes_estoque"]) >= 1


def test_cliente_llm_selecao_provedor_e_fallback(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("DORA_BEDROCK_MODEL_ID", raising=False)
    monkeypatch.setenv("DORA_AI_PROVIDER", "auto")

    assert resolver_provedor_ia()[0] == "ml_local"

    monkeypatch.setenv("GEMINI_API_KEY", "chave-teste-gemini")
    assert resolver_provedor_ia() == ("gemini", "gemini-2.5-flash")

    def fake_post(url, headers=None, json=None, timeout=None):
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {
            "candidates": [
                {
                    "content": {"parts": [{"text": "Temos 24 pacotes de Leite na Geladeira 1!"}]},
                    "groundingMetadata": {
                        "groundingChunks": [
                            {"web": {"uri": "https://www.receiteria.com.br/receita/teste/", "title": "Receiteria"}}
                        ]
                    },
                }
            ]
        }
        return resp

    monkeypatch.setattr("src.services.dora_llm.requests.post", fake_post)
    res_ok = gerar_resposta_llm(
        system_prompt="Você é a Dora",
        mensagem_usuario="Quanto leite temos?",
        contexto_rag="Leite: 24 pcts",
        permitir_rede=True,
    )
    assert res_ok["provedor"] == "gemini"
    assert "24 pacotes de Leite" in res_ok["texto"]
    assert len(res_ok["links_grounding"]) == 1

    # Fallback limpo quando ocorre exceção de rede
    def fake_post_erro(*args, **kwargs):
        raise RuntimeError("Timeout simulado")

    monkeypatch.setattr("src.services.dora_llm.requests.post", fake_post_erro)
    res_erro = gerar_resposta_llm(
        system_prompt="Você é a Dora",
        mensagem_usuario="Olá",
        contexto_rag="",
        permitir_rede=True,
    )
    assert res_erro["texto"] is None
    assert res_erro["provedor"] == "ml_local"


def test_handler_dora_ping_e_conversa_completa(monkeypatch):
    # Ping usado pela tela Diagnóstico AWS
    resp_ping = dora_lambda_handler(
        {"httpMethod": "POST", "body": json.dumps({"modulo": "dora", "acao": "ping"})},
        None,
    )
    assert resp_ping["statusCode"] == 200
    body_ping = json.loads(resp_ping["body"])
    assert body_ping["sucesso"] is True
    assert body_ping["versao_dora"] == "2.0"

    # Conversa sobre funcionalidades do app (regra PERDA)
    resp_app = dora_lambda_handler(
        {
            "httpMethod": "POST",
            "body": json.dumps(
                {
                    "modulo": "dora",
                    "mensagem": "Como faço para descartar um item que venceu?",
                    "lotes_estoque": _lotes_exemplo(),
                }
            ),
        },
        None,
    )
    body_app = json.loads(resp_app["body"])
    assert body_app["sucesso"] is True
    assert "PERDA" in body_app["mensagem"]
    assert body_app["atalho"]["rota"] == "/stock-remove"

    # Conversa multi-turno com LLM Gemini mockado
    monkeypatch.setenv("GEMINI_API_KEY", "chave-teste")
    monkeypatch.setenv("USE_REAL_LLM_IN_TESTS", "true")

    def fake_gemini_post(url, headers=None, json=None, timeout=None):
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {
                                "text": (
                                    "# Estoque Geral\n"
                                    "Temos **24 pacotes** de Leite Integral na Geladeira 1 e **18 pacotes** de Arroz no Armário A."
                                )
                            }
                        ]
                    }
                }
            ]
        }
        return resp

    monkeypatch.setattr("src.services.dora_llm.requests.post", fake_gemini_post)

    res_chat = conversar_com_dora_ia(
        mensagem="E sobre o arroz, quanto temos?",
        lotes_estoque=_lotes_exemplo(),
        historico=[
            {"autor": "usuario", "texto": "Oi Dora, como está o estoque?"},
            {"autor": "dora", "texto": "Temos 60 pacotes ativos no total."},
        ],
        permitir_busca_web=False,
        permitir_llm_rede=True,
    )
    assert res_chat["sucesso"] is True
    assert res_chat["provedor_ia"] == "gemini"
    assert "24 pacotes" in res_chat["mensagem"]
    assert len(res_chat["algoritmos_ml"]) >= 3


def test_fallback_stdlib_urllib_sem_requests(monkeypatch):
    """Garante funcionamento completo no AWS Lambda usando apenas Python stdlib (sem requests)."""
    import io
    import gzip
    from src.services import dora_llm, dora_receitas_web

    monkeypatch.setattr(dora_llm, "requests", None)
    monkeypatch.setattr(dora_receitas_web, "requests", None)
    monkeypatch.setenv("GEMINI_API_KEY", "chave-teste-urllib")

    class _FakeUrllibResp:
        def __init__(self, payload_bytes: bytes, status: int = 200, encoding: str = ""):
            self._buf = io.BytesIO(payload_bytes)
            self.status = status
            self.headers = {"Content-Encoding": encoding} if encoding else {}

        def read(self):
            return self._buf.read()

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

    def fake_urlopen_llm(req, timeout=None):
        body = json.dumps(
            {
                "candidates": [
                    {"content": {"parts": [{"text": "Resposta Gemini via urllib stdlib!"}]}}
                ]
            }
        ).encode("utf-8")
        return _FakeUrllibResp(body)

    monkeypatch.setattr("src.services.dora_llm.urllib.request.urlopen", fake_urlopen_llm)
    res_llm = gerar_resposta_llm(
        system_prompt="Dora",
        mensagem_usuario="Olá",
        contexto_rag="Estoque ok",
        permitir_rede=True,
    )
    assert res_llm["provedor"] == "gemini"
    assert "urllib stdlib" in res_llm["texto"]

    html_comprimido = gzip.compress("<html><body><h1>Receita Gzip</h1></body></html>".encode("utf-8"))

    def fake_urlopen_web(req, timeout=None):
        return _FakeUrllibResp(html_comprimido, status=200, encoding="gzip")

    monkeypatch.setattr("src.services.dora_receitas_web.urllib.request.urlopen", fake_urlopen_web)
    html_obtido = dora_receitas_web._requisitar_html("https://www.receiteria.com.br/teste")
    assert html_obtido is not None
    assert "Receita Gzip" in html_obtido


def test_sinonimos_culinarios_e_busca_wp_rest_sem_cache_de_falha(monkeypatch):
    from src.services import dora_ml, dora_receitas_web

    # 1. Sinônimos culinários brasileiros + proteção contra falsos positivos
    lote_espaguete = {"nome_produto": "Espaguete N8 Renata", "categoria": "Massas"}
    lote_extrato = {"nome_produto": "Extrato de Tomate Elefante", "categoria": "Enlatados"}
    lote_flocao = {"nome_produto": "Flocão de Milho Sinhá", "categoria": "Grãos e Cereais"}
    lote_condensado = {"nome_produto": "Leite Condensado Moça", "categoria": "Laticínios"}
    lote_mandioca = {"nome_produto": "Farinha de Mandioca", "categoria": "Grãos e Cereais"}

    assert dora_ml._lote_casa_ingrediente(lote_espaguete, "500g de macarrão") is True
    assert dora_ml._lote_casa_ingrediente(lote_extrato, "1 xícara de molho de tomate") is True
    assert dora_ml._lote_casa_ingrediente(lote_flocao, "2 xícaras de fubá ou cuscuz") is True
    assert dora_ml._lote_casa_ingrediente(lote_condensado, "1 xícara de leite integral") is False
    assert dora_ml._lote_casa_ingrediente(lote_mandioca, "2 xícaras de farinha de trigo") is False

    # 2. Falha temporária de rede NÃO deve ficar presa em cache por 15 min
    limpar_cache_receitas_web()
    estado = {"tentativa": 0}
    html_receita_web = """
    <html><head><script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "Recipe",
      "name": "Macarronada Caseira com Extrato de Tomate",
      "prepTime": "PT25M",
      "recipeYield": "6 porções",
      "recipeIngredient": [
        "500g de macarrão",
        "1 lata de molho de tomate",
        "2 dentes de alho",
        "Sal a gosto"
      ],
      "recipeInstructions": [
        {"@type": "HowToStep", "text": "Cozinhe o macarrão e envolva no molho temperado."}
      ]
    }
    </script></head></html>
    """

    def fake_get_falha_depois_sucesso(url, headers=None, timeout=None):
        resp = MagicMock()
        if estado["tentativa"] == 0:
            resp.status_code = 503
            resp.text = ""
            return resp
        if "receiteria.com.br/wp-json/wp/v2/search" in url:
            resp.status_code = 200
            resp.text = json.dumps(
                [{"url": "https://www.receiteria.com.br/receita/macarronada-extrato/"}]
            )
            return resp
        if "receiteria.com.br/receita/macarronada-extrato" in url:
            resp.status_code = 200
            resp.text = html_receita_web
            return resp
        resp.status_code = 404
        resp.text = ""
        return resp

    monkeypatch.setattr("src.services.dora_receitas_web.requests.get", fake_get_falha_depois_sucesso)

    lotes_massa = [
        {
            "id_lote_produto": "lm-1",
            "nome_produto": "Espaguete N8 Renata",
            "categoria": "Massas",
            "quantidade_atual_pacote": 10,
            "data_validade_lote": _data_daqui_dias(5),
            "local_descricao": "Armário A - Prateleira 1",
        },
        {
            "id_lote_produto": "lm-2",
            "nome_produto": "Extrato de Tomate Elefante",
            "categoria": "Enlatados",
            "quantidade_atual_pacote": 8,
            "data_validade_lote": _data_daqui_dias(10),
            "local_descricao": "Armário B - Prateleira 1",
        },
    ]

    vazia = dora_receitas_web.buscar_receitas_na_internet(["macarrao com molho de tomate"], permitir_rede=True)
    assert vazia == []
    assert dora_receitas_web._CACHE_BUSCA_WEB == {}

    estado["tentativa"] = 1
    res = conversar_com_dora_ia(
        mensagem="Me sugere uma receita com o que temos no estoque",
        lotes_estoque=lotes_massa,
        permitir_busca_web=True,
        permitir_llm_rede=False,
    )
    assert res["sucesso"] is True
    assert res["receita"]["origem_busca"] == "web_tempo_real"
    assert res["receita"]["titulo"] == "Macarronada Caseira com Extrato de Tomate"
    assert "Espaguete N8 Renata" in res["receita"]["ingredientes_estoque_texto"]


def test_estagio2_receita_ia_baseada_no_estoque_quando_web_falha(monkeypatch):
    for var in ("GEMINI_API_KEY", "OPENROUTER_API_KEY", "CEREBRAS_API_KEY", "MISTRAL_API_KEY"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("DORA_AI_PROVIDER", "auto")
    monkeypatch.setenv("GROQ_API_KEY", "chave-groq-teste")

    def fake_groq_receita(url, headers=None, json=None, timeout=None):
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {
            "choices": [
                {
                    "message": {
                        "content": (
                            '{"titulo": "Cuscuz Nordestino Cremoso com Leite",'
                            '"rendimento": "15 porções",'
                            '"tempo_preparo": "20 min",'
                            '"ingredientes_usados_do_estoque": ["Flocão de Milho Sinhá", "Leite Integral UHT"],'
                            '"ingredientes_complementares": ["Sal a gosto", "Água filtrada"],'
                            '"passos_preparo": ["Hidrate o flocão com água e sal.", "Cozinhe na cuscuzeira por 15 minutos e sirva com leite morno."],'
                            '"dica_dora": "Aproveita o flocão e o leite disponíveis na despensa."}'
                        )
                    }
                }
            ]
        }
        return resp

    monkeypatch.setattr("src.services.dora_llm.requests.post", fake_groq_receita)

    lotes_incomuns = [
        {
            "id_lote_produto": "li-1",
            "nome_produto": "Flocão de Milho Sinhá",
            "categoria": "Grãos e Cereais",
            "quantidade_atual_pacote": 12,
            "data_validade_lote": _data_daqui_dias(3),
            "local_descricao": "Armário A - Prateleira 2",
        },
        {
            "id_lote_produto": "li-2",
            "nome_produto": "Leite Integral UHT",
            "categoria": "Laticínios",
            "quantidade_atual_pacote": 10,
            "data_validade_lote": _data_daqui_dias(6),
            "local_descricao": "Geladeira 1 - Prateleira Central",
        },
    ]

    res = conversar_com_dora_ia(
        mensagem="Quero uma receita com os produtos do estoque",
        lotes_estoque=lotes_incomuns,
        permitir_busca_web=False,
        permitir_llm_rede=True,
    )
    assert res["sucesso"] is True
    assert res["provedor_ia"] == "groq"
    assert res["receita"]["origem_busca"] == "ia_com_estoque"
    assert res["receita"]["titulo"] == "Cuscuz Nordestino Cremoso com Leite"
    assert "Flocão de Milho Sinhá" in res["receita"]["ingredientes_estoque_texto"]
    assert res["analise_ml"]["origem_receita"] == "ia_com_estoque"


def test_cascata_multi_ia_gratuita_failover(monkeypatch):
    from src.services.dora_llm import listar_provedores_configurados

    monkeypatch.setenv("DORA_AI_PROVIDER", "auto")
    monkeypatch.setenv("GEMINI_API_KEY", "k-gemini")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-2.5-flash")
    monkeypatch.setenv("GEMINI_FALLBACK_MODELS", "gemini-2.5-flash-lite")
    monkeypatch.setenv("GROQ_API_KEY", "k-groq")
    monkeypatch.setenv("OPENROUTER_API_KEY", "k-openrouter")
    monkeypatch.setenv("CEREBRAS_API_KEY", "k-cerebras")
    monkeypatch.setenv("MISTRAL_API_KEY", "k-mistral")
    monkeypatch.setenv("SAMBANOVA_API_KEY", "k-samba")
    monkeypatch.setenv("HF_TOKEN", "k-hf")
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "k-cf")
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", "acc-cf")

    configurados = [p["provedor"] for p in listar_provedores_configurados()]
    assert configurados[:8] == [
        "gemini",
        "groq",
        "openrouter",
        "cerebras",
        "mistral",
        "sambanova",
        "huggingface",
        "cloudflare",
    ]

    chamadas = []

    def fake_post_failover(url, headers=None, json=None, timeout=None):
        resp = MagicMock()
        if "generativelanguage.googleapis.com" in url:
            modelo_req = url.split("/models/")[1].split(":")[0]
            chamadas.append(("gemini", modelo_req))
            resp.status_code = 429 if "lite" not in modelo_req else 503
            return resp
        if "api.groq.com" in url:
            modelo_req = (json or {}).get("model")
            chamadas.append(("groq", modelo_req))
            if modelo_req == "llama-3.3-70b-versatile":
                resp.status_code = 429
                return resp
            resp.status_code = 200
            resp.json.return_value = {
                "choices": [{"message": {"content": "Resposta via Groq fallback gratuito!"}}]
            }
            return resp
        resp.status_code = 500
        return resp

    monkeypatch.setattr("src.services.dora_llm.requests.post", fake_post_failover)

    res = gerar_resposta_llm(
        system_prompt="Você é a Dora",
        mensagem_usuario="Qual o saldo do estoque?",
        contexto_rag="Arroz: 10 pcts",
        permitir_rede=True,
    )
    assert res["provedor"] == "groq"
    assert res["modelo"] == "llama-3.1-8b-instant"
    assert "Groq fallback gratuito" in res["texto"]
    assert ("gemini", "gemini-2.5-flash") in chamadas
    assert ("gemini", "gemini-2.5-flash-lite") in chamadas
    assert ("groq", "llama-3.3-70b-versatile") in chamadas
    assert ("groq", "llama-3.1-8b-instant") in chamadas


def test_prato_solicitado_pao_caseiro_ignora_receitas_aleatorias_do_estoque(monkeypatch):
    from src.services import dora_receitas_web

    limpar_cache_receitas_web()
    lotes_mistos = [
        {
            "id_lote_produto": "l-arroz",
            "nome_produto": "Arroz Branco Tipo 1",
            "categoria": "Grãos e Cereais",
            "quantidade_atual_pacote": 10,
            "data_validade_lote": _data_daqui_dias(30),
            "local_descricao": "Armário A",
        },
        {
            "id_lote_produto": "l-feijao",
            "nome_produto": "Feijão Carioca",
            "categoria": "Grãos e Cereais",
            "quantidade_atual_pacote": 8,
            "data_validade_lote": _data_daqui_dias(25),
            "local_descricao": "Armário A",
        },
        {
            "id_lote_produto": "l-leite",
            "nome_produto": "Leite Integral UHT",
            "categoria": "Laticínios",
            "quantidade_atual_pacote": 6,
            "data_validade_lote": _data_daqui_dias(5),
            "local_descricao": "Geladeira 1",
        },
        {
            "id_lote_produto": "l-farinha-zero",
            "nome_produto": "Farinha de Trigo Dona Benta",
            "categoria": "Farináceos",
            "quantidade_atual_pacote": 0,
            "data_validade_lote": _data_daqui_dias(20),
            "local_descricao": "Armário B",
        },
        {
            "id_lote_produto": "l-oleo-vencido",
            "nome_produto": "Óleo de Soja Liza",
            "categoria": "Óleos",
            "quantidade_atual_pacote": 5,
            "data_validade_lote": _data_daqui_dias(-1),
            "local_descricao": "Armário B",
        },
        {
            "id_lote_produto": "l-sabonete",
            "nome_produto": "Sabonete Líquido",
            "categoria": "Higiene e Limpeza",
            "quantidade_atual_pacote": 4,
            "data_validade_lote": _data_daqui_dias(2),
            "local_descricao": "Armário C",
        },
    ]

    clf = ClassificadorIntencaoDoraML()
    res_clf = clf.classificar("Me sugere uma receita de pão caseiro", lotes=lotes_mistos)
    assert res_clf["intencao"] == "receitas"
    assert res_clf["entidades"]["prato_solicitado"] == "pao caseiro"

    consultas = dora_receitas_web.montar_consultas_receitas(
        lotes_mistos,
        "Me sugere uma receita de pão caseiro",
        res_clf["entidades"],
    )
    assert all("pao caseiro" in c for c in consultas)
    assert not any("arroz" in c or "feijao" in c or "oleo" in c for c in consultas)

    html_pao = """
    <html><head><script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "Recipe",
      "name": "Pão Caseiro Fofinho de Liquidificador",
      "totalTime": "PT60M",
      "recipeYield": "2 pães",
      "recipeIngredient": [
        "1 kg de farinha de trigo",
        "1 xícara de leite morno",
        "1/2 xícara de óleo",
        "10g de fermento biológico"
      ],
      "recipeInstructions": [
        {"@type": "HowToStep", "text": "Misture o leite morno com o fermento e os demais ingredientes."},
        {"@type": "HowToStep", "text": "Deixe crescer e asse até dourar."}
      ]
    }
    </script></head></html>
    """
    urls_consultadas = []

    def fake_get_pao(url, headers=None, timeout=None):
        urls_consultadas.append(url)
        resp = MagicMock()
        if "receiteria.com.br/wp-json/wp/v2/search" in url:
            resp.status_code = 200
            resp.text = json.dumps([{"url": "https://www.receiteria.com.br/receita/pao-caseiro-liq/"}])
            return resp
        if "receiteria.com.br/receita/pao-caseiro-liq" in url:
            resp.status_code = 200
            resp.text = html_pao
            return resp
        resp.status_code = 404
        resp.text = ""
        return resp

    monkeypatch.setattr("src.services.dora_receitas_web.requests.get", fake_get_pao)

    res = conversar_com_dora_ia(
        mensagem="Me sugere uma receita de pão caseiro",
        lotes_estoque=lotes_mistos,
        permitir_busca_web=True,
        permitir_llm_rede=False,
    )
    assert res["sucesso"] is True
    assert any("pao" in u.lower() for u in urls_consultadas)
    assert "Pão Caseiro" in res["receita"]["titulo"]
    assert res["receita"]["origem_busca"] == "web_tempo_real"
    est_txt = res["receita"]["ingredientes_estoque_texto"]
    assert "Leite Integral UHT" in est_txt
    assert "Farinha de Trigo" not in est_txt  # zerada
    assert "Óleo de Soja" not in est_txt  # vencido (-1 dia)
    assert "Sabonete" not in est_txt
    assert "Arroz" not in res["receita"]["titulo"]
    assert "Feijão" not in res["receita"]["titulo"]


def test_prato_solicitado_com_estoque_vazio_ou_so_vencidos_e_zerados(monkeypatch):
    limpar_cache_receitas_web()
    lotes_invalidos = [
        {
            "id_lote_produto": "inv-1",
            "nome_produto": "Leite Integral UHT",
            "categoria": "Laticínios",
            "quantidade_atual_pacote": 0,
            "data_validade_lote": _data_daqui_dias(10),
            "local_descricao": "Geladeira 1",
        },
        {
            "id_lote_produto": "inv-2",
            "nome_produto": "Farinha de Trigo",
            "categoria": "Farináceos",
            "quantidade_atual_pacote": 4,
            "data_validade_lote": _data_daqui_dias(-1),
            "local_descricao": "Armário A",
        },
        {
            "id_lote_produto": "inv-3",
            "nome_produto": "Arroz Tipo 1",
            "categoria": "Grãos e Cereais",
            "quantidade_atual_pacote": 5,
            "data_validade_lote": _data_daqui_dias(5),
            "status_validade_lote": "vencido",
            "local_descricao": "Armário A",
        },
    ]

    # 1. Estoque vazio (0 itens) -> ainda retorna Pão Caseiro offline (nunca "Despensa vazia")
    res_vazio = conversar_com_dora_ia(
        mensagem="Quero fazer pão caseiro",
        lotes_estoque=[],
        permitir_busca_web=False,
        permitir_llm_rede=False,
    )
    assert res_vazio["sucesso"] is True
    assert res_vazio.get("receita") is not None
    assert "Pão Caseiro" in res_vazio["receita"]["titulo"]
    assert res_vazio["receita"]["ingredientes_estoque"] == []
    assert "Despensa sem ingredientes" not in res_vazio["mensagem"]

    # 2. Somente zerados/vencidos + prato fora do catálogo ("lasanha de frango") offline
    res_lasanha = conversar_com_dora_ia(
        mensagem="Me sugere uma receita de lasanha de frango",
        lotes_estoque=lotes_invalidos,
        permitir_busca_web=False,
        permitir_llm_rede=False,
    )
    assert res_lasanha["sucesso"] is True
    assert res_lasanha.get("receita") is not None
    assert "Lasanha de Frango" in res_lasanha["receita"]["titulo"]
    assert res_lasanha["receita"]["ingredientes_estoque"] == []

    # 3. Estágio 2 Multi-IA com 0 lotes válidos -> retorna receita da IA mesmo sem lotes casados
    for var in ("GEMINI_API_KEY", "OPENROUTER_API_KEY", "CEREBRAS_API_KEY", "MISTRAL_API_KEY"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("DORA_AI_PROVIDER", "auto")
    monkeypatch.setenv("GROQ_API_KEY", "chave-groq-teste")

    def fake_groq_pao(url, headers=None, json=None, timeout=None):
        resp = MagicMock()
        resp.status_code = 200
        resp.json.return_value = {
            "choices": [
                {
                    "message": {
                        "content": (
                            '{"titulo": "Pão Caseiro Tradicional Macio",'
                            '"rendimento": "2 pães",'
                            '"tempo_preparo": "1h 40 min",'
                            '"ingredientes_usados_do_estoque": [],'
                            '"ingredientes_complementares": ["1 kg de farinha de trigo", "10g fermento biológico seco", "300 ml de leite ou água morna", "2 ovos", "3 colheres de óleo", "1 colher de açúcar", "1 colher rasa de sal"],'
                            '"passos_preparo": ["Misture o fermento no líquido morno.", "Incorpore farinha, sove, deixe crescer e asse a 180°C."],'
                            '"dica_dora": "Receita completa mesmo sem ingredientes disponíveis no estoque atual."}'
                        )
                    }
                }
            ]
        }
        return resp

    monkeypatch.setattr("src.services.dora_llm.requests.post", fake_groq_pao)
    res_ia = conversar_com_dora_ia(
        mensagem="receita de pão caseiro",
        lotes_estoque=lotes_invalidos,
        permitir_busca_web=False,
        permitir_llm_rede=True,
    )
    assert res_ia["sucesso"] is True
    assert res_ia["provedor_ia"] == "groq"
    assert res_ia["receita"]["titulo"] == "Pão Caseiro Tradicional Macio"
    assert res_ia["receita"]["ingredientes_estoque"] == []
    assert "farinha de trigo" in res_ia["receita"]["ingredientes_complementares"].lower()


def test_exclusao_estrita_zerados_e_vencidos_em_receitas_abertas():
    lotes_vencidos_ou_zerados = [
        {
            "id_lote_produto": "vz-1",
            "nome_produto": "Leite Integral UHT",
            "categoria": "Laticínios",
            "quantidade_atual_pacote": 10,
            "data_validade_lote": _data_daqui_dias(-1),  # vencido ontem (antes passava em >= -2)
            "local_descricao": "Geladeira 1",
        },
        {
            "id_lote_produto": "vz-2",
            "nome_produto": "Arroz Tipo 1",
            "categoria": "Grãos e Cereais",
            "quantidade_atual_pacote": 0,  # zerado
            "data_validade_lote": _data_daqui_dias(15),
            "local_descricao": "Armário A",
        },
        {
            "id_lote_produto": "vz-3",
            "nome_produto": "Feijão Carioca",
            "categoria": "Grãos e Cereais",
            "quantidade_atual_pacote": 6,
            "data_validade_lote": _data_daqui_dias(10),
            "status_validade_lote": "vencido",
            "local_descricao": "Armário A",
        },
    ]

    res_sem_aptos = conversar_com_dora_ia(
        mensagem="Me sugere uma receita com o que temos no estoque",
        lotes_estoque=lotes_vencidos_ou_zerados,
        permitir_busca_web=False,
        permitir_llm_rede=False,
    )
    assert res_sem_aptos["sucesso"] is True
    assert res_sem_aptos.get("receita") is None

    lotes_com_um_valido = lotes_vencidos_ou_zerados + [
        {
            "id_lote_produto": "ok-1",
            "nome_produto": "Macarrão Parafuso",
            "categoria": "Massas",
            "quantidade_atual_pacote": 5,
            "data_validade_lote": _data_daqui_dias(12),
            "local_descricao": "Armário A - Prateleira 2",
        }
    ]
    res_com_valido = conversar_com_dora_ia(
        mensagem="Me sugere uma receita com o que temos no estoque",
        lotes_estoque=lotes_com_um_valido,
        permitir_busca_web=False,
        permitir_llm_rede=False,
    )
    assert res_com_valido["sucesso"] is True
    assert res_com_valido["receita"] is not None
    est_txt = res_com_valido["receita"]["ingredientes_estoque_texto"]
    assert "Macarrão Parafuso" in est_txt
    assert "Leite Integral" not in est_txt
    assert "Arroz Tipo 1" not in est_txt
    assert "Feijão Carioca" not in est_txt


def test_classificacao_como_fazer_prato_vs_funcionalidade_app():
    clf = ClassificadorIntencaoDoraML()
    lotes = _lotes_exemplo()

    r1 = clf.classificar("Como fazer pão caseiro?", lotes=lotes)
    assert r1["intencao"] == "receitas"
    assert r1["entidades"]["prato_solicitado"] == "pao caseiro"

    r2 = clf.classificar("pão caseiro", lotes=lotes)
    assert r2["intencao"] == "receitas"
    assert r2["entidades"]["prato_solicitado"] == "pao caseiro"

    r3 = clf.classificar("Como faço para descartar um item que venceu?", lotes=lotes)
    assert r3["intencao"] == "funcionalidades_app"
    assert r3["entidades"]["prato_solicitado"] is None

    r4 = clf.classificar("Como fazer entrada de alimentos?", lotes=lotes)
    assert r4["intencao"] == "funcionalidades_app"
    assert r4["entidades"]["prato_solicitado"] is None
