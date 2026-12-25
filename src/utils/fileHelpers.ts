export function makeId(prefix = "id"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Just now";
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export interface ReadUploadedFileResult {
  fileName: string;
  mimeType: string;
  rawText?: string;
  base64Data?: string;
}

export function readUploadedFile(file: File): Promise<ReadUploadedFileResult> {
  return new Promise((resolve, reject) => {
    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    const isWordDocx =
      ext === "docx" ||
      file.type ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const isWordDoc = ext === "doc" || file.type === "application/msword";
    const isRtf =
      ext === "rtf" || file.type === "application/rtf" || file.type === "text/rtf";
    const isBinaryDocument =
      file.type === "application/pdf" ||
      ext === "pdf" ||
      file.type.startsWith("image/") ||
      isWordDocx ||
      isWordDoc ||
      isRtf;

    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the selected file."));

    if (isBinaryDocument) {
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        let mimeType = file.type;
        if (!mimeType) {
          if (ext === "pdf") mimeType = "application/pdf";
          else if (ext === "docx")
            mimeType =
              "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
          else if (ext === "doc") mimeType = "application/msword";
          else if (ext === "rtf") mimeType = "application/rtf";
          else mimeType = "image/png";
        }
        resolve({
          fileName: file.name,
          mimeType,
          base64Data: result,
        });
      };
      reader.readAsDataURL(file);
    } else {
      reader.onload = () => {
        const text = typeof reader.result === "string" ? reader.result : "";
        resolve({
          fileName: file.name,
          mimeType: file.type || "text/plain",
          rawText: text,
        });
      };
      reader.readAsText(file);
    }
  });
}

export function pcm16Base64FromFloat32(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function float32FromPcm16Base64(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 0x8000;
  }
  return float32;
}

export function loadStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota warnings gracefully
  }
}

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

export async function parseApiJson<T = any>(response: Response): Promise<T> {
  const rawText = await response.text();
  const contentType = response.headers.get("content-type") || "";

  if (!contentType.includes("application/json")) {
    if (response.status === 413) {
      throw new Error("The uploaded file is too large. Please try a file under 15 MB.");
    }
    if (response.status === 504 || response.status === 408) {
      throw new Error(
        "The server took too long to process this document. Please try again or upload a smaller file."
      );
    }
    if (response.status >= 500) {
      throw new Error(
        "The server encountered a temporary error while processing your request. Please try again."
      );
    }
    throw new Error(
      "Received an unexpected response from the server. Please refresh and try again."
    );
  }

  let data: T & { error?: string };
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error("Could not parse the server response. Please try again.");
  }

  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status}).`);
  }

  return data;
}

export const SAMPLE_PROJECT_DOC_TEXT = `Project Brief: LedgerFlow Real-Time Payment Reconciliation Engine

1. Executive Summary
LedgerFlow replaces a legacy nightly batch reconciliation job with a streaming event-driven pipeline processing up to 14,000 settlement events per second. The migration reduced reconciliation lag from 18 hours to under 4 seconds p99 and cut monthly dispute write-offs by 31% in the first quarter after rollout.

2. Architecture & Data Flow
- Ingestion: Payment gateway webhooks publish signed events to an API Gateway backed by regional Kafka topics partitioned by merchantId to guarantee per-merchant ordering.
- Matching Engine: A stateless stream processor built in Go consumes ledger entries and settlement records, performing idempotent double-entry matching with PostgreSQL advisory locks and a Redis hot-window cache (24-hour TTL).
- Exception Handling: Unmatched items older than 90 seconds route to a Dead-Letter Queue (DLQ) and trigger structured Slack/webhook alerts with automated replay tooling.

3. Key Trade-Offs
- Consistency vs. Latency: We chose strong consistency for ledger postings using PostgreSQL serializable transactions per merchant partition, accepting a 45ms write overhead rather than risking duplicate credits under eventual consistency.
- Kafka vs. SQS: Kafka was selected for ordered replay during incident recovery, despite higher operational complexity managed through a hosted cluster.

4. Rollout & Verification
- Shadow Mode: Ran in parallel against the legacy batch job for 6 weeks across 10% then 100% of production traffic, verifying 99.998% exact cent-for-cent parity before cutover.
- Backpressure Strategy: Implemented token-bucket rate limiting per gateway and autoscaling consumer pods based on consumer group lag rather than CPU utilization.

5. Open Risks & Roadmap
- Cross-currency FX rounding differences on weekend settlements currently require manual treasury sign-off.
- Q3 roadmap adds automated multi-region active-active failover with regional fencing tokens.`;
