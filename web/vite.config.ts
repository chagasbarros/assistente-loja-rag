import { defineConfig } from "vite";

// Em desenvolvimento, o navegador fala só com o Vite (localhost:5173) e o Vite
// repassa as chamadas da API para localhost:3000. Como o navegador vê uma
// origem só, não há problema de CORS, e o cookie de sessão funciona igual.
export default defineConfig({
  server: {
    proxy: {
      "/perguntar": "http://localhost:3000",
      "/saude": "http://localhost:3000",
      "/api": "http://localhost:3000",
    },
  },
  build: {
    // Site com 3 páginas (multipágina): cada HTML vira uma página em web/dist.
    // Os caminhos são relativos à pasta web/ (de onde o Vite roda).
    rolldownOptions: {
      input: {
        landing: "index.html",
        entrar: "entrar.html",
        app: "app.html",
      },
    },
  },
});
