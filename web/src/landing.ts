// Landing page: liga o chat da demonstração e ajusta o botão do topo se a
// pessoa já estiver logada.
import "./style.css";
import { $, usuarioLogado } from "./comum.js";
import { iniciarDemo } from "./demo.js";

iniciarDemo();

// Quem já tem sessão vai direto para o painel em vez de "Entrar".
void usuarioLogado().then((email) => {
  if (!email) return;
  const link = $<HTMLAnchorElement>("#nav-conta");
  link.textContent = "Abrir meu painel";
  link.href = "/app.html";
});
