import { randomBytes } from "node:crypto";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { BRAND } from "@/lib/brand";
import { decrypt, encrypt } from "@/lib/crypto";
import {
  getBeloConnection,
  getOAuthClient,
  saveOAuthClient,
  saveOAuthPending,
  takeOAuthPending,
  upsertBeloConnection,
} from "@/lib/db/queries";

function appUrl() {
  const url = process.env.NEXT_PUBLIC_APP_URL;
  if (!url) throw new Error("NEXT_PUBLIC_APP_URL no configurada");
  return url.replace(/\/$/, "");
}

function oauthEnvId() {
  return process.env.NODE_ENV === "production" ? "prod" : "dev";
}

export type BeloOAuthProviderOptions = {
  /** Usuario ya autenticado en nuestra app (tokens persistidos). */
  userId?: string;
  /** State OAuth del callback (para recuperar code_verifier). */
  pendingState?: string;
  /** Si true, saveTokens no escribe en DB (se captura en memoria). */
  deferTokenPersist?: boolean;
};

/**
 * OAuthClientProvider del SDK MCP, persistiendo cliente/tokens/PKCE en Supabase.
 * En servidor, redirectToAuthorization solo guarda la URL (no navega).
 */
export class BeloOAuthProvider implements OAuthClientProvider {
  private _userId?: string;
  private _pendingState?: string;
  private _codeVerifier?: string;
  private _tokens?: OAuthTokens;
  private _clientInformation?: OAuthClientInformationMixed;
  private _authorizationUrl?: URL;
  private _stateValue: string;
  private deferTokenPersist: boolean;
  private scopesOk = true;

  constructor(opts: BeloOAuthProviderOptions = {}) {
    this._userId = opts.userId;
    this._pendingState = opts.pendingState;
    this.deferTokenPersist = opts.deferTokenPersist ?? false;
    this._stateValue = opts.pendingState ?? randomBytes(24).toString("hex");
  }

  get redirectUrl(): string {
    return `${appUrl()}/api/belo/callback`;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: BRAND.name,
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  state(): string {
    return this._stateValue;
  }

  get authorizationUrl(): URL | undefined {
    return this._authorizationUrl;
  }

  get capturedTokens(): OAuthTokens | undefined {
    return this._tokens;
  }

  setUserId(userId: string) {
    this._userId = userId;
  }

  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    if (this._clientInformation) return this._clientInformation;
    const stored = await getOAuthClient(oauthEnvId());
    if (stored) {
      this._clientInformation = stored as OAuthClientInformationMixed;
    }
    return this._clientInformation;
  }

  async saveClientInformation(
    clientInformation: OAuthClientInformationMixed,
  ): Promise<void> {
    this._clientInformation = clientInformation;
    await saveOAuthClient(oauthEnvId(), clientInformation);
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    if (this._tokens) return this._tokens;
    if (!this._userId) return undefined;
    const row = await getBeloConnection(this._userId);
    if (!row?.tokens_encrypted) return undefined;
    this._tokens = JSON.parse(decrypt(row.tokens_encrypted)) as OAuthTokens;
    this.scopesOk = row.scopes_ok;
    return this._tokens;
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    this._tokens = tokens;
    if (this.deferTokenPersist || !this._userId) return;
    await upsertBeloConnection({
      userId: this._userId,
      tokensEncrypted: encrypt(JSON.stringify(tokens)),
      scopesOk: this.scopesOk,
      status: "connected",
    });
  }

  /** Persiste tokens capturados tras conocer el userId (flujo login). */
  async persistCapturedTokens(userId: string, scopesOk: boolean) {
    if (!this._tokens) {
      throw new Error("No hay tokens para persistir");
    }
    this._userId = userId;
    this.scopesOk = scopesOk;
    this.deferTokenPersist = false;
    await this.saveTokens(this._tokens);
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    this._authorizationUrl = authorizationUrl;
  }

  async saveCodeVerifier(codeVerifier: string): Promise<void> {
    this._codeVerifier = codeVerifier;
    await saveOAuthPending(this._stateValue, codeVerifier);
  }

  async codeVerifier(): Promise<string> {
    if (this._codeVerifier) return this._codeVerifier;
    const state = this._pendingState ?? this._stateValue;
    const stored = await takeOAuthPending(state);
    if (!stored) {
      throw new Error("code_verifier OAuth no encontrado o vencido");
    }
    this._codeVerifier = stored;
    return stored;
  }
}
