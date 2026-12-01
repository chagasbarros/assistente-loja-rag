// Login sem senha: funções PURAS (sem banco, sem rede), fáceis de testar.
// As rotas que usam estas funções ficam em src/rotas/auth.ts.
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export const CODIGO_VALIDADE_MS = 10 * 60 * 1000; // o código vale 10 minutos
export const CODIGO_MAX_TENTATIVAS = 5;
export const SESSAO_VALIDADE_MS = 30 * 24 * 60 * 60 * 1000; // sessão de 30 dias

// 6 dígitos, com zeros à esquerda ("004213"). randomInt usa um gerador
// criptográfico; Math.random() seria previsível.
export function gerarCodigo(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

// Token de sessão: 32 bytes aleatórios (256 bits) em texto seguro para cookie.
export function gerarToken(): string {
  return randomBytes(32).toString("base64url");
}

// HMAC-SHA256 com um segredo do servidor (CODIGO_SEGREDO). Guardamos só este
// hash no banco. Sem o segredo, quem copiar o banco não consegue testar os
// 1 milhão de códigos possíveis offline.
export function hashSegredo(valor: string, segredo = lerSegredo()): string {
  return createHmac("sha256", segredo).update(valor).digest("hex");
}

// Compara dois hashes em tempo constante: uma comparação comum (===) para no
// primeiro caractere diferente, e medir esse tempo vaza informação.
export function hashesIguais(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export interface RegistroCodigo {
  expira_em: Date;
  tentativas: number;
  usado_em: Date | null;
}

export type SituacaoCodigo = "valido" | "expirado" | "usado" | "bloqueado";

// Diz se o código ainda pode ser conferido. Não olha o código em si.
export function situacaoCodigo(registro: RegistroCodigo, agora = new Date()): SituacaoCodigo {
  if (registro.usado_em !== null) return "usado";
  if (registro.tentativas >= CODIGO_MAX_TENTATIVAS) return "bloqueado";
  if (registro.expira_em.getTime() <= agora.getTime()) return "expirado";
  return "valido";
}

function lerSegredo(): string {
  const segredo = process.env.CODIGO_SEGREDO;
  if (!segredo || segredo.length < 32) {
    throw new Error("Defina CODIGO_SEGREDO no .env com pelo menos 32 caracteres (veja .env.example).");
  }
  return segredo;
}
