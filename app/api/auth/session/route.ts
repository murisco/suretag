import { NextRequest, NextResponse } from "next/server";
import { isAddress } from "viem";
import {
  consumeWalletChallenge,
  createWalletSession,
  getWalletSessionAddress,
  revokeWalletSession,
  WALLET_SESSION_COOKIE,
  WALLET_SESSION_MAX_AGE_SECONDS,
} from "@/lib/claims-db";

export const runtime = "nodejs";

function setSessionCookie(response: NextResponse, token: string) {
  response.cookies.set(WALLET_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: WALLET_SESSION_MAX_AGE_SECONDS,
  });
}

function clearSessionCookie(response: NextResponse) {
  response.cookies.set(WALLET_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function GET(request: NextRequest) {
  try {
    const address = await getWalletSessionAddress(request.cookies.get(WALLET_SESSION_COOKIE)?.value);
    return NextResponse.json({
      authenticated: Boolean(address),
      address,
    }, {
      headers: { "Cache-Control": "no-store, private" },
    });
  } catch (error) {
    console.error("SureTag wallet session read error", error);
    return NextResponse.json({ error: "Could not check the SureTag session." }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const address = typeof body.address === "string" ? body.address : "";
    if (!isAddress(address)) {
      return NextResponse.json({ error: "A valid wallet address is required." }, { status: 400 });
    }

    const authorized = await consumeWalletChallenge({
      address,
      action: "wallet-session",
      nonce: typeof body.nonce === "string" ? body.nonce : "",
      message: typeof body.message === "string" ? body.message : "",
      signature: typeof body.signature === "string" ? body.signature : "",
    });
    if (!authorized) {
      return NextResponse.json({ error: "Wallet session authorization expired or was invalid. Please reconnect." }, { status: 401 });
    }

    const oldToken = request.cookies.get(WALLET_SESSION_COOKIE)?.value;
    if (oldToken) await revokeWalletSession(oldToken);
    const session = await createWalletSession(address);
    const response = NextResponse.json({
      authenticated: true,
      address: address.toLowerCase(),
      expiresAt: session.expiresAt.toISOString(),
    });
    setSessionCookie(response, session.token);
    return response;
  } catch (error) {
    console.error("SureTag wallet session creation error", error);
    return NextResponse.json({ error: "Could not start a secure SureTag session." }, { status: 503 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await revokeWalletSession(request.cookies.get(WALLET_SESSION_COOKIE)?.value);
    const response = NextResponse.json({ authenticated: false });
    clearSessionCookie(response);
    return response;
  } catch (error) {
    console.error("SureTag wallet session revoke error", error);
    const response = NextResponse.json({ error: "Could not close the SureTag session." }, { status: 503 });
    clearSessionCookie(response);
    return response;
  }
}
