# backend-serverless/src/services/dora_ia.py
"""
Orquestrador de Inteligência Artificial, Machine Learning e Receitas Reais da Assistente Dora.

Integra:
- Classificação de intenção e extração de entidades via TF-IDF + Multinomial Naive Bayes + Cosseno
- Predição de consumo e risco de desperdício via Holt + Bayesiano + OLS + Z-Score + Logístico
- Busca de receitas reais na internet (JSON-LD) ranqueadas por Content-Based ML + FEFO
- Geração conversacional em linguagem natural com Google Gemini (ou Groq/OpenAI/Bedrock) via RAG
  com fallback local inteligente e completo.
"""

from __future__ import annotations

import urllib.parse
from collections import defaultdict
from typing import Any, Dict, List, Optional, Tuple

from src.services.dora_llm import (
    PROVEDORES_IA_SUPORTADOS,
    gerar_json_estruturado_llm,
    gerar_resposta_llm,
    listar_provedores_configurados,
    resolver_provedor_ia,
)
from src.services.dora_ml import (
    ClassificadorIntencaoDoraML,
    _calcular_aderencia_prato,
    _lote_casa_ingrediente,
    calcular_dias_ate_vencimento,
    eh_item_alimenticio,
    executar_predicao_consumo_ml,
    extrair_prato_solicitado,
    extrair_prato_solicitado_detalhado,
    filtrar_lotes_validos_receita,
    normalizar_texto,
    ranquear_receitas_ml,
)
from src.services.dora_receitas_web import (
    CATALOGO_FALLBACK_VERIFICADO,
    buscar_receitas_na_internet,
    construir_receita_dinamica_estoque,
    construir_receita_prato_solicitado_offline,
    montar_consultas_receitas,
)

_CLASSIFICADOR_DORA = ClassificadorIntencaoDoraML()

CONHECIMENTO_APLICATIVO_DORA: Dict[str, Dict[str, Any]] = {
    "geral": {
        "titulo": "Visão Geral do Aplicativo Doar & Guardar",
        "rota": "/home",
        "icone": "home",
        "resumo": (
            "O Doar & Guardar organiza a despensa e as doações da Casa da Criança com regra FEFO "
            "(First Expire, First Out — o que vence primeiro sai antes)."
        ),
        "passos": [
            "**Início (`/home`):** painel com saldo total, busca avançada, filtros por categoria, ordenação FEFO e alertas de validade.",
            "**Estoque (`/stock`):** central para registrar Entradas, Saídas/Baixas, Movimentações entre prateleiras, Relatórios e Prateleiras.",
            "**Dora (`/dora`):** assistente com IA e Machine Learning para consultar todo o estoque, prever consumo, explicar funções do app e buscar receitas reais.",
            "**Avisos (`/notifications`):** alertas automáticos de vencidos, próximos do vencimento, estoque baixo, movimentações e campanhas.",
            "**Mais (`Menu`):** acesso ao Meu Perfil, Histórico e Conferência (`/audit`), Ajustes (`/settings`) e Status do App (`/diagnostic`).",
        ],
    },
    "entrada": {
        "titulo": "Entrada de Alimentos",
        "rota": "/stock-add",
        "icone": "plus-circle",
        "passos": [
            "Acesse **Estoque → Entrada de Alimentos**.",
            "Leia o código de barras com a câmera (EAN-8, EAN-13 ou GTIN-14) ou digite os números — o app consulta automaticamente o catálogo interno e 3 APIs externas em cascata.",
            "Ajuste a quantidade usando **-1 / +1**, informe o lote, escolha a data de validade e selecione a prateleira (`armário` ou `geladeira`).",
            "**Trava de segurança:** o sistema bloqueia a entrada de produtos já vencidos.",
        ],
    },
    "saida": {
        "titulo": "Saída / Baixa do Estoque",
        "rota": "/stock-remove",
        "icone": "minus-circle",
        "passos": [
            "Acesse **Estoque → Saída / Baixa**.",
            "Escolha o alimento e dê preferência ao lote destacado pelo **FEFO** (vence mais cedo).",
            "Informe a quantidade consumida ou doada e selecione o motivo da saída.",
            "O estoque e o histórico são atualizados imediatamente.",
        ],
    },
    "perda": {
        "titulo": "Registro de Perda ou Descarte",
        "rota": "/stock-remove",
        "icone": "trash-2",
        "passos": [
            "Na tela **Saída / Baixa**, selecione o lote vencido ou avariado.",
            "Escolha o motivo correspondente a perda, avaria ou vencimento.",
            "**Confirmação obrigatória:** digite exatamente `PERDA` em maiúsculas para confirmar o descarte e evitar baixas acidentais.",
        ],
    },
    "movimentacao": {
        "titulo": "Movimentação Interna entre Prateleiras",
        "rota": "/stock-move",
        "icone": "repeat",
        "passos": [
            "Abra **Estoque → Movimentação Interna**.",
            "Selecione o lote de origem e ajuste a quantidade a transferir.",
            "Escolha a prateleira de destino (apenas **armário** ou **geladeira** são permitidos; corredores/ruas são bloqueados).",
            "Se mover apenas parte do lote, confirme a **divisão de lote** — o sistema cria/atualiza o lote no destino e registra o trajeto no histórico.",
        ],
    },
    "auditoria": {
        "titulo": "Histórico e Conferência Física (Auditoria)",
        "rota": "/audit",
        "icone": "clipboard",
        "passos": [
            "Abra **Mais → Histórico** para ver a linha do tempo de entradas, saídas, transferências e logs.",
            "Para corrigir divergências após contagem física, toque em **Ajuste de Contagem**, selecione o lote e informe a quantidade real com uma justificativa.",
        ],
    },
    "relatorios": {
        "titulo": "Central de Relatórios",
        "rota": "/reports",
        "icone": "bar-chart-2",
        "passos": [
            "Acesse **Estoque → Relatórios** para visualizar o gráfico proporcional por categoria.",
            "Você também pode consultar relatórios específicos de **Estoque Atual**, **Movimentações**, **Perdas e Descartes** e **Validades**.",
        ],
    },
    "prateleiras": {
        "titulo": "Prateleiras e Armários",
        "rota": "/settings-storage",
        "icone": "layers",
        "passos": [
            "Vá em **Estoque → Prateleiras e Armários** (ou **Ajustes → Prateleiras e Armários**).",
            "Cadastre, visualize pacotes alocados ou remova compartimentos do tipo **armário** ou **geladeira**.",
        ],
    },
    "campanhas": {
        "titulo": "Campanhas de Doações e Doadores",
        "rota": "/settings-campaigns",
        "icone": "heart",
        "passos": [
            "Em **Mais → Ajustes**, acesse **Campanhas de Doações**, **Doadores e Apoiadores** e **Instituições Parceiras**.",
            "Acompanhe metas de arrecadação, status de moderação e histórico de apoiadores.",
        ],
    },
    "categorias": {
        "titulo": "Categorias e Motivos de Saída",
        "rota": "/settings-categories",
        "icone": "tag",
        "passos": [
            "Em **Mais → Ajustes → Categorias de Alimentos**, veja o total de pacotes por categoria ou crie novas categorias.",
            "Em **Motivos de Saída**, consulte os motivos padronizados para consumo, doação e descarte.",
        ],
    },
    "acessibilidade": {
        "titulo": "Acessibilidade e Leitura",
        "rota": "/accessibility",
        "icone": "eye",
        "passos": [
            "Acesse **Meu Perfil → Acessibilidade e Leitura**.",
            "Personalize entre modo **Claro**, **Escuro** e **Alto Contraste**, além de ajustar o **tamanho da fonte** (1.0x a 2.0x).",
        ],
    },
    "notificacoes": {
        "titulo": "Avisos e Alertas",
        "rota": "/notifications",
        "icone": "bell",
        "passos": [
            "Toque na aba **Avisos** na barra inferior para acompanhar alertas de vencidos, validade próxima, estoque baixo, movimentações e campanhas.",
            "Toque no ícone de engrenagem no topo de **Avisos** para configurar preferências de alertas.",
        ],
    },
    "diagnostico": {
        "titulo": "Status do App e Conexão AWS",
        "rota": "/diagnostic",
        "icone": "activity",
        "passos": [
            "Abra **Mais → Status do App** para testar a conectividade com a API AWS Lambda, banco de dados e assistente Dora.",
        ],
    },
    "perfil": {
        "titulo": "Meu Perfil",
        "rota": "/profile",
        "icone": "user",
        "passos": [
            "Toque na foto do topo da **Home** ou em **Mais → Meu Perfil**.",
            "Visualize e edite seus dados, ajuste preferências, abra a Acessibilidade ou saia da conta.",
        ],
    },
}

