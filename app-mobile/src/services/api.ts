// app-mobile/src/services/api.ts
export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL?.trim() ||
  'https://zqc7b27zwivnfyczo5kedb3vta0evazc.lambda-url.us-east-2.on.aws';

export class ApiRequestError extends Error {
  status?: number;
  payload?: unknown;

  constructor(mensagem: string, status?: number, payload?: unknown) {
    super(mensagem);
    this.name = 'ApiRequestError';
    this.status = status;
    this.payload = payload;
  }
}

interface RequisicaoHttpOptions {
  metodo?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  dados?: any;
  token?: string;
  timeoutMs?: number;
}

export async function requisicaoApi<T>(rota: string, options: RequisicaoHttpOptions = {}): Promise<T> {
  const { metodo = 'GET', dados, token, timeoutMs = 12000 } = options;
  const rotaFormatada = rota.startsWith('/') ? rota : `/${rota}`;
  const urlCompleta = `${API_BASE_URL}${rotaFormatada}`;

  console.log(`[CLIENTE AWS REAL] Disparando ${metodo} para: ${urlCompleta}`);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let resposta: Response;
  try {
    resposta = await fetch(urlCompleta, {
      method: metodo,
      headers,
      body: dados ? JSON.stringify(dados) : undefined,
      signal: controller.signal,
    });
  } catch (err: any) {
    clearTimeout(timer);
    if (err?.name === 'AbortError') {
      throw new Error('A conexão demorou muito para responder. Tente novamente.');
    }
    throw new Error('Não foi possível conectar. Verifique sua internet.');
  } finally {
    clearTimeout(timer);
  }

  // Lê como texto primeiro para proteger contra respostas não-JSON (como 502/504)
  const textoResposta = await resposta.text();
  let payload: any = {};

  try {
    payload = JSON.parse(textoResposta);
  } catch {
    payload = { mensagem: textoResposta || `Erro HTTP ${resposta.status}` };
  }

  if (!resposta.ok) {
    throw new ApiRequestError(
      payload.mensagem || payload.erro || `Falha na requisição: status ${resposta.status}`,
      resposta.status,
      payload
    );
  }

  return payload as T;
}
