/**
 * Adaptador de e-mail transacional (fase 5).
 *
 * Hoje só existe a implementação de log/dev: NÃO envia e-mail de
 * verdade. Fora de produção ela escreve o link de recuperação de senha
 * no log do servidor (para testar o fluxo localmente); em produção,
 * sem provedor configurado, loga só um aviso — nunca o link/token.
 *
 * Um provedor real (SMTP/SES/Resend...) entra implementando
 * EmailAdapter e sendo injetado em buildApp/server, sem mudar rotas.
 * O token em claro só trafega por aqui e pelo link enviado ao dono
 * do e-mail; no banco fica só o hash (password_resets.token_hash).
 */
export interface PasswordResetEmail {
  to: string;
  name: string;
  /** Token em claro (vai no link; nunca logar em produção). */
  token: string;
  expiresAt: Date;
}

export interface EmailAdapter {
  sendPasswordReset(input: PasswordResetEmail): Promise<void>;
}

export interface LogEmailAdapterOptions {
  /** true = NODE_ENV=production: nunca loga link/token. */
  production: boolean;
  /** Base do web p/ montar o link (env APP_BASE_URL). */
  appBaseUrl?: string;
  logger?: Pick<Console, "info" | "warn">;
}

export class LogEmailAdapter implements EmailAdapter {
  private readonly production: boolean;
  private readonly appBaseUrl: string;
  private readonly logger: Pick<Console, "info" | "warn">;

  constructor(options: LogEmailAdapterOptions) {
    this.production = options.production;
    this.appBaseUrl = (options.appBaseUrl ?? "http://localhost:5173")
      .replace(/\/+$/, "");
    this.logger = options.logger ?? console;
  }

  async sendPasswordReset(input: PasswordResetEmail): Promise<void> {
    if (this.production) {
      // Sem provedor real configurado o e-mail NÃO sai. Avisar sem
      // vazar token/link/e-mail no log.
      this.logger.warn(
        "[email] Recuperação de senha solicitada, mas nenhum provedor " +
        "de e-mail está configurado (adaptador de log em produção): " +
        "o link NÃO foi enviado. Configure um EmailAdapter real.",
      );
      return;
    }
    const link =
      `${this.appBaseUrl}/redefinir-senha/` +
      encodeURIComponent(input.token);
    this.logger.info(
      `[email:dev] Link de recuperação de senha para ${input.to} ` +
      `(expira em ${input.expiresAt.toISOString()}): ${link}`,
    );
  }
}