SYSTEM_PROMPT_DORA = (
    "Você é a Dora, assistente virtual oficial do aplicativo Doar & Guardar da Casa da Criança.\n"
    "Sua missão é conversar de forma natural, acolhedora, clara e prática em português do Brasil sobre:\n"
    "1) Todo o estoque real (produtos, quantidades, lotes, validades FEFO, prateleiras, locais vazios ou ocupados);\n"
    "2) Previsões de consumo e risco de desperdício calculadas pelos algoritmos de Machine Learning;\n"
    "3) Todas as telas, regras e funcionalidades do aplicativo Doar & Guardar;\n"
    "4) Receitas reais encontradas na internet: jamais inclua itens zerados, vencidos ou de higiene/limpeza em receitas.\n\n"
    "Diretrizes de resposta:\n"
    "- Responda estritamente com base nos dados reais fornecidos no contexto. Nunca invente lotes, prateleiras, validades ou links.\n"
    "- Quando o usuário pedir uma receita específica (ex.: pão caseiro, bolo de cenoura), responda EXATAMENTE com o prato pedido, independentemente de quantos itens existam no estoque, deixando claro o que já há no estoque válido e o que precisa ser providenciado.\n"
    "- Quando houver receita sugerida no contexto, cite os ingredientes disponíveis no estoque válido com suas prateleiras e complemente de forma natural com o link real da fonte.\n"
    "- Use formatação leve compatível com nosso leitor: títulos opcionais com `# `, subtítulos com `## `, tópicos com `• ` e destaques com `**texto**`, sem tabelas markdown complexas.\n"
    "- Seja objetiva (entre 4 e 14 linhas) e termine de forma prestativa."
)


def _formatar_prazo_amigavel(dias: int) -> str:
    if dias < 0:
        d = abs(dias)
        return f"venceu há {d} {'dia' if d == 1 else 'dias'}"
    if dias == 0:
        return "vence hoje"
    if dias == 1:
        return "vence amanhã"
    if dias <= 7:
        return f"vence em {dias} dias (urgente)"
    if dias <= 30:
        return f"vence em {dias} dias"
    if dias >= 900:
        return "sem validade informada"
    return f"validade em {dias} dias"


def _formatar_receita_saida(rec_ranqueada: Dict[str, Any]) -> Dict[str, Any]:
    ing_est_lista = rec_ranqueada.get("ingredientes_estoque_lista") or []
    ing_comp_lista = rec_ranqueada.get("ingredientes_complementares_lista") or []
    return {
        "id": rec_ranqueada.get("id", "receita-dora"),
        "titulo": rec_ranqueada.get("titulo", "Receita Sugerida"),
        "rendimento": rec_ranqueada.get("rendimento", "25 porções"),
        "tempo_preparo": rec_ranqueada.get("tempo_preparo", "30 min"),
        "ingredientes_estoque": ing_est_lista,
        "ingredientes_estoque_texto": rec_ranqueada.get("ingredientes_estoque_texto") or "\n".join(ing_est_lista),
        "ingredientes_complementares": "\n".join(ing_comp_lista),
        "modo_preparo": rec_ranqueada.get("modo_preparo", ""),
        "dica_dora": rec_ranqueada.get("dica_dora", ""),
        "fonte_nome": rec_ranqueada.get("fonte_nome", "Site de Receitas"),
        "fonte_url": rec_ranqueada.get("fonte_url", "https://www.receiteria.com.br"),
        "origem_busca": rec_ranqueada.get("origem_busca", "catalogo_verificado"),
        "score_ml": rec_ranqueada.get("score_ml", 85),
    }


def _escolher_atalho_por_intencao(intencao: str, entidades: Dict[str, Any], tem_vencidos: bool) -> Optional[Dict[str, str]]:
    if intencao == "receitas":
        return {"rotulo": "Registrar Saída após Cozinhar", "rota": "/stock-remove", "icone": "check-circle"}
    if intencao == "validade_estoque":
        return (
            {"rotulo": "Dar Baixa em Item Vencido", "rota": "/stock-remove", "icone": "trash-2"}
            if tem_vencidos
            else {"rotulo": "Ver Estoque na Home", "rota": "/home", "icone": "box"}
        )
    if intencao == "predicao_consumo":
        return {"rotulo": "Ver Relatórios do Estoque", "rota": "/reports", "icone": "bar-chart-2"}
    if intencao in ("localizacao_prateleira",):
        return {"rotulo": "Abrir Movimentação Interna", "rota": "/stock-move", "icone": "repeat"}
    if intencao in ("resumo_estoque", "consulta_produto"):
        return {"rotulo": "Gerenciar Estoque", "rota": "/stock", "icone": "box"}
    if intencao == "campanhas_doacoes":
        return {"rotulo": "Ver Campanhas de Doação", "rota": "/settings-campaigns", "icone": "heart"}
    if intencao == "movimentacoes_historico":
        return {"rotulo": "Abrir Histórico e Conferência", "rota": "/audit", "icone": "clipboard"}
    if intencao == "relatorios":
        return {"rotulo": "Abrir Central de Relatórios", "rota": "/reports", "icone": "bar-chart-2"}
    if intencao == "funcionalidades_app":
        topico = entidades.get("topico_app") or "geral"
        info = CONHECIMENTO_APLICATIVO_DORA.get(topico, CONHECIMENTO_APLICATIVO_DORA["geral"])
        return {"rotulo": f"Ir para {info['titulo']}", "rota": info["rota"], "icone": info["icone"]}
    return None


def _gerar_sugestoes_contextuais(intencao: str, entidades: Dict[str, Any], predicoes: List[Dict[str, Any]]) -> List[str]:
    if intencao == "receitas":
        return [
            "Me sugere outra receita diferente da internet?",
            "Qual a previsão de consumo desses ingredientes?",
            "O que mais vence nos próximos dias?",
        ]
    if intencao == "predicao_consumo":
        prod_top = predicoes[0]["nome_produto"] if predicoes else "nosso estoque"
        return [
            f"Sugerir receita com {prod_top}",
            "Quais itens vencem mais rápido?",
            "Como estão distribuídas as prateleiras?",
        ]
    if intencao in ("validade_estoque", "consulta_produto", "resumo_estoque", "localizacao_prateleira"):
        prods = entidades.get("produtos_mencionados") or []
        foco = prods[0] if prods else "o que vence antes"
        return [
            f"Sugerir uma receita real com {foco}",
            "Qual a previsão de duração do estoque?",
            "Como faço para dar saída ou mover de prateleira?",
        ]
    if intencao == "funcionalidades_app":
        return [
            "Como cadastrar entrada com código de barras?",
            "Como dar baixa e quando usar PERDA?",
            "Como está o nosso estoque hoje?",
        ]
    return [
        "Sugerir receita real da internet com o estoque",
        "Previsão de consumo e risco de desperdício",
        "Quais alimentos vencem nos próximos dias?",
        "Como usar todas as funções do aplicativo?",
    ]


