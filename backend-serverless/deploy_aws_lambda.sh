#!/usr/bin/env bash
# Script de Redeploy para AWS Lambda - Doar & Guardar 2.0 (Dora IA + ML)
# Região oficial da Function URL: us-east-2

set -euo pipefail

FUNCTION_NAME="${FUNCTION_NAME:-doar-e-guardar-api-router}"
AWS_REGION="${AWS_REGION:-us-east-2}"
BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ZIP_PATH="${ZIP_PATH:-$BACKEND_DIR/../doar-e-guardar-api-router-redeploy.zip}"
DORA_AI_PROVIDER="${DORA_AI_PROVIDER:-auto}"
DORA_AI_FALLBACK_ORDER="${DORA_AI_FALLBACK_ORDER:-gemini,groq,openrouter,cerebras,mistral,sambanova,huggingface,cloudflare,custom,openai,bedrock}"
GEMINI_MODEL="${GEMINI_MODEL:-gemini-2.5-flash}"
GEMINI_FALLBACK_MODELS="${GEMINI_FALLBACK_MODELS:-gemini-2.5-flash-lite,gemini-2.0-flash,gemini-2.0-flash-lite}"
TIMEOUT_SECONDS="${TIMEOUT_SECONDS:-30}"
PACK_ONLY="${1:-}"

echo "=========================================================="
echo " Redeploy AWS Lambda - Doar & Guardar 2.0 (Dora IA + ML)"
echo " Função: $FUNCTION_NAME | Região: $AWS_REGION"
echo " Pacote: $ZIP_PATH"
echo "=========================================================="

# 1. Atualiza o pacote ZIP preservando os módulos de produção e atualizando a Dora 2.0
python3 - "$ZIP_PATH" "$BACKEND_DIR" <<'PY'
import io
import pathlib
import sys
import zipfile

zip_path = pathlib.Path(sys.argv[1]).resolve()
backend_dir = pathlib.Path(sys.argv[2]).resolve()

if not zip_path.exists():
    raise FileNotFoundError(f"Pacote base não encontrado: {zip_path}")

substituicoes = {
    "deploy_aws_lambda.sh": backend_dir / "deploy_aws_lambda.sh",
    "requirements.txt": backend_dir / "requirements.txt",
    "src/handlers/dora_handler.py": backend_dir / "src" / "handlers" / "dora_handler.py",
    "src/services/dora_ia.py": backend_dir / "src" / "services" / "dora_ia.py",
    "src/services/dora_ml.py": backend_dir / "src" / "services" / "dora_ml.py",
    "src/services/dora_receitas_web.py": backend_dir / "src" / "services" / "dora_receitas_web.py",
    "src/services/dora_llm.py": backend_dir / "src" / "services" / "dora_llm.py",
}

buf = io.BytesIO()
with zipfile.ZipFile(zip_path, "r") as zin, zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zout:
    escritos = set()
    for info in zin.infolist():
        nome = info.filename
        if "__pycache__" in nome or nome.endswith(".pyc") or nome.endswith(".env"):
            continue
        if nome in substituicoes:
            zout.write(substituicoes[nome], arcname=nome)
            escritos.add(nome)
        else:
            zout.writestr(info, zin.read(nome))
            escritos.add(nome)

    for nome, alvo in substituicoes.items():
        if nome not in escritos:
            zout.write(alvo, arcname=nome)
            escritos.add(nome)

zip_path.write_bytes(buf.getvalue())
print(f"[OK] ZIP atualizado com {len(escritos)} entradas.")
PY

if [ "$PACK_ONLY" = "--pack-only" ]; then
  echo "[INFO] --pack-only informado: pacote atualizado localmente sem envio à AWS."
  exit 0
fi

# 2. Envia o código atualizado para a Lambda
echo "[1/3] Enviando ZIP para a AWS Lambda..."
aws lambda update-function-code \
  --function-name "$FUNCTION_NAME" \
  --zip-file "fileb://$ZIP_PATH" \
  --region "$AWS_REGION" >/dev/null

aws lambda wait function-updated --function-name "$FUNCTION_NAME" --region "$AWS_REGION"

# 3. Mescla variáveis existentes da Lambda com as variáveis da Dora 2.0 e ajusta timeout
echo "[2/3] Atualizando timeout (${TIMEOUT_SECONDS}s) e variáveis de ambiente..."
EXISTING_ENV_JSON="$(aws lambda get-function-configuration \
  --function-name "$FUNCTION_NAME" \
  --region "$AWS_REGION" \
  --query 'Environment.Variables' \
  --output json)"

MERGED_ENV_FILE="$(mktemp)"
python3 - "$EXISTING_ENV_JSON" "$MERGED_ENV_FILE" "$DORA_AI_PROVIDER" "$GEMINI_MODEL" "$DORA_AI_FALLBACK_ORDER" "$GEMINI_FALLBACK_MODELS" <<'PY'
import json
import os
import sys

raw_existing, out_path, ai_provider, gemini_model, fallback_order, gemini_fallbacks = sys.argv[1:7]
try:
    vars_map = json.loads(raw_existing) if raw_existing and raw_existing != "null" else {}
except Exception:
    vars_map = {}

vars_map["DORA_AI_PROVIDER"] = ai_provider
vars_map["DORA_AI_FALLBACK_ORDER"] = fallback_order
vars_map["GEMINI_MODEL"] = gemini_model
vars_map["GEMINI_FALLBACK_MODELS"] = gemini_fallbacks
vars_map["DORA_ENABLE_WEB_RECIPES"] = "true"
vars_map["DORA_LLM_TIMEOUT_SEGUNDOS"] = "14"

for env_key in (
    "GEMINI_API_KEY",
    "GROQ_API_KEY",
    "OPENROUTER_API_KEY",
    "CEREBRAS_API_KEY",
    "MISTRAL_API_KEY",
    "SAMBANOVA_API_KEY",
    "HF_TOKEN",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
):
    val = os.getenv(env_key, "").strip()
    if val:
        vars_map[env_key] = val

with open(out_path, "w", encoding="utf-8") as f:
    json.dump({"Variables": vars_map}, f, ensure_ascii=False)
PY

aws lambda update-function-configuration \
  --function-name "$FUNCTION_NAME" \
  --timeout "$TIMEOUT_SECONDS" \
  --environment "file://$MERGED_ENV_FILE" \
  --region "$AWS_REGION" >/dev/null
rm -f "$MERGED_ENV_FILE"

aws lambda wait function-updated --function-name "$FUNCTION_NAME" --region "$AWS_REGION"
echo "[3/3] Redeploy concluído com sucesso na região $AWS_REGION!"
