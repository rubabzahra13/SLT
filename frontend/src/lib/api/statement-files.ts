import { apiClient, ApiClientError } from "./client";
import {
  sha256Hex,
  type PackedStatementFile,
} from "@/lib/statement-delivery";

/**
 * Storage missing (503) or full (507) — caller may fall back to a browser
 * build / Gmail attachment when the period is small enough.
 */
export class StatementStorageUnavailableError extends Error {
  public status: number;

  constructor(message: string, status = 503) {
    super(message);
    this.name = "StatementStorageUnavailableError";
    this.status = status;
  }
}

/** True when assemble/prepare should try a local browser path instead. */
export function isStatementStorageFallbackable(err: unknown): boolean {
  if (err instanceof StatementStorageUnavailableError) return true;
  return (
    err instanceof ApiClientError &&
    (err.status === 503 || err.status === 507)
  );
}

export function statementStorageFailureMessage(err: unknown): string {
  if (err instanceof ApiClientError && err.status === 507) {
    return (
      err.message ||
      "Statement storage is full. Try again in a moment, or use a smaller period."
    );
  }
  if (err instanceof StatementStorageUnavailableError && err.status === 507) {
    return err.message;
  }
  if (err instanceof Error && err.message) return err.message;
  return "Statement storage is unavailable. Try again in a moment.";
}

export type StatementFileKind = "payroll" | "schedule";

export type StatementFileLink = {
  downloadUrl: string;
  expiresAt: string | null;
  filename: string;
  /** True when identical bytes were already stored — no upload happened. */
  reused: boolean;
};

type PrepareResponse = {
  path: string;
  upload_url: string | null;
  download_url: string | null;
  expires_at: string | null;
};

type LinkResponse = {
  download_url: string;
  expires_at: string;
};

const SIGN_TIMEOUT_MS = 15_000;

function authHeaders(token?: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Assume ≥256 KB/s upstream; bounded so a dead socket can't hang Send. */
function uploadTimeoutMs(byteLength: number): number {
  return Math.min(180_000, 30_000 + Math.ceil(byteLength / (256 * 1024)) * 1000);
}

async function uploadToSignedUrl(
  uploadUrl: string,
  file: PackedStatementFile
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), uploadTimeoutMs(file.bytes.length));
  try {
    // Browser → Supabase Storage directly; bytes never pass through our API.
    const response = await fetch(uploadUrl, {
      method: "PUT",
      body: new Blob([file.bytes as BlobPart], { type: file.contentType }),
      headers: {
        "content-type": file.contentType,
        "x-upsert": "true",
        // Content-addressed path: the bytes never change, so cache hard.
        "cache-control": "max-age=31536000",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 413 || response.status === 507) {
        throw new StatementStorageUnavailableError(
          "Statement storage is full. Nothing was sent.",
          507
        );
      }
      throw new Error(
        `Statement upload failed (${response.status}). Nothing was sent.`
      );
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("Statement upload timed out. Nothing was sent.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function rethrowSignError(err: unknown): never {
  if (
    err instanceof ApiClientError &&
    (err.status === 503 || err.status === 507)
  ) {
    throw new StatementStorageUnavailableError(err.message, err.status);
  }
  throw err;
}

/**
 * Store a statement and return a signed download link.
 * Identical bytes already in Storage are reused without re-uploading.
 * Resolves only once the file is really stored — send email after this.
 */
export async function publishStatementFile(
  args: {
    kind: StatementFileKind;
    producer: string;
    periodKey: string;
    file: PackedStatementFile;
  },
  token?: string | null
): Promise<StatementFileLink> {
  const { file } = args;
  const sha256 = await sha256Hex(file.bytes);

  let prepared: PrepareResponse;
  try {
    prepared = await apiClient.post<PrepareResponse>(
      "/api/statement-files/prepare",
      {
        kind: args.kind,
        producer: args.producer,
        period_key: args.periodKey,
        filename: file.filename,
        content_type: file.contentType,
        size_bytes: file.bytes.length,
        sha256,
      },
      { headers: authHeaders(token), timeoutMs: SIGN_TIMEOUT_MS, retry: false }
    );
  } catch (err) {
    rethrowSignError(err);
  }

  if (prepared.download_url) {
    return {
      downloadUrl: prepared.download_url,
      expiresAt: prepared.expires_at,
      filename: file.filename,
      reused: true,
    };
  }
  if (!prepared.upload_url) {
    throw new Error("Storage did not return an upload link. Nothing was sent.");
  }

  await uploadToSignedUrl(prepared.upload_url, file);

  let linked: LinkResponse;
  try {
    linked = await apiClient.post<LinkResponse>(
      "/api/statement-files/link",
      { path: prepared.path, filename: file.filename },
      { headers: authHeaders(token), timeoutMs: SIGN_TIMEOUT_MS }
    );
  } catch (err) {
    rethrowSignError(err);
  }

  return {
    downloadUrl: linked.download_url,
    expiresAt: linked.expires_at,
    filename: file.filename,
    reused: false,
  };
}