def _construir_contexto_rag(
    lotes_ativos: List[Dict[str, Any]],
    movimentacoes: List[Dict[str, Any]],
    locais: List[Dict[str, Any]],
    categorias: List[Dict[str, Any]],
    campanhas: List[Dict[str, Any]],
    analise_predicao: Dict[str, Any],
    receita_escolhida: Optional[Dict[str, Any]],
    classificacao: Dict[str, Any],
) -> str:
    linhas: List[str] = []
    total_pacotes = sum(int(l.get("quantidade_atual_pacote", 0) or 0) for l in lotes_ativos)
    linhas.append(
        f"RESUMO ESTOQUE: {total_pacotes} pacotes ativos em {len(lotes_ativos)} lote(s). "
        f"Intenção ML detectada: {classificacao['intencao']} (confiança {classificacao['confianca']:.0%})."
    )

    if lotes_ativos:
        linhas.append("LOTES ATIVOS (ordenados por FEFO - menor validade primeiro):")
        for l in lotes_ativos[:40]:
            dias = calcular_dias_ate_vencimento(l.get("data_validade_lote"))
            status_norm = normalizar_texto(l.get("status_validade_lote") or "")
            tag_vencido = (
                " [VENCIDO - NÃO USAR EM RECEITAS]"
                if (dias < 0 or "vencid" in status_norm)
                else ""
            )
            linhas.append(
                f"- {l.get('nome_produto')} | cat={l.get('categoria', 'Geral')} | "
                f"qtd={l.get('quantidade_atual_pacote')} pcts | local={l.get('local_descricao', 'Despensa')} | "
                f"lote={l.get('numero_codigo_lote', 'S/L')} | validade={l.get('data_validade_lote', 'N/I')} ({_formatar_prazo_amigavel(dias)}){tag_vencido}"
            )
    else:
        linhas.append("LOTES ATIVOS: Estoque vazio no momento (0 pacotes).")

    if locais:
        nomes_locais = [str(loc.get("local_descricao") or loc.get("nome_local") or "") for loc in locais if loc]
        linhas.append("PRATELEIRAS CADASTRADAS: " + ", ".join(n for n in nomes_locais if n)[:500])

    if categorias:
        nomes_cats = [str(c.get("nome_categoria") or c.get("nome") or "") for c in categorias if c]
        linhas.append("CATEGORIAS: " + ", ".join(n for n in nomes_cats if n)[:350])

    predicoes = analise_predicao.get("predicoes") or []
    if predicoes:
        linhas.append("PREDIÇÕES ML (Holt + Bayesiano + OLS + Risco Logístico):")
        for p in predicoes[:12]:
            linhas.append(
                f"- {p['nome_produto']}: saldo={p['saldo_total']} pcts, consumo={p['consumo_diario_estimado']}/dia, "
                f"autonomia={p['dias_autonomia']}d, tendencia={p['tendencia']}, "
                f"risco_desperdicio={p['probabilidade_desperdicio']}%, anomalia={p['anomalia_consumo']}"
            )

    if movimentacoes:
        linhas.append("MOVIMENTAÇÕES RECENTES:")
        for m in movimentacoes[:8]:
            linhas.append(
                f"- {m.get('operacao') or m.get('tipo_operacao', 'Mov')} | {m.get('nome_produto', 'Item')} | "
                f"qtd={m.get('quantidade_movimentada_pacote') or m.get('qtd', 0)} | "
                f"local={m.get('local_descricao', '')} | data={m.get('data_hora_movimentacao', '')}"
            )

    if campanhas:
        linhas.append("CAMPANHAS DE DOAÇÃO:")
        for c in campanhas[:6]:
            linhas.append(
                f"- {c.get('nome_campanha', 'Campanha')} | status={c.get('status_campanha', 'N/I')} | "
                f"termino={c.get('data_termino_campanha', '')}"
            )

    entidades_ctx = classificacao.get("entidades") or {}
    prato_pedido = entidades_ctx.get("prato_solicitado_exibicao") or entidades_ctx.get("prato_solicitado")
    if prato_pedido:
        linhas.append(f"PRATO SOLICITADO PELO USUÁRIO: {prato_pedido}")

    if receita_escolhida:
        est_txt = (
            receita_escolhida.get("ingredientes_estoque_texto", "").strip()
            or "(nenhum ingrediente desta receita disponível no estoque válido no momento)"
        )
        linhas.append(
            f"RECEITA SELECIONADA ({receita_escolhida.get('origem_busca', 'catalogo')} | score ML {receita_escolhida.get('score_ml', 0)}/100):\n"
            f"Título: {receita_escolhida.get('titulo')}\n"
            f"Fonte: {receita_escolhida.get('fonte_nome')} ({receita_escolhida.get('fonte_url')})\n"
            f"Ingredientes no estoque válido:\n{est_txt}\n"
            f"Complementos / Itens faltantes:\n{receita_escolhida.get('ingredientes_complementares_texto', '')}"
        )

    topico = entidades_ctx.get("topico_app")
    if classif := classificacao.get("intencao"):
        if classif == "funcionalidades_app" or topico:
            chave = topico if topico in CONHECIMENTO_APLICATIVO_DORA else "geral"
            guia = CONHECIMENTO_APLICATIVO_DORA[chave]
            linhas.append(f"GUIA DO APP ({guia['titulo']} - {guia['rota']}): " + " ".join(guia["passos"]))
            if chave != "geral":
                linhas.append("RESUMO GERAL DO APP: " + " ".join(CONHECIMENTO_APLICATIVO_DORA["geral"]["passos"]))

    return "\n".join(linhas)


