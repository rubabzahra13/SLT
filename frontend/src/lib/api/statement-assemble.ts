import { apiClient } from "./client";

export {
  isStatementStorageFallbackable,
  statementStorageFailureMessage,
} from "./statement-files";

export type AssembledStatementItem = {
  producer: string;
  producer_id?: string;
  download_url: string;
  filename: string;
  expires_at: string | null;
  mix_count: number;
  teaser_rows?: Array<Record<string, unknown>>;
  path?: string;
  size_bytes?: number;
};

export type AssembleStatementsResponse = {
  ok: boolean;
  missing_producers?: string[];
  items: AssembledStatementItem[];
  bundle?: {
    download_url: string;
    filename: string;
    expires_at: string | null;
    size_bytes?: number;
    producer_count?: number;
  } | null;
};

function authHeaders(token?: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Server rebuilds stale months, zips the period, returns signed link(s). */
export async function assembleStatementFiles(
  args: {
    producers: string[];
    start: string;
    end: string;
    /** Exact ranges (2-week with gap). Gap days stay excluded. */
    ranges?: Array<{ start: string; end: string }>;
    bundle?: boolean;
  },
  token?: string | null
): Promise<AssembleStatementsResponse> {
  return apiClient.post<AssembleStatementsResponse>(
    "/api/statement-files/assemble",
    {
      kind: "payroll",
      producers: args.producers,
      start: args.start,
      end: args.end,
      ranges: args.ranges,
      bundle: Boolean(args.bundle),
    },
    {
      headers: authHeaders(token),
      // Assemble may rebuild a few months + zip; keep under Vercel maxDuration.
      timeoutMs: 120_000,
      retry: false,
    }
  );
}
