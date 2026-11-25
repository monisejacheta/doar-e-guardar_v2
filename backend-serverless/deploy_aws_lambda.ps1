<#
.SYNOPSIS
Empacota e realiza o redeploy da AWS Lambda (Doar & Guardar 2.0 + Dora IA/ML) na região us-east-2.

.EXAMPLE
.\deploy_aws_lambda.ps1 -GeminiApiKey "AIzaSUA_CHAVE"

.EXAMPLE
.\deploy_aws_lambda.ps1 -SkipUpload
#>
param(
  [string]$FunctionName = "doar-e-guardar-api-router",
  [string]$Region = "us-east-2",
  [string]$ZipPath = "..\doar-e-guardar-api-router-redeploy.zip",
  [string]$GeminiApiKey = $env:GEMINI_API_KEY,
  [string]$GroqApiKey = $env:GROQ_API_KEY,
  [string]$OpenRouterApiKey = $env:OPENROUTER_API_KEY,
  [string]$CerebrasApiKey = $env:CEREBRAS_API_KEY,
  [string]$MistralApiKey = $env:MISTRAL_API_KEY,
  [string]$SambaNovaApiKey = $env:SAMBANOVA_API_KEY,
  [string]$HfToken = $env:HF_TOKEN,
  [string]$AiProvider = "auto",
  [string]$AiFallbackOrder = "gemini,groq,openrouter,cerebras,mistral,sambanova,huggingface,cloudflare,custom,openai,bedrock",
  [string]$GeminiModel = "gemini-2.5-flash",
  [string]$GeminiFallbackModels = "gemini-2.5-flash-lite,gemini-2.0-flash,gemini-2.0-flash-lite",
  [int]$TimeoutSeconds = 30,
  [switch]$SkipUpload
)

$ErrorActionPreference = "Stop"
$BackendDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ResolvedZip = [System.IO.Path]::GetFullPath((Join-Path $BackendDir $ZipPath))

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " Deploy AWS Lambda - Doar & Guardar 2.0 (Dora IA + ML)" -ForegroundColor Cyan
Write-Host " Função: $FunctionName | Região: $Region" -ForegroundColor Cyan
Write-Host " Pacote: $ResolvedZip" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Atualiza o pacote ZIP preservando handlers/roteador de produção e injetando os módulos da Dora 2.0
$pyScript = @'
import io
import os
import pathlib
import sys
import zipfile

zip_path = pathlib.Path(sys.argv[1])
backend_dir = pathlib.Path(sys.argv[2])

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
            alvo = substituicoes[nome]
            zout.write(alvo, arcname=nome)
            escritos.add(nome)
        else:
            zout.writestr(info, zin.read(nome))
            escritos.add(nome)

    for nome, alvo in substituicoes.items():
        if nome not in escritos:
            zout.write(alvo, arcname=nome)
            escritos.add(nome)

zip_path.write_bytes(buf.getvalue())
print(f"[OK] ZIP atualizado com {len(escritos)} entradas (stdlib + boto3, sem .env/__pycache__).")
'@

$tmpPy = [System.IO.Path]::GetTempFileName() + ".py"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($tmpPy, $pyScript, $utf8NoBom)
try {
  python $tmpPy $ResolvedZip $BackendDir
  if ($LASTEXITCODE -ne 0) { throw "Falha ao empacotar ZIP da Lambda." }
} finally {
  if (Test-Path $tmpPy) { Remove-Item -Force $tmpPy }
}

if ($SkipUpload) {
  Write-Host "[INFO] -SkipUpload informado: pacote atualizado localmente sem envio para a AWS." -ForegroundColor Yellow
  exit 0
}

if (-not (Get-Command aws -ErrorAction SilentlyContinue)) {
  throw "AWS CLI ('aws') não encontrado no PATH. Instale ou faça upload manual de $ResolvedZip no Console AWS ($Region)."
}