def _sintetizar_resposta_ml_local(
    intencao: str,
    entidades: Dict[str, Any],
    lotes_ativos: List[Dict[str, Any]],
    movimentacoes: List[Dict[str, Any]],
    locais: List[Dict[str, Any]],
    campanhas: List[Dict[str, Any]],
    analise_predicao: Dict[str, Any],
    receita_escolhida: Optional[Dict[str, Any]],
) -> str:
    """Fallback conversacional inteligente em português quando não há LLM externo ativo."""
    total_pacotes = sum(int(l.get("quantidade_atual_pacote", 0) or 0) for l in lotes_ativos)

    if intencao == "saudacao":
        return (
            f"# Olá! Eu sou a Dora\n"
            f"## Assistente com IA e Machine Learning • {total_pacotes} pacotes monitorados\n"
            f"• **Todo o estoque:** Consulto produtos, quantidades, lotes e prateleiras em tempo real.\n"
            f"• **Previsão inteligente:** Calculo autonomia, tendência de consumo e risco de desperdício.\n"
            f"• **Receitas reais da internet:** Busco pratos compatíveis com o que você tem na despensa.\n"
            f"• **Guia do aplicativo:** Explico entradas, saídas, trava `PERDA`, movimentações e relatórios."
        )

    if intencao == "agradecimento":
        return (
            f"# Sempre às ordens!\n"
            f"## Conte comigo na cozinha e na organização da despensa\n"
            f"• **Novas receitas:** Posso buscar outra receita real na internet quando precisar.\n"
            f"• **Monitoramento contínuo:** Pergunte sobre prazos, saldos ou funções do aplicativo a qualquer momento."
        )

    if intencao == "receitas":
        if receita_escolhida:
            lotes_dest = receita_escolhida.get("lotes_destaque") or []
            origem_busca = receita_escolhida.get("origem_busca")
            if origem_busca == "web_tempo_real":
                origem_label = "Receita real encontrada na internet"
            elif origem_busca in ("ia_com_estoque", "ia_prato_solicitado"):
                origem_label = "Receita estruturada pela IA"
            elif origem_busca == "prato_solicitado_offline":
                origem_label = "Receita para o prato solicitado"
            else:
                origem_label = "Receita brasileira verificada"

            if lotes_dest:
                foco = lotes_dest[0]
                dias_foco = calcular_dias_ate_vencimento(foco.get("data_validade_lote"))
                linha_estoque = (
                    f"• **Ingrediente prioritário no estoque válido:** {foco.get('nome_produto', 'Alimento')} "
                    f"em **{foco.get('local_descricao', 'Despensa')}** ({_formatar_prazo_amigavel(dias_foco)})."
                )
            else:
                linha_estoque = (
                    "• **Ingredientes no estoque:** Nenhum ingrediente desta receita foi localizado "
                    "no estoque válido atual (itens zerados e vencidos são sempre excluídos)."
                )

            return (
                f"# {receita_escolhida.get('titulo')}\n"
                f"## {origem_label} • Score ML {receita_escolhida.get('score_ml', 90)}%\n"
                f"{linha_estoque}\n"
                f"• **Preparo e lista completa:** Confira os ingredientes e passos no cartão abaixo ou acesse o link da fonte."
            )
        if not lotes_ativos:
            return (
                f"# Sugestão de Receitas\n"
                f"## Despensa sem ingredientes cadastrados\n"
                f"• **Status:** Ainda não encontrei alimentos com saldo positivo.\n"
                f"• **Próximo passo:** Registre uma entrada em **Entrada de Alimentos** ou peça um prato específico (ex.: \"receita de pão caseiro\")."
            )
        return (
            f"# Atenção às Validades\n"
            f"## Sem lotes alimentícios aptos para preparo\n"
            f"• **Status:** Os lotes disponíveis estão zerados, vencidos ou são itens de higiene e limpeza.\n"
            f"• **Recomendação:** Confira as baixas em **Saída / Baixa** ou me peça uma receita específica pelo nome (ex.: \"pão caseiro\")."
        )

    if intencao == "predicao_consumo":
        predicoes = analise_predicao.get("predicoes") or []
        if not predicoes:
            return (
                f"# Previsão de Consumo (ML)\n"
                f"## Estoque vazio no momento\n"
                f"• **Status:** Nenhum pacote ativo encontrado nas prateleiras.\n"
                f"• **Ação:** Cadastre entradas para que os algoritmos de ML estimem autonomia e tendência."
            )
        linhas = []
        for p in predicoes[:6]:
            alerta = ""
            if p["risco_vencer_antes_de_acabar"]:
                alerta = f" — Risco de desperdício: **{p['probabilidade_desperdicio']}%** (vence em {p['menor_validade_dias']}d)"
            elif p["precisa_reposicao_breve"]:
                alerta = " — Reposição recomendada em breve"
            anom = " [pico incomum]" if p.get("anomalia_consumo") else ""
            linhas.append(
                f"• **{p['nome_produto']}** ({p['saldo_total']} pcts): ~{p['consumo_diario_estimado']}/dia • "
                f"dura **{p['dias_autonomia']} dias** • tendência {p['tendencia']}{anom}{alerta}"
            )
        resumo = analise_predicao.get("resumo_ml") or {}
        return (
            f"# Previsão de Consumo e Risco de Desperdício\n"
            f"## Holt + Bayesiano + OLS + Z-Score\n"
            + "\n".join(linhas)
            + f"\n## Diagnóstico Geral\n"
            + f"• **Produtos analisados:** {resumo.get('total_produtos_analisados', len(predicoes))} "
            + f"• **Em risco de vencer antes do fim:** {resumo.get('produtos_em_risco_desperdicio', 0)} "
            + f"• **Precisam de reposição:** {resumo.get('produtos_repor_breve', 0)}."
        )

    if intencao == "consulta_produto":
        mencionados = entidades.get("produtos_mencionados") or []
        if mencionados:
            alvo_norm = normalizar_texto(mencionados[0])
            lotes_prod = [l for l in lotes_ativos if alvo_norm in normalizar_texto(l.get("nome_produto", ""))]
        else:
            lotes_prod = []
        if lotes_prod:
            total_prod = sum(int(l.get("quantidade_atual_pacote", 0) or 0) for l in lotes_prod)
            nome_exib = lotes_prod[0].get("nome_produto", "Produto")
            detalhes = [
                f"• **{l.get('quantidade_atual_pacote')} pct(s)** (Lote {l.get('numero_codigo_lote', 'S/L')}) em **{l.get('local_descricao', 'Despensa')}** — {_formatar_prazo_amigavel(calcular_dias_ate_vencimento(l.get('data_validade_lote')))}"
                for l in lotes_prod[:6]
            ]
            return f"# Consulta: {nome_exib}\n## Total disponível: {total_prod} pacote(s)\n" + "\n".join(detalhes)
        return (
            f"# Consulta de Produto\n"
            f"## Produto não encontrado com saldo ativo\n"
            f"• **Estoque atual:** Temos {total_pacotes} pacotes distribuídos em {len(lotes_ativos)} lotes.\n"
            f"• **Dica:** Pergunte \"Como está nosso estoque hoje?\" para ver a lista completa."
        )

    if intencao == "localizacao_prateleira":
        prateleiras_pedidas = entidades.get("prateleiras_mencionadas") or []
        lotes_filtrados = lotes_ativos
        titulo_local = "Mapa das Prateleiras e Armários"
        if prateleiras_pedidas:
            alvo_loc = normalizar_texto(prateleiras_pedidas[0])
            lotes_filtrados = [
                l for l in lotes_ativos
                if alvo_loc in normalizar_texto(l.get("local_descricao", ""))
            ]
            titulo_local = f"Prateleira: {prateleiras_pedidas[0]}"

        if not lotes_filtrados:
            return (
                f"# {titulo_local}\n"
                f"## Nenhum pacote encontrado nesse local\n"
                f"• **Compartimentos ativos:** {len(locais)} prateleira(s) cadastrada(s) no aplicativo."
            )

        mapa: Dict[str, Dict[str, Any]] = {}
        for l in lotes_filtrados:
            loc = str(l.get("local_descricao") or "Despensa Principal")
            if loc not in mapa:
                mapa[loc] = {"pcts": 0, "itens": []}
            mapa[loc]["pcts"] += int(l.get("quantidade_atual_pacote", 0) or 0)
            nome = str(l.get("nome_produto", "Alimento"))
            if nome not in mapa[loc]["itens"]:
                mapa[loc]["itens"].append(nome)

        linhas = [
            f"• **{loc}:** {info['pcts']} pcts ({', '.join(info['itens'][:4])})"
            for loc, info in sorted(mapa.items())
        ]
        return f"# {titulo_local}\n## Distribuição atual na despensa\n" + "\n".join(linhas)

    if intencao == "resumo_estoque":
        if not lotes_ativos:
            return "# Resumo do Estoque\n## Estoque vazio\n• Nenhum lote com saldo positivo encontrado no momento."
        agrupado: Dict[str, int] = defaultdict(int)
        for l in lotes_ativos:
            agrupado[str(l.get("nome_produto", "Item"))] += int(l.get("quantidade_atual_pacote", 0) or 0)
        linhas = [
            f"• **{nome}:** {qtd} pacote(s)"
            for nome, qtd in sorted(agrupado.items(), key=lambda x: -x[1])[:10]
        ]
        return (
            f"# Inventário Completo do Estoque\n"
            f"## {total_pacotes} pacotes em {len(lotes_ativos)} lote(s) • {len(agrupado)} produto(s)\n"
            + "\n".join(linhas)
        )

    if intencao == "validade_estoque":
        if not lotes_ativos:
            return "# Controle de Validades\n## Sem lotes cadastrados\n• Não há produtos com vencimento próximo."
        vencidos = [l for l in lotes_ativos if calcular_dias_ate_vencimento(l.get("data_validade_lote")) < 0]
        proximos = [l for l in lotes_ativos if 0 <= calcular_dias_ate_vencimento(l.get("data_validade_lote")) <= 15]
        alvos = (vencidos + proximos or lotes_ativos)[:6]
        linhas = [
            f"• **{l.get('nome_produto')}** ({l.get('quantidade_atual_pacote')} pcts) • **{l.get('local_descricao', 'Despensa')}** — {_formatar_prazo_amigavel(calcular_dias_ate_vencimento(l.get('data_validade_lote')))}"
            for l in alvos
        ]
        subtitulo = (
            f"## {len(vencidos)} vencido(s) e {len(proximos)} próximo(s) do vencimento"
            if vencidos or proximos
            else "## Sem vencimentos urgentes — próximos lotes da fila FEFO"
        )
        return f"# Monitoramento de Validades (FEFO)\n{subtitulo}\n" + "\n".join(linhas)

    if intencao == "campanhas_doacoes":
        if not campanhas:
            return (
                "# Campanhas de Doação\n"
                "## Nenhuma campanha encontrada no momento\n"
                "• Acesse **Ajustes → Campanhas de Doações** para acompanhar novas solicitações e metas."
            )
        linhas = [
            f"• **{c.get('nome_campanha', 'Campanha')}** — Status: **{c.get('status_campanha', 'Em análise')}** (término: {c.get('data_termino_campanha', 'N/I')})"
            for c in campanhas[:6]
        ]
        return f"# Campanhas de Doação\n## {len(campanhas)} campanha(s) registrada(s)\n" + "\n".join(linhas)

    if intencao == "movimentacoes_historico":
        if not movimentacoes:
            return (
                "# Histórico de Movimentações\n"
                "## Nenhuma movimentação recente carregada\n"
                "• Abra **Mais → Histórico** para consultar todos os registros e fazer conferência física."
            )
        linhas = [
            f"• **{m.get('operacao') or m.get('tipo_operacao', 'Operação')}:** {m.get('nome_produto', 'Item')} "
            f"({m.get('quantidade_movimentada_pacote') or m.get('qtd', 0)} pcts) em {m.get('local_descricao', 'Despensa')}"
            for m in movimentacoes[:6]
        ]
        return f"# Movimentações Recentes\n## Últimos registros do estoque\n" + "\n".join(linhas)

    if intencao == "relatorios":
        return (
            f"# Central de Relatórios\n"
            f"## {total_pacotes} pacotes monitorados em tempo real\n"
            f"• **Gráfico por categoria:** Veja a proporção exata dos alimentos guardados.\n"
            f"• **Relatórios detalhados:** Consulte Estoque Atual, Movimentações, Perdas e Validades."
        )

    # funcionalidades_app ou fallback geral
    topico = entidades.get("topico_app") or "geral"
    guia = CONHECIMENTO_APLICATIVO_DORA.get(topico, CONHECIMENTO_APLICATIVO_DORA["geral"])
    return (
        f"# {guia['titulo']}\n"
        f"## Passo a passo no aplicativo\n"
        + "\n".join(f"• {passo}" for passo in guia["passos"])
    )


