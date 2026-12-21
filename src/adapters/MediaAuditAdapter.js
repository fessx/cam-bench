/**
 * MediaAuditAdapter: stores random audit snapshots locally in memory for post-session review,
 * optional local PC verification server (e.g. http://192.168.x.x:8000/audit), or explicit manual export.
 * Never uploads media silently without explicit user action / configured endpoint.
 */
export class MediaAuditAdapter {
  constructor() {
    this.endpoint = "";
    this.lastSnapshots = [];
  }

  setEndpoint(url) {
    this.endpoint = (url || "").trim();
  }

  setSnapshots(list) {
    this.lastSnapshots = Array.isArray(list) ? list : [];
  }

  async runRemoteAudit() {
    if (!this.endpoint || this.lastSnapshots.length === 0) {
      return { ok: false, reason: "Нет URL локального сервера или кадров" };
    }
    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        exportedAt: new Date().toISOString(),
        snapshots: this.lastSnapshots,
      }),
    });
    if (!res.ok) throw new Error(`Audit server HTTP ${res.status}`);
    return await res.json();
  }

  exportAuditJson(summary) {
    const payload = {
      schema: "dt_audit_v1",
      exportedAt: new Date().toISOString(),
      summary,
      snapshots: this.lastSnapshots,
    };
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dt-audit-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
}
