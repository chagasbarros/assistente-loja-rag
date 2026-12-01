// Envio do código de login pelo Resend, com uma chamada HTTP direta (sem SDK).
// Documentação: https://resend.com/docs/api-reference/emails/send-email
import { withRetry } from "./retry.js";

export async function enviarCodigo(email: string, codigo: string): Promise<void> {
  const chave = process.env.RESEND_API_KEY;

  if (!chave) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("RESEND_API_KEY não definida em produção.");
    }
    // Só em desenvolvimento: o código aparece no terminal para dar para testar
    // sem conta no Resend. É a única exceção à regra de não logar códigos
    // (decisão registrada no CLAUDE.md). O e-mail não é impresso.
    console.warn(`[DEV] RESEND_API_KEY ausente. Código de login: ${codigo}`);
    return;
  }

  const corpo = {
    from: process.env.EMAIL_FROM ?? "onboarding@resend.dev",
    to: [email],
    subject: `Seu código de acesso: ${codigo}`,
    text: [
      `Seu código de acesso ao Assistente da Loja é ${codigo}.`,
      "",
      "Ele vale por 10 minutos. Se você não pediu este código, ignore este e-mail.",
    ].join("\n"),
  };

  // withRetry repete em 429/500/503 e, ao desistir, lança ModelError com o
  // status. Quem chama decide a mensagem para o usuário.
  await withRetry(async () => {
    const resposta = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${chave}`, "content-type": "application/json" },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(15_000), // não deixa a requisição pendurada
    });
    if (!resposta.ok) {
      // Só o status: o corpo da resposta pode repetir o e-mail do destinatário.
      throw Object.assign(new Error(`Resend respondeu ${resposta.status}`), { status: resposta.status });
    }
  });
}