def _gerar_receita_estruturada_com_ia(
    lotes_food: List[Dict[str, Any]],
    pergunta_usuario: str,
    ultimas_receitas_ids: Optional[List[str]] = None,
    permitir_llm_rede: Optional[bool] = None,
    prato_solicitado: Optional[str] = None,
    prato_exibicao: Optional[str] = None,
) -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
    """
    Estágio 2: Quando a raspagem direta não encontra receita web, solicita à cascata Multi-IA
    uma receita culinária real:
    - se houver prato_solicitado (ex.: 'pão caseiro'), gera exatamente esse prato independentemente
      da quantidade de itens no estoque e cruza contra os lotes válidos (sem zerados nem vencidos);
    - caso contrário, gera receita baseada estritamente nos lotes alimentícios válidos do estoque.
    """
    lotes_validos = filtrar_lotes_validos_receita(lotes_food)
    if not lotes_validos and not prato_solicitado:
        return None, {}

    linhas_lotes = []
    for l in lotes_validos[:20]:
        dias = calcular_dias_ate_vencimento(l.get("data_validade_lote"))
        linhas_lotes.append(
            f"- {l.get('nome_produto')} (cat: {l.get('categoria', 'Alimentos')}, "
            f"qtd: {l.get('quantidade_atual_pacote', 1)} pcts, local: {l.get('local_descricao', 'Despensa')}, "
            f"validade: {_formatar_prazo_amigavel(dias)})"
        )
    texto_estoque = (
        "\n".join(linhas_lotes)
        if linhas_lotes
        else "(Nenhum alimento válido com saldo positivo no estoque no momento; NÃO invente itens em estoque.)"
    )

    evitar_txt = (
        f"Evite repetir estes IDs/receitas já sugeridas: {', '.join(ultimas_receitas_ids[-5:])}."
        if ultimas_receitas_ids
        else ""
    )

    nome_prato_alvo = (prato_exibicao or prato_solicitado or "").strip()
    if prato_solicitado:
        system_receita = (
            "Você é uma chef nutricional brasileira e assistente do Doar & Guardar (Casa da Criança). "
            f"O usuário pediu especificamente a receita de '{nome_prato_alvo}'. "
            "Retorne UMA receita culinária autêntica e completa EXATAMENTE desse prato, "
            "independentemente de quantos itens existam no estoque. Nunca substitua por outro prato diferente. "
            "Em 'ingredientes_usados_do_estoque', inclua SOMENTE produtos que realmente estejam listados no estoque válido "
            "(retorne [] se nenhum ingrediente da receita estiver disponível no estoque válido; jamais inclua itens zerados ou vencidos). "
            "Em 'ingredientes_complementares', liste TODOS os demais ingredientes necessários com quantidades exatas. "
            "Responda EXCLUSIVAMENTE com JSON válido sem texto fora do objeto JSON."
        )
    else:
        system_receita = (
            "Você é uma chef nutricional brasileira e assistente do Doar & Guardar (Casa da Criança). "
            "Crie ou traga UMA receita culinária real, gostosa e harmônica (nunca misture ingredientes doces e salgados incompatíveis) "
            "usando prioritariamente os alimentos com menor validade do estoque válido listado (jamais use zerados ou vencidos). "
            "Responda EXCLUSIVAMENTE com JSON válido sem texto fora do objeto JSON."
        )

    prompt_receita = (
        f"PEDIDO DO USUÁRIO: {pergunta_usuario or 'Sugira uma receita aproveitando o estoque.'}\n"
        f"{f'PRATO OBRIGATÓRIO: {nome_prato_alvo}' if nome_prato_alvo else ''}\n"
        f"{evitar_txt}\n"
        f"ALIMENTOS VÁLIDOS DISPONÍVEIS NO ESTOQUE (exclui zerados e vencidos, ordenados por FEFO):\n"
        f"{texto_estoque}\n\nRetorne EXATAMENTE este formato JSON:\n"
        "{\n"
        '  "titulo": "Nome claro da receita",\n'
        '  "rendimento": "Ex: 20 porções",\n'
        '  "tempo_preparo": "Ex: 35 min",\n'
        '  "ingredientes_usados_do_estoque": ["Nome exato do produto válido do estoque usado (ou lista vazia [])"],\n'
        '  "ingredientes_complementares": ["ingredientes necessários não encontrados no estoque válido"],\n'
        '  "passos_preparo": ["Passo 1...", "Passo 2...", "Passo 3..."],\n'
        '  "dica_dora": "Dica breve de preparo ou aproveitamento sem desperdício"\n'
        "}"
    )

    ia_res = gerar_json_estruturado_llm(
        system_prompt=system_receita,
        prompt_usuario=prompt_receita,
        usar_google_search=True,
        permitir_rede=permitir_llm_rede,
    )
    dados = ia_res.get("dados")
    if not isinstance(dados, dict) or not dados.get("titulo"):
        return None, ia_res

    titulo = str(dados.get("titulo")).strip()
    if prato_solicitado and _calcular_aderencia_prato(prato_solicitado, {"titulo": titulo}) < 0.5:
        return None, ia_res

    ing_ia_estoque = dados.get("ingredientes_usados_do_estoque") or []
    if isinstance(ing_ia_estoque, str):
        ing_ia_estoque = [ing_ia_estoque]

    lotes_casados: List[Dict[str, Any]] = []
    ids_casados = set()
    linhas_estoque_fmt: List[str] = []
    extras_nao_casados: List[str] = []

    for ing_txt in ing_ia_estoque:
        ing_str = str(ing_txt or "").strip()
        if not ing_str:
            continue
        ing_norm = normalizar_texto(ing_str)
        lote_match = next(
            (
                l for l in lotes_validos
                if normalizar_texto(l.get("nome_produto", "")) in ing_norm
                or ing_norm in normalizar_texto(l.get("nome_produto", ""))
                or _lote_casa_ingrediente(l, ing_str)
            ),
            None,
        )
        if lote_match:
            lid = str(lote_match.get("id_lote_produto") or lote_match.get("nome_produto"))
            if lid not in ids_casados:
                ids_casados.add(lid)
                lotes_casados.append(lote_match)
                dias = calcular_dias_ate_vencimento(lote_match.get("data_validade_lote"))
                qtd = int(float(lote_match.get("quantidade_atual_pacote", 1) or 1))
                local = lote_match.get("local_descricao") or lote_match.get("local") or "Despensa"
                linhas_estoque_fmt.append(
                    f"• {lote_match.get('nome_produto')}: {qtd} pct(s) em \"{local}\" ({_formatar_prazo_amigavel(dias)})"
                )
        elif prato_solicitado:
            extras_nao_casados.append(ing_str)

    # Para receitas abertas de estoque, garante vínculo com ao menos 1 lote válido
    if not lotes_casados and not prato_solicitado:
        return None, ia_res

    passos_raw = dados.get("passos_preparo") or []
    if isinstance(passos_raw, str):
        passos_raw = [p.strip() for p in passos_raw.split("\n") if p.strip()]
    if not passos_raw:
        return None, ia_res

    modo_preparo = "\n".join(
        f"{idx + 1}. {str(p).lstrip('0123456789.) ').strip()}"
        for idx, p in enumerate(passos_raw[:12])
        if str(p).strip()
    )

    comp_raw = dados.get("ingredientes_complementares") or []
    if isinstance(comp_raw, str):
        comp_raw = [c.strip() for c in comp_raw.split("\n") if c.strip()]
    comp_combinados = extras_nao_casados + [str(c) for c in comp_raw]
    limite_comp = 15 if prato_solicitado else 8
    comp_lista: List[str] = []
    vistos_comp = set()
    for c in comp_combinados:
        limpo = str(c).lstrip("•- ").strip()
        chave_c = normalizar_texto(limpo)
        if limpo and chave_c not in vistos_comp:
            vistos_comp.add(chave_c)
            comp_lista.append(f"• {limpo}")
            if len(comp_lista) >= limite_comp:
                break

    links_grounding = ia_res.get("links_grounding") or []
    link_real = next(
        (lk for lk in links_grounding if str(lk.get("url", "")).startswith("https://")),
        None,
    )
    termo_q = urllib.parse.quote_plus(titulo)
    fonte_url = link_real["url"] if link_real else f"https://www.receiteria.com.br/?s={termo_q}"
    fonte_nome = (
        (link_real.get("titulo") or f"Web - {titulo}")
        if link_real
        else f"Receiteria - Buscar {titulo}"
    )
    if link_real:
        origem_busca = "web_tempo_real"
    elif prato_solicitado and not lotes_casados:
        origem_busca = "ia_prato_solicitado"
    else:
        origem_busca = "ia_com_estoque"
    slug = normalizar_texto(titulo).replace(" ", "-")[:48] or "ia-receita"

    receita_estruturada = {
        "id": f"ia-{slug}",
        "titulo": titulo,
        "rendimento": str(dados.get("rendimento") or "20 porções"),
        "tempo_preparo": str(dados.get("tempo_preparo") or "30 min"),
        "lotes_destaque": lotes_casados,
        "ingredientes_estoque_lista": linhas_estoque_fmt,
        "ingredientes_complementares_lista": comp_lista,
        "ingredientes_estoque_texto": "\n".join(linhas_estoque_fmt),
        "ingredientes_complementares_texto": "\n".join(comp_lista),
        "modo_preparo": modo_preparo,
        "dica_dora": str(
            dados.get("dica_dora")
            or (
                f"Receita de {titulo} cruzada com o estoque válido disponível."
                if prato_solicitado
                else "Receita sugerida especialmente para os itens válidos do estoque."
            )
        ),
        "fonte_nome": fonte_nome,
        "fonte_url": fonte_url,
        "origem_busca": origem_busca,
        "score_ml": 94,
    }
    return receita_estruturada, ia_res


