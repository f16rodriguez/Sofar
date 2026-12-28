// The little that the reader routes share. They take plain form posts, so
// following someone works with no script on the page.

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { serviceClient } from "../supabase";
import { siteOrigin } from "../site";
import { COOKIE_OPTIONS } from "../cookies";
import { READER_COOKIE, READER_COOKIE_SECONDS, readerCookie, readerFrom, type Reader } from "./readers";

export async function currentReader(): Promise<Reader | null> {
  return readerFrom(serviceClient(), (await cookies()).get(READER_COOKIE)?.value);
}

/** Back to one of our own pages, with a word about what happened. */
export function back(request: Request, path: string, note?: Record<string, string>): NextResponse {
  const query = note ? `?${new URLSearchParams(note)}` : "";
  return NextResponse.redirect(`${siteOrigin(request.headers, request.url)}${path}${query}`, 303);
}

export function remember(response: NextResponse, readerId: string): NextResponse {
  response.cookies.set(READER_COOKIE, readerCookie(readerId), {
    ...COOKIE_OPTIONS,
    maxAge: READER_COOKIE_SECONDS,
  } as Parameters<typeof response.cookies.set>[2]);
  return response;
}

export function clientAddress(headers: Headers): string {
  return headers.get("x-nf-client-connection-ip") ?? headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
}
