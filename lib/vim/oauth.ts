export const AUTH_BASE =
  process.env.NEXT_PUBLIC_ENV === "production"
    ? "https://api.getvim.ai"
    : "https://api.stage.getvim.ai";

export interface OAuthTokens {
  accessToken: string;
  idToken?: string;
}

export interface RunOAuthLaunchFlowOptions {
  searchParams: URLSearchParams;
  // Scoped per app (UI vs Worker) so a stale CSRF token from one app's launch
  // can never be read back by the other's.
  csrfKeyPrefix: string;
  // Must match the redirect_uri registered for this app (e.g. "/launch" or "/worker").
  redirectPath: string;
  onExchanged: (tokens: OAuthTokens) => void | Promise<void>;
  onError: (message: string) => void;
  // Called when the URL carries neither launch_id nor code/state — e.g. the
  // Worker falls back to the SDK's own token_endpoint auto-fetch here instead
  // of treating it as an error. Defaults to onError when omitted.
  onNoLaunchContext?: () => void;
}

function csrfKey(prefix: string, launchId: string) {
  return `${prefix}_${launchId}`;
}

export async function runOAuthLaunchFlow(options: RunOAuthLaunchFlowOptions): Promise<void> {
  const { searchParams, csrfKeyPrefix, redirectPath, onExchanged, onError, onNoLaunchContext } = options;

  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const launchId = searchParams.get("launch_id");

  async function handleCallback(code: string, state: string) {
    const [stateLaunchId, csrfToken] = state.split(":");
    const storedCsrf = stateLaunchId
      ? sessionStorage.getItem(csrfKey(csrfKeyPrefix, stateLaunchId))
      : null;

    if (!stateLaunchId || !csrfToken || storedCsrf !== csrfToken) {
      onError("CSRF validation failed — re-launch the app.");
      return;
    }
    sessionStorage.removeItem(csrfKey(csrfKeyPrefix, stateLaunchId));

    const redirectUri = `${window.location.origin}${redirectPath}`;
    const response = await fetch("/api/auth/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, redirectUri }),
    });

    if (!response.ok) {
      onError("Token exchange failed — re-launch the app.");
      return;
    }

    const { accessToken, idToken } = await response.json();
    await onExchanged({ accessToken, idToken });
  }

  function handleLaunch(launchId: string) {
    const clientId = process.env.NEXT_PUBLIC_CLIENT_ID;
    if (!clientId) {
      onError("Missing NEXT_PUBLIC_CLIENT_ID.");
      return;
    }

    const csrfToken = crypto.randomUUID();
    sessionStorage.setItem(csrfKey(csrfKeyPrefix, launchId), csrfToken);

    const redirectUri = `${window.location.origin}${redirectPath}`;
    const authorizeUrl = new URL("/app-auth/authorize", AUTH_BASE);
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("launch", launchId);
    authorizeUrl.searchParams.set("client_id", clientId);
    authorizeUrl.searchParams.set("scope", "launch openid");
    authorizeUrl.searchParams.set("state", `${launchId}:${csrfToken}`);
    authorizeUrl.searchParams.set("redirect_uri", redirectUri);

    window.location.assign(authorizeUrl.toString());
  }

  if (code && state) {
    try {
      await handleCallback(code, state);
    } catch {
      onError("Unexpected error during token exchange.");
    }
  } else if (launchId) {
    handleLaunch(launchId);
  } else if (onNoLaunchContext) {
    onNoLaunchContext();
  } else {
    onError("Missing launch_id or code/state in URL.");
  }
}