def _selecionar_melhor_receita_estoque(
    lotes_food: List[Dict[str, Any]],
    pergunta_usuario: str = "",
    entidades: Optional[Dict[str, Any]] = None,
    predicoes: Optional[List[Dict[str, Any]]] = None,
    ultimas_receitas_ids: Optional[List[str]] = None,
    permitir_busca_web: Optional[bool] = None,
    permitir_llm_rede: Optional[bool] = None,
    permitir_fallback_data_antiga: bool = False,
) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """
    Hierarquia rigorosa de receitas:
    1) Busca real na internet (JSON-LD) ranqueada por ML (focada no prato pedido ou no estoque válido)
    2) Geração estruturada via Multi-IA (com grounding web quando disponível)
    3) Catálogo brasileiro verificado ou fallback específico do prato pedido (nunca aleatório)
    Exclui estritamente itens zerados e vencidos em todas as etapas.
    """
    entidades = entidades or {}
    prato_solicitado = normalizar_texto(entidades.get("prato_solicitado") or "")
    prato_exibicao = entidades.get("prato_solicitado_exibicao")
    if not prato_solicitado and pergunta_usuario:
        prato_solicitado_raw, prato_exibicao_raw = extrair_prato_solicitado_detalhado(pergunta_usuario)
        prato_solicitado = prato_solicitado_raw or ""
        prato_exibicao = prato_exibicao or prato_exibicao_raw

    lotes_validos = filtrar_lotes_validos_receita(
        lotes_food,
        permitir_fallback_data_antiga=permitir_fallback_data_antiga,
    )
    if not lotes_validos and not prato_solicitado:
        return None, None

    # Estágio 1: Internet real (focada no prato pedido ou nos itens válidos do estoque)
    consultas = montar_consultas_receitas(
        lotes_validos,
        pergunta_usuario,
        {**entidades, "prato_solicitado": prato_solicitado or None},
        ultimas_receitas_ids=ultimas_receitas_ids,
        permitir_fallback_data_antiga=permitir_fallback_data_antiga,
    )
    receitas_web = buscar_receitas_na_internet(consultas, permitir_rede=permitir_busca_web)
    if receitas_web:
        ranqueadas_web = ranquear_receitas_ml(
            receitas_candidatas=receitas_web,
            lotes_ativos=lotes_validos,
            pergunta_usuario=pergunta_usuario,
            predicoes_ml=predicoes,
            ultimas_receitas_ids=ultimas_receitas_ids,
            permitir_fallback_data_antiga=permitir_fallback_data_antiga,
            prato_solicitado=prato_solicitado or None,
        )
        if ranqueadas_web:
            return ranqueadas_web[0], None

    # Estágio 2: Multi-IA estruturada (prato solicitado + estoque válido)
    if resolver_provedor_ia()[0] != "ml_local" and permitir_llm_rede is not False:
        receita_ia, info_ia = _gerar_receita_estruturada_com_ia(
            lotes_food=lotes_validos,
            pergunta_usuario=pergunta_usuario,
            ultimas_receitas_ids=ultimas_receitas_ids,
            permitir_llm_rede=permitir_llm_rede,
            prato_solicitado=prato_solicitado or None,
            prato_exibicao=prato_exibicao,
        )
        if receita_ia is not None:
            return receita_ia, info_ia

    # Estágio 3: Catálogo brasileiro verificado ou sugestão offline fiel ao pedido
    ranqueadas_fallback = ranquear_receitas_ml(
        receitas_candidatas=CATALOGO_FALLBACK_VERIFICADO,
        lotes_ativos=lotes_validos,
        pergunta_usuario=pergunta_usuario,
        predicoes_ml=predicoes,
        ultimas_receitas_ids=ultimas_receitas_ids,
        permitir_fallback_data_antiga=permitir_fallback_data_antiga,
        prato_solicitado=prato_solicitado or None,
    )
    if ranqueadas_fallback:
        return ranqueadas_fallback[0], None

    if prato_solicitado:
        return construir_receita_prato_solicitado_offline(
            prato_solicitado=prato_solicitado,
            prato_exibicao=prato_exibicao,
            lotes_validos=lotes_validos,
        ), None

    return construir_receita_dinamica_estoque(
        lotes_validos,
        pergunta_usuario,
        permitir_fallback_data_antiga=permitir_fallback_data_antiga,
    ), None