# 2. Envia o código ZIP atualizado para a AWS Lambda
Write-Host "[1/3] Enviando código atualizado para AWS Lambda..." -ForegroundColor Green
aws lambda update-function-code `
  --function-name $FunctionName `
  --zip-file "fileb://$ResolvedZip" `
  --region $Region | Out-Null

aws lambda wait function-updated --function-name $FunctionName --region $Region

# 3. Faz merge seguro das variáveis de ambiente existentes + configurações da Dora 2.0
Write-Host "[2/3] Atualizando timeout ($TimeoutSeconds s) e variáveis de ambiente..." -ForegroundColor Green
$configJson = aws lambda get-function-configuration --function-name $FunctionName --region $Region
$configObj = $configJson | ConvertFrom-Json

$envMap = @{}
if ($configObj.Environment -and $configObj.Environment.Variables) {
  $configObj.Environment.Variables.PSObject.Properties | ForEach-Object {
    $envMap[$_.Name] = [string]$_.Value
  }
}

$envMap["DORA_AI_PROVIDER"] = $AiProvider
$envMap["DORA_AI_FALLBACK_ORDER"] = $AiFallbackOrder
$envMap["GEMINI_MODEL"] = $GeminiModel
$envMap["GEMINI_FALLBACK_MODELS"] = $GeminiFallbackModels
$envMap["DORA_ENABLE_WEB_RECIPES"] = "true"
$envMap["DORA_LLM_TIMEOUT_SEGUNDOS"] = "14"
if (-not [string]::IsNullOrWhiteSpace($GeminiApiKey)) { $envMap["GEMINI_API_KEY"] = $GeminiApiKey.Trim() }
if (-not [string]::IsNullOrWhiteSpace($GroqApiKey)) { $envMap["GROQ_API_KEY"] = $GroqApiKey.Trim() }
if (-not [string]::IsNullOrWhiteSpace($OpenRouterApiKey)) { $envMap["OPENROUTER_API_KEY"] = $OpenRouterApiKey.Trim() }
if (-not [string]::IsNullOrWhiteSpace($CerebrasApiKey)) { $envMap["CEREBRAS_API_KEY"] = $CerebrasApiKey.Trim() }
if (-not [string]::IsNullOrWhiteSpace($MistralApiKey)) { $envMap["MISTRAL_API_KEY"] = $MistralApiKey.Trim() }
if (-not [string]::IsNullOrWhiteSpace($SambaNovaApiKey)) { $envMap["SAMBANOVA_API_KEY"] = $SambaNovaApiKey.Trim() }
if (-not [string]::IsNullOrWhiteSpace($HfToken)) { $envMap["HF_TOKEN"] = $HfToken.Trim() }

$envPayload = @{ Variables = $envMap } | ConvertTo-Json -Compress -Depth 3
$tmpEnvFile = [System.IO.Path]::GetTempFileName()
[System.IO.File]::WriteAllText($tmpEnvFile, $envPayload, $utf8NoBom)
try {
  aws lambda update-function-configuration `
    --function-name $FunctionName `
    --timeout $TimeoutSeconds `
    --environment "file://$tmpEnvFile" `
    --region $Region | Out-Null
} finally {
  if (Test-Path $tmpEnvFile) { Remove-Item -Force $tmpEnvFile }
}

aws lambda wait function-updated --function-name $FunctionName --region $Region

# 4. Validação rápida na Function URL se configurada
Write-Host "[3/3] Redeploy concluído! Validando /api/dora (ping)..." -ForegroundColor Green
try {
  $urlInfo = aws lambda get-function-url-config --function-name $FunctionName --region $Region | ConvertFrom-Json
  if ($urlInfo.FunctionUrl) {
    $pingUrl = $urlInfo.FunctionUrl.TrimEnd("/") + "/api/dora"
    $pingResp = Invoke-RestMethod -Uri $pingUrl -Method POST -ContentType "application/json" -Body '{"modulo":"dora","acao":"ping"}'
    Write-Host "[OK] Dora online: versao=$($pingResp.versao_dora), provedor=$($pingResp.provedor_ia), modelo=$($pingResp.modelo_ia)" -ForegroundColor Cyan
  }
} catch {
  Write-Host "[AVISO] Não foi possível executar ping automático na Function URL: $($_.Exception.Message)" -ForegroundColor Yellow
}
