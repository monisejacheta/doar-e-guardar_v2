# backend-serverless/tests/test_campanhas_dynamo.py
import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path
from typing import Any, Dict, List
from botocore.exceptions import ClientError

from src.handlers import estoque_handler


REPO_ROOT = Path(__file__).resolve().parents[2]
ZIP_PATH = REPO_ROOT / "doar-e-guardar-api-router-redeploy.zip"


class StrictDynamoTable:
    """Fake DynamoDB table that enforces partition key schema on PutItem/GetItem/DeleteItem."""

    def __init__(self, pk_name: str = "id_campanha_doacao", initial_items: List[Dict[str, Any]] | None = None):
        self.pk_name = pk_name
        self.items: Dict[str, Dict[str, Any]] = {}
        self.put_calls: List[Dict[str, Any]] = []
        self.delete_calls: List[Dict[str, Any]] = []
        for item in initial_items or []:
            key = str(item[pk_name])
            self.items[key] = dict(item)

    def _validate_key(self, key_dict: Dict[str, Any], op: str) -> str:
        if list(key_dict.keys()) != [self.pk_name] or not key_dict.get(self.pk_name):
            raise ClientError(
                {
                    "Error": {
                        "Code": "ValidationException",
                        "Message": "The provided key element does not match the schema",
                    }
                },
                op,
            )
        return str(key_dict[self.pk_name])

    def put_item(self, Item: Dict[str, Any]) -> Dict[str, Any]:
        if self.pk_name not in Item or Item[self.pk_name] in (None, ""):
            raise ClientError(
                {
                    "Error": {
                        "Code": "ValidationException",
                        "Message": (
                            "One or more parameter values were invalid: "
                            f"Missing the key {self.pk_name} in the item"
                        ),
                    }
                },
                "PutItem",
            )
        copia = dict(Item)
        self.put_calls.append(copia)
        self.items[str(copia[self.pk_name])] = copia
        return {"ResponseMetadata": {"HTTPStatusCode": 200}}

    def get_item(self, Key: Dict[str, Any]) -> Dict[str, Any]:
        key_val = self._validate_key(Key, "GetItem")
        if key_val in self.items:
            return {"Item": dict(self.items[key_val])}
        return {}

    def delete_item(self, Key: Dict[str, Any]) -> Dict[str, Any]:
        self.delete_calls.append(dict(Key))
        key_val = self._validate_key(Key, "DeleteItem")
        self.items.pop(key_val, None)
        return {"ResponseMetadata": {"HTTPStatusCode": 200}}

    def scan(self, **_kwargs: Any) -> Dict[str, Any]:
        return {"Items": [dict(v) for v in self.items.values()]}


def test_zip_integridade_e_entradas_limpas():
    assert ZIP_PATH.exists(), f"Pacote ZIP não encontrado: {ZIP_PATH}"
    with zipfile.ZipFile(ZIP_PATH, "r") as zf:
        assert zf.testzip() is None
        nomes = zf.namelist()
        assert "src/handlers/configuracoes_handler.py" in nomes
        assert "src/database/setup_dynamodb.py" in nomes
        for nome in nomes:
            assert "__pycache__" not in nome
            assert not nome.endswith(".pyc")
            assert not nome.endswith(".env")