def _qtd_positiva_lote(lote: Dict[str, Any]) -> bool:
    try:
        return int(float(lote.get("quantidade_atual_pacote", 0) or 0)) > 0
    except (TypeError, ValueError):
        return False


def conversar_com_dora_ia(
    mensagem: str,
    lotes_estoque: Optional[List[Dict[str, Any]]] = None,
    movimentacoes: Optional[List[Dict[str, Any]]] = None,
    locais: Optional[List[Dict[str, Any]]] = None,
    categorias: Optional[List[Dict[str, Any]]] = None,
    campanhas: Optional[List[Dict[str, Any]]] = None,
    historico: Optional[List[Dict[str, Any]]] = None,
    ultimas_receitas_ids: Optional[List[str]] = None,
    permitir_busca_web: Optional[bool] = None,
    permitir_llm_rede: Optional[bool] = None,
) -> Dict[str, Any]:
    """
    Pipeline completo da Dora 2.0:
    1. Classificação de Intenção & Entidades (TF-IDF + Naive Bayes + Cosseno)
    2. Predição ML de Consumo & Risco de Desperdício (Holt + Bayesiano + OLS + Z-Score + Logístico)
    3. Busca de Receitas Reais na Internet -> Multi-IA sobre Estoque Válido -> Catálogo / Prato Solicitado
    4. Geração Conversacional via Multi-IA com RAG completo + Fallback Local Inteligente
    """
    lotes_ativos = sorted(
        [l for l in (lotes_estoque or []) if isinstance(l, dict) and _qtd_positiva_lote(l)],
        key=lambda x: calcular_dias_ate_vencimento(x.get("data_validade_lote")),
    )
    movs_lista = list(movimentacoes or [])
    locais_lista = list(locais or [])
    cats_lista = list(categorias or [])
    campanhas_lista = list(campanhas or [])

    classificacao = _CLASSIFICADOR_DORA.classificar(mensagem, lotes=lotes_ativos, locais=locais_lista)
    intencao = classificacao["intencao"]
    intencao_legada = classificacao["intencao_legada"]
    entidades = classificacao["entidades"]

    analise_predicao = executar_predicao_consumo_ml(lotes_ativos, movs_lista)
    predicoes = analise_predicao["predicoes"]

    receita_escolhida: Optional[Dict[str, Any]] = None
    receita_payload: Optional[Dict[str, Any]] = None
    info_ia_receita: Optional[Dict[str, Any]] = None

    if intencao == "receitas":
        lotes_food = filtrar_lotes_validos_receita(
            lotes_ativos,
            permitir_fallback_data_antiga=False,
            exigir_quantidade_explicita=True,
        )
        prato_solicitado = entidades.get("prato_solicitado")
        if lotes_food or prato_solicitado:
            receita_escolhida, info_ia_receita = _selecionar_melhor_receita_estoque(
                lotes_food=lotes_food,
                pergunta_usuario=mensagem,
                entidades=entidades,
                predicoes=predicoes,
                ultimas_receitas_ids=ultimas_receitas_ids,
                permitir_busca_web=permitir_busca_web,
                permitir_llm_rede=permitir_llm_rede,
                permitir_fallback_data_antiga=False,
            )
            if receita_escolhida:
                receita_payload = _formatar_receita_saida(receita_escolhida)

    contexto_rag = _construir_contexto_rag(
        lotes_ativos=lotes_ativos,
        movimentacoes=movs_lista,
        locais=locais_lista,
        categorias=cats_lista,
        campanhas=campanhas_lista,
        analise_predicao=analise_predicao,
        receita_escolhida=receita_escolhida,
        classificacao=classificacao,
    )

    if info_ia_receita and info_ia_receita.get("provedor") not in (None, "ml_local"):
        # Evita gastar uma 2ª chamada de LLM no mesmo turno quando a própria IA já montou a receita
        llm_res = {
            "texto": None,
            "provedor": info_ia_receita.get("provedor", "ml_local"),
            "modelo": info_ia_receita.get("modelo", "dora-ml-v2"),
            "links_grounding": info_ia_receita.get("links_grounding") or [],
            "tentativas_ia": info_ia_receita.get("tentativas_ia") or [],
        }
    else:
        usar_grounding_web = intencao == "receitas" and (
            not receita_escolhida or receita_escolhida.get("origem_busca") != "web_tempo_real"
        )
        llm_res = gerar_resposta_llm(
            system_prompt=SYSTEM_PROMPT_DORA,
            mensagem_usuario=mensagem,
            contexto_rag=contexto_rag,
            historico=historico,
            usar_google_search=usar_grounding_web,
            permitir_rede=permitir_llm_rede,
        )

    texto_resposta = llm_res.get("texto")
    if not texto_resposta:
        texto_resposta = _sintetizar_resposta_ml_local(
            intencao=intencao,
            entidades=entidades,
            lotes_ativos=lotes_ativos,
            movimentacoes=movs_lista,
            locais=locais_lista,
            campanhas=campanhas_lista,
            analise_predicao=analise_predicao,
            receita_escolhida=receita_escolhida,
        )
    elif llm_res.get("links_grounding") and receita_payload and receita_payload.get("origem_busca") != "web_tempo_real":
        link0 = llm_res["links_grounding"][0]
        if link0.get("url", "").startswith("https://"):
            receita_payload["fonte_url"] = link0["url"]
            receita_payload["fonte_nome"] = link0.get("titulo") or receita_payload["fonte_nome"]
            receita_payload["origem_busca"] = "web_tempo_real"

    tem_vencidos = any(calcular_dias_ate_vencimento(l.get("data_validade_lote")) < 0 for l in lotes_ativos)
    atalho = _escolher_atalho_por_intencao(intencao, entidades, tem_vencidos)
    sugestoes = _gerar_sugestoes_contextuais(intencao, entidades, predicoes)

    algoritmos_ativos = list(classificacao["algoritmos"])
    if intencao == "predicao_consumo" or predicoes:
        algoritmos_ativos.extend(analise_predicao["resumo_ml"]["algoritmos"])
    if intencao == "receitas":
        algoritmos_ativos.append("Content-Based Filtering (TF-IDF + FEFO)")

    resposta: Dict[str, Any] = {
        "sucesso": True,
        "versao_dora": "2.0",
        "intencao": intencao_legada,
        "intencao_detalhada": intencao,
        "confianca_ml": classificacao["confianca"],
        "entidades": entidades,
        "algoritmos_ml": list(dict.fromkeys(algoritmos_ativos)),
        "provedor_ia": llm_res["provedor"],
        "modelo_ia": llm_res["modelo"],
        "mensagem": texto_resposta,
        "sugestoes_continuacao": sugestoes,
        "analise_ml": {
            "intencao": intencao,
            "confianca": classificacao["confianca"],
            "top_intencoes": classificacao.get("top_intencoes", []),
            "resumo_predicao": analise_predicao["resumo_ml"],
            "tentativas_ia": llm_res.get("tentativas_ia") or [],
            "origem_receita": receita_payload.get("origem_busca") if receita_payload else None,
        },
    }

    if receita_payload is not None:
        resposta["receita"] = receita_payload
    if intencao == "predicao_consumo":
        resposta["predicoes"] = predicoes[:6]
        resposta["resumo_ml"] = analise_predicao["resumo_ml"]
    if atalho is not None:
        resposta["atalho"] = atalho

    return resposta


