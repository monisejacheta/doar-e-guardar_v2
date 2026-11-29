// src/utils/formValidation.ts
import { parseDataLocal } from './dateValidation';

export interface ErroValidacaoCampo {
  campo: string;
  detalhe: string;
}

export type TipoModalValidacao = 'erro' | 'aviso' | 'sucesso';

export interface EstadoModalValidacao {
  visivel: boolean;
  titulo: string;
  subtitulo?: string;
  mensagem?: string;
  erros?: ErroValidacaoCampo[];
  tipo?: TipoModalValidacao;
}

export const ESTADO_MODAL_VALIDACAO_INICIAL: EstadoModalValidacao = {
  visivel: false,
  titulo: '',
  subtitulo: '',
  mensagem: '',
  erros: [],
  tipo: 'erro',
};

export function validarEmailFormato(email: string): boolean {
  const limpo = (email || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(limpo);
}

export function validarListaEmails(texto: string): {
  validos: string[];
  invalidos: string[];
} {
  const itens = (texto || '')
    .split(/[,;]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  const validos: string[] = [];
  const invalidos: string[] = [];

  itens.forEach((item) => {
    if (validarEmailFormato(item)) {
      validos.push(item);
    } else {
      invalidos.push(item);
    }
  });

  return { validos, invalidos };
}

export function validarCpfDigitos(valor: string): boolean {
  const digitos = (valor || '').replace(/\D/g, '');
  return digitos.length === 11 && !/^(\d)\1{10}$/.test(digitos);
}

export function validarCnpjDigitos(valor: string): boolean {
  const digitos = (valor || '').replace(/\D/g, '');
  return digitos.length === 14 && !/^(\d)\1{13}$/.test(digitos);
}

export function validarTelefoneDigitos(valor: string): boolean {
  const digitos = (valor || '').replace(/\D/g, '');
  return digitos.length === 10 || digitos.length === 11;
}

export function validarDataRealDDMMAAAA(valor: string): boolean {
  const limpo = (valor || '').trim();
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(limpo)) {
    return false;
  }
  return parseDataLocal(limpo) !== null;
}

export function criarEstadoErroValidacao(
  erros: ErroValidacaoCampo[],
  titulo?: string,
  subtitulo?: string,
): EstadoModalValidacao {
  return {
    visivel: true,
    titulo:
      titulo ||
      (erros.length === 1
        ? 'Verifique o campo obrigatório'
        : 'Verifique os campos obrigatórios'),
    subtitulo:
      subtitulo ||
      (erros.length === 1
        ? 'Corrija o item abaixo antes de concluir:'
        : 'Corrija os itens abaixo antes de concluir:'),
    mensagem: undefined,
    erros,
    tipo: 'erro',
  };
}

export function criarEstadoAvisoModal(
  titulo: string,
  mensagem: string,
  tipo: TipoModalValidacao = 'erro',
): EstadoModalValidacao {
  return {
    visivel: true,
    titulo,
    subtitulo: undefined,
    mensagem,
    erros: [],
    tipo,
  };
}
