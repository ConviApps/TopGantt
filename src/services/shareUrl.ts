import type { TopGanttProject } from "../engine/types.ts";
import {
  validateProjectJson,
  type ValidationIssue,
} from "../engine/validator.ts";

export const DEFAULT_PUBLIC_APP_URL = "https://conviapps.github.io/TopGantt/";
export const SAFE_SHARE_URL_MAX_LENGTH = 32_000;

export interface ShareUrlEncodeResult {
  url: string;
  payload: string;
  urlLength: number;
  exceedsRecommendedLength: boolean;
}

export interface ShareUrlDecodeResult {
  found: boolean;
  valid: boolean;
  project?: TopGanttProject;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(b64url.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function streamTransformBytes(
  input: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  const writePromise = writer
    .write(input as unknown as BufferSource)
    .then(() => writer.close());

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      chunks.push(value);
      totalLength += value.byteLength;
    }
  }

  await writePromise;

  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Strips embedded Base64 Data URLs from avatars/logo so a large project fits
 * compactly inside a URL `#data=` hash (reverting to deterministic initials fallback).
 */
export function stripProjectDataUrls(
  project: TopGanttProject,
): TopGanttProject {
  return {
    ...project,
    project: {
      ...project.project,
      logo: project.project.logo?.startsWith("data:")
        ? null
        : project.project.logo,
    },
    members: project.members?.map((m) => ({
      ...m,
      avatar: m.avatar?.startsWith("data:") ? null : m.avatar,
    })),
  };
}

/**
 * Encodes a TopGantt project into a compact `#data=` URL hash payload
 * (`v1z.<base64url-deflate>` when `CompressionStream` is available, else `v1.<base64url>`).
 */
export async function encodeProjectToHashPayload(
  project: TopGanttProject,
): Promise<string> {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(project));

  if (typeof CompressionStream === "function") {
    const compressed = await streamTransformBytes(
      jsonBytes,
      new CompressionStream("deflate-raw"),
    );
    return `v1z.${bytesToBase64Url(compressed)}`;
  }

  return `v1.${bytesToBase64Url(jsonBytes)}`;
}

/**
 * Builds a complete `#data=...` TopGantt share/launch URL.
 */
export async function encodeProjectShareUrl(
  project: TopGanttProject,
  options: {
    baseUrl?: string;
    stripAvatars?: boolean;
  } = {},
): Promise<ShareUrlEncodeResult> {
  const baseUrl = options.baseUrl ?? DEFAULT_PUBLIC_APP_URL;
  const source = options.stripAvatars
    ? stripProjectDataUrls(project)
    : project;
  const payload = await encodeProjectToHashPayload(source);
  const normalizedBase = baseUrl.split("#")[0];
  const url = `${normalizedBase}#data=${payload}`;

  return {
    url,
    payload,
    urlLength: url.length,
    exceedsRecommendedLength: url.length > SAFE_SHARE_URL_MAX_LENGTH,
  };
}

function extractHashParam(trimmedHash: string, key: string): string | null {
  const prefix = `${key}=`;
  for (const segment of trimmedHash.split("&")) {
    if (segment.startsWith(prefix)) {
      const rawValue = segment.slice(prefix.length);
      return decodeURIComponent(rawValue);
    }
  }
  return null;
}

/**
 * Parses `#data=...` or `#json=...` from `window.location.hash`, decodes/decompresses
 * the payload, and validates it strictly against `schemaVersion: "1.0"`.
 */
export async function decodeProjectFromUrlHash(
  rawHash: string,
): Promise<ShareUrlDecodeResult> {
  const trimmed = rawHash.replace(/^#/, "").trim();
  if (!trimmed) {
    return { found: false, valid: false, errors: [], warnings: [] };
  }

  let dataParam: string | null = null;
  let jsonParam: string | null = null;
  try {
    dataParam = extractHashParam(trimmed, "data");
    jsonParam = extractHashParam(trimmed, "json");
  } catch (err) {
    return {
      found: true,
      valid: false,
      errors: [
        {
          path: "(url)",
          message: `Malformed URL hash encoding: ${
            err instanceof Error ? err.message : "invalid URI sequence"
          }`,
        },
      ],
      warnings: [],
    };
  }

  if (!dataParam && !jsonParam) {
    return { found: false, valid: false, errors: [], warnings: [] };
  }

  let jsonText: string;

  try {
    if (dataParam) {
      if (dataParam.startsWith("v1z.")) {
        if (typeof DecompressionStream !== "function") {
          return {
            found: true,
            valid: false,
            errors: [
              {
                path: "(url)",
                message:
                  "This browser does not support DecompressionStream for compressed #data= links.",
              },
            ],
            warnings: [],
          };
        }
        const compressedBytes = base64UrlToBytes(dataParam.slice(4));
        const rawBytes = await streamTransformBytes(
          compressedBytes,
          new DecompressionStream("deflate-raw"),
        );
        jsonText = new TextDecoder().decode(rawBytes);
      } else if (dataParam.startsWith("v1.")) {
        const rawBytes = base64UrlToBytes(dataParam.slice(3));
        jsonText = new TextDecoder().decode(rawBytes);
      } else {
        // Fallback: try raw base64url UTF-8 JSON
        const rawBytes = base64UrlToBytes(dataParam);
        jsonText = new TextDecoder().decode(rawBytes);
      }
    } else {
      jsonText = jsonParam!;
    }
  } catch (err) {
    return {
      found: true,
      valid: false,
      errors: [
        {
          path: "(url)",
          message: `Failed to decode #data= URL payload: ${
            err instanceof Error ? err.message : "corrupted payload"
          }`,
        },
      ],
      warnings: [],
    };
  }

  const validation = validateProjectJson(jsonText);
  return {
    found: true,
    valid: validation.valid,
    project: validation.data,
    errors: validation.errors,
    warnings: validation.warnings,
  };
}
