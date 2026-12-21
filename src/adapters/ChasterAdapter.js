/**
 * ChasterAdapter: calls Chaster Public API to add/remove lock duration on penalties or rewards.
 * Requires user's Chaster Developer/Personal Bearer Token & Lock ID configured in Settings.
 */
export class ChasterAdapter {
  constructor() {
    this.token = "";
    this.lockId = "";
  }

  configure(token, lockId) {
    this.token = (token || "").trim();
    this.lockId = (lockId || "").trim();
  }

  isConfigured() {
    return !!(this.token && this.lockId);
  }

  async updateTime(deltaSeconds) {
    if (!this.isConfigured()) return { ok: false, skipped: true };
    const url = `https://api.chaster.app/locks/${encodeURIComponent(this.lockId)}/update-time`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify({ duration: Math.round(deltaSeconds) }),
    });
    if (!res.ok) {
      throw new Error(`Chaster API HTTP ${res.status}`);
    }
    return { ok: true };
  }
}
