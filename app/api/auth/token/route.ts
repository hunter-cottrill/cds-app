import { NextResponse } from "next/server";

const TOKEN_BASE =
  process.env.NEXT_PUBLIC_ENV === "production"
    ? "https://api.getvim.ai"
    : "https://api.stage.getvim.ai";

export async function POST(request: Request) {
  let body: { code?: unknown; redirectUri?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { code, redirectUri } = body;
  if (typeof code !== "string" || !code) {
    return NextResponse.json({ error: "Missing code" }, { status: 400 });
  }

  const clientId = process.env.NEXT_PUBLIC_CLIENT_ID;
  const clientSecret = process.env.CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
  }

  let tokenResponse: Response;
  try {
    tokenResponse = await fetch(`${TOKEN_BASE}/app-auth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        client_secret: clientSecret,
        ...(typeof redirectUri === "string" ? { redirect_uri: redirectUri } : {}),
      }),
    });
  } catch {
    return NextResponse.json({ error: "Token exchange request failed" }, { status: 502 });
  }

  if (!tokenResponse.ok) {
    return NextResponse.json({ error: "Token exchange failed" }, { status: 502 });
  }

  const data = await tokenResponse.json();
  return NextResponse.json({
    accessToken: data.access_token,
    idToken: data.id_token,
  });
}