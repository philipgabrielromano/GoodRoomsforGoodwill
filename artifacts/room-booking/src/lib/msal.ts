import {
  PublicClientApplication,
  type Configuration,
  type PopupRequest,
} from "@azure/msal-browser";

const tenantId = import.meta.env.VITE_MS_TENANT_ID as string | undefined;
const clientId = import.meta.env.VITE_MS_CLIENT_ID as string | undefined;

export function isMsalConfigured(): boolean {
  return !!(tenantId && clientId);
}

let _msalInstance: PublicClientApplication | null = null;

function getMsalConfig(): Configuration {
  return {
    auth: {
      clientId: clientId ?? "",
      authority: `https://login.microsoftonline.com/${tenantId ?? "common"}`,
      redirectUri: `${window.location.origin}/blank.html`,
    },
    cache: {
      cacheLocation: "sessionStorage",
    },
  };
}

export async function getMsalInstance(): Promise<PublicClientApplication> {
  if (!_msalInstance) {
    _msalInstance = new PublicClientApplication(getMsalConfig());
    await _msalInstance.initialize();
  }
  return _msalInstance;
}

/**
 * Opens a Microsoft login popup, completes PKCE flow, and returns
 * a Graph-scoped access token for the authenticated user.
 */
export async function signInWithMicrosoft(): Promise<string> {
  const instance = await getMsalInstance();

  const loginRequest: PopupRequest = {
    scopes: ["https://graph.microsoft.com/User.Read"],
    prompt: "select_account",
  };

  const loginResult = await instance.loginPopup(loginRequest);
  console.log("[MSAL] loginPopup result", {
    hasAccessToken: !!loginResult.accessToken,
    scopes: loginResult.scopes,
    account: loginResult.account?.username,
    tenantId: loginResult.tenantId,
  });

  if (loginResult.accessToken) {
    return loginResult.accessToken;
  }

  // Fallback: explicitly request the access token via another popup if the
  // login flow didn't include one. Silent acquisition is intentionally not
  // used here because it relies on hidden iframes, which are blocked when
  // the app itself is rendered inside an iframe (e.g. the Replit preview).
  const interactive = await instance.acquireTokenPopup({
    scopes: ["https://graph.microsoft.com/User.Read"],
    account: loginResult.account,
  });
  return interactive.accessToken;
}