def test_zip_lambda_crud_campanhas_pk_id_campanha_doacao(tmp_path: Path):
    with zipfile.ZipFile(ZIP_PATH, "r") as zf:
        zf.extractall(tmp_path)

    script = """
import json
import sys
import boto3
from botocore.exceptions import ClientError


class FakeStrictTable:
    def __init__(self, pk_name="id_campanha_doacao", initial=None):
        self.pk_name = pk_name
        self.items = {str(it[pk_name]): dict(it) for it in (initial or [])}
        self.delete_calls = []

    def _validate_key(self, key_dict, op):
        if list(key_dict.keys()) != [self.pk_name] or not key_dict.get(self.pk_name):
            raise ClientError(
                {
                    "Error": {
                        "Code": "ValidationException",
                        "Message": "The provided key element does not match the schema",
                    }
                },
                op,
            )
        return str(key_dict[self.pk_name])

    def put_item(self, Item):
        if self.pk_name not in Item or Item[self.pk_name] in (None, ""):
            raise ClientError(
                {
                    "Error": {
                        "Code": "ValidationException",
                        "Message": f"One or more parameter values were invalid: Missing the key {self.pk_name} in the item",
                    }
                },
                "PutItem",
            )
        self.items[str(Item[self.pk_name])] = dict(Item)
        return {}

    def get_item(self, Key):
        k = self._validate_key(Key, "GetItem")
        return {"Item": dict(self.items[k])} if k in self.items else {}

    def delete_item(self, Key):
        self.delete_calls.append(dict(Key))
        k = self._validate_key(Key, "DeleteItem")
        self.items.pop(k, None)
        return {}

    def scan(self, **_kwargs):
        return {"Items": [dict(v) for v in self.items.values()]}


tabela_principal = FakeStrictTable(
    pk_name="id_campanha_doacao",
    initial=[
        {
            "id_campanha_doacao": "camp_legado_01",
            "titulo": "Campanha Legada",
            "meta": "20",
            "status_aprovacao": "Aprovada",
        }
    ],
)
outras_tabelas = {}


class FakeDynamoResource:
    def Table(self, name):
        if name == "tb_campanhasDoacoes":
            return tabela_principal
        return outras_tabelas.setdefault(name, FakeStrictTable(pk_name="id"))


class FakeDynamoClient:
    pass


boto3.resource = lambda *_a, **_kw: FakeDynamoResource()
boto3.client = lambda *_a, **_kw: FakeDynamoClient()

import lambda_function
from src.handlers import configuracoes_handler
from src.database import setup_dynamodb

assert configuracoes_handler.TABELAS_ENTIDADES["campanha"] == ("tb_campanhasDoacoes", "id_campanha_doacao")
assert ("tb_campanhasDoacoes", "id_campanha_doacao") in setup_dynamodb.TABELAS_OFICIAIS_DYNAMODB

def chamar_estoque(payload):
    resp = lambda_function.lambda_handler(
        {"rawPath": "/api/estoque", "httpMethod": "POST", "body": json.dumps(payload)},
        None,
    )
    return resp["statusCode"], json.loads(resp["body"])

# 1. Cadastrar campanha com payload exato de donor-campanhas.js
payload_doador = {
    "acao": "cadastrar_campanha",
    "id_campanha": "camp_1764166800000",
    "id_campanha_doacao": "camp_1764166800000",
    "titulo": "Arrecadação de Leite da Escola",
    "meta": "30",
    "descricao": "Ajudar crianças.\\nPontos de Coleta: Rua das Flores, 120",
    "itens_necessarios": "Leite Integral (30 un.) [RECEBIDO:0] [INICIO:2026-11-26]",
    "responsavel": "Doador Teste (doador@teste.com)",
    "status_aprovacao": "Pendente de Análise",
    "data_fim": "2026-12-26",
}
status_cad, body_cad = chamar_estoque(payload_doador)
assert status_cad == 201, body_cad
assert body_cad["sucesso"] is True
assert body_cad["campanha"]["id_campanha_doacao"] == "camp_1764166800000"
assert body_cad["campanha"]["id_campanha"] == "camp_1764166800000"
assert "camp_1764166800000" in tabela_principal.items
assert tabela_principal.items["camp_1764166800000"]["id_campanha_doacao"] == "camp_1764166800000"
assert tabela_principal.items["camp_1764166800000"]["id_campanha"] == "camp_1764166800000"

# 2. Listar e consultar campanhas incluem item legado com ambas chaves normalizadas
for acao_list in ("listar_campanhas", "consultar_campanhas"):
    st_list, body_list = chamar_estoque({"acao": acao_list})
    assert st_list == 200, body_list
    assert body_list["sucesso"] is True
    por_id = {c["id_campanha_doacao"]: c for c in body_list["campanhas"]}
    assert "camp_legado_01" in por_id
    assert por_id["camp_legado_01"]["id_campanha"] == "camp_legado_01"
    assert "camp_1764166800000" in por_id

# 3. Atualizar campanha usando apenas id_campanha e usando id_campanha_doacao
st_upd1, body_upd1 = chamar_estoque({
    "acao": "atualizar_campanha",
    "id_campanha": "camp_1764166800000",
    "status_aprovacao": "Aprovada",
})
assert st_upd1 == 200, body_upd1
assert body_upd1["campanha"]["status_aprovacao"] == "Aprovada"
assert body_upd1["campanha"]["id_campanha_doacao"] == "camp_1764166800000"
assert body_upd1["campanha"]["id_campanha"] == "camp_1764166800000"

st_upd2, body_upd2 = chamar_estoque({
    "acao": "atualizar_campanha",
    "id_campanha_doacao": "camp_legado_01",
    "titulo": "Campanha Legada Atualizada",
})
assert st_upd2 == 200, body_upd2
assert body_upd2["campanha"]["titulo"] == "Campanha Legada Atualizada"
assert body_upd2["campanha"]["id_campanha_doacao"] == "camp_legado_01"
assert body_upd2["campanha"]["id_campanha"] == "camp_legado_01"

# 4. Excluir campanha usando Key={"id_campanha_doacao": id}
st_del, body_del = chamar_estoque({
    "acao": "excluir_campanha",
    "id_campanha": "camp_1764166800000",
    "id_campanha_doacao": "camp_1764166800000",
})
assert st_del == 200, body_del
assert body_del["sucesso"] is True
assert "camp_1764166800000" not in tabela_principal.items
assert tabela_principal.delete_calls[-1] == {"id_campanha_doacao": "camp_1764166800000"}

# 5. Fallback de exclusão quando tabela usa PK id_campanha
tabela_legada_pk = FakeStrictTable(
    pk_name="id_campanha",
    initial=[{"id_campanha": "camp_pk_antiga", "titulo": "Antiga"}],
)
tabela_principal = tabela_legada_pk
st_del_fb, body_del_fb = chamar_estoque({
    "acao": "excluir_campanha",
    "id_campanha": "camp_pk_antiga",
})
assert st_del_fb == 200, body_del_fb
assert "camp_pk_antiga" not in tabela_legada_pk.items
assert tabela_legada_pk.delete_calls == [
    {"id_campanha_doacao": "camp_pk_antiga"},
    {"id_campanha": "camp_pk_antiga"},
]
print("ZIP_OK")
"""

    env = dict(os.environ)
    env.pop("PYTHONPATH", None)
    env["PYTHONPATH"] = str(tmp_path)
    proc = subprocess.run(
        [sys.executable, "-c", script],
        cwd=str(tmp_path),
        env=env,
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 0, f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
    assert "ZIP_OK" in proc.stdout


def test_local_estoque_handler_crud_campanhas(monkeypatch):
    tabela_camp = StrictDynamoTable(
        pk_name="id_campanha_doacao",
        initial_items=[
            {
                "id_campanha_doacao": "camp_legado_local",
                "titulo": "Campanha Legada Local",
                "meta": "15",
                "status_aprovacao": "Aprovada",
            }
        ],
    )
    monkeypatch.setattr(estoque_handler, "_TABELA_CAMPANHAS_MEMORIA", {})
    monkeypatch.setattr(
        estoque_handler,
        "_obter_tabela_dynamodb",
        lambda nome: tabela_camp if nome == estoque_handler.TABELA_CAMPANHAS else None,
    )

    def _invocar(payload: Dict[str, Any]) -> tuple[int, Dict[str, Any]]:
        resp = estoque_handler.lambda_handler(
            {"httpMethod": "POST", "body": json.dumps(payload)},
            None,
        )
        return resp["statusCode"], json.loads(resp["body"])

    # Validação de título obrigatório em cadastrar_campanha
    st_inval, body_inval = _invocar({"acao": "cadastrar_campanha", "titulo": "   "})
    assert st_inval == 400
    assert body_inval["sucesso"] is False

    # Cadastrar campanha com payload exato de donor-campanhas.js
    st_cad, body_cad = _invocar(
        {
            "acao": "cadastrar_campanha",
            "id_campanha": "camp_local_01",
            "id_campanha_doacao": "camp_local_01",
            "titulo": "Campanha Local Leite",
            "meta": "40",
            "descricao": "Objetivo teste\nPontos de Coleta: Rua A, 10",
            "itens_necessarios": "Leite (40 un.) [RECEBIDO:0] [INICIO:2026-11-26]",
            "responsavel": "Maria (maria@teste.com)",
            "status_aprovacao": "Pendente de Análise",
            "data_fim": "2026-12-20",
        }
    )
    assert st_cad == 201
    assert body_cad["sucesso"] is True
    assert body_cad["campanha"]["id_campanha_doacao"] == "camp_local_01"
    assert body_cad["campanha"]["id_campanha"] == "camp_local_01"
    assert "camp_local_01" in tabela_camp.items
    assert tabela_camp.items["camp_local_01"]["id_campanha_doacao"] == "camp_local_01"
    assert tabela_camp.items["camp_local_01"]["id_campanha"] == "camp_local_01"

    # Listar e consultar normalizam ambas chaves
    for acao in ("listar_campanhas", "consultar_campanhas"):
        st_list, body_list = _invocar({"acao": acao})
        assert st_list == 200
        por_id = {c["id_campanha_doacao"]: c for c in body_list["campanhas"]}
        assert por_id["camp_legado_local"]["id_campanha"] == "camp_legado_local"
        assert "camp_local_01" in por_id

    # Atualizar usando apenas id_campanha e usando id_campanha_doacao
    st_upd1, body_upd1 = _invocar(
        {
            "acao": "atualizar_campanha",
            "id_campanha": "camp_local_01",
            "status_aprovacao": "Aprovada",
        }
    )
    assert st_upd1 == 200
    assert body_upd1["campanha"]["status_aprovacao"] == "Aprovada"
    assert body_upd1["campanha"]["id_campanha_doacao"] == "camp_local_01"
    assert body_upd1["campanha"]["id_campanha"] == "camp_local_01"

    st_upd2, body_upd2 = _invocar(
        {
            "acao": "atualizar_campanha",
            "id_campanha_doacao": "camp_legado_local",
            "titulo": "Legada Editada",
        }
    )
    assert st_upd2 == 200
    assert body_upd2["campanha"]["titulo"] == "Legada Editada"
    assert body_upd2["campanha"]["id_campanha_doacao"] == "camp_legado_local"
    assert body_upd2["campanha"]["id_campanha"] == "camp_legado_local"

    # Excluir usando PK id_campanha_doacao
    st_del, body_del = _invocar(
        {
            "acao": "excluir_campanha",
            "id_campanha": "camp_local_01",
            "id_campanha_doacao": "camp_local_01",
        }
    )
    assert st_del == 200
    assert body_del["sucesso"] is True
    assert "camp_local_01" not in tabela_camp.items
    assert tabela_camp.delete_calls[-1] == {"id_campanha_doacao": "camp_local_01"}

    # Fallback de exclusão para tabela antiga com PK id_campanha
    tabela_pk_antiga = StrictDynamoTable(
        pk_name="id_campanha",
        initial_items=[{"id_campanha": "camp_pk_antiga_local", "titulo": "Antiga"}],
    )
    monkeypatch.setattr(
        estoque_handler,
        "_obter_tabela_dynamodb",
        lambda nome: tabela_pk_antiga if nome == estoque_handler.TABELA_CAMPANHAS else None,
    )
    st_del_fb, body_del_fb = _invocar(
        {"acao": "excluir_campanha", "id_campanha": "camp_pk_antiga_local"}
    )
    assert st_del_fb == 200
    assert body_del_fb["sucesso"] is True
    assert "camp_pk_antiga_local" not in tabela_pk_antiga.items
    assert tabela_pk_antiga.delete_calls == [
        {"id_campanha_doacao": "camp_pk_antiga_local"},
        {"id_campanha": "camp_pk_antiga_local"},
    ]
