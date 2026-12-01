import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { ErroArquivo, csvToText, extractText, jsonToText, nomeSeguro } from "../src/extract.js";

const buf = (texto: string) => Buffer.from(texto, "utf8");

describe("extractText", () => {
  it("lê .md e .txt como estão, sem o BOM do início", async () => {
    expect(await extractText("a.md", buf("# Troca\n\nAté 30 dias."))).toBe("# Troca\n\nAté 30 dias.");
    expect(await extractText("a.TXT", buf("\uFEFFolá"))).toBe("olá");
  });

  it("recusa formato desconhecido com ErroArquivo", async () => {
    await expect(extractText("planilha.xlsx", buf("x"))).rejects.toBeInstanceOf(ErroArquivo);
    await expect(extractText("sem-extensao", buf("x"))).rejects.toThrow(/sem extensão/);
  });

  it("extrai o texto de um PDF", async () => {
    const pdf = readFileSync("tests/fixtures/politica.pdf");
    const texto = await extractText("politica.pdf", pdf);
    expect(texto).toContain("trocar o produto em ate 30 dias corridos");
  });

  it("recusa PDF corrompido com mensagem clara", async () => {
    await expect(extractText("ruim.pdf", buf("isto não é um pdf"))).rejects.toThrow(/Não foi possível ler o PDF/);
  });
});

describe("csvToText", () => {
  it("formato FAQ (pergunta,resposta)", () => {
    expect(csvToText("pergunta,resposta\nTem frete grátis?,Acima de R$ 200.\nAceita Pix?,Sim.")).toBe(
      "Pergunta: Tem frete grátis?\nResposta: Acima de R$ 200.\n\nPergunta: Aceita Pix?\nResposta: Sim.",
    );
  });

  it("qualquer outro CSV vira 'coluna: valor', pulando células vazias", () => {
    expect(csvToText("produto,prazo,obs\nTênis,30 dias,\nCamisa,7 dias,sem etiqueta")).toBe(
      "produto: Tênis\nprazo: 30 dias\n\nproduto: Camisa\nprazo: 7 dias\nobs: sem etiqueta",
    );
  });

  it("recusa CSV quebrado ou sem dados", () => {
    expect(() => csvToText('a,b\n"aberto,1')).toThrow(ErroArquivo);
    expect(() => csvToText("pergunta,resposta\n")).toThrow(/sem linhas/);
  });
});

describe("jsonToText", () => {
  it("lista de tickets (assunto, resolucao)", () => {
    expect(jsonToText('[{"assunto":"Atraso","resolucao":"Reenvio"}]')).toBe("Ticket: Atraso\nResolução: Reenvio");
  });

  it("lista de outros objetos vira 'chave: valor'", () => {
    expect(jsonToText('[{"produto":"Tênis","tamanhos":[38,39]}]')).toBe("produto: Tênis\ntamanhos: [38,39]");
  });

  it("recusa JSON inválido ou que não é lista de objetos", () => {
    expect(() => jsonToText("{nao é json")).toThrow(/JSON inválido/);
    expect(() => jsonToText('{"assunto":"x"}')).toThrow(/lista de objetos/);
    expect(() => jsonToText("[1, 2]")).toThrow(/lista de objetos/);
  });
});

describe("nomeSeguro", () => {
  it("mantém acentos, espaços, ponto, hífen e sublinhado", () => {
    expect(nomeSeguro("Política de Troca_v2-final.pdf")).toBe("Política de Troca_v2-final.pdf");
  });

  it("remove pastas e caracteres que quebrariam o prompt ou o HTML", () => {
    expect(nomeSeguro("C:\\Users\\ana\\docs\\faq.csv")).toBe("faq.csv");
    expect(nomeSeguro('../../x" onload="<b>.md')).toBe("x_ onload___b_.md");
    expect(nomeSeguro("...oculto.txt")).toBe("oculto.txt");
    expect(nomeSeguro("")).toBe("arquivo");
  });

  it("limita o tamanho mantendo a extensão", () => {
    const nome = nomeSeguro("a".repeat(300) + ".pdf");
    expect(nome.length).toBe(120);
    expect(nome.endsWith(".pdf")).toBe(true);
  });
});