# ==============================================================================
# COMPATIBILIDADE COM INTERFACES LEGADAS (USADAS NOS TESTES EXISTENTES)
# ==============================================================================

def funcaoProcessarComandoLinguagemNaturalDora(comando_usuario: str) -> str:
    """Classifica a intenção conversacional via ML e retorna a categoria legada compatível."""
    if not isinstance(comando_usuario, str) or not comando_usuario.strip():
        return "auxilio"
    res = _CLASSIFICADOR_DORA.classificar(comando_usuario)
    return str(res.get("intencao_legada") or "auxilio")


def funcaoPredizerConsumoEstoqueDora(
    lotes_disponiveis: List[Dict[str, Any]],
    movimentacoes: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Executa predição de consumo com modelos estatísticos de ML sobre saldo e histórico."""
    analise = executar_predicao_consumo_ml(lotes_disponiveis, movimentacoes)
    predicoes = analise["predicoes"]

    if not predicoes:
        return {
            "sucesso": True,
            "intencao": "predicao_consumo",
            "mensagem": "Dei uma olhadinha nas nossas prateleiras e ainda não temos pacotes cadastrados para calcular a previsão de consumo.",
            "predicoes": [],
            "resumo_ml": analise["resumo_ml"],
        }

    linhas = []
    for item in predicoes[:6]:
        alerta = " 🔔 (estoque baixinho, vale planejar reposição!)" if item["precisa_reposicao_breve"] else " ✅"
        linhas.append(
            f"• {item['nome_produto']} ({item['saldo_total']} pcts): ~{item['consumo_diario_estimado']}/dia → "
            f"dura cerca de {item['dias_autonomia']} dias ({item['tendencia']}){alerta}"
        )

    return {
        "sucesso": True,
        "intencao": "predicao_consumo",
        "mensagem": (
            "Fiz os cálculos com nossos algoritmos de previsão sobre o estoque e histórico! 📊\n\n"
            + "\n".join(linhas)
        ),
        "predicoes": predicoes,
        "resumo_ml": analise["resumo_ml"],
    }


def funcaoSugerirReceitasAntidesperdicioDora(
    lotes_disponiveis: Optional[List[Dict[str, Any]]] = None,
    ingrediente_solicitado: Optional[str] = None,
    permitir_busca_web: Optional[bool] = None,
    permitir_llm_rede: Optional[bool] = None,
) -> Dict[str, Any]:
    """Sugere receitas reais da internet, via IA sobre o estoque ou do catálogo verificado ranqueadas por ML + FEFO."""
    itens_ativos = filtrar_lotes_validos_receita(
        lotes_disponiveis,
        permitir_fallback_data_antiga=True,
        exigir_quantidade_explicita=False,
    )

    if not itens_ativos:
        return {
            "sucesso": True,
            "intencao": "receitas",
            "mensagem": "Não encontramos alimentos disponíveis para sugerir uma receita no momento.",
            "receita": None,
        }

    pergunta = f"receita com {ingrediente_solicitado}" if ingrediente_solicitado else ""
    escolhida, _ = _selecionar_melhor_receita_estoque(
        lotes_food=itens_ativos,
        pergunta_usuario=pergunta,
        permitir_busca_web=permitir_busca_web,
        permitir_llm_rede=permitir_llm_rede,
        permitir_fallback_data_antiga=True,
    )

    if escolhida:
        receita_fmt = _formatar_receita_saida(escolhida)
        foco = (escolhida.get("lotes_destaque") or [itens_ativos[0]])[0]
        return {
            "sucesso": True,
            "intencao": "receitas",
            "mensagem": (
                f"Separei uma receita real combinando com o estoque, priorizando "
                f"{foco.get('nome_produto')} em {foco.get('local_descricao') or foco.get('local') or 'Despensa'}:"
            ),
            "receita": receita_fmt,
        }

    dinamica = construir_receita_dinamica_estoque(
        itens_ativos,
        pergunta,
        permitir_fallback_data_antiga=True,
    )
    return {
        "sucesso": True,
        "intencao": "receitas",
        "mensagem": "Separei um preparo especial aproveitando os itens do estoque:",
        "receita": _formatar_receita_saida(dinamica) if dinamica else None,
    }


def obter_status_motor_dora() -> Dict[str, Any]:
    provedor, modelo = resolver_provedor_ia()
    return {
        "versao_dora": "2.0",
        "provedor_ia": provedor,
        "modelo_ia": modelo,
        "provedores_configurados": listar_provedores_configurados(),
        "provedores_suportados": PROVEDORES_IA_SUPORTADOS,
        "algoritmos_ml": [
            "TF-IDF + Multinomial Naive Bayes + Cosseno (Intenção e Entidades)",
            "Suavização Dupla de Holt + Bayesiano + OLS + Z-Score + Logístico (Consumo e Desperdício)",
            "Content-Based Filtering TF-IDF + Sinônimos Culinários + FEFO (Recomendação de Receitas)",
        ],
    }


def funcaoConsultarEstoqueConversacionalDora(
    pergunta: str = "Como está o estoque?",
    lotes_disponiveis: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    res = conversar_com_dora_ia(
        mensagem=pergunta,
        lotes_estoque=lotes_disponiveis or [],
        permitir_busca_web=False,
        permitir_llm_rede=False,
    )
    res.setdefault("status_code", 200)
    return res


def funcaoSolicitarRelatorioPorComandoDora(
    comando: str = "Gerar relatório",
    emails_destino: Optional[List[str]] = None,
) -> Dict[str, Any]:
    res = conversar_com_dora_ia(
        mensagem=comando or "Relatório do estoque",
        lotes_estoque=[],
        permitir_busca_web=False,
        permitir_llm_rede=False,
    )
    res["emails_destino"] = emails_destino or []
    res.setdefault("status_code", 200)
    return res


def funcaoGerarAlertasPreditivosDora(
    lotes_disponiveis: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    analise = executar_predicao_consumo_ml(lotes_disponiveis or [])
    return {
        "sucesso": True,
        "status_code": 200,
        "intencao": "predicao_consumo",
        "predicoes": analise["predicoes"],
        "resumo_ml": analise["resumo_ml"],
    }


def funcaoDetectarAnomaliasEstoqueDora(
    historico_saidas: Optional[List[Dict[str, Any]]] = None,
    lotes_disponiveis: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    analise = executar_predicao_consumo_ml(lotes_disponiveis or [], historico_saidas or [])
    anomalias = [p for p in analise["predicoes"] if p.get("anomalia_consumo")]
    return {
        "sucesso": True,
        "status_code": 200,
        "anomalias": anomalias,
        "resumo_ml": analise["resumo_ml"],
    }


def funcaoOrientarOperacaoUsuarioDora(
    pergunta: str = "Como uso o aplicativo?",
) -> Dict[str, Any]:
    res = conversar_com_dora_ia(
        mensagem=pergunta or "Como uso o aplicativo?",
        lotes_estoque=[],
        permitir_busca_web=False,
        permitir_llm_rede=False,
    )
    res.setdefault("status_code", 200)
    return res
