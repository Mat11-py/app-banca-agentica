/** Error de negocio del perfil por proyecto, con mensaje apto para el usuario. */
export class ProjectError extends Error {
  moneyMoved = false;
  userMessage: string;
  nextAction: string;
  status: number;
  constructor(message: string, nextAction = "Revisa los datos y prueba de nuevo.", status = 400) {
    super(message);
    this.userMessage = message;
    this.nextAction = nextAction;
    this.status = status;
  }
}

export function projectErrorStatus(err: unknown): number {
  return err instanceof ProjectError ? err.status : 400;
}
