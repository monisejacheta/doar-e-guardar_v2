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
