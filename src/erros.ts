// Erro com status HTTP e mensagem pensada para o usuário. As rotas lançam
// `new ErroHttp(401, "Faça login para continuar.")` e o setErrorHandler do
// server.ts responde { erro: mensagem } com esse status.
// A mensagem vai para o cliente: nunca coloque dados internos nela.
export class ErroHttp extends Error {
  status: number;

  constructor(status: number, mensagem: string) {
    super(mensagem);
    this.name = "ErroHttp";
    this.status = status;
  }
}
