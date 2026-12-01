// Chat da demonstração (seção "Experimente" da landing): pergunta sobre a
// loja fictícia em POST /perguntar, sem login e sem histórico.
import {
  $,
  ErroApi,
  adicionarBalao,
  ligarCampoPergunta,
  mostrarErro,
  mostrarResposta,
  ocupado,
  postJson,
  type Answer,
} from "./comum.js";

export function iniciarDemo(): void {
  const mensagens = $<HTMLElement>("#demo-mensagens");
  const formulario = $<HTMLFormElement>("#demo-formulario");
  const campo = $<HTMLTextAreaElement>("#demo-pergunta");
  const botao = $<HTMLButtonElement>("#demo-enviar");

  async function enviar(pergunta: string): Promise<void> {
    adicionarBalao(mensagens, "usuario", pergunta);
    const balao = adicionarBalao(mensagens, "assistente", "Pensando…");
    balao.classList.add("pensando");
    ocupado(campo, botao, true);

    try {
      const dados = await postJson<Answer>("/perguntar", { pergunta });
      mostrarResposta(balao, dados.resposta, dados.fontes);
    } catch (err) {
      mostrarErro(balao, err instanceof ErroApi ? err.message : "Algo deu errado.");
    } finally {
      ocupado(campo, botao, false);
      balao.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  ligarCampoPergunta({
    formulario,
    campo,
    contador: $("#demo-contador"),
    aviso: $("#demo-aviso"),
    aoEnviar: (pergunta) => void enviar(pergunta),
  });

  // Botões de pergunta de exemplo.
  mensagens.querySelectorAll<HTMLButtonElement>(".exemplo").forEach((b) => {
    b.addEventListener("click", () => {
      if (!botao.disabled) void enviar(b.textContent ?? "");
    });
  });
}
