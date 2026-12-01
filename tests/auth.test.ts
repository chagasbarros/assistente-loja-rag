import { describe, it, expect } from "vitest";
import {
  CODIGO_MAX_TENTATIVAS,
  gerarCodigo,
  gerarToken,
  hashSegredo,
  hashesIguais,
  situacaoCodigo,
} from "../src/auth.js";

// Segredo fixo só para os testes (no app ele vem de CODIGO_SEGREDO).
const SEGREDO = "segredo-de-teste-com-mais-de-32-caracteres";

describe("gerarCodigo", () => {
  it("sempre tem 6 dígitos, inclusive com zeros à esquerda", () => {
    for (let i = 0; i < 1000; i++) {
      expect(gerarCodigo()).toMatch(/^\d{6}$/);
    }
  });

  it("varia entre chamadas", () => {
    const codigos = new Set(Array.from({ length: 50 }, gerarCodigo));
    expect(codigos.size).toBeGreaterThan(40);
  });
});

describe("gerarToken", () => {
  it("gera 32 bytes em base64url (43 caracteres, seguro para cookie)", () => {
    const token = gerarToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(gerarToken()).not.toBe(token);
  });
});

describe("hashSegredo", () => {
  it("é determinístico e não contém o valor original", () => {
    const hash = hashSegredo("123456", SEGREDO);
    expect(hash).toBe(hashSegredo("123456", SEGREDO));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("123456");
  });

  it("muda quando o segredo muda", () => {
    expect(hashSegredo("123456", SEGREDO)).not.toBe(hashSegredo("123456", SEGREDO + "x"));
  });

  it("recusa segredo ausente ou curto", () => {
    const anterior = process.env.CODIGO_SEGREDO;
    process.env.CODIGO_SEGREDO = "curto";
    try {
      expect(() => hashSegredo("123456")).toThrow(/CODIGO_SEGREDO/);
    } finally {
      if (anterior === undefined) delete process.env.CODIGO_SEGREDO;
      else process.env.CODIGO_SEGREDO = anterior;
    }
  });
});

describe("hashesIguais", () => {
  it("compara hashes", () => {
    const a = hashSegredo("111111", SEGREDO);
    expect(hashesIguais(a, hashSegredo("111111", SEGREDO))).toBe(true);
    expect(hashesIguais(a, hashSegredo("111112", SEGREDO))).toBe(false);
  });

  it("devolve false (sem lançar erro) para tamanhos diferentes", () => {
    expect(hashesIguais("abc", "abcd")).toBe(false);
  });
});

describe("situacaoCodigo", () => {
  const agora = new Date("2026-12-01T12:00:00Z");
  const valido = { expira_em: new Date("2026-12-01T12:05:00Z"), tentativas: 0, usado_em: null };

  it("válido dentro do prazo", () => {
    expect(situacaoCodigo(valido, agora)).toBe("valido");
  });

  it("expirado depois do prazo (e exatamente no limite)", () => {
    expect(situacaoCodigo({ ...valido, expira_em: new Date("2026-12-01T11:59:59Z") }, agora)).toBe("expirado");
    expect(situacaoCodigo({ ...valido, expira_em: agora }, agora)).toBe("expirado");
  });

  it("bloqueado ao atingir o máximo de tentativas", () => {
    expect(situacaoCodigo({ ...valido, tentativas: CODIGO_MAX_TENTATIVAS - 1 }, agora)).toBe("valido");
    expect(situacaoCodigo({ ...valido, tentativas: CODIGO_MAX_TENTATIVAS }, agora)).toBe("bloqueado");
  });

  it("usado tem prioridade sobre os outros casos", () => {
    expect(situacaoCodigo({ ...valido, usado_em: agora, tentativas: 99 }, agora)).toBe("usado");
  });
});
